import { describe, expect, it } from 'vitest';
import { allStops, decodePolyline, encodePolyline, haversineKm, journeyPath, nightHalts, projectOnPath, sunTimes, validateJourney, type JourneySpec } from '@zuii/shared';
import { asPlace, catalogue, destinationById } from '../src/services/catalogue';
import { allocateDays, bestOrder, chooseRoute, createPlanner, overlap } from '../src/services/planner';
import { comfortableRide, fuelPlan } from '../src/services/feasibility';
import { BLR, fakeProviders, road } from './helpers';

const planner = createPlanner(fakeProviders()), rider = { experience: 'regular' as const };
const spec = (o: Partial<JourneySpec> = {}): JourneySpec => ({ origin: BLR, destination: asPlace(destinationById('kodaikanal')!), days: 3, type: 'round', routePref: 'balanced', avoidHighways: false, departMin: 390, tags: [], excluded: [], ...o });

describe('catalogue', () => {
  it('only holds places with coordinates, a source and a plausible position', () => {
    expect(catalogue.length).toBeGreaterThan(60);
    for (const d of catalogue) { expect(d.lat).toBeGreaterThan(6); expect(d.lat).toBeLessThan(37); for (const a of d.attractions) { expect(haversineKm(d, a)).toBeLessThan(75); expect(a.source).toMatch(/^https:/); } }
    expect(new Set(catalogue.map((d) => d.id)).size).toBe(catalogue.length);
  });
});

describe('planning', () => {
  it.each([1, 2, 3, 4, 6])('round trip of %i days returns to its origin with unbroken days', async (days) => {
    const j = await planner.plan(spec({ days }), rider);
    expect(validateJourney(j)).toEqual([]);
    expect(j.days).toHaveLength(days);
    expect(j.days.at(-1)!.end.name).toBe('Bengaluru');
    j.days.slice(1).forEach((d, i) => expect(haversineKm(d.start, j.days[i]!.end)).toBeLessThan(0.05));
  });
  it('one-way journeys finish at the destination', async () => { for (const days of [1, 2, 4]) expect((await planner.plan(spec({ type: 'oneway', days }), rider)).days.at(-1)!.end.name).toBe('Kodaikanal'); });
  it('loops come home by a different road when one exists', async () => {
    const j = await planner.plan(spec({ type: 'loop', days: 2 }), rider);
    const long = j.days.flatMap((d) => d.legs).filter((l) => l.distanceKm > 100);
    expect(long).toHaveLength(2);
    expect(overlap(decodePolyline(long[1]!.geometry), decodePolyline(long[0]!.geometry))).toBeLessThan(0.3);
    expect(validateJourney(j)).toEqual([]);
  });
  it('never repeats a checkpoint and only uses sightseeing places', async () => {
    for (const d of catalogue.slice(0, 25)) { const s = allStops(await planner.plan(spec({ destination: asPlace(d), days: 4, origin: { name: 'Start', lat: d.lat + 1, lng: d.lng + 1 } }), rider)); expect(new Set(s.map((x) => x.id)).size).toBe(s.length); }
  });
  it('separates riding, sightseeing and breaks, and totals add up', async () => { const j = await planner.plan(spec(), rider), t = j.totals; expect(t.totalMin).toBe(t.rideMin + t.sightMin + t.breakMin); });
  it('calls out an overlong ride without changing what was asked', async () => {
    const j = await planner.plan(spec({ destination: asPlace(destinationById('leh')!), days: 2 }), rider);
    expect(j.spec.days).toBe(2); expect(j.spec.destination.name).toBe('Leh'); expect(j.feasibility.rating).toBe('not-recommended');
    expect(j.feasibility.suggestions.length).toBeGreaterThan(0);
  });
  it('uses rider experience', async () => { const s = spec({ days: 2 }); expect((await planner.plan(s, { experience: 'new' })).feasibility.rating).not.toBe('comfortable'); });
  it('respects excluded places', async () => { const a = allStops(await planner.plan(spec(), rider))[0]!; expect(allStops(await planner.plan(spec({ excluded: [a.id] }), rider)).some((s) => s.id === a.id)).toBe(false); });
  it('allocates days', () => { expect(allocateDays(3, 300, 'round', 420)).toMatchObject({ out: 1, stay: 1, back: 1 }); expect(allocateDays(5, 800, 'round', 420)).toMatchObject({ out: 2, stay: 1, back: 2 }); expect(allocateDays(2, 300, 'oneway', 420)).toMatchObject({ out: 1, stay: 1, back: 0 }); });
});

