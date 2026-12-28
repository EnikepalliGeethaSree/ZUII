import { randomBytes, randomUUID } from 'node:crypto';
import { allStops, tripSummary, type Access, type ChecklistItem, type CostInputs, type Edit, type Expense, type Journey, type JourneySpec, type Member, type Profile, type StopStatus, type Trip } from '@zuii/shared';
import type { Store } from '../db/store';
import { bad, conflict, forbidden, notFound } from '../http';
import { destinationById } from './catalogue';
import type { Planner } from './planner';
import type { Riders } from './riders';
import { sharedView, type SharedTrip } from '@zuii/shared';

const CHECKLIST: [string, string[]][] = [
  ['Gear', ['Helmet', 'Riding jacket and pants', 'Gloves', 'Riding boots', 'Rain gear']],
  ['Documents', ['Driving licence', 'Registration certificate (RC)', 'Insurance', 'PUC certificate', 'Photo ID']],
  ['Motorcycle', ['Tyre pressure and tread', 'Brakes and brake fluid', 'Chain clean and lubed', 'Engine oil level', 'Lights, horn and indicators', 'Puncture kit and basic tools']],
  ['Essentials', ['First-aid kit', 'Phone mount and charger', 'Power bank', 'Luggage strapped down', 'Water and snacks', 'Cash']],
];
/** Default items for how the trip is made. Ticks and the traveller's own items survive a change of plan. */
export function checklistFor(a?: Access, current: ChecklistItem[] = []): ChecklistItem[] {
  const travel: [string, string[]] = ['Travel', [`${a?.by === 'bus' ? 'Bus' : 'Train'} tickets, both ways`, 'Photo ID for travel']], rental: [string, string[]] = ['Rented motorcycle', ['Rental booking and deposit', 'RC, insurance and PUC from the rental shop', 'Photos of existing damage', 'Brakes, lights, horn and tyres tested', 'Shop phone number for breakdowns']];
  const plan = !a ? CHECKLIST : a.rental ? [travel, CHECKLIST[0]!, ['Documents', ['Driving licence']] as [string, string[]], rental, CHECKLIST[3]!] : [travel, ['Essentials', ['First-aid kit', 'Phone charger', 'Power bank', 'Rain jacket', 'Water and snacks', 'Cash']] as [string, string[]]];
  const ours = new Set([...CHECKLIST, travel, rental].flatMap(([, i]) => i).concat('Train tickets, both ways', 'Bus tickets, both ways', 'Phone charger', 'Rain jacket')), done = new Set(current.filter((c) => c.done).map((c) => c.label));
  return [...plan.flatMap(([group, items]) => items.map((label): ChecklistItem => ({ id: randomUUID(), label, group, done: done.has(label) }))), ...current.filter((c) => !ours.has(c.label))];
}
const now = () => new Date().toISOString();

const changedWay = (a: Journey, b: Journey) => a.spec.access?.by !== b.spec.access?.by || a.spec.access?.rental !== b.spec.access?.rental;

