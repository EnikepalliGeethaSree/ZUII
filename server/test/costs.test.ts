import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allStops, applyCostPatch, daySchedule, estimateCost, validateJourney, type ChatMessage, type CostContext, type CostInputs, type Journey, type JourneySpec } from '@zuii/shared';
import { readFee, sameName } from '../src/providers/placeinfo';
import { asPlace, destinationById } from '../src/services/catalogue';
import { createPlanner } from '../src/services/planner';
import { balances } from '../src/services/trips';
import { BLR, fakeProviders, KODAI, startServer } from './helpers';

const planner = createPlanner(fakeProviders()), rider = { experience: 'regular' as const };
const spec = (o: Partial<JourneySpec> = {}): JourneySpec => ({ origin: BLR, destination: asPlace(destinationById('kodaikanal')!), days: 3, type: 'round', routePref: 'balanced', avoidHighways: false, departMin: 390, tags: [], excluded: [], ...o });
const me = { id: 'a', name: 'Asha', mileageKmpl: 40 };
const cost = (journey: Journey, inputs: CostInputs = {}, o: Partial<CostContext> = {}) => estimateCost({ journey, inputs, members: [me], ...o });
const line = (e: ReturnType<typeof cost>, k: string) => e.lines.find((l) => l.key === k)!;

describe('itinerary', () => {
  it.each([['one day', 1, 'round'], ['two days', 2, 'round'], ['three days', 3, 'round'], ['six days', 6, 'round'], ['one way', 1, 'oneway'], ['one way, three days', 3, 'oneway'], ['loop', 3, 'loop']] as const)('%s: the clock runs forward and ends when the day says it does', async (_n, days, type) => {
    const j = await planner.plan(spec({ days, type }), rider);
    expect(validateJourney(j)).toEqual([]);
    for (const d of j.days) {
      const rows = daySchedule(d); let last = d.departMin;
      for (const r of rows) { expect(r.arriveMin).toBeGreaterThanOrEqual(last); expect(r.leaveMin).toBeGreaterThanOrEqual(r.arriveMin); last = r.leaveMin; }
      if (rows.length) { expect(rows.at(-1)!.leaveMin).toBe(d.arriveMin); expect(rows.flatMap((r) => r.breaks).reduce((n, b) => n + b.min, 0)).toBe(d.breakMin); expect(rows.filter((r) => r.stop)).toHaveLength(d.stops.length); }
    }
    expect(j.days.at(-1)!.end.name).toBe(type === 'oneway' ? 'Kodaikanal' : 'Bengaluru');
  });
  it('changes one departure and one visit, and keeps both through later edits', async () => {
    const j = await planner.plan(spec(), rider), s = allStops(j)[0]!;
    const a = (await planner.edit(j, [{ op: 'setDeparture', departMin: 300, day: 1 }, { op: 'setVisit', stopId: s.id, minutes: 135 }], rider)).journey;
    expect(a.days.map((d) => d.departMin)).toEqual([390, 300, 390]); expect(allStops(a).find((x) => x.id === s.id)!.visitMin).toBe(135);
    expect(a.days[s.day]!.sightMin - j.days[s.day]!.sightMin).toBe(135 - s.visitMin);
    const b = (await planner.edit(a, [{ op: 'setDeparture', departMin: 420 }], rider)).journey;
    expect(b.days.map((d) => d.departMin)).toEqual([420, 300, 420]); expect(allStops(b).find((x) => x.id === s.id)!.visitMin).toBe(135);
  });
  it('moves the overnight stay, still reaches the destination, and refuses places too far away', async () => {
    const j = await planner.plan(spec(), rider), D = j.spec.destination, hotel = { name: 'Lake Lodge', lat: D.lat + 0.12, lng: D.lng };
    const { journey: k } = await planner.edit(j, [{ op: 'setOvernight', day: 0, place: hotel, allNights: true }], rider);
    expect(validateJourney(k)).toEqual([]); expect(k.days[0]!.end.name).toBe('Lake Lodge'); expect(k.days[2]!.start.name).toBe('Lake Lodge'); expect(k.days[0]!.legs.some((l) => l.to === D.name)).toBe(true);
    const again = (await planner.edit(k, [{ op: 'setDeparture', departMin: 400 }], rider)).journey; expect(again.days[0]!.legs.some((l) => l.to === D.name)).toBe(true);
    const one = (await planner.edit(j, [{ op: 'setOvernight', day: 1, place: hotel }], rider)).journey; expect(validateJourney(one)).toEqual([]); expect(one.days.map((d) => d.end.name)).toEqual([D.name, 'Lake Lodge', 'Bengaluru']);
    const back = (await planner.edit(k, [{ op: 'setOvernight', day: 0, place: D, allNights: true }], rider)).journey; expect(validateJourney(back)).toEqual([]); expect(back.totals.distanceKm).toBeCloseTo(j.totals.distanceKm, 0);
    await expect(planner.edit(j, [{ op: 'setOvernight', day: 0, place: { name: 'Far', lat: D.lat + 2, lng: D.lng } }], rider)).rejects.toThrow(/within 60 km/);
    await expect(planner.edit(j, [{ op: 'setOvernight', day: 2, place: hotel }], rider)).rejects.toThrow(/no overnight/);
  });
  it('regenerates one day with new verified places and leaves the others alone', async () => {
    const j = await planner.plan(spec({ days: 3 }), rider), pool = await planner.attractionsFor(j.spec.destination), spare = pool.filter((p) => !allStops(j).some((s) => s.id === p.id));
    const base = spare.length ? j : (await planner.edit(j, [], rider).catch(() => ({ journey: j }))).journey, day = 1, before = base.days[day]!.stops.map((s) => s.id);
    if (!spare.length) { await expect(planner.edit(base, [{ op: 'regenerateDay', day }], rider)).rejects.toThrow(/already in this trip/); return; }
    const k = (await planner.edit(base, [{ op: 'regenerateDay', day }], rider)).journey, after = k.days[day]!.stops.map((s) => s.id);
    expect(after.some((x) => !before.includes(x))).toBe(true); expect(after.every((x) => pool.some((p) => p.id === x))).toBe(true); expect(validateJourney(k)).toEqual([]);
    expect(k.days[0]!.stops).toEqual(base.days[0]!.stops); expect(k.days[2]!.stops).toEqual(base.days[2]!.stops);
  });
  it('says so when a day has no alternatives', async () => {
    const j = await planner.plan(spec(), rider), pool = await planner.attractionsFor(j.spec.destination), used = new Set(allStops(j).map((s) => s.id));
    const full = { ...j, spec: { ...j.spec, excluded: pool.filter((p) => !used.has(p.id)).map((p) => p.id) } };
    await expect(planner.edit(full, [{ op: 'regenerateDay', day: 1 }], rider)).rejects.toThrow(/already in this trip/);
  });
});

