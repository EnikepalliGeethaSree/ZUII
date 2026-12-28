import { useState } from 'react';
import { WEEKDAYS, type PlaceFacts, type ReportInput, type Trip } from '@zuii/shared';
import { api } from './api';
import { Button, cx, ErrorNote, Field, Sheet, today, useAction, useLoad } from './ui';

export interface Reps { facts: Record<string, PlaceFacts>; mine: Record<string, ReportInput> }
export const useReports = (tripId: string) => useLoad<Reps>(`/trips/${tripId}/reports`);

export function ReportSheet({ t, stop, reps, onClose }: { t: Trip; stop: { id: string; name: string }; reps: ReturnType<typeof useReports>; onClose(): void }) {
  const m = reps.data?.mine[stop.id], str = (n?: number | null) => (n == null ? '' : String(n)), num = (s: string) => (s.trim() === '' || Number.isNaN(Number(s)) ? null : Number(s)), a = useAction();
  const [f, setF] = useState({ fee: str(m?.fee), parking: str(m?.parking), open: m?.open ?? '', close: m?.close ?? '', closedOn: m?.closedOn ?? [], seenOn: m?.seenOn ?? t.completedAt?.slice(0, 10) ?? today() }), set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const path = `/trips/${t.id}/reports/${encodeURIComponent(stop.id)}`, done = async (k: string, fn: () => Promise<Reps>) => { if (await a.run(k, async () => reps.set(await fn()))) onClose(); }, empty = !f.fee && !f.parking && !f.open && !f.close && !f.closedOn.length;
  const money = (k: 'fee' | 'parking', label: string) => <Field label={label}><input className="field" inputMode="decimal" value={f[k]} onChange={(e) => set({ [k]: e.target.value.replace(/[^\d.]/g, '') })} /></Field>;
  return <Sheet title={stop.name} onClose={onClose}><form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void done('s', () => api.post<Reps>(path, { fee: num(f.fee), parking: num(f.parking), open: f.open || null, close: f.close || null, closedOn: f.closedOn, seenOn: f.seenOn })); }}>
    <p className="text-dust">Share only what you saw or paid. Enter 0 if it was free, and leave the rest empty.</p>
    <div className="grid grid-cols-2 items-end gap-3">{money('fee', 'Entry for one person (₹)')}{money('parking', 'Motorcycle parking (₹)')}<Field label="Opens at"><input type="time" className="field" value={f.open} onChange={(e) => set({ open: e.target.value })} /></Field><Field label="Closes at"><input type="time" className="field" value={f.close} onChange={(e) => set({ close: e.target.value })} /></Field></div>
    <fieldset><legend className="mb-2 text-sm font-medium text-dust">Closed on</legend><div className="flex flex-wrap gap-2">{WEEKDAYS.map((d, i) => { const on = f.closedOn.includes(i); return <button key={d} type="button" aria-pressed={on} className={cx('chip', on && 'chip-on')} onClick={() => set({ closedOn: on ? f.closedOn.filter((x) => x !== i) : [...f.closedOn, i] })}>{d}</button>; })}</div></fieldset>
    <Field label="When were you there?"><input type="date" required max={today()} className="field" value={f.seenOn} onChange={(e) => set({ seenOn: e.target.value })} /></Field>
    <p className="text-sm text-dust">Other riders see this with the date. Your name is never shown.</p><ErrorNote>{a.error}</ErrorNote>
    <Button type="submit" className="w-full" disabled={empty} busy={a.busy === 's'}>Share with riders</Button>{m && <Button kind="line" className="w-full" busy={a.busy === 'd'} onClick={() => void done('d', () => api.del<Reps>(path))}>Remove my report</Button>}
  </form></Sheet>;
}
