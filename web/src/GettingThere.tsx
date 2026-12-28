import { useEffect, useState } from 'react';
import { Bike, Bus, ExternalLink, TrainFront } from 'lucide-react';
import { compareTravel, transitLinks, WAY_LABEL, type Access, type Fares, type Place, type TravelFacts, type Way } from '@zuii/shared';
import { api } from './api';
import { cx, Field, rupees, Tick } from './ui';

export interface Going { way: Way; rental: boolean; arrive: string; leave: string; fare: string; rent: string }
export const goingBy = (a?: Access): Going => ({ way: a?.by ?? 'ride', rental: a?.rental ?? true, arrive: hhmm(a?.arriveMin), leave: hhmm(a?.leaveMin), fare: '', rent: '' });
const hhmm = (m?: number) => (m == null ? '' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
const mins = (s: string) => { const [h, m] = s.split(':').map(Number); return s && h !== undefined && m !== undefined ? h * 60 + m : undefined; };
const digits = (s: string) => s.replace(/[^\d.]/g, ''), cash = (s: string) => (s === '' || Number.isNaN(Number(s)) ? undefined : Number(s));
export const toAccess = (g: Going): Access | undefined => { if (g.way === 'ride') return undefined; const arriveMin = mins(g.arrive), leaveMin = mins(g.leave); return { by: g.way, rental: g.rental, ...(arriveMin != null ? { arriveMin } : {}), ...(leaveMin != null ? { leaveMin } : {}) }; };
export const toFares = (g: Going) => (g.way === 'ride' ? {} : { fare: cash(g.fare), rentalPerDay: g.rental ? cash(g.rent) : undefined });
const ICON = { ride: Bike, train: TrainFront, bus: Bus };
const TONE = { good: ['Suits you', 'text-moss'], stretch: ['A stretch', 'text-amber'], no: ['Too far', 'text-flare'], depends: ['Check times', 'text-dust'] } as const;

/** Ride, train or bus, side by side, with only what is known. */
export function GettingThere({ origin, destination, days, startDate, value: g, onChange, prices = true }: { origin?: Place | null; destination: Place; days: number; startDate?: string; value: Going; onChange(g: Going): void; prices?: boolean }) {
  const [facts, setFacts] = useState<TravelFacts>(), [err, setErr] = useState(''), [fares, setFares] = useState<Fares>({});
  useEffect(() => { if (!origin) return; let live = true; setFacts(undefined); setErr(''); api.post<TravelFacts>('/travel', { origin: { id: origin.id, name: origin.name, lat: origin.lat, lng: origin.lng }, destination: { id: destination.id, name: destination.name, lat: destination.lat, lng: destination.lng }, startDate: startDate || undefined }).then((f) => live && setFacts(f), (e) => live && setErr(e.message)); return () => { live = false; }; }, [origin?.lat, origin?.lng, destination.lat, destination.lng, startDate]);
  const set = (p: Partial<Going>) => { const n = { ...g, ...p }; if (n.way !== 'ride') setFares((f) => ({ ...f, [n.way]: cash(n.fare), rentalPerDay: n.rental ? cash(n.rent) : 0 })); onChange(n); };
  const c = facts && compareTravel(facts, days, fares), links = origin && transitLinks(origin, destination);
  return <section className="space-y-4" aria-label="Getting there"><p className="text-sm font-medium text-dust">Getting there</p>
    {c && <p className="rounded-lg bg-panel px-4 py-3" role="status"><b className="block">{c.headline}</b><span className="text-[15px] text-dust">{c.reason}</span></p>}
    {err && <p className="text-sm text-dust">The comparison is not available right now. You can still choose.</p>}
    <div className="space-y-2" role="radiogroup" aria-label="How to get there">{(['ride', 'train', 'bus'] as Way[]).map((way) => { const o = c?.options.find((x) => x.by === way), Icon = ICON[way], on = g.way === way; return <button key={way} type="button" role="radio" aria-checked={on} onClick={() => set({ way, fare: fares[way as 'train']?.toString() ?? '' })} className={cx('flex w-full gap-3 rounded-xl border p-4 text-left transition-colors', on ? 'border-signal bg-signal/10' : 'border-seam hover:border-dust')}><Icon className={cx('mt-0.5 size-6 shrink-0', on ? 'text-signal' : 'text-dust')} /><span className="min-w-0 flex-1"><span className="flex flex-wrap items-baseline justify-between gap-x-3"><span className="text-lg font-semibold">{WAY_LABEL[way]}</span>{o && <span className={cx('text-sm font-medium', TONE[o.verdict][1])}>{TONE[o.verdict][0]}</span>}</span>{o && <><span className="mt-0.5 block text-sm text-dust">{o.why.join(' ')}</span><span className="mt-1.5 block text-sm">{o.costEach != null && <b>{rupees(o.costEach)} each. </b>}<span className="text-dust">{o.costNote}</span></span></>}</span></button>; })}</div>
    {g.way !== 'ride' && <div className="space-y-4 rounded-xl bg-panel p-4">
      <p className="text-[15px]">ZUII has no train or bus timetable. Look up your {g.way}, then add the details here.</p>
      {links && <div className="flex flex-wrap gap-2">{([[g.way === 'train' ? 'IRCTC' : 'redBus', links[g.way]], ['Routes on Google Maps', links.directions], ...(g.rental ? [['Bike rentals there', links.rental]] : [])] as [string, string][]).map(([n, u]) => <a key={n} className="chip" href={u} target="_blank" rel="noreferrer">{n}<ExternalLink className="size-4" /></a>)}</div>}
      <button type="button" role="switch" aria-checked={g.rental} className="flex min-h-11 items-center gap-3 text-left" onClick={() => set({ rental: !g.rental })}><Tick on={g.rental} />Rent a motorcycle there</button>
      <div className="grid grid-cols-2 items-end gap-3"><Field label={`Reach ${destination.name}, day 1`}><input type="time" className="field" value={g.arrive} onChange={(e) => set({ arrive: e.target.value })} /></Field><Field label={`Leave ${destination.name}, day ${days}`}><input type="time" className="field" value={g.leave} onChange={(e) => set({ leave: e.target.value })} /></Field>
        {prices && <><Field label="Ticket, one way (₹)"><input className="field" inputMode="decimal" value={g.fare} onChange={(e) => set({ fare: digits(e.target.value) })} /></Field>{g.rental && <Field label="Bike rent per day (₹)"><input className="field" inputMode="decimal" value={g.rent} onChange={(e) => set({ rent: digits(e.target.value) })} /></Field>}</>}</div>
      <p className="text-sm text-dust">Use the times you reach and leave {destination.name} itself. The nearest station or bus stand can be hours away. Leave anything you do not know empty.</p></div>}
  </section>;
}
