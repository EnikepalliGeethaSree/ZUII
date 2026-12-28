import { haversineKm, type ConvState, type Destination, type Profile, type Recommendation, type RoadDistance, type Tag } from '@zuii/shared';
import type { Providers } from '../providers/types';
import { asPlace, catalogue, inSeason } from './catalogue';
import { comfortableRide } from './feasibility';

export interface Known { visited: Set<string>; rejected: Set<string>; saved: Set<string> }
const TAG_PHRASE: Partial<Record<Tag, string>> = { mountains: 'mountain country', ghats: 'ghat roads', coastal: 'coastal', peaceful: 'peaceful', waterfalls: 'waterfalls nearby', nature: 'good for nature', history: 'rich in history', photography: 'photogenic', adventure: 'adventurous', food: 'good food', wildlife: 'wildlife nearby', desert: 'desert riding', spiritual: 'spiritual sites', scenic: 'scenic' };

export function recommendation(d: Destination, k: Known, road?: RoadDistance, why: string[] = []): Recommendation {
  return { destination: { ...d, attractions: d.attractions.map(({ id, name, category }) => ({ id, name, category })) }, road, why, visited: k.visited.has(d.id), saved: k.saved.has(d.id) };
}

/** Hard constraints filter; preferences only rank. */
export function shortlist(state: ConvState, profile: Pick<Profile, 'tags' | 'experience' | 'motorcycle'>, known: Known, month: number, exclude: Set<string>): { d: Destination; score: number }[] {
  const origin = state.origin!;
  const rough = profile.experience === 'new' || ['sports', 'commuter', 'cruiser'].includes(profile.motorcycle?.category ?? '');
  return catalogue.flatMap((d) => {
    if (known.rejected.has(d.id) || exclude.has(d.id) || (known.visited.has(d.id) && !state.includeVisited)) return [];
    const crow = haversineKm(origin, d);
    if (crow < 15 || (state.maxKm && crow > state.maxKm)) return []; // straight line is a lower bound on road distance
    if (state.avoidTags.some((t) => d.tags.includes(t))) return [];
    const hit = state.tags.filter((t) => d.tags.includes(t)).length;
    if (state.tags.length && !hit) return [];
    const score = hit * 4 + profile.tags.filter((t) => d.tags.includes(t)).length + (inSeason(d.bestMonths, month) ? 2 : -1) + Math.min(2, d.attractions.length / 4) - crow / 400 - (rough && d.terrain === 'high-mountain' ? 5 : 0);
    return [{ d, score }];
  }).sort((a, b) => b.score - a.score);
}

export async function discover(p: Providers, state: ConvState, profile: Pick<Profile, 'tags' | 'experience' | 'motorcycle'>, known: Known, limit = 3) {
  const month = state.startDate ? Number(state.startDate.slice(5, 7)) - 1 : new Date().getMonth();
  const ride = comfortableRide(profile);
  // Without a stated distance, time off sets the reach: at most ~45% of the trip's comfortable riding, each way.
  const reachMin = state.days ? Math.max(ride * 0.5, (ride * state.days) / (state.type === 'oneway' ? 1.2 : 2.2)) : ride * 1.5;
  let pool = shortlist(state, profile, known, month, new Set(state.shown));
  const exhausted = !pool.length && state.shown.length > 0;
  if (exhausted) pool = shortlist(state, profile, known, month, new Set(state.lastShown));
  const near = pool.filter((x) => haversineKm(state.origin!, x.d) < (state.maxKm ?? (reachMin / 60) * 60)).slice(0, 40);
  const roads = await p.routes.distances(state.origin!, near.map((x) => x.d));
  const rows = near.flatMap((x, i) => (roads[i] ? [{ ...x, road: roads[i]! }] : []));
  const fits = rows.filter((r) => (state.maxKm ? r.road.km <= state.maxKm : r.road.rideMin <= reachMin) && (!state.minKm || r.road.km >= state.minKm));
  const picked = fits.slice(0, limit);
  const closest = picked.length ? undefined : rows.filter((r) => state.maxKm && r.road.km > state.maxKm).sort((a, b) => a.road.km - b.road.km)[0];
  return {
    exhausted, closest: closest && { place: asPlace(closest.d), km: closest.road.km },
    recommendations: picked.map((r) => {
      const wanted = [...state.tags, ...profile.tags].filter((t, i, a) => a.indexOf(t) === i && r.d.tags.includes(t) && TAG_PHRASE[t]);
      const why = wanted.slice(0, 3).map((t) => TAG_PHRASE[t]!);
      if (inSeason(r.d.bestMonths, month)) why.push(`in season (${r.d.bestMonths.replace('-', ' to ')})`);
      return recommendation(r.d, known, r.road, why);
    }),
  };
}
