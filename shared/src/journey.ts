import { CATEGORIES, type Journey, type JourneyDay, type Leg, type Checkpoint } from './model';
import { decodePolyline, haversineKm, type LatLng } from './geo';

export const round1 = (n: number) => Math.round(n * 10) / 10;

/** A short pause every 90 minutes of riding, plus a meal on longer days. */
export const breakMinutes = (rideMin: number, sightMin: number) => Math.floor(rideMin / 90) * 15 + (rideMin + sightMin > 300 ? 45 : 0);

/** Every day figure is derived from its legs and stops, so nothing can drift out of step with the map. */
export function summariseDay(d: Pick<JourneyDay, 'start' | 'end' | 'stops' | 'legs' | 'departMin' | 'sunsetMin' | 'overnight'>): JourneyDay {
  const distanceKm = round1(d.legs.reduce((n, l) => n + l.distanceKm, 0));
  const rideMin = d.legs.reduce((n, l) => n + l.rideMin, 0);
  const sightMin = d.stops.reduce((n, s) => n + s.visitMin, 0);
  const breakMin = breakMinutes(rideMin, sightMin);
  const totalMin = rideMin + sightMin + breakMin;
  return { ...d, distanceKm, rideMin, sightMin, breakMin, totalMin, arriveMin: d.departMin + totalMin };
}

export function sumTotals(days: JourneyDay[]): Journey['totals'] {
  const t = { distanceKm: 0, rideMin: 0, sightMin: 0, breakMin: 0, totalMin: 0 };
  for (const d of days) for (const k of Object.keys(t) as (keyof typeof t)[]) t[k] += d[k];
  t.distanceKm = round1(t.distanceKm);
  return t;
}

export const dayPath = (d: JourneyDay): LatLng[] => d.legs.flatMap((l) => decodePolyline(l.geometry));
export const journeyPath = (j: Journey): LatLng[] => j.days.flatMap(dayPath);
export const allStops = (j: Journey): (Checkpoint & { day: number })[] => j.days.flatMap((d, day) => d.stops.map((s) => ({ ...s, day })));

const same = (a: LatLng, b: LatLng, km = 0.05) => haversineKm(a, b) <= km;
const ROAD_NAME = /^(NH|SH|MDR|AH)[\s-]?\d+|\b(highway|expressway|bypass|flyover|road junction|toll plaza)\b/i;

/** Deterministic checks. A journey that fails any of these is never shown to a rider. */
export function validateJourney(j: Journey): string[] {
  const errors: string[] = [];
  const { origin, destination, type, days } = j.spec;
  if (!j.days.length) return ['Journey has no days'];
  if (j.days.length !== days) errors.push(`Asked for ${days} days but the journey has ${j.days.length}`);
  const home = j.spec.access ? destination : origin;
  if (!same(j.days[0]!.start, home)) errors.push('Journey does not start at the origin');
  const last = j.days[j.days.length - 1]!;
  if (type === 'oneway' ? !same(last.end, destination) : !same(last.end, home)) errors.push(type === 'oneway' ? 'One-way journey does not finish at the destination' : 'Journey does not return to its origin');

  const seen: Checkpoint[] = [];
  let reaches = false;
  j.days.forEach((d, i) => {
    const n = `Day ${i + 1}`;
    if (i && !same(j.days[i - 1]!.end, d.start)) errors.push(`${n} does not start where the previous day ended`);
    if (same(d.start, destination) || same(d.end, destination)) reaches = true;
    for (const s of d.stops) {
      if (!CATEGORIES.includes(s.category)) errors.push(`${n}: ${s.name} is not a sightseeing category`);
      if (ROAD_NAME.test(s.name)) errors.push(`${n}: ${s.name} is a road, not a place to visit`);
      if (seen.some((x) => x.id === s.id || (x.name.toLowerCase() === s.name.toLowerCase() && same(x, s, 1)))) errors.push(`${n}: ${s.name} appears twice`);
      seen.push(s);
    }
    errors.push(...validateLegs(d, n));
  });
  // A single-day return trip turns around at the destination, which is then a waypoint in its legs.
  if (!reaches && !j.days.some((d) => d.legs.some((l) => l.to === destination.name))) errors.push('Journey never reaches the destination');
  const t = sumTotals(j.days);
  if (Math.abs(t.distanceKm - j.totals.distanceKm) > 0.2 || t.rideMin !== j.totals.rideMin) errors.push('Totals do not match the daily figures');
  return errors;
}

