import { z } from 'zod';
import type { Edit, Journey, PlaceInfo } from './model';
import { reportedBy, type PlaceFacts } from './reports';

// ---------- What riders can set ----------
export const STAY_LEVELS = ['budget', 'standard', 'premium'] as const;
export const FUEL_TYPES = ['petrol', 'premium', 'electric'] as const;
export const EXTRAS = ['tickets', 'rental', 'local', 'tolls', 'parking', 'maintenance', 'misc'] as const;
export const MEALS = ['breakfast', 'lunch', 'dinner', 'snacks', 'water'] as const;
export type Level = (typeof STAY_LEVELS)[number];
export type FuelType = (typeof FUEL_TYPES)[number];
export type ExtraKey = (typeof EXTRAS)[number];
export type Meal = (typeof MEALS)[number];

const money = z.number().min(0).max(1e7), opt = money.nullable();
const zExtra = z.object({ amount: money, per: z.enum(['group', 'rider']) }).nullable();
export const zCostPatch = z.object({
  people: z.number().int().min(1).max(20),
  fuelType: z.enum(FUEL_TYPES), fuelPrice: z.number().min(1).max(1000).nullable(), fuelSplit: z.enum(['own', 'shared']),
  foodLevel: z.enum(STAY_LEVELS), meals: z.object({ breakfast: opt, lunch: opt, dinner: opt, snacks: opt, water: opt }).partial(), foodPerDay: opt,
  stayLevel: z.enum(STAY_LEVELS), roomPrice: opt, perRoom: z.number().int().min(1).max(6), rooms: z.number().int().min(0).max(20).nullable(), nights: z.number().int().min(0).max(21).nullable(),
  extras: z.object({ tickets: zExtra, rental: zExtra, local: zExtra, tolls: z.object({ amount: money, per: z.enum(['group', 'rider']) }).nullable(), parking: z.object({ amount: money, per: z.enum(['group', 'rider']) }).nullable(), maintenance: z.object({ amount: money, per: z.enum(['group', 'rider']) }).nullable(), misc: z.object({ amount: money, per: z.enum(['group', 'rider']) }).nullable() }).partial(),
  entry: z.record(z.string().max(160), opt),
  contingencyPct: z.number().min(0).max(50),
  budget: z.object({ total: opt, perPerson: opt, food: opt, fuel: opt }).partial(),
  riders: z.record(z.string().max(160), z.object({ mileageKmpl: z.number().min(5).max(200).nullable(), pillion: z.boolean(), ownRoom: z.boolean(), personal: opt }).partial()),
}).partial();
export type CostPatch = z.infer<typeof zCostPatch>;
/** `setOn` remembers when each price was entered, so its age can be shown. */
export type CostInputs = CostPatch & { setOn?: Record<string, string> };

// ---------- Starting points. These are planning assumptions, never quoted prices, and are always labelled as estimates. ----------
export const DEFAULT_FUEL_PRICE = 105;
export const FOOD_GUIDE: Record<Level, Record<Meal, number>> = {
  budget: { breakfast: 80, lunch: 150, dinner: 150, snacks: 60, water: 40 },
  standard: { breakfast: 150, lunch: 250, dinner: 300, snacks: 100, water: 60 },
  premium: { breakfast: 300, lunch: 500, dinner: 700, snacks: 200, water: 80 },
};
export const ROOM_GUIDE: Record<Level, number> = { budget: 1000, standard: 2200, premium: 5000 };

