import { useState, type ReactNode } from 'react';
import { ChevronRight, Pencil, TriangleAlert } from 'lucide-react';
import { COST_LABEL, FOOD_GUIDE, FUEL_TYPES, MEALS, ROOM_GUIDE, STAY_LEVELS, type CostEstimate, type CostInputs, type CostKey, type CostLine, type CostPatch, type Edit, type ExtraKey, type PriceBasis, type RiderCost, type Trip } from '@zuii/shared';
import { api } from '../api';
import { useUser } from '../auth';
import { Stepper } from '../PlanSheet';
import { Button, cap, Choice, cx, ErrorNote, Field, niceDate, RoadLoader, rupees, Sheet, Tick, useAction, useLoad } from '../ui';

export interface CostData { costs: CostInputs; estimate: CostEstimate }
export const useCost = (t: Trip) => useLoad<CostData>(`/trips/${t.id}/cost?at=${encodeURIComponent(t.updatedAt)}`);

const BASIS: Record<PriceBasis, { label: string; tone: string }> = { published: { label: 'Listed price', tone: 'text-moss' }, rider: { label: 'Reported by riders', tone: 'text-[#5cb8ff]' }, yours: { label: 'Your figure', tone: 'text-chalk' }, estimate: { label: 'Estimate', tone: 'text-amber' }, missing: { label: 'Not counted', tone: 'text-dust' } };
const BAR: Record<CostKey, string> = { tickets: 'bg-[#4fc3b0]', rental: 'bg-ember', local: 'bg-[#4fc3b0]', fuel: 'bg-signal', food: 'bg-amber', stay: 'bg-[#5cb8ff]', tolls: 'bg-[#c79bff]', parking: 'bg-[#8f7bd6]', entry: 'bg-moss', maintenance: 'bg-dust', misc: 'bg-seam', personal: 'bg-chalk' };
const BUDGET = { total: 'Whole trip', perPerson: 'Per person', food: 'Food', fuel: 'Fuel' } as const;
const LEVELS = STAY_LEVELS.map((value) => ({ value, label: cap(value) }));
const Badge = ({ basis, date }: { basis: PriceBasis; date?: string }) => <span className={cx('text-sm font-medium', BASIS[basis].tone)}>{BASIS[basis].label}{date ? `, ${niceDate(date)}` : ''}</span>;

/** Read-only totals. Also used by the offline copy, so it needs no network. */
export function CostSummary({ e, onLine }: { e: CostEstimate; onLine?(l: CostLine): void }) {
  return <>
    <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-panel" aria-hidden>{e.lines.filter((l) => l.total > 0).map((l) => <span key={l.key} className={BAR[l.key]} style={{ flexGrow: l.total }} />)}</div>
    <ul className="mt-3 divide-y divide-seam">{e.lines.map((l) => { const body = <><span className={cx('mt-2 size-2.5 shrink-0 rounded-full', l.total ? BAR[l.key] : 'border border-dust')} /><span className="min-w-0 flex-1"><span className="block text-lg font-semibold">{l.label}</span><span className="block text-sm text-dust">{l.note}</span><Badge basis={l.basis} date={l.date} /></span><span className="num shrink-0 text-2xl">{l.basis === 'missing' ? (onLine ? 'Add' : '–') : rupees(l.total)}</span></>;
      return <li key={l.key}>{onLine && l.key !== 'personal' ? <button type="button" className="flex w-full gap-3 py-4 text-left hover:text-ember" aria-label={`Edit ${l.label}`} onClick={() => onLine(l)}>{body}<Pencil className="mt-1.5 size-4 shrink-0 text-dust" /></button> : <div className="flex gap-3 py-4">{body}</div>}</li>; })}
      {e.contingency > 0 && <li className="flex justify-between gap-3 py-4"><span className="text-lg font-semibold">Contingency, {e.contingencyPct}%</span><span className="num text-2xl">{rupees(e.contingency)}</span></li>}
      <li className="flex items-baseline justify-between gap-3 py-4"><span className="text-lg font-semibold">Total estimate</span><span className="num text-4xl">{rupees(e.total)}</span></li></ul>
  </>;
}
export const Missing = ({ e }: { e: CostEstimate }) => e.missing.length ? <p className="text-[15px] text-dust">Not counted yet: {e.missing.join(', ')}.</p> : null;
export const OverBudget = ({ e }: { e: CostEstimate }) => <>{e.budget.filter((b) => b.over > 0).map((b) => <p key={b.kind} className="flex gap-2 text-flare"><TriangleAlert className="mt-0.5 size-5 shrink-0" />{BUDGET[b.kind]}: {rupees(b.over)} over your {rupees(b.limit)} budget</p>)}</>;

