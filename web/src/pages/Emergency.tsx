import { useState } from 'react';
import { Link } from 'react-router';
import { Phone } from 'lucide-react';
import { EMERGENCY_NUMBERS, type Facility, type LatLng } from '@zuii/shared';
import { api, locate } from '../api';
import { useUser } from '../auth';
import { FacilityList } from '../Chat';
import { Button, ErrorNote, PageHead, useAction } from '../ui';

export function Emergency() {
  const u = useUser(), a = useAction(), [list, setList] = useState<Facility[]>(), [at, setAt] = useState<LatLng>();
  const find = (kind: 'medical' | 'mechanic') => a.run(kind, async () => { const p = await locate(); setAt(p); setList(await api.get<Facility[]>(`/facilities?kind=${kind}&lat=${p.lat}&lng=${p.lng}`)); });
  return <main className="mx-auto max-w-2xl px-5 pt-4 pb-28 lg:pt-8"><PageHead back title="Emergency" />
    <a href="tel:112" className="flex items-center justify-between rounded-xl bg-flare px-6 py-6 text-asphalt"><span><span className="block font-semibold">Call all emergencies</span><span className="num text-6xl">112</span></span><Phone className="size-10" /></a>
    <p className="mt-3 text-sm text-dust">ZUII does not contact emergency services for you. These buttons open your phone's dialler.</p>
    <div className="mt-5 grid grid-cols-3 gap-3">{EMERGENCY_NUMBERS.slice(1).map((n) => <a key={n.number} href={`tel:${n.number}`} className="rounded-xl bg-panel p-4"><span className="num block text-3xl">{n.number}</span><span className="text-sm text-dust">{n.label}</span></a>)}</div>
    <section className="mt-8"><h2 className="mb-3 text-3xl">Where you are</h2>{at ? <p className="text-lg">Read this out: <b className="num text-2xl">{at.lat.toFixed(5)}, {at.lng.toFixed(5)}</b></p> : <Button kind="line" busy={a.busy === 'pos'} onClick={() => void a.run('pos', async () => setAt(await locate()))}>Show my coordinates</Button>}</section>
    <section className="mt-8"><h2 className="mb-3 text-3xl">Your contacts</h2>{u.contacts.length ? <ul className="space-y-2">{u.contacts.map((c) => <li key={c.phone}><a href={`tel:${c.phone}`} className="flex min-h-16 items-center justify-between rounded-xl bg-panel px-5"><span><b>{c.name}</b><span className="block text-sm text-dust">{[c.relation, c.phone].filter(Boolean).join(', ')}</span></span><Phone className="text-ember" /></a></li>)}</ul> : <p className="text-dust">No contacts saved. <Link to="/profile" className="text-ember underline">Add them in Profile</Link> so they are here without signal.</p>}{(u.medical?.bloodGroup || u.medical?.notes) && <p className="mt-4">{u.medical.bloodGroup && <>Blood group <b>{u.medical.bloodGroup}</b>. </>}{u.medical.notes}</p>}</section>
    <section className="mt-8"><h2 className="mb-3 text-3xl">Help nearby</h2><p className="mb-3 text-dust">Needs internet and your location. Distances are in a straight line.</p><div className="flex gap-3"><Button kind="quiet" busy={a.busy === 'medical'} onClick={() => void find('medical')}>Hospitals</Button><Button kind="quiet" busy={a.busy === 'mechanic'} onClick={() => void find('mechanic')}>Mechanics</Button></div><div className="mt-4 space-y-3"><ErrorNote>{a.error}</ErrorNote>{list && (list.length ? <FacilityList items={list.slice(0, 10)} /> : <p>None listed within 30 km. Call 112 for urgent help.</p>)}</div></section>
  </main>;
}