// ---------- Result ----------
/** published: listed by a named source. rider: reported by riders who went there. yours: typed in by a rider. estimate: a ZUII assumption. missing: not counted yet. */
export type PriceBasis = 'published' | 'rider' | 'yours' | 'estimate' | 'missing';
export type CostKey = 'tickets' | 'rental' | 'local' | 'fuel' | 'food' | 'stay' | 'tolls' | 'parking' | 'entry' | 'maintenance' | 'misc' | 'personal';
export interface CostLine { key: CostKey; label: string; total: number; basis: PriceBasis; note: string; date?: string }
export interface EntryLine { stopId: string; name: string; amount?: number; basis: PriceBasis; source?: string; date?: string }
export interface RiderCost { id: string; name: string; pillion: boolean; ownRoom: boolean; mileageKmpl?: number; parts: Record<CostKey, number>; contingency: number; total: number }
export interface CostSuggestion { label: string; saves?: number; costs?: CostPatch; edit?: Edit }
export interface BudgetCheck { kind: 'total' | 'perPerson' | 'food' | 'fuel'; limit: number; actual: number; over: number }
export interface CostEstimate {
  lines: CostLine[]; entries: EntryLine[]; riders: RiderCost[]; meals: Record<Meal, { amount: number; basis: PriceBasis }>;
  km: number; days: number; nights: number; rooms: number; roomPrice: number; people: number; foodPerDay: number; litres?: number; fuelPrice?: number; fuelUnit: string;
  subtotal: number; contingencyPct: number; contingency: number; total: number; perPerson: number; missing: string[]; budget: BudgetCheck[]; suggestions: CostSuggestion[]; calculatedAt: string;
}
export interface CostContext { journey: Journey; inputs?: CostInputs; members: { id: string; name: string; mileageKmpl?: number }[]; fuelPrice?: number; placeInfo?: Record<string, PlaceInfo>; reports?: Record<string, PlaceFacts>; now?: string }

export const COST_LABEL: Record<CostKey, string> = { tickets: 'Train or bus tickets', rental: 'Motorcycle rental', local: 'Local transport', fuel: 'Fuel', food: 'Food', stay: 'Accommodation', tolls: 'Tolls', parking: 'Parking', entry: 'Attraction entry', maintenance: 'Maintenance', misc: 'Miscellaneous', personal: 'Personal expenses' };
const rs = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

