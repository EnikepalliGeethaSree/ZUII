import { decodePolyline, haversineKm, simplifyPath, type Attraction, type Category, type FacilityKind, type LatLng, type Place } from '@zuii/shared';
import type { Env } from '../env';
import { Cache, fetchJson, throttle, type Fetcher } from '../http';
import type { PlaceProvider, RouteOption, RouteProvider } from './types';

/** OSRM's car profile is optimistic for Indian mixed traffic and ghats. Applied to every OSRM time and shown as an estimate. */
export const RIDE_TIME_FACTOR = 1.25;
const key = (p: LatLng) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`;

export function osrmRoutes(env: Env, f: Fetcher): RouteProvider {
  const slot = throttle(env.osrmUrl.includes('project-osrm.org') ? 1000 : 0);
  const routes = new Cache<RouteOption[]>(6 * 36e5), tables = new Cache<any>(24 * 36e5);
  return {
    id: 'osm',
    routes(points) {
      const url = `${env.osrmUrl}/route/v1/driving/${points.map(key).join(';')}?overview=full&geometries=polyline&steps=true&alternatives=${points.length === 2 ? 3 : false}`;
      return routes.get(url, async () => {
        const j = await slot(() => fetchJson(f, 'Road routing', url, { timeoutMs: 30000 }));
        if (j.code !== 'Ok') throw new Error(j.code);
        return j.routes.map((r: any): RouteOption => {
          let nh = 0;
          const legs = r.legs.map((l: any) => {
            const path: LatLng[] = [];
            for (const s of l.steps) { path.push(...decodePolyline(s.geometry)); if (/\bNH|\bNE\s?\d|\bAH\d/i.test(s.ref ?? '')) nh += s.distance; }
            return { distanceKm: l.distance / 1000, rideMin: (l.duration / 60) * RIDE_TIME_FACTOR, path: simplifyPath(path) };
          });
          return { legs, distanceKm: r.distance / 1000, rideMin: (r.duration / 60) * RIDE_TIME_FACTOR, path: legs.flatMap((l: any) => l.path), highwayShare: r.distance ? nh / r.distance : 0 };
        });
      });
    },
    async distances(origin, to) {
      if (!to.length) return [];
      const url = `${env.osrmUrl}/table/v1/driving/${[origin, ...to].map(key).join(';')}?sources=0&annotations=distance,duration`;
      const j = await tables.get(url, () => slot(() => fetchJson(f, 'Road routing', url)));
      return to.map((p, i) => {
        const m = j.distances?.[0]?.[i + 1], s = j.durations?.[0]?.[i + 1];
        // A "road" distance shorter than the straight line means the point snapped to the wrong network.
        return m == null || s == null || m / 1000 < haversineKm(origin, p) * 0.95 ? null : { km: Math.round(m / 1000), rideMin: Math.round((s / 60) * RIDE_TIME_FACTOR), provider: 'osm' as const };
      });
    },
  };
}

const FAC: Record<FacilityKind, string[]> = {
  fuel: ['[amenity=fuel]'], food: ['[amenity~"^(restaurant|cafe|fast_food)$"]'], stay: ['[tourism~"^(hotel|guest_house|hostel|motel)$"]'],
  mechanic: ['[shop=motorcycle_repair]', '[shop=motorcycle]', '[craft=motorcycle_repair]', '[shop=car_repair]'], medical: ['[amenity~"^(hospital|clinic)$"]'],
};
const FALLBACK: Record<FacilityKind, string> = { fuel: 'Fuel station', food: 'Food stop', stay: 'Stay', mechanic: 'Workshop', medical: 'Medical facility' };

function category(t: Record<string, string>): Category | null {
  if (t.waterway === 'waterfall' || t.natural === 'waterfall') return 'waterfall';
  if (t.tourism === 'viewpoint') return 'viewpoint';
  if (t.historic) return 'historical';
  if (t.natural === 'beach') return 'beach';
  if (t.leisure === 'nature_reserve' || t.boundary) return 'wildlife';
  if (t.natural === 'cave_entrance' || t.natural === 'peak') return 'nature';
  if (t.tourism) return 'cultural';
  return null;
}

export function osmPlaces(env: Env, f: Fetcher): PlaceProvider {
  const nom = throttle(1000), over = throttle(800);
  const geo = new Cache<any>(24 * 36e5), ov = new Cache<any>(12 * 36e5);
  const place = (r: any): Place => ({ id: `osm-${r.osm_type?.[0] ?? 'n'}${r.osm_id}`, name: r.name || r.display_name.split(',')[0], region: r.address?.state ?? r.display_name.split(',').slice(1, -1).map((s: string) => s.trim()).filter((s: string) => !/^\d+$/.test(s)).pop(), lat: +r.lat, lng: +r.lon });
  const overpass = (q: string) => ov.get(q, () => over(() => fetchJson(f, 'Places data', env.overpassUrl, { method: 'POST', body: new URLSearchParams({ data: q }), timeoutMs: 40000 })));
  return {
    id: 'osm',
    async geocode(q) {
      const url = `${env.nominatimUrl}/search?${new URLSearchParams({ format: 'jsonv2', limit: '5', addressdetails: '1', 'accept-language': 'en', ...(env.countryCodes ? { countrycodes: env.countryCodes } : {}), q })}`;
      const r: any[] = await geo.get(url, () => nom(() => fetchJson(f, 'Place search', url)));
      return r.filter((x) => x.category !== 'highway').map(place);
    },
    async townNear(p) {
      const url = `${env.nominatimUrl}/reverse?${new URLSearchParams({ format: 'jsonv2', zoom: '10', 'accept-language': 'en', lat: p.lat.toFixed(4), lon: p.lng.toFixed(4) })}`;
      const r = await geo.get(url, () => nom(() => fetchJson(f, 'Place search', url)));
      if (!r?.osm_id) return null;
      const t = place(r);
      return { ...t, name: t.name.replace(/\s+(Taluku?|Tahsil|Tehsil|Mandal|Subdistrict|Block)$/i, '') };
    },
    async attractions(p, radiusKm) {
      const a = `(around:${radiusKm * 1000},${p.lat.toFixed(4)},${p.lng.toFixed(4)})[name]`;
      const j = await overpass(`[out:json][timeout:35];(nwr${a}[waterway=waterfall];nwr${a}[natural=waterfall];nwr${a}[tourism=viewpoint];nwr${a}[historic~"^(fort|castle|monument|archaeological_site)$"];nwr${a}[tourism=attraction][wikidata];);out center 80;`);
      return (j.elements as any[]).flatMap((x): (Attraction & { rank: number })[] => {
        const t = x.tags ?? {}, c = category(t), at = { lat: x.lat ?? x.center?.lat, lng: x.lon ?? x.center?.lon };
        const name = t['name:en'] ?? t.name;
        if (!c || at.lat == null || !/[a-z]{3}/i.test(name) || t.highway || (t.historic === 'monument' && !t.wikidata)) return [];
        return [{ id: `osm-${x.type[0]}${x.id}`, name, category: c, ...at, description: t['description:en'] ?? t.description ?? `${c[0]!.toUpperCase() + c.slice(1)} listed on OpenStreetMap.`, source: `https://www.openstreetmap.org/${x.type}/${x.id}`, rank: (t.wikidata ? 0 : 20) + haversineKm(p, at) }];
      }).sort((x, y) => x.rank - y.rank).map(({ rank: _, ...x }) => x);
    },
    async facilities(kind, around, radiusKm) {
      const a = `(around:${Math.round(radiusKm * 1000)},${around.map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`).join(',')})`;
      const j = await overpass(`[out:json][timeout:35];(${FAC[kind].map((s) => `nwr${a}${s};`).join('')});out center 150;`);
      return (j.elements as any[]).flatMap((x) => {
        const t = x.tags ?? {}, la = x.lat ?? x.center?.lat, ln = x.lon ?? x.center?.lon;
        return la == null ? [] : [{ id: `osm-${x.type[0]}${x.id}`, kind, name: t['name:en'] ?? t.name ?? t.brand ?? t.operator ?? FALLBACK[kind], lat: la, lng: ln, phone: t.phone ?? t['contact:phone'], address: [t['addr:street'], t['addr:city']].filter(Boolean).join(', ') || undefined, provider: 'osm' as const }];
      });
    },
  };
}