type Open = { k: 'line'; key: Exclude<CostKey, 'personal'> } | { k: 'budget' } | { k: 'rider'; r: RiderCost };
export function CostTab({ t, edit, busy }: { t: Trip; edit(e: Edit[]): Promise<boolean>; busy: boolean }) {
  const l = useCost(t), a = useAction(), user = useUser(), [open, setOpen] = useState<Open>(), locked = t.status === 'completed';
  if (!l.data) return l.error ? <ErrorNote>{l.error}</ErrorNote> : <RoadLoader label="Adding it up" />;
  const { costs, estimate: e } = l.data, owner = t.ownerId === user.id;
  const save = (p: CostPatch) => a.run('save', async () => l.set(await api.patch<CostData>(`/trips/${t.id}/cost`, p)));
  const done = async (p: CostPatch) => { if (await save(p)) setOpen(undefined); };
  return <div className={cx('grid gap-x-14 gap-y-12 lg:grid-cols-[1.25fr_1fr]', busy && 'pointer-events-none opacity-50')} aria-busy={busy}>
    <div className="space-y-6">
      <section><p className="text-dust">Estimated trip cost</p><p className="num text-7xl" data-testid="trip-total">{rupees(e.total)}</p><p className="mt-1">{e.people > 1 ? <><b>{rupees(e.perPerson)}</b> per person on average, {e.people} people</> : 'For one person'}. {Math.round(e.km)} km, {e.days} {e.days === 1 ? 'day' : 'days'}{e.nights ? `, ${e.nights} ${e.nights === 1 ? 'night' : 'nights'}` : ''}.</p><div className="mt-3"><Missing e={e} /></div></section>
      <ErrorNote>{!open && a.error}</ErrorNote>
      <section className="rounded-xl bg-tar p-5"><div className="flex items-center justify-between gap-3"><h2 className="text-2xl">Budget</h2>{!locked && <Button kind="line" className="min-h-11 px-4" onClick={() => setOpen({ k: 'budget' })}>{e.budget.length ? 'Change' : 'Set a budget'}</Button>}</div>
        {e.budget.length ? <div className="mt-4 space-y-4">{e.budget.map((b) => <div key={b.kind}><div className="flex justify-between gap-3 text-[15px]"><span>{BUDGET[b.kind]}</span><span className={b.over ? 'font-semibold text-flare' : 'text-moss'}>{b.over ? `${rupees(b.over)} over` : `${rupees(b.limit - b.actual)} left`}</span></div><div className="mt-1.5 h-2 overflow-hidden rounded-full bg-panel" role="img" aria-label={`${rupees(b.actual)} of ${rupees(b.limit)}`}><div className={cx('h-full rounded-full', b.over ? 'bg-flare' : 'bg-moss')} style={{ width: `${Math.min(100, (b.actual / b.limit) * 100)}%` }} /></div><p className="mt-1 text-sm text-dust">{rupees(b.actual)} of {rupees(b.limit)}</p></div>)}</div> : <p className="mt-1 text-dust">Set one and ZUII warns you when the plan goes past it.</p>}
        {!locked && e.suggestions.length > 0 && <div className="mt-5"><h3 className="mb-2 text-lg">Ways to bring it down</h3><ul className="space-y-2">{e.suggestions.map((s) => <li key={s.label}><button type="button" disabled={!!a.busy} className="flex min-h-12 w-full items-center justify-between gap-3 rounded-lg bg-panel px-4 py-2 text-left hover:text-ember" onClick={() => void (s.costs ? save(s.costs) : edit([s.edit!]))}><span className="font-medium">{s.label}</span><span className="shrink-0 text-sm text-dust">{s.saves ? `saves about ${rupees(s.saves)}` : 'changes the route'}</span></button></li>)}</ul></div>}
      </section>
      <section><h2 className="mb-4 text-3xl">Breakdown</h2><CostSummary e={e} onLine={locked ? undefined : (x) => setOpen({ k: 'line', key: x.key as Exclude<CostKey, 'personal'> })} /></section>
    </div>
    <div className="space-y-10">
      <section><h2 className="text-3xl">Who is riding</h2>{!locked && <div className="mt-3"><Stepper value={e.people} min={t.memberIds.length} max={20} unit="rider" onChange={(people) => void save({ people })} /></div>}
        <ul className="mt-3 divide-y divide-seam">{e.riders.map((r) => { const can = !locked && (owner || r.id === user.id); return <li key={r.id}><button type="button" disabled={!can} className="flex w-full items-center gap-3 py-4 text-left disabled:opacity-100 [&:not(:disabled)]:hover:text-ember" onClick={() => setOpen({ k: 'rider', r })}><span className="min-w-0 flex-1"><span className="block font-semibold">{r.name}{r.id === user.id ? ' (you)' : ''}</span><span className="block text-sm text-dust">{[r.pillion ? 'Pillion' : e.lines.some((l) => l.key === 'local') ? '' : r.mileageKmpl ? `${r.mileageKmpl} km per ${e.fuelUnit}` : 'Mileage not set', r.ownRoom && 'own room', r.parts.personal > 0 && `${rupees(r.parts.personal)} personal`].filter(Boolean).join(', ')}</span></span><span className="num text-2xl">{rupees(r.total)}</span>{can && <ChevronRight className="size-5 text-dust" />}</button></li>; })}</ul>
        {e.people > 1 && <p className="text-sm text-dust">Each rider pays for their own fuel, food and entry. Rooms and shared costs are divided between the people using them.</p>}</section>
      <section><h2 className="mb-3 text-3xl">Safety margin</h2>{locked ? <p>{e.contingencyPct}%</p> : <Choice label="Extra for surprises" options={['0', '5', '10', '15', '20'].map((v) => ({ value: v, label: v === '0' ? 'None' : `${v}%` }))} value={String(e.contingencyPct)} onChange={(v) => void save({ contingencyPct: Number(v) })} />}</section>
      <section className="space-y-2 text-sm text-dust"><h2 className="text-2xl text-chalk">Where prices come from</h2><p><b className={BASIS.published.tone}>Listed price</b> is published by a named source, with the date it was checked.</p><p><b className={BASIS.rider.tone}>Reported by riders</b> comes from ZUII riders who went there, with the date of the latest visit. It is not an official price.</p><p><b className={BASIS.yours.tone}>Your figure</b> was entered by a rider on this trip.</p><p><b className={BASIS.estimate.tone}>Estimate</b> is a ZUII planning assumption, not a quote. Replace it when you know better.</p><p><b>Not counted</b> means ZUII has no price and will not guess one.</p></section>
    </div>
    {open?.k === 'line' && <LineSheet k={open.key} t={t} e={e} c={costs} busy={a.busy === 'save'} error={a.error} onSave={done} onClose={() => setOpen(undefined)} onRider={() => setOpen({ k: 'rider', r: e.riders[0]! })} />}
    {open?.k === 'budget' && <BudgetSheet c={costs} busy={a.busy === 'save'} error={a.error} onSave={done} onClose={() => setOpen(undefined)} />}
    {open?.k === 'rider' && <RiderSheet rented={!!t.journey.spec.access} r={open.r} c={costs} e={e} busy={a.busy === 'save'} error={a.error} onSave={done} onClose={() => setOpen(undefined)} />}
  </div>;
}