function compute(c: CostContext): Omit<CostEstimate, 'suggestions'> {
  const access = c.journey.spec.access, walking = !!access && !access.rental, uses = (k: ExtraKey) => (k === 'tickets' ? !!access : k === 'rental' ? !!access?.rental : k === 'local' ? walking : k === 'tolls' || k === 'maintenance' ? !access : k === 'parking' ? !walking : true);
  const { journey: j, placeInfo = {}, reports = {} } = c, i = c.inputs ?? {}, on = i.setOn ?? {}, missing: string[] = [];
  const owner = c.members[0], people = Math.max(i.people ?? 1, c.members.length, 1), days = j.days.length, km = j.totals.distanceKm;
  const who = [...c.members.map((m) => (access ? { ...m, mileageKmpl: undefined } : m)), // a rented motorcycle is not the one in the profile
    ...Array.from({ length: people - c.members.length }, (_, n) => ({ id: `guest-${n + 1}`, name: `Rider ${c.members.length + n + 1}`, mileageKmpl: undefined as number | undefined }))];

  // Fuel: every motorcycle covers the whole distance at its own mileage.
  const type = i.fuelType ?? 'petrol', electric = type === 'electric', fuelUnit = electric ? 'kWh' : 'litre';
  const fuelPrice = i.fuelPrice ?? (type === 'petrol' ? c.fuelPrice ?? DEFAULT_FUEL_PRICE : undefined);
  const fuelBasis: PriceBasis = i.fuelPrice != null || (type === 'petrol' && c.fuelPrice != null) ? 'yours' : fuelPrice ? 'estimate' : 'missing';
  const ownerMileage = i.riders?.[owner?.id ?? '']?.mileageKmpl ?? (electric || access ? undefined : owner?.mileageKmpl);
  let assumedMileage = false;
  const rows = who.map((m) => {
    const s = i.riders?.[m.id] ?? {}, pillion = s.pillion ?? false, own = s.mileageKmpl ?? (electric ? undefined : m.mileageKmpl);
    if (!pillion && !own && ownerMileage) assumedMileage = true;
    return { id: m.id, name: m.name, pillion, ownRoom: s.ownRoom ?? false, personal: s.personal ?? 0, mileage: pillion ? undefined : own ?? ownerMileage };
  });
  const bikes = rows.filter((r) => !r.pillion), noMileage = bikes.some((r) => !r.mileage), litresOf = (r: (typeof rows)[number]) => (r.mileage ? km / r.mileage : 0);
  const litres = noMileage ? undefined : sum(bikes.map(litresOf)), fuelKnown = !walking && litres != null && fuelPrice != null;
  if (walking) { /* no fuel to count */ } else if (!bikes.length) missing.push('fuel (no one is riding a motorcycle)'); else if (noMileage) missing.push('fuel (add the motorcycle mileage)'); else if (!fuelPrice) missing.push(`fuel (add a price per ${fuelUnit})`);
  const fuelTotal = fuelKnown ? litres * fuelPrice : 0;
  const fuelOf = (r: (typeof rows)[number]) => (!fuelKnown ? 0 : i.fuelSplit === 'shared' ? fuelTotal / people : litresOf(r) * fuelPrice);

  // Food: the same daily figure for each person.
  const level = i.foodLevel ?? 'standard';
  const meals = Object.fromEntries(MEALS.map((m) => [m, { amount: i.meals?.[m] ?? FOOD_GUIDE[level][m], basis: (i.meals?.[m] != null ? 'yours' : 'estimate') as PriceBasis }])) as CostEstimate['meals'];
  const foodPerDay = i.foodPerDay ?? sum(MEALS.map((m) => meals[m].amount)), foodYours = i.foodPerDay != null || MEALS.every((m) => meals[m].basis === 'yours');

  // Rooms: people who want their own room pay for it; everyone else shares.
  const nights = i.nights ?? j.days.filter((d) => d.overnight).length, perRoom = i.perRoom ?? 2, stayLevel = i.stayLevel ?? 'standard';
  const solo = rows.filter((r) => r.ownRoom).length, sharers = people - solo, rooms = nights ? i.rooms ?? Math.ceil(sharers / perRoom) + solo : 0, roomPrice = i.roomPrice ?? ROOM_GUIDE[stayLevel];
  const stayTotal = nights * rooms * roomPrice, soloPays = sharers ? Math.min(roomPrice * nights, solo ? stayTotal / solo : 0) : stayTotal / people;
  const stayOf = (r: (typeof rows)[number]) => (r.ownRoom ? soloPays : (stayTotal - soloPays * solo) / Math.max(1, sharers));

  // Entry fees: per person, per place, from the rider or a named source. Never guessed.
  const entries: EntryLine[] = j.days.flatMap((d) => d.stops).map((s) => {
    const mine = i.entry?.[s.id], info = placeInfo[s.id];
    if (mine != null) return { stopId: s.id, name: s.name, amount: mine, basis: 'yours', date: on[`entry.${s.id}`] };
    if (info?.fee?.amount != null) return { stopId: s.id, name: s.name, amount: info.fee.amount, basis: 'published', source: info.source, date: info.checkedAt.slice(0, 10) };
    const seen = reports[s.id]?.fee;
    if (seen) return { stopId: s.id, name: s.name, amount: seen.amount, basis: 'rider', source: reportedBy(seen.count), date: seen.latest };
    return { stopId: s.id, name: s.name, basis: 'missing' };
  });
  const unknown = entries.filter((e) => e.amount == null), entryEach = sum(entries.map((e) => e.amount ?? 0));
  if (unknown.length) missing.push(`entry fees for ${unknown.length} ${unknown.length === 1 ? 'place' : 'places'}`);

  const extraOf = (k: ExtraKey) => { const x = uses(k) ? i.extras?.[k] : undefined; return !x ? 0 : x.per === 'group' ? x.amount / people : x.amount; };
  // Parking reported by riders counts once per motorcycle, until someone on the trip enters their own figure.
  const parks = uses('parking') && !i.extras?.parking ? j.days.flatMap((d) => d.stops).flatMap((s) => { const p = reports[s.id]?.parking; return p ? [p] : []; }) : [];
  const parkEach = sum(parks.map((p) => p.amount)), unparked = entries.length - parks.length;
  if (parks.length && unparked) missing.push(`parking at ${unparked} ${unparked === 1 ? 'place' : 'places'}`);
  for (const k of EXTRAS) if (uses(k) && !i.extras?.[k] && k !== 'misc' && !(k === 'parking' && parks.length)) missing.push(COST_LABEL[k].toLowerCase());

  const pct = i.contingencyPct ?? 0;
  const riders: RiderCost[] = rows.map((r) => {
    const parts: Record<CostKey, number> = { tickets: extraOf('tickets'), rental: extraOf('rental'), local: extraOf('local'), fuel: fuelOf(r), food: foodPerDay * days, stay: stayOf(r), tolls: extraOf('tolls'), parking: parks.length ? (r.pillion ? 0 : parkEach) : extraOf('parking'), entry: entryEach, maintenance: extraOf('maintenance'), misc: extraOf('misc'), personal: r.personal };
    const own = sum(Object.values(parts)), contingency = (own * pct) / 100;
    return { id: r.id, name: r.name, pillion: r.pillion, ownRoom: r.ownRoom, mileageKmpl: r.mileage, parts, contingency, total: Math.round(own + contingency) };
  });
  const totalOf = (k: CostKey) => Math.round(sum(riders.map((r) => r.parts[k])));
  const extraLine = (k: ExtraKey): CostLine => { const x = i.extras?.[k]; if (k === 'parking' && parks.length) return { key: k, label: COST_LABEL[k], total: totalOf(k), basis: 'rider', note: `Reported at ${parks.length} of ${entries.length} ${entries.length === 1 ? 'place' : 'places'}, for each motorcycle`, date: parks.map((p) => p.latest).sort().at(-1) }; return { key: k, label: COST_LABEL[k], total: totalOf(k), basis: x ? 'yours' : 'missing', note: !x ? (k === 'tolls' ? 'Two-wheelers are not charged at most national highway toll plazas. State roads and bridges can differ, so add tolls you know of.' : 'Not added yet') : people > 1 ? (x.per === 'group' ? `${rs(x.amount)} shared by ${people}` : `${rs(x.amount)} each`) : 'Your figure', date: on[`extras.${k}`] }; };
  const personal = totalOf('personal'), one = bikes.length === 1 ? bikes[0]! : undefined;
  const lines: CostLine[] = [
    ...(['tickets', 'rental', 'local'] as const).filter(uses).map(extraLine),
    ...(walking ? [] : [{ key: 'fuel' as const, label: COST_LABEL.fuel, total: totalOf('fuel'), basis: (fuelKnown ? (assumedMileage && fuelBasis === 'yours' ? 'estimate' : fuelBasis) : 'missing') as PriceBasis, date: i.fuelPrice != null ? on.fuelPrice : undefined,
      note: !fuelKnown ? `Add ${noMileage ? (access ? 'the rented motorcycle’s mileage' : 'your motorcycle mileage') : `a price per ${fuelUnit}`} to include fuel` : `${one ? `${Math.round(km)} km ÷ ${one.mileage} km per ${fuelUnit} = ${litres.toFixed(1)} ${electric ? 'kWh' : 'litres'}` : `${bikes.length} motorcycles, ${Math.round(km)} km each, ${litres.toFixed(1)} ${electric ? 'kWh' : 'litres'} in all`} × ₹${fuelPrice}${assumedMileage ? ". Some riders use the owner's mileage" : ''}` }]),
    { key: 'food', label: COST_LABEL.food, total: totalOf('food'), basis: foodYours ? 'yours' : 'estimate', note: `${rs(foodPerDay)} per person per day × ${days} ${days === 1 ? 'day' : 'days'}${people > 1 ? ` × ${people} people` : ''}`, date: foodYours ? on.foodPerDay ?? on['meals.lunch'] : undefined },
    { key: 'stay', label: COST_LABEL.stay, total: totalOf('stay'), basis: !nights || i.roomPrice != null ? 'yours' : 'estimate', note: nights ? `${nights} ${nights === 1 ? 'night' : 'nights'} × ${rooms} ${rooms === 1 ? 'room' : 'rooms'} × ${rs(roomPrice)}` : 'No nights away', date: i.roomPrice != null ? on.roomPrice : undefined },
    ...(['tolls', 'parking'] as const).filter(uses).map(extraLine),
    { key: 'entry', label: COST_LABEL.entry, total: totalOf('entry'), basis: !entries.length || entries.every((e) => e.basis === 'yours') ? 'yours' : unknown.length === entries.length ? 'missing' : entries.some((e) => e.basis === 'rider') ? 'rider' : entries.some((e) => e.basis === 'published') ? 'published' : 'yours', note: !entries.length ? 'No checkpoints' : unknown.length ? `Fee known for ${entries.length - unknown.length} of ${entries.length} places` : `${entries.length} ${entries.length === 1 ? 'place' : 'places'}${people > 1 ? `, ${people} people` : ''}` },
    ...(['maintenance', 'misc'] as const).filter(uses).map(extraLine),
    ...(personal ? [{ key: 'personal' as const, label: COST_LABEL.personal, total: personal, basis: 'yours' as const, note: 'Paid by each rider for themselves' }] : []),
  ];
  const subtotal = sum(lines.map((l) => l.total)), contingency = Math.round((subtotal * pct) / 100), total = subtotal + contingency, perPerson = Math.round(total / people);
  const actual = { total, perPerson, food: totalOf('food'), fuel: totalOf('fuel') };
  const budget = (['total', 'perPerson', 'food', 'fuel'] as const).flatMap((kind): BudgetCheck[] => { const limit = i.budget?.[kind]; return limit ? [{ kind, limit, actual: actual[kind], over: Math.max(0, actual[kind] - limit) }] : []; });
  return { lines, entries, riders, meals, km, days, nights, rooms, roomPrice, people, foodPerDay, litres, fuelPrice, fuelUnit, subtotal, contingencyPct: pct, contingency, total, perPerson, missing, budget, calculatedAt: c.now ?? new Date().toISOString() };
}

