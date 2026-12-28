import { allStops, applyCostPatch, estimateCost, type CostEstimate, type CostPatch, type Journey, type PlaceInfo, type Profile, type Trip } from '@zuii/shared';
import type { Store } from '../db/store';
import { bad, forbidden } from '../http';
import type { Providers } from '../providers/types';
import type { Reports } from './reports';
import type { Trips } from './trips';

const today = () => new Date().toISOString().slice(0, 10);
const FRESH_MS = 30 * 864e5;

/** Costs are worked out on every read from the current journey, inputs and riders' motorcycles, so they can never be stale. */
export function createCosts(store: Store, providers: Providers, trips: Trips, reports: Reports) {
  async function estimate(t: Trip, journey: Journey = t.journey): Promise<CostEstimate> {
    const ids = [t.ownerId, ...t.memberIds.filter((m) => m !== t.ownerId)];
    const people = await Promise.all(ids.map((id) => store.get<Profile>('profiles', id)));
    return estimateCost({
      journey, inputs: t.costs, placeInfo: t.placeInfo, reports: await reports.facts({ ...t, journey }), fuelPrice: people[0]?.fuelPrice,
      members: ids.map((id, i) => ({ id, name: people[i]?.name ?? t.group?.members.find((m) => m.uid === id)?.name ?? 'Rider', mileageKmpl: people[i]?.motorcycle?.mileageKmpl })),
    });
  }
  return {
    estimate,
    async get(uid: string, id: string) { const t = await trips.get(uid, id); return { costs: t.costs ?? {}, estimate: await estimate(t) }; },
    async patch(uid: string, id: string, p: CostPatch) {
      const t = await trips.touch(uid, id, (x) => {
        if (x.status === 'completed') throw bad('This trip is finished, so its estimate can no longer be changed.');
        const stops = new Set(allStops(x.journey).map((s) => s.id)), guest = (r: string) => /^guest-\d{1,2}$/.test(r);
        for (const s of Object.keys(p.entry ?? {})) if (!stops.has(s)) throw bad('That checkpoint is not in this trip.');
        for (const r of Object.keys(p.riders ?? {})) {
          if (!guest(r) && !x.memberIds.includes(r)) throw bad('That rider is not on this trip.');
          if (r !== uid && x.ownerId !== uid) throw forbidden(); // riders set their own costs; the owner can help anyone
        }
        if (p.people && p.people < x.memberIds.length) throw bad(`${x.memberIds.length} riders have already joined this trip.`);
        if (p.nights && p.nights > x.journey.days.length) throw bad('There cannot be more nights than days.');
        x.costs = applyCostPatch(x.costs, p, today());
      });
      return { costs: t.costs ?? {}, estimate: await estimate(t) };
    },
    /** Looks up opening hours and fees for checkpoints not checked in the last 30 days. A failed lookup is not recorded, so it is tried again. */
    async placeInfo(uid: string, id: string): Promise<Trip> {
      const t = await trips.get(uid, id), stale = allStops(t.journey).filter((s) => { const i = t.placeInfo?.[s.id]; return !i || Date.now() - Date.parse(i.checkedAt) > FRESH_MS; });
      if (!stale.length || !providers.info) return t;
      let found: Record<string, PlaceInfo>;
      try { found = await providers.info(stale); } catch (e) { console.warn('[place info]', (e as Error).message); return t; }
      return trips.touch(uid, id, (x) => { x.placeInfo = { ...x.placeInfo, ...found }; });
    },
  };
}
export type Costs = ReturnType<typeof createCosts>;