export function createTrips(store: Store, planner: Planner, riders: Riders) {
  async function get(uid: string, id: string): Promise<Trip> {
    const t = await store.get<Trip>('trips', id);
    if (!t || !t.memberIds.includes(uid)) throw notFound('Trip'); // same answer for missing and private trips
    return t;
  }
  /** All writes go through here: membership is checked again inside the atomic update. */
  const update = (uid: string, id: string, fn: (t: Trip) => Trip | void) => store.update<Trip>('trips', id, (t) => {
    if (!t || !t.memberIds.includes(uid)) throw notFound('Trip');
    const n = fn(t) ?? t;
    return { ...n, updatedAt: now(), revision: t.revision + 1 };
  });
  /** For estimates and place details, which sit beside the plan. The revision is kept, so a plan change being worked out is not refused. */
  const touch = (uid: string, id: string, fn: (t: Trip) => void) => store.update<Trip>('trips', id, (t) => {
    if (!t || !t.memberIds.includes(uid)) throw notFound('Trip');
    fn(t);
    return { ...t, updatedAt: now() };
  });
  const ownerOnly = (t: Trip, uid: string) => { if (t.ownerId !== uid) throw forbidden(); };

  return {
    get, update, touch,
    list: async (uid: string) => (await store.list<Trip>('trips', { field: 'memberIds', value: uid, op: 'has' })).map(tripSummary).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    full: (uid: string) => store.list<Trip>('trips', { field: 'memberIds', value: uid, op: 'has' }),

    async create(p: Profile, spec: JourneySpec, costs?: CostInputs): Promise<Trip> {
      const journey = await planner.plan(spec, p, true), d = destinationById(spec.destination.id);
      const t: Trip = {
        id: randomUUID(), ownerId: p.id, memberIds: [p.id], name: `${spec.origin.name} to ${spec.destination.name.replace(/\s*\(.*\)/, '')}`, status: 'draft', journey, image: d?.image ?? allStops(journey).find((s) => s.image)?.image,
        checklist: checklistFor(spec.access),
        createdAt: now(), updatedAt: now(), recordedKm: 0, revision: 1, ...(costs ? { costs } : {}),
      };
      await store.put('trips', t);
      return t;
    },

    /** Drafts change straight away. Confirmed trips only ever get a proposal the rider (or whole group) must accept. */
    async edit(p: Profile, id: string, edits: Edit[]): Promise<{ trip: Trip; summary: string[]; proposed: boolean }> {
      const t = await get(p.id, id);
      if (t.status === 'completed') throw bad('This trip is finished. Plan a new one to ride it again.');
      const { journey, summary } = await planner.edit(t.journey, edits, p);
      const proposed = t.status !== 'draft' || t.memberIds.length > 1;
      const trip = await update(p.id, id, (cur) => {
        if (cur.revision !== t.revision) throw conflict('This trip changed while that was being worked out. Try again.');
        if (!proposed) { if (changedWay(cur.journey, journey)) cur.checklist = checklistFor(journey.spec.access, cur.checklist); cur.journey = journey; cur.proposal = null; } else cur.proposal = { id: randomUUID(), by: p.id, byName: p.name, summary, journey, approvals: cur.memberIds.length > 1 ? [p.id] : [], needs: cur.memberIds, createdAt: now() };
      });
      return { trip, summary, proposed };
    },
    decide: (uid: string, id: string, proposalId: string, accept: boolean) => update(uid, id, (t) => {
      const q = t.proposal;
      if (!q || q.id !== proposalId) throw conflict('That change is no longer waiting for a decision.');
      if (!accept) { t.proposal = null; return; }
      q.approvals = [...new Set([...q.approvals, uid])];
      if (t.memberIds.every((m) => q.approvals.includes(m))) {
        const done = new Map(allStops(t.journey).map((s) => [s.id, s.status]));
        if (changedWay(t.journey, q.journey)) t.checklist = checklistFor(q.journey.spec.access, t.checklist);
        t.journey = { ...q.journey, days: q.journey.days.map((d) => ({ ...d, stops: d.stops.map((s) => ({ ...s, status: done.get(s.id) ?? s.status })) })) };
        t.proposal = null;
      }
    }),
    confirm: (uid: string, id: string) => update(uid, id, (t) => { ownerOnly(t, uid); if (t.status !== 'draft') throw bad('This trip is already confirmed.'); t.status = 'confirmed'; }),
    start: (uid: string, id: string) => update(uid, id, (t) => { ownerOnly(t, uid); if (t.status === 'active') return; if (t.status !== 'confirmed') throw bad('Confirm the trip before you start riding.'); if (t.proposal) throw bad('Decide on the proposed change before you start.'); t.status = 'active'; t.startedAt = now(); }),
    stopStatus: (uid: string, id: string, stopId: string, status: StopStatus) => update(uid, id, (t) => {
      const s = t.journey.days.flatMap((d) => d.stops).find((x) => x.id === stopId);
      if (!s) throw notFound('Checkpoint');
      s.status = status;
      const q = t.proposal?.journey.days.flatMap((d) => d.stops).find((x) => x.id === stopId);
      if (q) q.status = status;
    }),
    recordKm: (uid: string, id: string, km: number) => update(uid, id, (t) => { if (t.status !== 'active') throw bad('Distance is only recorded on an active trip.'); t.recordedKm = Math.round((t.recordedKm + km) * 100) / 100; }),

    /** Nothing enters travel history unless the rider ticked it here. */
    async complete(uid: string, id: string, input: { destinationVisited: boolean; stopIds: string[]; date?: string; notes?: string }) {
      const t = await update(uid, id, (x) => {
        ownerOnly(x, uid);
        if (x.status !== 'active' && x.status !== 'confirmed') throw bad('Only a confirmed or active trip can be completed.');
        x.status = 'completed'; x.completedAt = now(); x.proposal = null; if (input.notes) x.notes = input.notes;
        for (const s of x.journey.days.flatMap((d) => d.stops)) s.status = input.stopIds.includes(s.id) ? 'completed' : s.status === 'completed' ? 'upcoming' : s.status;
        if (x.group) x.group.members.forEach((m) => (m.sharing = false));
      });
      const base = { via: 'trip' as const, tripId: t.id, tripName: t.name, visitedOn: input.date ?? now().slice(0, 10) }, D = t.journey.spec.destination;
      if (input.destinationVisited) await riders.addVisited(uid, { ...base, placeId: D.id ?? D.name, name: D.name, region: D.region, lat: D.lat, lng: D.lng, kind: 'destination', image: t.image });
      for (const s of allStops(t.journey)) if (s.status === 'completed') await riders.addVisited(uid, { ...base, placeId: s.id, name: s.name, region: D.region, lat: s.lat, lng: s.lng, kind: 'checkpoint', image: s.image });
      for (const m of t.memberIds) await store.del('groupLocations', `${t.id}_${m}`);
      return t;
    },
    async remove(uid: string, id: string) {
      const t = await get(uid, id);
      if (t.ownerId !== uid) { // a member leaving
        await update(uid, id, (x) => { x.memberIds = x.memberIds.filter((m) => m !== uid); if (x.group) x.group.members = x.group.members.filter((m) => m.uid !== uid); x.proposal = null; });
      } else {
        for (const c of ['expenses', 'journalPhotos', 'sentReminders', 'shares'] as const) for (const d of await store.list<{ id: string }>(c, { field: 'tripId', value: id })) await store.del(c, d.id);
        if (t.group) await store.del('invites', t.group.inviteCode);
        await store.del('trips', id);
      }
      await store.del('groupLocations', `${id}_${uid}`);
    },

    // ---------- View-only link ----------
    /** Turning it off deletes the code, so an old link never works again. Turning it on later makes a new one. */
    async share(uid: string, id: string, on: boolean): Promise<Trip> {
      const t = await get(uid, id); ownerOnly(t, uid);
      if (on === !!t.shareCode) return t;
      const code = on ? randomBytes(12).toString('base64url') : null;
      if (!on) await store.del('shares', t.shareCode!);
      else await store.put('shares', { id: code!, tripId: id });
      return touch(uid, id, (x) => { x.shareCode = code; });
    },
    async shared(code: string): Promise<SharedTrip> {
      const i: any = /^[\w-]{16}$/.test(code) ? await store.get('shares', code) : undefined, t = i && (await store.get<Trip>('trips', i.tripId));
      if (!t || t.shareCode !== code) throw notFound('Shared trip');
      return sharedView(t, (await store.get<Profile>('profiles', t.ownerId))?.name ?? '');
    },

    // ---------- Groups ----------
    async makeGroup(p: Profile, id: string) {
      const inviteCode = randomBytes(9).toString('base64url');
      const t = await update(p.id, id, (x) => { ownerOnly(x, p.id); if (!x.group) x.group = { inviteCode, members: [member(p, 'owner')] }; });
      await store.put('invites', { id: t.group!.inviteCode, tripId: id });
      return t;
    },
    async preview(code: string) {
      const i: any = await store.get('invites', code), t = i && (await store.get<Trip>('trips', i.tripId));
      if (!t?.group || t.status === 'completed') throw notFound('Invitation');
      return { tripId: t.id, name: t.name, owner: t.group.members[0]?.name ?? 'A rider', days: t.journey.days.length, riders: t.group.members.length, image: t.image, startDate: t.journey.spec.startDate };
    },
    async join(p: Profile, code: string) {
      const i: any = await store.get('invites', code);
      if (!i) throw notFound('Invitation');
      return store.update<Trip>('trips', i.tripId, (t) => {
        if (!t?.group || t.status === 'completed') throw notFound('Invitation');
        if (t.memberIds.includes(p.id)) return t;
        if (t.memberIds.length >= 20) throw bad('This group is full.');
        t.memberIds.push(p.id); t.group.members.push(member(p, 'rider'));
        if (t.proposal) t.proposal.needs = t.memberIds;
        return { ...t, updatedAt: now(), revision: t.revision + 1 };
      });
    },
    setMember: (uid: string, id: string, patch: Partial<Pick<Member, 'budget' | 'tags' | 'sharing'>>) => update(uid, id, (t) => { const m = t.group?.members.find((x) => x.uid === uid); if (!m) throw notFound('Group'); Object.assign(m, patch); }),
    startPoll: (uid: string, id: string, options: { id: string; name: string }[]) => update(uid, id, (t) => { ownerOnly(t, uid); if (!t.group) throw bad('Turn this into a group trip first.'); t.group.poll = { id: randomUUID(), options, votes: {}, open: true }; }),
    vote: (uid: string, id: string, optionId: string) => update(uid, id, (t) => { const q = t.group?.poll; if (!q?.open || !q.options.some((o) => o.id === optionId)) throw bad('That vote is closed.'); q.votes[uid] = optionId; }),
    closePoll: (uid: string, id: string) => update(uid, id, (t) => { ownerOnly(t, uid); if (t.group?.poll) t.group.poll.open = false; }),

    // ---------- Expenses ----------
    async expenses(uid: string, id: string) { await get(uid, id); return (await store.list<Expense>('expenses', { field: 'tripId', value: id })).filter((e) => e.shared || e.paidBy === uid).sort((a, b) => b.createdAt.localeCompare(a.createdAt)); },
    async addExpense(p: Profile, id: string, e: Omit<Expense, 'id' | 'tripId' | 'paidBy' | 'paidByName' | 'createdAt'>) {
      const t = await get(p.id, id), shared = e.shared && t.memberIds.length > 1, among = shared && e.among ? [...new Set(e.among)] : undefined;
      if (among && (!among.length || among.some((m) => !t.memberIds.includes(m)))) throw bad('Choose riders from this trip to share the expense.');
      return store.put('expenses', { ...e, shared, among: among && among.length < t.memberIds.length ? among : undefined, id: randomUUID(), ownerId: p.id, tripId: id, paidBy: p.id, paidByName: p.name, createdAt: now() });
    },
    async removeExpense(uid: string, id: string) { const e = await store.get<Expense>('expenses', id); if (e?.paidBy !== uid) throw notFound('Expense'); await store.del('expenses', id); },
  };
}
const member = (p: Profile, role: Member['role']): Member => ({ uid: p.id, name: p.name, role, motorcycle: p.motorcycle ? `${p.motorcycle.brand} ${p.motorcycle.model}` : undefined, experience: p.experience, tags: p.tags, sharing: false });
export type Trips = ReturnType<typeof createTrips>;

/** Splits each shared expense among the riders it was for (everyone unless chosen). Positive means the group owes this rider. */
export function balances(expenses: Pick<Expense, 'amount' | 'shared' | 'paidBy' | 'among'>[], memberIds: string[]): Record<string, number> {
  const net = Object.fromEntries(memberIds.map((m) => [m, 0]));
  for (const e of expenses.filter((x) => x.shared)) {
    const chosen = e.among?.filter((m) => m in net), who = chosen?.length ? chosen : memberIds;
    if (e.paidBy in net) net[e.paidBy]! += e.amount;
    for (const m of who) net[m]! -= e.amount / who.length;
  }
  return Object.fromEntries(Object.entries(net).map(([m, v]) => [m, Math.round(v * 100) / 100]));
}
