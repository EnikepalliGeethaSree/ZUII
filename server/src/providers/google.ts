import { decodePolyline, haversineKm, type Category, type FacilityKind, type LatLng, type RoadDistance } from '@zuii/shared';
import type { Env } from '../env';
import { AppError, Cache, upstream, type Fetcher } from '../http';
import type { PlaceProvider, RouteOption, RouteProvider } from './types';

const wp = (p: LatLng) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } });
const secs = (d?: string) => Number((d ?? '0s').replace('s', ''));

/** What the operator should do about each refusal. Never shown to riders. */
const FIX: Record<string, string> = {
  API_KEY_INVALID: 'GOOGLE_MAPS_SERVER_KEY is not a valid key.',
  API_KEY_HTTP_REFERRER_BLOCKED: 'GOOGLE_MAPS_SERVER_KEY is restricted to websites. That suits the browser key; the server key needs an IP restriction.',
  API_KEY_IP_ADDRESS_BLOCKED: "This server's public IP is not on the allowed list of GOOGLE_MAPS_SERVER_KEY.",
  API_KEY_SERVICE_BLOCKED: 'The API restrictions of GOOGLE_MAPS_SERVER_KEY must include Routes API and Places API (New).',
  SERVICE_DISABLED: 'Enable Routes API and Places API (New) in the Google Cloud project.',
  BILLING_DISABLED: 'Turn on billing for the Google Cloud project.',
  ACCESS_DENIED: 'This key may not use this method. A Maps Demo Key supports only some of them.',
};
const PAUSE_MS = 5 * 6e4;