describe('cost estimate', () => {
  let j: Journey, day1: Journey, oneway: Journey;
  beforeAll(async () => { j = await planner.plan(spec(), rider); day1 = await planner.plan(spec({ days: 1 }), rider); oneway = await planner.plan(spec({ type: 'oneway', days: 2 }), rider); });

  it('fuel is distance ÷ mileage × price', () => {
    const e = cost(j, { fuelPrice: 110 });
    expect(e.litres).toBeCloseTo(j.totals.distanceKm / 40); expect(line(e, 'fuel')).toMatchObject({ total: Math.round((j.totals.distanceKm / 40) * 110), basis: 'yours' });
    expect(line(cost(j), 'fuel').basis).toBe('estimate'); expect(line(cost(j, {}, { fuelPrice: 102 }), 'fuel').basis).toBe('yours');
    expect(cost(j, { riders: { a: { mileageKmpl: 20 } } }).litres).toBeCloseTo(j.totals.distanceKm / 20);
  });
  it('asks for what it does not know instead of inventing it', () => {
    const e = cost(j, {}, { members: [{ id: 'a', name: 'Asha' }] });
    expect(line(e, 'fuel')).toMatchObject({ total: 0, basis: 'missing' }); expect(e.missing.join()).toMatch(/mileage.*entry fees.*tolls.*parking/);
    for (const k of ['tolls', 'parking', 'entry', 'maintenance']) expect(line(e, k)).toMatchObject({ total: 0, basis: 'missing' });
    expect(line(cost(j, { fuelType: 'electric', riders: { a: { mileageKmpl: 35 } } }), 'fuel').basis).toBe('missing');
  });
  it('counts nights, rooms and days for each kind of trip', () => {
    expect(cost(day1)).toMatchObject({ nights: 0, days: 1 }); expect(line(cost(day1), 'stay').total).toBe(0);
    expect(cost(j)).toMatchObject({ nights: 2, rooms: 1, days: 3 }); expect(cost(oneway).nights).toBe(1);
    const e = cost(j, { people: 5, roomPrice: 1500, perRoom: 2 }); expect(e.rooms).toBe(3); expect(line(e, 'stay')).toMatchObject({ total: 9000, basis: 'yours' });
    expect(line(cost(j, { stayLevel: 'budget' }), 'stay').total).toBeLessThan(line(cost(j, { stayLevel: 'premium' }), 'stay').total); expect(line(cost(j), 'stay').basis).toBe('estimate');
  });
  it('adds up: lines, contingency, and riders', () => {
    const s = allStops(j)[0]!, e = cost(j, { people: 3, extras: { tolls: { amount: 300, per: 'group' }, misc: { amount: 100, per: 'rider' } }, entry: { [s.id]: 50 }, contingencyPct: 10 });
    expect(line(e, 'tolls').total).toBe(300); expect(line(e, 'misc').total).toBe(300); expect(line(e, 'entry').total).toBe(150);
    expect(e.subtotal).toBe(e.lines.reduce((n, l) => n + l.total, 0)); expect(e.total).toBe(e.subtotal + Math.round(e.subtotal * 0.1));
    expect(Math.abs(e.riders.reduce((n, r) => n + r.total, 0) - e.total)).toBeLessThanOrEqual(3);
  });
  it('does not split everything equally in a group', () => {
    const e = cost(j, { people: 3, fuelPrice: 100, roomPrice: 2000, riders: { a: { ownRoom: true, personal: 700 }, 'guest-1': { pillion: true } } }), [a, g1, g2] = e.riders;
    expect(g1!.parts.fuel).toBe(0); expect(a!.parts.fuel).toBeGreaterThan(0); expect(a!.parts.stay).toBe(4000); expect(g1!.parts.stay).toBe(2000); expect(a!.parts.personal).toBe(700); expect(g2!.parts.personal).toBe(0);
    expect(line(e, 'stay').total).toBe(8000); expect(e.riders.reduce((n, r) => n + r.parts.stay, 0)).toBeCloseTo(8000);
    const two = cost(j, {}, { members: [me, { id: 'b', name: 'Bala', mileageKmpl: 20 }] }); expect(two.riders[1]!.parts.fuel).toBeCloseTo(two.riders[0]!.parts.fuel * 2);
    const sh = cost(j, { fuelSplit: 'shared' }, { members: [me, { id: 'b', name: 'Bala', mileageKmpl: 20 }] }); expect(sh.riders[1]!.parts.fuel).toBeCloseTo(sh.riders[0]!.parts.fuel); expect(line(sh, 'fuel').total).toBe(line(two, 'fuel').total);
  });
  it('uses listed fees with their source and date, and lets the rider override them', () => {
    const s = allStops(j)[0]!, placeInfo = { [s.id]: { source: 'OpenStreetMap', checkedAt: '2026-12-01T00:00:00Z', fee: { amount: 30, text: '30 INR' } } };
    expect(cost(j, {}, { placeInfo }).entries.find((x) => x.stopId === s.id)).toMatchObject({ amount: 30, basis: 'published', source: 'OpenStreetMap', date: '2026-12-01' });
    expect(cost(j, { entry: { [s.id]: 40 } }, { placeInfo }).entries.find((x) => x.stopId === s.id)).toMatchObject({ amount: 40, basis: 'yours' });
  });
  it('warns over budget and offers changes that really save what they say', () => {
    const e = cost(j, { budget: { total: 5000, food: 500 }, people: 2 });
    expect(e.budget.find((b) => b.kind === 'total')!.over).toBe(e.total - 5000); expect(e.budget.find((b) => b.kind === 'food')!.over).toBeGreaterThan(0);
    const s = e.suggestions.filter((x) => x.costs); expect(s.length).toBeGreaterThan(1);
    for (const x of s) expect(e.total - cost(j, { budget: { total: 5000 }, people: 2, ...x.costs }).total).toBe(x.saves);
    expect(cost(j, { budget: { total: 1e6 } }).suggestions).toEqual([]);
  });
  it('remembers when a price was entered and forgets it when cleared', () => {
    const a = applyCostPatch(undefined, { fuelPrice: 104, extras: { tolls: { amount: 50, per: 'group' } } }, '2026-12-01'), b = applyCostPatch(a, { fuelPrice: 104, roomPrice: 900 }, '2026-12-05');
    expect(b.setOn).toMatchObject({ fuelPrice: '2026-12-01', 'extras.tolls': '2026-12-01', roomPrice: '2026-12-05' });
    const c = applyCostPatch(b, { fuelPrice: null, extras: { tolls: null } }, '2026-12-06'); expect(c.fuelPrice).toBeUndefined(); expect(c.setOn).toEqual({ roomPrice: '2026-12-05' });
  });
});

