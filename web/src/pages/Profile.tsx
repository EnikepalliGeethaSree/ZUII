import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ChevronRight, LogOut, Plus, Siren, Trash2 } from 'lucide-react';
import type { EmergencyContact, Profile, TripSummary, VisitedPlace } from '@zuii/shared';
import { api } from '../api';
import { useSession, useUser } from '../auth';
import { EXPERIENCES, PREFS, TAG_LABELS } from '../labels';
import { Button, Choice, ErrorNote, Field, IconButton, PageHead, PlacePicker, rupees, Sheet, useAction, useLoad } from '../ui';
import { listDocs, clearDocs } from '../offline';
import { LanguagePicker, langName } from '../i18n/Picker';
import { DeviceReminders } from '../Reminders';
import { BikeFields, blankBike, TagPicker, toBike, type BikeForm } from './Welcome';
import { VisitedList } from './Visited';

type Panel = 'rider' | 'bike' | 'prefs' | 'safety' | 'visited' | 'delete' | 'lang' | 'remind' | 'out';
export function ProfilePage() {
  const u = useUser(), s = useSession(), [open, setOpen] = useState<Panel>(), trips = useLoad<TripSummary[]>('/trips'), places = useLoad<{ visited: VisitedPlace[] }>('/places'), a = useAction();
  const [docs, setDocs] = useState(0); useEffect(() => { void listDocs(u.id).then((x) => setDocs(x.length), () => {}); }, [u.id]);
  const done = trips.data?.filter((t) => t.status === 'completed') ?? [], km = done.reduce((n, t) => n + t.recordedKm, 0), b = u.motorcycle;
  const row = (p: Panel, title: string, sub: string) => <li key={p}><button type="button" className="flex min-h-18 w-full items-center gap-4 py-3 text-left hover:text-ember" onClick={() => setOpen(p)}><span className="min-w-0 flex-1"><span className="block font-semibold">{title}</span><span className="block truncate text-sm text-dust">{sub}</span></span><ChevronRight className="size-5 shrink-0 text-dust" /></button></li>;
  return <main className="mx-auto max-w-3xl px-5 pt-4 pb-28 lg:pt-8"><PageHead title={u.name}><p className="mt-1 text-dust">{u.email}</p></PageHead>
    {b && <p className="num mb-6 text-3xl text-signal">{b.brand} {b.model}</p>}
    <dl className="mb-8 flex flex-wrap gap-x-10 gap-y-4"><Stat k="Trips completed" v={String(done.length)} /><Stat k="Places visited" v={String(places.data?.visited.length ?? 0)} /><Stat k="Recorded by GPS" v={km ? `${Math.round(km)} km` : 'None yet'} /></dl>
    <Link to="/emergency" className="flex min-h-16 items-center gap-4 rounded-xl bg-flare/15 px-5 font-semibold text-flare"><Siren />Emergency help</Link>
    <ul className="mt-4 divide-y divide-seam">
      {row('rider', 'Rider details', [u.home?.name && `Rides start from ${u.home.name}`, u.phone].filter(Boolean).join(', ') || 'Add your starting point')}
      {row('bike', 'Motorcycle', b ? [b.engineCc && `${b.engineCc} cc`, b.mileageKmpl && `${b.mileageKmpl} km/l`, b.tankLitres && `${b.tankLitres} litre tank`, u.fuelPrice && `${rupees(u.fuelPrice)} a litre`].filter(Boolean).join(', ') || 'Add mileage for fuel estimates' : 'Add it for range and fuel estimates')}
      {row('prefs', 'Riding preferences', [EXPERIENCES.find((e) => e.value === u.experience)?.label, u.tags.map((t) => TAG_LABELS.find((x) => x.value === t)?.label).join(', ')].filter(Boolean).join('. ') || 'Tell ZUII what you enjoy')}
      {row('safety', 'Emergency contacts and medical', u.contacts.length ? u.contacts.map((c) => c.name).join(', ') : 'Add someone to call')}
      {row('visited', "Places I've visited", `${places.data?.visited.length ?? 0} places`)}
      <li><Link to="/documents" className="flex min-h-18 items-center gap-4 py-3 hover:text-ember"><span className="flex-1"><span className="block font-semibold">Tickets and documents</span><span className="text-sm text-dust">Kept on this phone only</span></span><ChevronRight className="size-5 text-dust" /></Link></li>
      {row('remind', 'Reminders', 'Trip, ticket and weather nudges on this phone')}
      {row('lang', 'Language', langName())}
      <li><Link to="/trips" className="flex min-h-18 items-center gap-4 py-3 hover:text-ember"><span className="flex-1"><span className="block font-semibold">Travel journal</span><span className="text-sm text-dust">Completed trips, notes and photos</span></span><ChevronRight className="size-5 text-dust" /></Link></li>
    </ul>
    <div className="mt-8 flex flex-wrap gap-3"><Button kind="quiet" busy={a.busy === 'out'} onClick={() => (docs ? setOpen('out') : void a.run('out', s.logout))}><LogOut className="size-5" />Sign out</Button><Button kind="line" className="text-flare" onClick={() => setOpen('delete')}>Delete account</Button></div>
    <p className="mt-6 text-sm text-dust">Signing out removes downloaded trips from this device. You can save them again without paying.</p>
    <Link to="/credits" className="mt-4 inline-block text-sm text-dust underline underline-offset-2">Photo credits</Link>
    {(open === 'rider' || open === 'bike' || open === 'prefs' || open === 'safety') && <EditSheet panel={open} onClose={() => setOpen(undefined)} />}
    {open === 'visited' && <Sheet title="Travel history" wide onClose={() => { setOpen(undefined); places.reload(); }}><VisitedList /></Sheet>}
    {open === 'lang' && <Sheet title="Language" onClose={() => setOpen(undefined)}><LanguagePicker /></Sheet>}
    {open === 'remind' && <Sheet title="Reminders" onClose={() => setOpen(undefined)}><DeviceReminders /></Sheet>}
    {open === 'out' && <Sheet title="Sign out" onClose={() => setOpen(undefined)}><p>{docs === 1 ? '1 document is' : `${docs} documents are`} stored on this phone and nowhere else.</p><p className="mt-2 text-dust">Kept documents are hidden until you sign in here again. Remove them if someone else uses this phone.</p><div className="mt-5 space-y-3"><Button className="w-full" busy={a.busy === 'out'} onClick={() => void a.run('out', s.logout)}>Keep them and sign out</Button><Button kind="line" className="w-full text-flare" busy={a.busy === 'wipe'} onClick={() => void a.run('wipe', async () => { await clearDocs(u.id); await s.logout(); })}>Remove them and sign out</Button></div></Sheet>}
    {open === 'delete' && <Sheet title="Delete your account?" onClose={() => setOpen(undefined)}><p>Your profile, trips, travel history, conversations, photos, place reports, saved documents and download purchases are deleted for good. Payment records are kept for accounting without your name.</p><div className="mt-5 space-y-3"><ErrorNote>{a.error}</ErrorNote><Button className="w-full bg-flare" busy={a.busy === 'del'} onClick={() => void a.run('del', s.removeAccount)}>Delete everything</Button><Button kind="quiet" className="w-full" onClick={() => setOpen(undefined)}>Keep my account</Button></div></Sheet>}
  </main>;
}
const Stat = ({ k, v }: { k: string; v: string }) => <div><dt className="text-sm text-dust">{k}</dt><dd className="num mt-1 text-4xl">{v}</dd></div>;