function validateLegs(d: JourneyDay, n: string): string[] {
  const errors: string[] = [];
  let prev: LatLng | undefined;
  d.legs.forEach((l: Leg) => {
    const path = decodePolyline(l.geometry);
    if (path.length < 2) { errors.push(`${n}: no road geometry from ${l.from} to ${l.to}`); return; }
    if (prev && !same(prev, path[0]!, 1.5)) errors.push(`${n}: route breaks before ${l.from}`);
    if (l.distanceKm < haversineKm(path[0]!, path[path.length - 1]!) * 0.95) errors.push(`${n}: ${l.from} to ${l.to} is shorter than a straight line`);
    prev = path[path.length - 1]!;
  });
  if (!d.legs.length && !same(d.start, d.end)) errors.push(`${n} has no route`);
  // Every stop must actually be on the day's route, in the order shown.
  const names = d.legs.map((l) => l.to);
  let at = -1;
  for (const s of d.stops) {
    const i = names.indexOf(s.name, at + 1);
    if (i < 0) errors.push(`${n}: ${s.name} is not on the route in the order listed`);
    else at = i;
  }
  const sum = d.legs.reduce((x, l) => x + l.distanceKm, 0);
  if (Math.abs(sum - d.distanceKm) > 0.2) errors.push(`${n}: distance does not match its route`);
  return errors;
}

export interface PlannedBreak { kind: 'rest' | 'lunch'; min: number; atMin: number }
export interface ScheduleRow { leg: Leg; km: number; stop?: Checkpoint; arriveMin: number; leaveMin: number; breaks: PlannedBreak[] }
/** The day by the clock. Breaks add up to the day's breakMin, so the last arrival always equals arriveMin. */
export function daySchedule(d: JourneyDay): ScheduleRow[] {
  let km = 0, clock = d.departMin, ridden = 0, lunch = d.breakMin - Math.floor(d.rideMin / 90) * 15;
  const left = [...d.stops];
  return d.legs.map((leg, i) => {
    const breaks: PlannedBreak[] = [], end = ridden + leg.rideMin;
    const eat = () => { breaks.push({ kind: 'lunch', min: lunch, atMin: clock }); clock += lunch; lunch = 0; };
    while (ridden < end) {
      const next = Math.min(end, (Math.floor(ridden / 90) + 1) * 90), toLunch = 750 - clock;
      if (lunch > 0 && toLunch >= 0 && toLunch < next - ridden) { clock += toLunch; ridden += toLunch; eat(); continue; }
      clock += next - ridden; ridden = next;
      if (ridden % 90 === 0) { breaks.push({ kind: 'rest', min: 15, atMin: clock }); clock += 15; }
    }
    if (lunch > 0 && (clock >= 750 || i === d.legs.length - 1)) eat();
    km += leg.distanceKm;
    const at = left[0]?.name === leg.to ? left.shift() : undefined, arriveMin = clock;
    if (at) clock += at.visitMin;
    return { leg, km: round1(km), stop: at, arriveMin, leaveMin: clock, breaks };
  });
}
export const dayDate = (j: Journey, i: number): string | undefined => (j.spec.startDate ? new Date(Date.parse(j.spec.startDate) + i * 864e5).toISOString().slice(0, 10) : undefined);

/** Towns slept in on the way there or back, in riding order, each once. */
export const nightHalts = (j: Journey): string[] => j.spec.access ? [] : [...new Set(j.days.filter((d) => d.overnight && haversineKm(d.end, j.spec.destination) > 5 && haversineKm(d.start, d.end) > 5).map((d) => d.end.name))];
export function dayTitle(j: Journey, i: number): string {
  const d = j.days[i]!;
  if (d.start.name !== d.end.name) return `${d.start.name} to ${d.end.name}`;
  return j.days.length === 1 ? `${d.start.name} to ${j.spec.destination.name} and back` : `Around ${d.start.name}`;
}
export const fmtMin = (m: number) => { const r = Math.round(m); const h = Math.floor(r / 60), x = r % 60; return h ? (x ? `${h}h ${x}m` : `${h}h`) : `${x}m`; };
export const fmtClock = (m: number) => { const t = ((Math.round(m) % 1440) + 1440) % 1440; const h = Math.floor(t / 60); return `${h % 12 || 12}:${String(t % 60).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; };
export const TYPE_LABEL = { round: 'Round trip', oneway: 'One way', loop: 'Loop' } as const;
export const PREF_LABEL = { direct: 'Direct', scenic: 'Scenic', balanced: 'Balanced', easy: 'Easy riding' } as const;