const str = (n: number | null | undefined) => (n == null ? '' : String(n)), num = (s: string) => (s.trim() === '' || Number.isNaN(Number(s)) ? null : Number(s));
const Money = ({ label, hint, value, onChange, placeholder }: { label: string; hint?: string; value: string; onChange(v: string): void; placeholder?: string }) => <Field label={label} hint={hint}><input className="field" inputMode="decimal" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ''))} /></Field>;
interface FormProps { busy: boolean; error?: string; onSave(p: CostPatch): unknown; onClose(): void }
const Form = ({ title, patch, busy, error, onSave, onClose, children }: FormProps & { title: string; patch(): CostPatch; children: ReactNode }) => <Sheet title={title} onClose={onClose}><form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void onSave(patch()); }}>{children}<ErrorNote>{error}</ErrorNote><Button type="submit" className="w-full" busy={busy}>Save</Button></form></Sheet>;

function LineSheet({ k, t, e, c, onRider, ...f }: FormProps & { k: Exclude<CostKey, 'personal'>; t: Trip; e: CostEstimate; c: CostInputs; onRider(): void }) {
  const [v, setV] = useState({
    fuelType: c.fuelType ?? 'petrol', fuelPrice: str(c.fuelPrice), fuelSplit: c.fuelSplit ?? 'own', foodLevel: c.foodLevel ?? 'standard', foodPerDay: str(c.foodPerDay), meals: Object.fromEntries(MEALS.map((m) => [m, str(c.meals?.[m])])) as Record<(typeof MEALS)[number], string>,
    stayLevel: c.stayLevel ?? 'standard', roomPrice: str(c.roomPrice), perRoom: c.perRoom ?? 2, rooms: str(c.rooms), nights: str(c.nights),
    amount: k in COST_LABEL ? str(c.extras?.[k as ExtraKey]?.amount) : '', per: c.extras?.[k as ExtraKey]?.per ?? 'group', entry: Object.fromEntries(e.entries.map((x) => [x.stopId, str(c.entry?.[x.stopId])])) as Record<string, string>,
  }), set = (p: Partial<typeof v>) => setV({ ...v, ...p }), group = e.people > 1;
  if (k === 'fuel') return <Form title="Fuel" {...f} patch={() => ({ fuelType: v.fuelType, fuelPrice: num(v.fuelPrice), fuelSplit: v.fuelSplit })}>
    <Choice label="Fuel type" options={FUEL_TYPES.map((x) => ({ value: x, label: { petrol: 'Petrol', premium: 'Premium petrol', electric: 'Electric' }[x] }))} value={v.fuelType} onChange={(fuelType) => set({ fuelType, fuelPrice: fuelType === v.fuelType ? v.fuelPrice : '' })} />
    <Money label={`Price per ${v.fuelType === 'electric' ? 'kWh' : 'litre'} (₹)`} value={v.fuelPrice} placeholder={v.fuelType === 'petrol' ? String(e.fuelPrice ?? '') : ''} onChange={(fuelPrice) => set({ fuelPrice })} hint="ZUII has no live fuel price feed. Enter the price at your pump." />
    {group && <Choice label="Who pays" options={[{ value: 'own', label: 'Each motorcycle its own' }, { value: 'shared', label: 'Shared by everyone' }]} value={v.fuelSplit} onChange={(fuelSplit) => set({ fuelSplit })} />}
    <p className="text-sm text-dust">Mileage is set per rider{group ? ' under Who is riding' : ''}. <button type="button" className="min-h-11 font-medium text-ember" onClick={onRider}>Change {group ? "the owner's" : 'your'} mileage</button></p></Form>;
  if (k === 'food') return <Form title="Food" {...f} patch={() => ({ foodLevel: v.foodLevel, foodPerDay: num(v.foodPerDay), meals: Object.fromEntries(MEALS.map((m) => [m, num(v.meals[m])])) })}>
    <Money label="Daily budget per person (₹)" value={v.foodPerDay} onChange={(foodPerDay) => set({ foodPerDay })} hint="Leave empty to add it up meal by meal." />
    {!v.foodPerDay && <><Choice label="Kind of meals" options={LEVELS} value={v.foodLevel} onChange={(foodLevel) => set({ foodLevel })} /><div className="grid grid-cols-2 gap-3">{MEALS.map((m) => <Money key={m} label={`${m === 'water' ? 'Drinking water' : cap(m)} (₹)`} placeholder={`${FOOD_GUIDE[v.foodLevel][m]} estimate`} value={v.meals[m]} onChange={(x) => set({ meals: { ...v.meals, [m]: x } })} />)}</div></>}</Form>;
  if (k === 'stay') return <Form title="Accommodation" {...f} patch={() => ({ stayLevel: v.stayLevel, roomPrice: num(v.roomPrice), perRoom: v.perRoom, rooms: num(v.rooms), nights: num(v.nights) })}>
    <Choice label="Kind of room" options={LEVELS} value={v.stayLevel} onChange={(stayLevel) => set({ stayLevel })} />
    <Money label="Price per room per night (₹)" value={v.roomPrice} placeholder={`${ROOM_GUIDE[v.stayLevel]} estimate`} onChange={(roomPrice) => set({ roomPrice })} hint="Enter the real price once you have picked a place." />
    {group && <div><p className="mb-1.5 text-sm font-medium text-dust">People sharing a room</p><Stepper value={v.perRoom} max={6} unit="person" onChange={(perRoom) => set({ perRoom })} /></div>}
    <div className="grid grid-cols-2 gap-3"><Money label="Nights to pay for" value={v.nights} placeholder={`${t.journey.days.filter((d) => d.overnight).length} planned`} onChange={(x) => set({ nights: x.replace('.', '') })} /><Money label="Rooms" value={v.rooms} placeholder={e.rooms ? `${e.rooms} needed` : ''} onChange={(x) => set({ rooms: x.replace('.', '') })} /></div></Form>;
  if (k === 'entry') return <Form title="Attraction entry" {...f} patch={() => ({ entry: Object.fromEntries(e.entries.map((x) => [x.stopId, num(v.entry[x.stopId] ?? '')])) })}>
    <p className="text-dust">Per person. Enter 0 where entry is free.</p>{e.entries.length ? e.entries.map((x) => { const i = t.placeInfo?.[x.stopId]; return <Money key={x.stopId} label={x.name} value={v.entry[x.stopId] ?? ''} placeholder={i?.fee?.amount != null ? `${i.fee.amount} listed` : x.basis === 'rider' ? `${x.amount} reported` : 'Not known'} hint={i?.fee ? `${i.source}, ${niceDate(i.checkedAt.slice(0, 10))}: ${i.fee.text}` : x.basis === 'rider' ? `${cap(x.source!)}, ${niceDate(x.date)}` : undefined} onChange={(y) => set({ entry: { ...v.entry, [x.stopId]: y } })} />; }) : <p>No checkpoints in this trip.</p>}</Form>;
  const key = k as ExtraKey;
  return <Form title={COST_LABEL[key]} {...f} patch={() => ({ extras: { [key]: num(v.amount) == null ? null : { amount: num(v.amount)!, per: v.per } } })}>
    {key === 'tickets' && <p className="text-dust">Count both ways, and any taxi or bus from the station. Fares change, so use the price on your booking.</p>}{key === 'rental' && <p className="text-dust">Rent for all the days you keep it, without the refundable deposit.</p>}{key === 'local' && <p className="text-dust">Taxis, autos and local buses for about {Math.round(e.km)} km of sightseeing.</p>}
    {key === 'tolls' && <p className="text-dust">Two-wheelers are not charged at most national highway toll plazas. State roads and bridges can differ.</p>}
    <Money label="Amount for the whole trip (₹)" value={v.amount} onChange={(amount) => set({ amount })} hint="Enter 0 if there is nothing to pay. Leave empty to remove it." />
    {group && <Choice label="This amount is" options={[{ value: 'group', label: 'For everyone together' }, { value: 'rider', label: 'For each person' }]} value={v.per} onChange={(per) => set({ per })} />}</Form>;
}
function BudgetSheet({ c, ...f }: FormProps & { c: CostInputs }) {
  const [v, setV] = useState({ total: str(c.budget?.total), perPerson: str(c.budget?.perPerson), food: str(c.budget?.food), fuel: str(c.budget?.fuel) }), [stay, setStay] = useState(c.stayLevel ?? 'standard');
  return <Form title="Your budget" {...f} patch={() => ({ budget: { total: num(v.total), perPerson: num(v.perPerson), food: num(v.food), fuel: num(v.fuel) }, stayLevel: stay })}><p className="text-dust">Fill in only the limits you care about.</p><Money label="Whole trip (₹)" value={v.total} onChange={(total) => setV({ ...v, total })} /><Money label="Per person (₹)" value={v.perPerson} onChange={(perPerson) => setV({ ...v, perPerson })} /><div className="grid grid-cols-2 gap-3"><Money label="Food (₹)" value={v.food} onChange={(food) => setV({ ...v, food })} /><Money label="Fuel (₹)" value={v.fuel} onChange={(fuel) => setV({ ...v, fuel })} /></div><Choice label="Preferred rooms" options={LEVELS} value={stay} onChange={setStay} /></Form>;
}
function RiderSheet({ r, c, e, rented, ...f }: FormProps & { rented: boolean; r: RiderCost; c: CostInputs; e: CostEstimate }) {
  const s = c.riders?.[r.id], [v, setV] = useState({ mileage: str(s?.mileageKmpl), pillion: r.pillion, ownRoom: r.ownRoom, personal: str(s?.personal) });
  const toggle = (label: string, on: boolean, p: Partial<typeof v>) => <button type="button" role="switch" aria-checked={on} className="flex min-h-11 items-center gap-3" onClick={() => setV({ ...v, ...p })}><Tick on={on} />{label}</button>;
  return <Form title={r.name} {...f} patch={() => ({ riders: { [r.id]: { mileageKmpl: num(v.mileage), pillion: v.pillion, ownRoom: v.ownRoom, personal: num(v.personal) } } })}>
    {e.people > 1 && !e.lines.some((l) => l.key === 'local') && toggle('Riding pillion, no motorcycle of their own', v.pillion, { pillion: !v.pillion })}
    {!v.pillion && !e.lines.some((l) => l.key === 'local') && <Money label={`Mileage (km per ${e.fuelUnit})`} value={v.mileage} placeholder={str(r.mileageKmpl)} onChange={(mileage) => setV({ ...v, mileage })} hint={rented ? 'Ask the rental shop. It is not taken from your own motorcycle.' : 'Leave empty to use the motorcycle in the profile.'} />}
    {e.people > 1 && toggle('Wants a room to themselves', v.ownRoom, { ownRoom: !v.ownRoom })}
    <Money label="Personal expenses (₹)" value={v.personal} onChange={(personal) => setV({ ...v, personal })} hint="Shopping, activities or anything the others do not pay for." /></Form>;
}
