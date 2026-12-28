import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allStops, compareTravel, estimateCost, haversineKm, validateJourney, type ChatMessage, type Journey, type JourneySpec, type TravelFacts } from '@zuii/shared';
import { asPlace, destinationById } from '../src/services/catalogue';
import { createPlanner } from '../src/services/planner';
import { BLR, fakeProviders, KODAI, startServer } from './helpers';

const facts = (o: Partial<TravelFacts> = {}): TravelFacts => ({ road: { km: 250, rideMin: 300 }, comfortableMin: 420, highMountain: false, mileageKmpl: 30, fuelPrice: 105, fuelAssumed: true, hasMotorcycle: true, ...o });
describe('ride, train or bus', () => {
  it('suggests riding when it is comfortable, and not when it is too far', () => {
    expect(compareTravel(facts(), 3)).toMatchObject({ pick: 'ride', headline: 'Ride it' });
    const far = compareTravel(facts({ road: { km: 3000, rideMin: 4000 } }), 5); expect(far.pick).not.toBe('ride'); expect(far.rental).toBe(true); expect(far.options[0]!.verdict).toBe('no'); expect(far.reason).toMatch(/days on the road/);
    expect(compareTravel(facts(), 1).pick).not.toBe('ride');
  });
  it('avoids a rental for new riders in high mountains and in bad weather', () => {
    expect(compareTravel(facts({ road: { km: 3000, rideMin: 4000 }, highMountain: true, experience: 'new' }), 5).rental).toBe(false);
    const wet = compareTravel(facts({ weather: ['Heavy rain forecast.'] }), 3); expect(wet.pick).not.toBe('ride'); expect(wet.rental).toBe(false);
  });
  it('never invents a fare', () => {
    const c = compareTravel(facts(), 3); expect(c.options[0]!.costEach).toBe(1750); expect(c.options[1]!.costEach).toBeUndefined(); expect(c.options[2]!.costEach).toBeUndefined();
    expect(compareTravel(facts(), 3, { train: 400, rentalPerDay: 800 }).options[1]!.costEach).toBe(3200); expect(compareTravel(facts({ mileageKmpl: undefined }), 3).options[0]!.costEach).toBeUndefined();
  });
});

describe('train and bus trips', () => {
  const planner = createPlanner(fakeProviders()), rider = { experience: 'regular' as const, motorcycle: { brand: 'a', model: 'b', category: 'touring' as const, mileageKmpl: 40 } };
  const spec = (o: Partial<JourneySpec> = {}): JourneySpec => ({ origin: BLR, destination: asPlace(destinationById('kodaikanal')!), days: 3, type: 'round', routePref: 'balanced', avoidHighways: false, departMin: 390, tags: [], excluded: [], access: { by: 'train', rental: true, arriveMin: 600, leaveMin: 1020 }, ...o });
  it.each([1, 2, 3, 5])('%i days stay at the destination and fit the ticket times', async (days) => {
    const j = await planner.plan(spec({ days }), rider), D = j.spec.destination;
    expect(validateJourney(j)).toEqual([]); expect(j.days).toHaveLength(days); for (const d of j.days) { expect(haversineKm(d.start, D)).toBeLessThan(0.05); expect(haversineKm(d.end, D)).toBeLessThan(0.05); }
    expect(j.days[0]!.departMin).toBe(630); expect(j.days.at(-1)!.arriveMin).toBeLessThanOrEqual(960); expect(allStops(j).length).toBeGreaterThan(0); expect(j.fuel).toBeUndefined();
  });
  it('switches between riding and train, and warns when an edit would miss the train', async () => {
    const j = await planner.plan(spec({ access: undefined }), rider), t = (await planner.edit(j, [{ op: 'setAccess', access: { by: 'bus', rental: false, arriveMin: 480, leaveMin: 900 } }], rider)).journey;
    expect(t.totals.distanceKm).toBeLessThan(j.totals.distanceKm); expect(validateJourney(t)).toEqual([]);
    const s = t.days[2]!.stops[0] ?? allStops(t)[0]!, late = (await planner.edit(t, [{ op: 'moveStop', stopId: s.id, day: 2, position: 0 }, { op: 'setVisit', stopId: s.id, minutes: 600 }], rider)).journey;
    expect(late.feasibility).toMatchObject({ rating: 'not-recommended' }); expect(late.feasibility.reasons.join()).toMatch(/too late for your bus/);
    const back = (await planner.edit(t, [{ op: 'setAccess', access: null }], rider)).journey; expect(back.days[0]!.start.name).toBe('Bengaluru'); expect(back.spec.access).toBeUndefined();
    await expect(planner.edit(t, [{ op: 'setType', type: 'loop' }], rider)).rejects.toThrow(/rides from home/);
  });
  it('costs tickets and rental, and does not use the mileage of the bike left at home', async () => {
    const members = [{ id: 'a', name: 'A', mileageKmpl: 40 }], j = await planner.plan(spec(), rider), keys = (x: Journey) => estimateCost({ journey: x, members }).lines.map((l) => l.key);
    const e = estimateCost({ journey: j, members }); expect(e.lines.find((l) => l.key === 'fuel')!.basis).toBe('missing'); expect(e.missing.join()).toMatch(/tickets.*rental/); expect(keys(j)).toContain('rental');
    const p = estimateCost({ journey: j, members, inputs: { people: 2, extras: { tickets: { amount: 800, per: 'rider' }, rental: { amount: 2400, per: 'group' } }, riders: { a: { mileageKmpl: 35 } } } });
    expect(p.lines.find((l) => l.key === 'tickets')!.total).toBe(1600); expect(p.lines.find((l) => l.key === 'rental')!.total).toBe(2400); expect(p.lines.find((l) => l.key === 'fuel')!.total).toBeGreaterThan(0);
    const walk = keys(await planner.plan(spec({ access: { by: 'bus', rental: false } }), rider)); expect(walk).toContain('local'); for (const k of ['fuel', 'rental', 'tolls', 'maintenance']) expect(walk).not.toContain(k);
  });
});