describe('editing', () => {
  it('removes, re-adds and moves a checkpoint, leaving the original untouched', async () => {
    const j = await planner.plan(spec({ days: 4 }), rider), s = allStops(j)[0]!, copy = structuredClone(j);
    const a = await planner.edit(j, [{ op: 'removeStop', stopId: s.id }], rider);
    expect(allStops(a.journey).some((x) => x.id === s.id)).toBe(false); expect(j).toEqual(copy);
    const b = await planner.edit(a.journey, [{ op: 'addStop', stopId: s.id }], rider);
    expect(allStops(b.journey).some((x) => x.id === s.id)).toBe(true);
    const c = await planner.edit(b.journey, [{ op: 'moveStop', stopId: s.id, day: 1, position: 0 }], rider);
    expect(c.journey.days[1]!.stops[0]!.id).toBe(s.id); expect(validateJourney(c.journey)).toEqual([]);
  });
  it('keeps every kind of trip valid through setting changes', async () => {
    for (const days of [1, 3]) { const j = await planner.plan(spec({ days }), rider); for (const e of [{ op: 'setRoutePref', routePref: 'scenic' }, { op: 'setAvoidHighways', value: true }, { op: 'setType', type: 'oneway' }, { op: 'setDays', days: 5 }] as const) expect(validateJourney((await planner.edit(j, [e], rider)).journey)).toEqual([]); }
  });
  it('refuses unverified places', async () => { await expect(planner.edit(await planner.plan(spec(), rider), [{ op: 'addStop', stopId: 'made-up' }], rider)).rejects.toThrow(/verified/); });
});

describe('validator', () => {
  it('rejects roads posing as sights, duplicates, broken days and bad totals', async () => {
    const j = await planner.plan(spec({ days: 4 }), rider);
    const break1 = (f: (x: typeof j) => void) => { const x = structuredClone(j); f(x); return validateJourney(x).join('|'); };
    const di = j.days.findIndex((d) => d.stops.length);
    expect(break1((x) => { const s = x.days[di]!.stops[0]!; x.days[di]!.legs.forEach((l) => { if (l.to === s.name) l.to = 'NH 44'; }); s.name = 'NH 44'; })).toMatch(/is a road/);
    expect(break1((x) => { x.days[1]!.start = { name: 'X', lat: 1, lng: 1 }; })).toMatch(/does not start where/);
    expect(break1((x) => { x.totals.distanceKm += 50; })).toMatch(/Totals/);
    expect(break1((x) => { x.days.at(-1)!.end = x.spec.destination; })).toMatch(/return to its origin/);
    expect(break1((x) => { x.days[0]!.legs[0]!.distanceKm = 5; })).toMatch(/straight line/);
    expect(break1((x) => { x.days[di]!.stops.push(x.days[di]!.stops[0]!); })).toMatch(/appears twice/);
  });
});