/** One Google API. After a quota refusal it stops calling for a few minutes, so riders get an answer at once. */
function googleApi(name: string, env: Env, f: Fetcher) {
  let pausedUntil = 0;
  const quota = () => new AppError(503, 'maps_quota', 'Maps have reached their usage limit for now. Your saved trips still work. Try again later.');
  return async (url: string, mask: string, body: unknown): Promise<any> => {
    for (let i = 0; ; i++) {
      if (Date.now() < pausedUntil) throw quota();
      let r: Response | undefined;
      try {
        r = await f(url, { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(20000), headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': env.googleServerKey!, 'X-Goog-FieldMask': mask } });
        if (r.ok) return await r.json();
      } catch (err) { console.warn(`[${name}] ${(err as Error).name}, attempt ${i + 1}`); }
      if (r && !r.ok && r.status < 500) {
        const j: any = await r.json().catch(() => null), e = (Array.isArray(j) ? j[0] : j)?.error;
        const reason: string = e?.details?.find((d: any) => d.reason)?.reason ?? e?.status ?? 'unknown';
        if (r.status === 429) { pausedUntil = Date.now() + PAUSE_MS; console.warn(`[${name}] quota reached (${reason}); pausing calls for 5 minutes. Check Quotas in Google Cloud.`); throw quota(); }
        // Google's message can quote the request, so only the reason code is logged.
        console.warn(`[${name}] ${r.status} ${reason}. ${FIX[reason] ?? ''}`);
        if (r.status === 401 || r.status === 403 || reason === 'API_KEY_INVALID') throw new AppError(503, 'maps_setup', 'Maps are not available right now. Your saved trips still work.');
        throw new AppError(502, 'upstream_rejected', `${name} could not handle that request.`);
      }
      if (r && !r.ok) console.warn(`[${name}] ${r.status}, attempt ${i + 1}`);
      if (i >= 1) throw upstream(name);
      await new Promise((ok) => setTimeout(ok, 1200));
    }
  };
}

/** `backup` supplies distance tables when Google cannot: always in demo mode, where Compute Route Matrix is not supported, and after a failure otherwise. */
export function googleRoutes(env: Env, f: Fetcher, backup?: Pick<RouteProvider, 'distances'>): RouteProvider {
  let skipTableUntil = 0;
  const cache = new Cache<RouteOption[]>(36e5), tables = new Cache<(RoadDistance | null)[]>(36e5), call = googleApi('Google Routes', env, f), table = googleApi('Google Route Matrix', env, f);
  return {
    id: 'google',
    routes(points, opts = {}) {
      const body = {
        origin: wp(points[0]!), destination: wp(points.at(-1)!), intermediates: points.slice(1, -1).map(wp), travelMode: 'TWO_WHEELER', routingPreference: 'TRAFFIC_UNAWARE',
        computeAlternativeRoutes: points.length === 2, routeModifiers: { avoidHighways: !!opts.avoidHighways }, polylineQuality: 'HIGH_QUALITY', languageCode: 'en-IN', units: 'METRIC',
      };
      return cache.get(JSON.stringify(body), async () => {
        const j = await call('https://routes.googleapis.com/directions/v2:computeRoutes', 'routes.distanceMeters,routes.duration,routes.legs.distanceMeters,routes.legs.duration,routes.legs.polyline.encodedPolyline', body);
        return (j.routes ?? []).map((r: any): RouteOption => {
          const legs = r.legs.map((l: any) => ({ distanceKm: (l.distanceMeters ?? 0) / 1000, rideMin: secs(l.duration) / 60, path: decodePolyline(l.polyline?.encodedPolyline ?? '') }));
          return { legs, distanceKm: r.distanceMeters / 1000, rideMin: secs(r.duration) / 60, path: legs.flatMap((l: any) => l.path) };
        });
      });
    },
    async distances(origin, to) {
      if (!to.length) return [];
      if (env.googleMode === 'demo' || Date.now() < skipTableUntil) { if (backup) return backup.distances(origin, to); throw new AppError(503, 'maps_setup', 'Road distances are not available right now. Try again later.'); }
      const body = { origins: [{ waypoint: wp(origin) }], destinations: to.map((p) => ({ waypoint: wp(p) })), travelMode: 'TWO_WHEELER' };
      try {
        return await tables.get(JSON.stringify(body), async () => {
          const j: any[] = await table('https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix', 'destinationIndex,distanceMeters,duration,condition', body);
          const out: (RoadDistance | null)[] = to.map(() => null);
          for (const e of j) if (e.condition === 'ROUTE_EXISTS') out[e.destinationIndex ?? 0] = { km: Math.round((e.distanceMeters ?? 0) / 1000), rideMin: Math.round(secs(e.duration) / 60), provider: 'google' };
          return out;
        });
      } catch (err) {
        if (!backup) throw err;
        skipTableUntil = Date.now() + PAUSE_MS;
        return backup.distances(origin, to);
      }
    },
  };
}

const TYPES: Record<FacilityKind, string[]> = { fuel: ['gas_station'], food: ['restaurant', 'cafe'], stay: ['lodging'], mechanic: ['car_repair'], medical: ['hospital'] };
const CAT: [RegExp, Category][] = [[/beach/, 'beach'], [/national_park|wildlife|zoo/, 'wildlife'], [/garden/, 'garden'], [/historical|monument|castle/, 'historical'], [/museum|hindu_temple|church|mosque|cultural/, 'cultural'], [/hiking/, 'adventure'], [/park/, 'nature']];

export function googlePlaces(env: Env, f: Fetcher): PlaceProvider {
  const BASE = 'places.id,places.displayName,places.location,places.types,places.formattedAddress';
  const api = googleApi('Google Places', env, f), call = (method: string, mask: string, body: object) => api(`https://places.googleapis.com/v1/places:${method}`, mask, { languageCode: 'en', ...body });
  const at = (p: any) => ({ lat: p.location.latitude, lng: p.location.longitude });
  const circle = (p: LatLng, km: number) => ({ circle: { center: { latitude: p.lat, longitude: p.lng }, radius: Math.min(50000, km * 1000) } });
  return {
    id: 'google',
    async geocode(q) {
      const j = await call('searchText', BASE, { textQuery: q, pageSize: 5, regionCode: env.countryCodes.split(',')[0]?.toUpperCase() });
      return (j.places ?? []).map((p: any) => ({ id: `g-${p.id}`, name: p.displayName.text, region: p.formattedAddress?.split(',').slice(-2, -1)[0]?.replace(/\d/g, '').trim(), ...at(p) }));
    },
    async townNear(p) {
      const j = await call('searchNearby', BASE, { includedTypes: ['locality'], maxResultCount: 1, rankPreference: 'DISTANCE', locationRestriction: circle(p, 30) });
      const t = j.places?.[0];
      return t ? { id: `g-${t.id}`, name: t.displayName.text, ...at(t) } : null;
    },
    async attractions(p, km) {
      const j = await call('searchNearby', `${BASE},places.editorialSummary,places.googleMapsUri`, { includedTypes: ['tourist_attraction', 'historical_landmark', 'national_park', 'beach'], maxResultCount: 20, locationRestriction: circle(p, km) });
      return (j.places ?? []).map((x: any) => {
        const name = x.displayName.text, all = (x.types ?? []).join(' ');
        const category: Category = /falls|waterfall/i.test(name) ? 'waterfall' : /view ?point|peak/i.test(name) ? 'viewpoint' : /\blake\b|dam\b/i.test(name) ? 'lake' : CAT.find(([r]) => r.test(all))?.[1] ?? 'cultural';
        return { id: `g-${x.id}`, name, category, ...at(x), description: x.editorialSummary?.text ?? x.formattedAddress ?? '', source: x.googleMapsUri ?? 'https://maps.google.com' };
      });
    },
    async facilities(kind, around, km) {
      // Nearby Search takes one circle, so long routes are sampled.
      const step = Math.max(1, Math.ceil(around.length / 6)), pts = around.filter((_, i) => i % step === 0);
      const res = await Promise.all(pts.map((p) => call('searchNearby', `${BASE},places.nationalPhoneNumber`, { includedTypes: TYPES[kind], maxResultCount: 20, rankPreference: 'DISTANCE', locationRestriction: circle(p, pts.length > 1 ? Math.max(km, 8) : km) })));
      const seen = new Map<string, any>();
      for (const x of res.flatMap((r) => r.places ?? [])) if (around.some((p) => haversineKm(p, at(x)) < 50)) seen.set(x.id, { id: `g-${x.id}`, kind, name: x.displayName.text, ...at(x), phone: x.nationalPhoneNumber, address: x.formattedAddress, provider: 'google' });
      return [...seen.values()];
    },
  };
}
