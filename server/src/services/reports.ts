import { createHash } from 'node:crypto';
import { allStops, factsFrom, type PlaceFacts, type PlaceReport, type ReportInput, type Trip } from '@zuii/shared';
import type { Store } from '../db/store';
import { bad, notFound } from '../http';

interface PlaceDoc { id: string; placeId: string; name: string; lat: number; lng: number; riders: string[]; reports: PlaceReport[] }
const key = (placeId: string) => createHash('sha256').update(placeId).digest('hex').slice(0, 40); // place ids can hold characters a document id cannot
const TTL = 3e5, KEEP = 60;

/** One document per place, so an estimate costs one read a place. Riders' ids stay on the server. */
export function createReports(store: Store) {
  const seen = new Map<string, { at: number; doc?: PlaceDoc }>();
  const load = async (placeId: string) => {
    const k = key(placeId), hit = seen.get(k);
    if (hit && Date.now() - hit.at < TTL) return hit.doc;
    const doc = await store.get<PlaceDoc>('placeReports', k);
    if (seen.size > 3000) seen.clear();
    seen.set(k, { at: Date.now(), doc });
    return doc;
  };
  const without = (d: PlaceDoc, uid: string): PlaceDoc => ({ ...d, riders: d.riders.filter((r) => r !== uid), reports: d.reports.filter((r) => r.uid !== uid) });
  const visited = (t: Trip, stopId: string) => {
    const s = allStops(t.journey).find((x) => x.id === stopId);
    if (!s) throw notFound('Checkpoint');
    if (s.status !== 'completed') throw bad('Mark this place as visited first. Only riders who have been there can report it.');
    return s;
  };
  return {
    async facts(t: Trip): Promise<Record<string, PlaceFacts>> {
      const out: Record<string, PlaceFacts> = {};
      await Promise.all(allStops(t.journey).map(async (s) => { const f = factsFrom((await load(s.id))?.reports ?? []); if (Object.keys(f).length) out[s.id] = f; }));
      return out;
    },
    async mine(t: Trip, uid: string): Promise<Record<string, ReportInput>> {
      const out: Record<string, ReportInput> = {};
      await Promise.all(allStops(t.journey).map(async (s) => { const r = (await load(s.id))?.reports.find((x) => x.uid === uid); if (r) { const { uid: _u, at: _a, ...rest } = r; out[s.id] = rest; } }));
      return out;
    },
    /** One report per rider and place: sending it again replaces the old one. */
    async add(t: Trip, uid: string, stopId: string, r: ReportInput) {
      const s = visited(t, stopId), now = new Date();
      if (Date.parse(r.seenOn) > now.getTime() + 864e5) throw bad('The date cannot be in the future.');
      const doc = await store.update<PlaceDoc>('placeReports', key(s.id), (cur) => {
        const d = without(cur ?? { id: key(s.id), placeId: s.id, name: s.name, lat: s.lat, lng: s.lng, riders: [], reports: [] }, uid);
        const reports = [{ ...r, uid, at: now.toISOString() }, ...d.reports].sort((a, b) => b.at.localeCompare(a.at)).slice(0, KEEP);
        return { ...d, reports, riders: reports.map((x) => x.uid) };
      });
      seen.set(doc.id, { at: Date.now(), doc });
    },
    async remove(uid: string, placeId: string) { const k = key(placeId); if (await store.get('placeReports', k)) seen.set(k, { at: Date.now(), doc: await store.update<PlaceDoc>('placeReports', k, (d) => without(d!, uid)) }); },
    async removeAll(uid: string) { for (const d of await store.list<PlaceDoc>('placeReports', { field: 'riders', value: uid, op: 'has' })) await this.remove(uid, d.placeId); },
  };
}
export type Reports = ReturnType<typeof createReports>;
