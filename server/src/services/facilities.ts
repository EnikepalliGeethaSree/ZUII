import { dayPath, haversineKm, pathLengthKm, pointAtKm, projectOnPath, type Facility, type FacilityKind, type Journey, type LatLng } from '@zuii/shared';
import type { Providers } from '../providers/types';

export async function nearby(p: Providers, kind: FacilityKind, at: LatLng, radiusKm = 10): Promise<Facility[]> {
  for (const r of [radiusKm, radiusKm * 3]) {
    const l = (await p.places.facilities(kind, [at], r)).map((x) => ({ ...x, distanceKm: Math.round(haversineKm(at, x) * 10) / 10 })).sort((a, b) => a.distanceKm - b.distanceKm);
    if (l.length) return l.slice(0, 25);
  }
  return [];
}

/** Facilities within reach of a day's road, ordered along it. distanceKm is km from the day's start. */
export async function alongDay(p: Providers, kind: FacilityKind, j: Journey, day: number): Promise<Facility[]> {
  const path = dayPath(j.days[day]!);
  if (path.length < 2) return nearby(p, kind, j.days[day]!.start);
  const km = pathLengthKm(path), n = Math.min(60, Math.max(4, Math.round(km / 5)));
  const pts = Array.from({ length: n + 1 }, (_, i) => pointAtKm(path, (km * i) / n));
  const scale = j.days[day]!.distanceKm / Math.max(0.1, km);
  const all = (await p.places.facilities(kind, pts, 2)).map((x) => ({ x, on: projectOnPath(x, path) })).filter((r) => r.on.offRouteKm < 3).sort((a, b) => a.on.alongKm - b.on.alongKm);
  // At most two per 8 km, so one dense town cannot crowd out the empty stretches where it matters.
  const seen = new Map<number, number>();
  return all.filter((r) => { const b = Math.floor(r.on.alongKm / 8), c = seen.get(b) ?? 0; seen.set(b, c + 1); return c < 2; }).map(({ x, on }) => ({ ...x, distanceKm: Math.round(on.alongKm * scale) }));
}
