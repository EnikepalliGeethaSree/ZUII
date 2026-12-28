import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Phone } from 'lucide-react';
import { fmtMin, journeyPath, type OfflinePackage, type Payment } from '@zuii/shared';
import { api } from '../api';
import { getPackage, listPackages, savePackage } from '../offline';
import { saveBlob } from '../pay';
import { CostSummary, Missing } from './CostTab';
import { Wallet } from './Documents';
import { Roadbook } from '../roadbook';
import { Button, Empty, ErrorNote, niceDate, PageHead, RoadLoader, rupees, Tick, useAction, useLoad } from '../ui';

const PAY = { created: 'Not paid', paid: 'Paid', failed: 'Failed' };
export function Downloads() {
  const [local, setLocal] = useState<OfflinePackage[]>(), pays = useLoad<Payment[]>('/payments'), a = useAction();
  const load = () => listPackages().then(setLocal, () => setLocal([]));
  useEffect(() => { void load(); }, []);
  return <main className="mx-auto max-w-3xl px-5 pt-4 pb-28 lg:pt-8"><PageHead back="/trips" title="Downloads" /><ErrorNote>{a.error}</ErrorNote>
    <section><h2 className="mb-3 text-3xl">On this device</h2>{!local ? <RoadLoader label="Opening storage" /> : local.length ? <ul className="space-y-2">{local.map((p) => <li key={p.trip.id}><Link to={`/downloads/${p.trip.id}`} className="block rounded-xl bg-tar p-5 hover:bg-panel"><h3 className="text-2xl">{p.trip.name}</h3><p className="text-sm text-dust">{Math.round(p.trip.journey.totals.distanceKm)} km, saved {niceDate(p.generatedAt)}. Opens without internet.</p></Link></li>)}</ul> : <Empty title="Nothing saved yet">Confirm a trip, then choose Download to keep it for places without signal.</Empty>}</section>
    <section className="mt-10"><h2 className="mb-3 text-3xl">Purchases</h2>{pays.data ? pays.data.length ? <ul className="divide-y divide-seam">{pays.data.map((p) => <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-4"><div className="min-w-0 flex-1"><p className="font-semibold">{p.tripName}</p><p className="text-sm text-dust">{rupees(p.amountPaise / 100)}, {niceDate(p.createdAt)}, <span className={p.status === 'paid' ? 'text-moss' : p.status === 'failed' ? 'text-flare' : ''}>{PAY[p.status]}</span>{p.error ? `. ${p.error}` : ''}</p></div>{p.status === 'paid' ? <><Button kind="quiet" className="min-h-11 px-4" busy={a.busy === p.id} onClick={() => void a.run(p.id, async () => { await savePackage(await api.get(`/trips/${p.tripId}/download/package`)); await load(); })}>Save again</Button><Button kind="line" className="min-h-11 px-4" onClick={() => void a.run('pdf', async () => saveBlob(await api.blob(`/trips/${p.tripId}/download/pdf`), 'zuii-trip.pdf'))}>PDF</Button></> : <Link to={`/trips/${p.tripId}`} className="text-ember">Open trip</Link>}</li>)}</ul> : <p className="text-dust">No purchases. Each trip download is ₹9, once.</p> : <p className="text-dust">{pays.error ?? 'Loading'}</p>}</section>
  </main>;
}

/** Reads only from the device, so it works with no signal. */
export function OfflineTrip() {
  const { id } = useParams(), [p, setP] = useState<OfflinePackage | null>();
  useEffect(() => { getPackage(id!).then((x) => setP(x ?? null), () => setP(null)); }, [id]);
  if (p === undefined) return <RoadLoader label="Opening saved trip" />;
  if (!p) return <main className="p-5"><PageHead back="/downloads" title="Not on this device" /><p className="text-dust">Save it again from your purchases while you are online.</p></main>;
  const j = p.trip.journey;
  return <main className="mx-auto max-w-3xl px-5 pt-4 pb-28 lg:pt-8"><PageHead back="/downloads" title={p.trip.name}><p className="mt-2 text-dust">{Math.round(j.totals.distanceKm)} km, about {fmtMin(j.totals.rideMin)} riding. Saved {niceDate(p.generatedAt)}.</p></PageHead>
    <Sketch p={p} /><p className="mt-2 text-sm text-dust">Route line only. This is not navigation, and it does not reroute.</p>
    <div className="mt-10 space-y-12">{j.days.map((d, i) => <section key={i}><h2 className="mb-5 text-4xl">Day {i + 1}</h2><Roadbook day={d} index={i} info={p.trip.placeInfo} facts={p.reports} /></section>)}</div>
    {p.cost && <section className="mt-12"><h2 className="mb-3 text-3xl">Estimated cost</h2><CostSummary e={p.cost} /><Missing e={p.cost} /></section>}
    <section className="mt-12"><h2 className="mb-1 text-3xl">Tickets and documents</h2><Wallet trip={p.trip} /></section>
    <section className="mt-12"><h2 className="mb-3 text-3xl">Emergency</h2><div className="flex flex-wrap gap-2">{[...p.emergency.numbers.map((n) => ({ n: n.label, p: n.number })), ...p.emergency.contacts.map((c) => ({ n: c.name, p: c.phone }))].map((c) => <a key={c.p + c.n} href={`tel:${c.p}`} className="chip min-h-12"><Phone className="size-4 text-flare" />{c.n} <b>{c.p}</b></a>)}</div></section>
    <section className="mt-12"><h2 className="mb-3 text-3xl">Checklist</h2><ul className="grid gap-2 sm:grid-cols-2">{p.trip.checklist.map((c) => <li key={c.id} className="flex items-center gap-3"><Tick on={c.done} />{c.label}</li>)}</ul></section><p className="mt-10 text-sm text-dust">{p.attribution.join('. ')}.</p></main>;
}
function Sketch({ p }: { p: OfflinePackage }) {
  const v = useMemo(() => { const j = p.trip.journey, line = journeyPath(j), path = line.length > 1 ? line : [j.spec.destination, j.spec.destination], k = Math.cos((path[0]!.lat * Math.PI) / 180), X = path.map((q) => q.lng * k), Y = path.map((q) => -q.lat), x0 = Math.min(...X), y0 = Math.min(...Y), w = Math.max(...X) - x0 || 0.01, h = Math.max(...Y) - y0 || 0.01, s = Math.min(560 / w, 280 / h), ox = (640 - w * s) / 2, oy = (360 - h * s) / 2, at = (q: { lat: number; lng: number }) => [ox + (q.lng * k - x0) * s, oy + (-q.lat - y0) * s] as const; return { d: 'M' + path.map((q) => at(q).map((n) => n.toFixed(1)).join(' ')).join('L'), stops: j.days.flatMap((d) => d.stops).map((q, i) => ({ i, at: at(q), n: q.name })), ends: (j.spec.access ? [j.spec.destination] : [j.spec.origin, j.spec.destination]).map((q) => ({ at: at(q), n: q.name })) }; }, [p]);
  return <svg viewBox="0 0 640 360" className="w-full rounded-xl bg-tar" role="img" aria-label="Sketch of the saved route"><path d={v.d} fill="none" stroke="#ff5a0a" strokeWidth="4" strokeLinejoin="round" />{v.stops.map((s) => <circle key={s.i} cx={s.at[0]} cy={s.at[1]} r="5" fill="#0c0a09" stroke="#ffb547" strokeWidth="3"><title>{s.n}</title></circle>)}{v.ends.map((e) => <g key={e.n}><circle cx={e.at[0]} cy={e.at[1]} r="7" fill="#f6f1eb" /><text x={e.at[0] > 480 ? e.at[0] - 12 : e.at[0] + 12} textAnchor={e.at[0] > 480 ? 'end' : 'start'} y={e.at[1] + 5} fill="#f6f1eb" fontSize="17" fontWeight="600">{e.n}</text></g>)}</svg>;
}