describe('geometry and routes', () => {
  it('round-trips polylines and derives the map path from the journey', async () => { const p = [{ lat: 12.97, lng: 77.59 }, { lat: -10.2, lng: -77.4 }]; expect(decodePolyline(encodePolyline(p))).toEqual(p); expect(journeyPath(await planner.plan(spec(), rider)).length).toBeGreaterThan(5); });
  it('does not snap backwards on out-and-back roads', () => { const path = [{ lat: 0, lng: 0 }, { lat: 1, lng: 0 }, { lat: 0, lng: 0 }]; expect(projectOnPath({ lat: 0.5, lng: 0 }, path).alongKm).toBeLessThan(60); expect(projectOnPath({ lat: 0.5, lng: 0 }, path, 112).alongKm).toBeGreaterThan(160); });
  it('prefers the lower highway share when avoiding highways', () => { const p = [BLR, { lat: 10.2, lng: 77.5 }]; expect(chooseRoute([road(p), road(p, 0.3, 1.5, 0.05)], 'direct', true).highwayShare).toBe(0.05); expect(chooseRoute([road(p), road(p, 0.3, 1.5, 0.05)], 'direct', false).highwayShare).toBe(0.5); });
  it('orders stops without backtracking', () => { const s = [3, 1, 2].map((lat) => ({ lat, lng: 0 })); expect(bestOrder({ lat: 0, lng: 0 }, { lat: 4, lng: 0 }, s).map((x) => x.lat)).toEqual([1, 2, 3]); });
  it('knows sunset', () => { const t = sunTimes(BLR, new Date('2026-12-28')); expect(t.sunset).toBeGreaterThan(17 * 60 + 50); expect(t.sunset).toBeLessThan(18 * 60 + 15); });
  it('works out fuel', () => { expect(fuelPlan(700, { motorcycle: { brand: 'a', model: 'b', category: 'cruiser', mileageKmpl: 35, tankLitres: 13 } })).toMatchObject({ litres: 20, cost: 2100, priceAssumed: true, rangeKm: 455, refuelStops: 1 }); expect(fuelPlan(700, {})).toBeUndefined(); });
});

describe('nights on the way', () => {
  const far = (o = {}) => spec({ destination: asPlace(destinationById('hampi')!), origin: { name: 'Far town', lat: 23, lng: 80 }, days: 2, ...o });
  it('adds days and sleeps in a town when the riding does not fit', async () => {
    const j = await planner.plan(far(), rider, true);
    expect(j.spec.askedDays).toBe(2); expect(j.days.length).toBeGreaterThan(2); expect(validateJourney(j)).toEqual([]);
    for (const d of j.days) expect(d.rideMin).toBeLessThanOrEqual(comfortableRide(rider) * 1.15);
    const halts = nightHalts(j); expect(halts.length).toBeGreaterThan(0); expect(halts.join()).not.toMatch(/Roadside/);
    j.days.slice(1).forEach((d, i) => expect(d.start.name).toBe(j.days[i]!.end.name));
    const kept = (await planner.edit(j, [{ op: 'setDays', days: 2 }], rider)).journey; expect(kept.days).toHaveLength(2); expect(kept.spec.askedDays).toBeUndefined(); expect(kept.feasibility.rating).toBe('not-recommended');
    const one = (await planner.edit(j, [{ op: 'setType', type: 'oneway' }], rider)).journey; expect(one.days.length).toBeLessThan(j.days.length); expect(one.spec.askedDays).toBe(2);
    const rail = (await planner.edit(j, [{ op: 'setAccess', access: { by: 'train', rental: true } }], rider)).journey; expect(rail.days).toHaveLength(2); expect(rail.spec.askedDays).toBeUndefined();
  });
  it('leaves the days alone when they are enough', async () => { const j = await planner.plan(spec(), rider, true); expect(j.spec.askedDays).toBeUndefined(); expect(j.days).toHaveLength(spec().days); });
  it('looks further along the road when the first spot has no town', async () => {
    const base = fakeProviders(); let n = 0;
    const p2 = createPlanner({ ...base, places: { ...base.places, townNear: async (p) => (n++ % 2 ? { name: `Town ${n}`, ...p } : null) } });
    expect(nightHalts(await p2.plan(far(), rider, true)).join()).not.toMatch(/Roadside/);
  });
});
