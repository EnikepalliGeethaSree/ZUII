import { randomUUID } from 'node:crypto';
import { haversineKm, type MarkedPlace, type Photo, type Profile, type VisitedPlace } from '@zuii/shared';
import type { Identity } from '../auth';
import type { Store } from '../db/store';
import { notFound } from '../http';
import type { Known } from './discovery';

const own = (uid: string) => ({ field: 'ownerId', value: uid });
const strip = <T extends object>(d: T) => { const { ownerId: _, ...x } = d as any; return x; };

/** Rider profile plus visited, saved and rejected places. Kept apart from conversations, so it outlives them. */
export function createRiders(store: Store) {
  async function profile(u: Identity): Promise<Profile> {
    const p = await store.get<Profile & { ownerId: string }>('profiles', u.uid);
    if (p) return strip(p);
    const fresh = { id: u.uid, ownerId: u.uid, email: u.email, name: u.name || u.email.split('@')[0]!, tags: [], contacts: [], onboarded: false, createdAt: new Date().toISOString() };
    await store.create('profiles', fresh);
    return strip(fresh) as Profile;
  }
  const visited = (uid: string) => store.list<VisitedPlace & { ownerId: string }>('visitedDestinations', own(uid)).then((l) => l.map(strip).sort((a, b) => (b.visitedOn ?? b.createdAt).localeCompare(a.visitedOn ?? a.createdAt)) as VisitedPlace[]);
  const marked = (c: 'savedDestinations' | 'rejectedDestinations', uid: string) => store.list<MarkedPlace>(c, own(uid)).then((l) => l.map(strip).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) as MarkedPlace[]);
  return {
    profile, visited, marked,
    async patch(u: Identity, patch: Partial<Profile>) { await profile(u); return strip(await store.update<any>('profiles', u.uid, (c) => ({ ...c, ...patch }))) as Profile; },
    async known(uid: string): Promise<Known> {
      const [v, s, r] = await Promise.all([visited(uid), marked('savedDestinations', uid), marked('rejectedDestinations', uid)]);
      return { visited: new Set(v.filter((x) => x.kind === 'destination').map((x) => x.placeId)), saved: new Set(s.map((x) => x.placeId)), rejected: new Set(r.map((x) => x.placeId)) };
    },
    async addVisited(uid: string, v: Omit<VisitedPlace, 'id' | 'createdAt'>) {
      const dup = (await visited(uid)).find((x) => (x.placeId === v.placeId || (x.name === v.name && haversineKm(x, v) < 1)) && x.tripId === v.tripId);
      if (dup) return dup;
      const doc = { ...v, id: randomUUID(), ownerId: uid, createdAt: new Date().toISOString() };
      await store.put('visitedDestinations', doc);
      return strip(doc) as VisitedPlace;
    },
    async editVisited(uid: string, id: string, patch: { visitedOn?: string; notes?: string }) {
      return strip(await store.update<any>('visitedDestinations', id, (c) => { if (c?.ownerId !== uid) throw notFound('Place'); return { ...c, ...patch }; })) as VisitedPlace;
    },
    async removeVisited(uid: string, id: string) { const d: any = await store.get('visitedDestinations', id); if (d?.ownerId !== uid) throw notFound('Place'); await store.del('visitedDestinations', id); },
    async mark(c: 'savedDestinations' | 'rejectedDestinations', uid: string, p: { placeId: string; name: string; region?: string; image?: Photo }) {
      await store.create(c, { ...p, id: `${uid}_${p.placeId}`, ownerId: uid, createdAt: new Date().toISOString() } as any);
      await store.del(c === 'savedDestinations' ? 'rejectedDestinations' : 'savedDestinations', `${uid}_${p.placeId}`);
    },
    unmark: (c: 'savedDestinations' | 'rejectedDestinations', uid: string, placeId: string) => store.del(c, `${uid}_${placeId}`),
  };
}
export type Riders = ReturnType<typeof createRiders>;