describe('listed place details', () => {
  it('never guesses a price from an unclear listing', () => {
    expect(readFee({ charge: '30 INR' })).toEqual({ text: '30 INR', amount: 30 }); expect(readFee({ fee: 'no' })!.amount).toBe(0);
    expect(readFee({ charge: '30 INR adult, 10 INR child' })!.amount).toBeUndefined(); expect(readFee({ charge: '5 USD' })!.amount).toBeUndefined(); expect(readFee({ fee: 'yes' })!.amount).toBeUndefined(); expect(readFee({})).toBeUndefined();
  });
  it('matches only the same place', () => { expect(sameName('Abbey Falls', 'Abbey Waterfalls')).toBe(true); expect(sameName('Talakaveri', 'Tala Kaveri')).toBe(true); expect(sameName('Abbey Falls', 'Iruppu Falls')).toBe(false); expect(sameName('View Point', 'Sunset View Point')).toBe(false); });
});

it('splits an expense only among the riders it was for', () => {
  expect(balances([{ amount: 900, shared: true, paidBy: 'a' }, { amount: 100, shared: true, paidBy: 'b', among: ['b', 'c'] }, { amount: 70, shared: false, paidBy: 'c' }], ['a', 'b', 'c'])).toEqual({ a: 600, b: -250, c: -350 });
});