function EditSheet({ panel, onClose }: { panel: 'rider' | 'bike' | 'prefs' | 'safety'; onClose(): void }) {
  const u = useUser(), { setUser } = useSession(), a = useAction(), m = u.motorcycle, str = (n?: number) => (n ? String(n) : '');
  const [f, setF] = useState({ name: u.name, phone: u.phone ?? '', home: u.home ?? null, tags: u.tags, routePref: u.routePref, experience: u.experience, price: str(u.fuelPrice), blood: u.medical?.bloodGroup ?? '', med: u.medical?.notes ?? '' });
  const [bike, setBike] = useState<BikeForm>(m ? { brand: m.brand, model: m.model, category: m.category, engineCc: str(m.engineCc), mileageKmpl: str(m.mileageKmpl), tankLitres: str(m.tankLitres) } : blankBike), [cs, setCs] = useState<EmergencyContact[]>(u.contacts.length ? u.contacts : [{ name: '', phone: '' }]);
  const body = (): Partial<Profile> => panel === 'rider' ? { name: f.name, phone: f.phone, home: f.home } : panel === 'bike' ? { motorcycle: toBike(bike), ...(Number(f.price) ? { fuelPrice: Number(f.price) } : {}) } : panel === 'prefs' ? { tags: f.tags, routePref: f.routePref, experience: f.experience } : { contacts: cs.filter((c) => c.name.trim() || c.phone.trim()), medical: { bloodGroup: f.blood.trim() || undefined, notes: f.med.trim() || undefined } };
  const save = async () => { if (await a.run('s', async () => setUser(await api.patch<Profile>('/me', body())))) onClose(); };
  const set = (i: number, p: Partial<EmergencyContact>) => setCs(cs.map((c, k) => (k === i ? { ...c, ...p } : c)));
  return <Sheet title={{ rider: 'Rider details', bike: 'Motorcycle', prefs: 'Riding preferences', safety: 'Emergency details' }[panel]} onClose={onClose}><div className="space-y-5">
    {panel === 'rider' && <><Field label="Name"><input className="field" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field><Field label="Phone (optional)"><input className="field" type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field><div><p className="mb-1.5 text-sm font-medium text-dust">Rides start from</p><PlacePicker value={f.home} onChange={(home) => setF({ ...f, home })} /></div></>}
    {panel === 'bike' && <><BikeFields value={bike} onChange={setBike} /><Field label="Fuel price near you (₹ a litre)" hint="Used for trip cost. Without it, ZUII assumes ₹105 and says so."><input className="field" inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value.replace(/[^\d.]/g, '') })} /></Field></>}
    {panel === 'prefs' && <><TagPicker value={f.tags} onChange={(tags) => setF({ ...f, tags })} /><Choice label="Route preference" options={PREFS} value={f.routePref} onChange={(routePref) => setF({ ...f, routePref })} /><Choice label="Riding experience" options={EXPERIENCES} value={f.experience} onChange={(experience) => setF({ ...f, experience })} /></>}
    {panel === 'safety' && <>{cs.map((c, i) => <div key={i} className="flex items-end gap-2"><Field label="Name"><input className="field" value={c.name} onChange={(e) => set(i, { name: e.target.value })} /></Field><Field label="Phone"><input className="field" type="tel" value={c.phone} onChange={(e) => set(i, { phone: e.target.value })} /></Field><IconButton label="Remove contact" onClick={() => setCs(cs.filter((_, k) => k !== i))}><Trash2 /></IconButton></div>)}{cs.length < 5 && <Button kind="line" onClick={() => setCs([...cs, { name: '', phone: '' }])}><Plus className="size-4" />Add contact</Button>}<Field label="Blood group"><input className="field" maxLength={10} value={f.blood} onChange={(e) => setF({ ...f, blood: e.target.value })} /></Field><Field label="Allergies or conditions" hint="Kept on this device too, so it opens without signal."><textarea className="field py-3" rows={3} maxLength={500} value={f.med} onChange={(e) => setF({ ...f, med: e.target.value })} /></Field></>}
    <ErrorNote>{a.error}</ErrorNote><Button className="w-full" busy={a.busy === 's'} onClick={() => void save()}>Save</Button></div></Sheet>;
}