/** The one cost calculation. Pure, so the workspace, chat, PDF and offline copy always show the same figures for the same trip. */
export function estimateCost(c: CostContext): CostEstimate {
  const e = compute(c), i = c.inputs ?? {}, over = new Set(e.budget.filter((b) => b.over > 0).map((b) => b.kind)), out: CostSuggestion[] = [];
  if (over.size) {
    const tot = over.has('total') || over.has('perPerson');
    const tryIt = (label: string, costs: CostPatch) => { const saves = e.total - compute({ ...c, inputs: { ...i, ...costs } }).total; if (saves > 0) out.push({ label, saves, costs }); };
    const lower = (l: Level) => STAY_LEVELS[STAY_LEVELS.indexOf(l) - 1], stay = lower(i.stayLevel ?? 'standard'), food = lower(i.foodLevel ?? 'standard');
    if (tot && e.nights && i.roomPrice == null && stay) tryIt(`Choose ${stay} rooms`, { stayLevel: stay });
    if (tot && e.nights && i.rooms == null && e.people > 1 && (i.perRoom ?? 2) < 3) tryIt(`Share ${(i.perRoom ?? 2) + 1} to a room`, { perRoom: (i.perRoom ?? 2) + 1 });
    if ((tot || over.has('food')) && i.foodPerDay == null && food) tryIt(`Plan ${food} meals`, { foodLevel: food });
    const paid = [...e.entries].sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0))[0];
    if (tot && paid?.amount) out.push({ label: `Skip ${paid.name}`, saves: paid.amount * e.people, edit: { op: 'removeStop', stopId: paid.stopId } });
    // Route changes need real roads, so no saving is promised for them.
    if ((tot || over.has('fuel')) && !c.journey.spec.access && c.journey.spec.routePref !== 'direct') out.push({ label: 'Use the direct route', edit: { op: 'setRoutePref', routePref: 'direct' } });
    if (tot && e.days > 1) out.push({ label: `Shorten to ${e.days - 1} ${e.days === 2 ? 'day' : 'days'}`, edit: { op: 'setDays', days: e.days - 1 } });
  }
  return { ...e, suggestions: out.sort((a, b) => (b.saves ?? 0) - (a.saves ?? 0)) };
}

/** Merges a change into saved inputs. null clears a value; the date of every changed price is kept. */
export function applyCostPatch(cur: CostInputs | undefined, p: CostPatch, today: string): CostInputs {
  const next: any = structuredClone(cur ?? {}), on: Record<string, string> = { ...next.setOn };
  const put = (o: any, k: string, v: unknown, stamp: string) => { if (v === undefined) return; if (v === null) { delete o[k]; delete on[stamp]; } else { if (JSON.stringify(o[k]) !== JSON.stringify(v)) on[stamp] = today; o[k] = v; } };
  for (const [k, v] of Object.entries(p)) {
    if (k === 'meals' || k === 'extras' || k === 'entry' || k === 'budget') { next[k] = { ...next[k] }; for (const [a, b] of Object.entries(v as object)) put(next[k], a, b, `${k}.${a}`); }
    else if (k === 'riders') { next.riders = { ...next.riders }; for (const [id, r] of Object.entries(v as object)) { const row = { ...next.riders[id] }; for (const [a, b] of Object.entries(r as object)) put(row, a, b, `riders.${id}.${a}`); next.riders[id] = row; } }
    else put(next, k, v, k);
  }
  next.setOn = on;
  return next;
}