describe('over the API', () => {
  let s: Awaited<ReturnType<typeof startServer>>;
  beforeAll(async () => { s = await startServer({ providers: { info: async (stops) => Object.fromEntries(stops.map((x) => [x.id, { source: 'OpenStreetMap', checkedAt: new Date().toISOString(), hours: '09:00-17:00', fee: { amount: 20, text: '20 INR' } }])) } }); });
  afterAll(() => s.close());
  const bike = { motorcycle: { brand: 'RE', model: 'Himalayan', mileageKmpl: 30, category: 'adventure' } };
  const trip = async (r: any, o = {}) => (await r.post('/trips', { origin: BLR, destination: KODAI, days: 3, ...o })).body;

  it('recalculates when the days, stops, motorcycle or prices change', async () => {
    const r = await s.rider('recalc'); await r.patch('/me', bike); const t = await trip(r), u = `/trips/${t.id}`, get = async () => (await r.get(`${u}/cost`)).body.estimate;
    const a = await get(); expect(a.total).toBeGreaterThan(0);
    await r.post(`${u}/edit`, { edits: [{ op: 'setDays', days: 4 }] }); const b = await get(); expect(b.days).toBe(4); expect(b.nights).toBe(3); expect(b.total).toBeGreaterThan(a.total);
    await r.patch('/me', { motorcycle: { ...bike.motorcycle, mileageKmpl: 15 } }); const c = await get(); expect(c.litres).toBeCloseTo(b.litres * 2, 0);
    expect((await r.patch(`${u}/cost`, { fuelPrice: 120, budget: { total: 1000 } })).body.estimate.budget[0].over).toBeGreaterThan(0);
    const info = (await r.post(`${u}/place-info`)).body; expect(Object.keys(info.placeInfo).length).toBeGreaterThan(0); expect((await get()).lines.find((l: any) => l.key === 'entry')).toMatchObject({ basis: 'published' });
  });
  it('keeps private trips private, and each rider in charge of their own costs', async () => {
    const a = await s.rider('cost1'), b = await s.rider('cost2'), x = await s.rider('cost3'), t = await trip(a), u = `/trips/${t.id}`;
    expect((await x.get(`${u}/cost`)).status).toBe(404); expect((await x.patch(`${u}/cost`, { people: 2 })).status).toBe(404); expect((await x.post(`${u}/place-info`)).status).toBe(404);
    await b.post(`/invites/${(await a.post(`${u}/group`)).body.group.inviteCode}`); const [A, B] = (await a.get(u)).body.trip.memberIds;
    expect((await b.patch(`${u}/cost`, { riders: { [A]: { personal: 5 } } })).status).toBe(403); expect((await b.patch(`${u}/cost`, { riders: { [B]: { personal: 500 } } })).body.estimate.riders[1].parts.personal).toBe(500);
    expect((await a.patch(`${u}/cost`, { people: 1 })).status).toBe(400); expect((await a.patch(`${u}/cost`, { entry: { nope: 5 } })).status).toBe(400); expect((await a.patch(`${u}/cost`, { fuelPrice: -4 })).status).toBe(400);
    expect((await a.post(`${u}/expenses`, { category: 'food', amount: 100, date: '2026-12-28', shared: true, among: ['stranger'] })).status).toBe(400);
  });
  it('a saved, confirmed trip keeps its plan and costs, and the paid package includes them', async () => {
    const r = await s.rider('pack'), t = await trip(r), u = `/trips/${t.id}`; await r.patch(`${u}/cost`, { roomPrice: 1234 }); await r.post(`${u}/confirm`);
    const saved = (await r.get(u)).body; expect(saved.trip).toMatchObject({ status: 'confirmed', costs: { roomPrice: 1234 } }); expect(saved.trip.journey.days).toEqual(t.journey.days);
    expect((await r.get(`${u}/download/package`)).status).toBe(402);
    const o = (await r.post(`${u}/order`)).body.orderId; s.rz.pay('pay_p', o); await r.post('/payments/verify', { orderId: o, paymentId: 'pay_p', signature: s.rz.sign(o, 'pay_p') });
    for (let i = 0; i < 2; i++) { const p = (await r.get(`${u}/download/package`)).body; expect(p.cost.roomPrice).toBe(1234); expect(p.trip.checklist.length).toBeGreaterThan(5); }
    expect((await r.get(`${u}/download/pdf`)).body.subarray(0, 5).toString()).toBe('%PDF-');
  });
  it('handles timing, moves and money in conversation', async () => {
    const r = await s.rider('words'); await r.patch('/me', bike); let id: string | undefined; const say = async (text: string): Promise<ChatMessage> => { const x = await r.post('/chat', { text, conversationId: id }); expect(x.status).toBe(200); id = x.body.id; return x.body.messages.at(-1); };
    expect((await say('How much will it cost?')).trip).toBeUndefined();
    const p = await say('Plan a 3 day trip to Kodaikanal from Bengaluru with a budget of 4000'); expect(p.text).toMatch(/over your trip budget of ₹4,000/);
    const u = `/trips/${p.trip!.id}`, j = async (): Promise<Journey> => (await r.get(u)).body.trip.journey;
    await say('Leave at 5 am on day 2'); expect((await j()).days.map((d) => d.departMin)).toEqual([390, 300, 390]);
    const s0 = allStops(await j())[0]!; await say(`Spend 2 hours at ${s0.name}`); expect(allStops(await j()).find((x) => x.id === s0.id)!.visitMin).toBe(120);
    await say(`Move ${s0.name} to day 3`); expect((await j()).days[2]!.stops.some((x) => x.id === s0.id)).toBe(true);
    expect((await say('What will this trip cost?')).text).toMatch(/Estimated cost is ₹/); expect((await say('My budget is 90k')).text).toMatch(/within your budget/);
    expect((await r.get(`${u}/cost`)).body.costs.budget).toEqual({ total: 90000 });
    expect((await say('How much does the download cost?')).text).toMatch(/₹9/);
  });
});