describe('over the API', () => {
  let s: Awaited<ReturnType<typeof startServer>>; beforeAll(async () => { s = await startServer(); }); afterAll(() => s.close());
  it('plans a train trip with fares and the right checklist, which follows a change of plan', async () => {
    const r = await s.rider('rail'), t = (await r.post('/trips', { origin: BLR, destination: KODAI, days: 3, access: { by: 'train', rental: true, arriveMin: 540 }, fare: 350, rentalPerDay: 700 })).body, u = `/trips/${t.id}`, labels = (x: any) => x.checklist.map((c: any) => c.label);
    expect(labels(t)).toContain('Train tickets, both ways'); expect(labels(t)).not.toContain('Chain clean and lubed');
    expect((await r.get(`${u}/cost`)).body.estimate.lines.slice(0, 2).map((l: any) => l.total)).toEqual([700, 2100]);
    await r.patch(u, { checklist: [...t.checklist.map((c: any) => (c.label === 'Helmet' ? { ...c, done: true } : c)), { id: 'mine', label: 'Camera', group: 'Essentials', done: false }] });
    const back = (await r.post(`${u}/edit`, { edits: [{ op: 'setAccess', access: null }] })).body.trip; expect(labels(back)).toEqual(expect.arrayContaining(['Chain clean and lubed', 'Camera'])); expect(labels(back)).not.toContain('Train tickets, both ways'); expect(back.checklist.find((c: any) => c.label === 'Helmet').done).toBe(true);
    const f = (await r.post('/travel', { origin: BLR, destination: KODAI })).body; expect(f.road.km).toBeGreaterThan(100);
  });
  it('compares and switches in conversation', async () => {
    const r = await s.rider('chatrail'); let id: string | undefined; const say = async (text: string): Promise<ChatMessage> => { const x = await r.post('/chat', { text, conversationId: id }); expect(x.status).toBe(200); id = x.body.id; return x.body.messages.at(-1); };
    await say('Plan a 3 day trip to Kodaikanal from Bengaluru'); const c = await say('Should I ride or take a train?'); expect(c.text).toMatch(/no train or bus times/); expect(c.chips).toContain('Take the train instead');
    const t = await say('Take the train instead'); expect(t.trip!.by).toBe('train'); expect((await say('Ride there instead')).trip!.by).toBeUndefined();
    id = undefined; expect((await say('Plan a 2 day trip to Ooty from Bengaluru by bus')).text).toMatch(/not checked that a bus runs/);
  });
});
