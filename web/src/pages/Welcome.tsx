import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ArrowRight } from 'lucide-react';
import type { Motorcycle, Place, Profile, RoutePref, Tag } from '@zuii/shared';
import { api } from '../api';
import { useSession, useUser } from '../auth';
import { Button, Choice, cx, ErrorNote, Field, Logo, PlacePicker, useAction } from '../ui';
import { LanguageButton } from '../i18n/Picker';
import { SCENES } from '../scenes';
import { BIKES, EXPERIENCES, PREFS, TAG_LABELS } from '../labels';


export function Welcome() {
  const [step, setStep] = useState(() => (localStorage.getItem('zuii.seen') ? 3 : 0));
  useEffect(() => { if (step === 3) localStorage.setItem('zuii.seen', '1'); }, [step]);
  const s = SCENES[Math.min(step, 2)]!;
  return <main className="relative min-h-dvh overflow-hidden bg-asphalt">
    <img key={s.file} src={`/scenes/${s.file}.jpg`} alt="" className="drift absolute inset-0 h-full w-full object-cover" />
    <div className="absolute inset-0 bg-linear-to-t from-asphalt via-asphalt/55 to-asphalt/25" />
    <div className="relative mx-auto flex min-h-dvh max-w-6xl flex-col px-6 pt-8 pb-10 lg:px-12">
      <div className="flex items-center justify-between"><Logo className="w-28" /><div className="flex items-center gap-1"><LanguageButton />{step < 3 && <button type="button" className="min-h-11 px-2 text-[15px] font-medium" onClick={() => setStep(3)}>Skip</button>}</div></div>
      {step < 3 ? <div key={step} className="rise mt-auto max-w-xl">
        <h1 className="text-6xl sm:text-8xl">{s.title}</h1><p className="mt-5 max-w-md text-lg text-chalk/85">{s.text}</p>
        <div className="mt-10 flex items-center justify-between gap-6"><div className="flex gap-2" role="img" aria-label={`Screen ${step + 1} of 3`}>{SCENES.map((x, i) => <span key={x.file} className={cx('h-1 rounded-full transition-all duration-300', i === step ? 'w-10 bg-signal' : 'w-5 bg-chalk/35')} />)}</div><Button onClick={() => setStep(step + 1)}>{step === 2 ? 'Get started' : 'Next'}<ArrowRight className="size-5" /></Button></div>
      </div> : <SignIn />}
      {step === 3 && <Link to="/credits" className="mt-6 text-xs text-chalk/60 hover:underline">Photo credits</Link>}
    </div>
  </main>;
}

function SignIn() {
  const s = useSession(), a = useAction(), fb = s.config.auth === 'firebase';
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('register'), [f, setF] = useState({ name: '', email: '', password: '' }), [sent, setSent] = useState(false);
  const on = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const submit = (e: FormEvent) => { e.preventDefault(); void a.run('go', async () => { if (mode === 'login') await s.login(f.email, f.password); else if (mode === 'register') await s.register(f.name.trim(), f.email, f.password); else { await s.reset(f.email); setSent(true); } }); };
  const go = (m: typeof mode) => { setMode(m); a.setError(undefined); setSent(false); };
  return <div className="rise mt-auto w-full max-w-md lg:my-auto lg:ml-auto lg:rounded-2xl lg:bg-tar/90 lg:p-8">
    <h1 className="mb-6 text-5xl">{{ login: 'Welcome back', register: 'Create your account', reset: 'Reset your password' }[mode]}</h1>
    <form onSubmit={submit} className="space-y-4">
      {mode === 'register' && <Field label="Name"><input className="field" required autoComplete="name" value={f.name} onChange={on('name')} /></Field>}
      <Field label="Email"><input className="field" type="email" required autoComplete="email" value={f.email} onChange={on('email')} /></Field>
      {mode !== 'reset' && <Field label="Password" hint={mode === 'register' ? 'At least 8 characters' : undefined}><input className="field" type="password" required minLength={mode === 'register' ? 8 : 1} autoComplete={mode === 'register' ? 'new-password' : 'current-password'} value={f.password} onChange={on('password')} /></Field>}
      <ErrorNote>{a.error}</ErrorNote>{sent && <p role="status" className="text-moss">If that email has an account, a reset link is on its way.</p>}
      <Button type="submit" busy={a.busy === 'go'} className="w-full">{{ login: 'Sign in', register: 'Create account', reset: 'Send reset link' }[mode]}</Button>
      {fb && mode !== 'reset' && <Button kind="line" busy={a.busy === 'google'} className="w-full" onClick={() => void a.run('google', s.google)}>Continue with Google</Button>}
    </form>
    <div className="mt-4 flex flex-wrap justify-between gap-x-4 text-[15px]">
      <button type="button" className="min-h-11 text-dust" onClick={() => go(mode === 'login' ? 'register' : 'login')}>{mode === 'login' ? <>New here? <b className="text-chalk">Create an account</b></> : <>Have an account? <b className="text-chalk">Sign in</b></>}</button>
      {fb && mode === 'login' && <button type="button" className="min-h-11 text-dust" onClick={() => go('reset')}>Forgot password</button>}
    </div>
  </div>;
}

export function Setup() {
  const user = useUser(), { setUser } = useSession(), a = useAction(), [step, setStep] = useState(0);
  const [p, setP] = useState<{ name: string; phone: string; home?: Place; tags: Tag[]; routePref?: RoutePref; experience?: Profile['experience'] }>({ name: user.name, phone: user.phone ?? '', tags: user.tags });
  const [bike, setBike] = useState<BikeForm>(blankBike);
  const save = () => a.run('save', async () => { const m = toBike(bike); setUser(await api.patch<Profile>('/me', { name: p.name.trim() || user.name, phone: p.phone.trim() || undefined, home: p.home, tags: p.tags, routePref: p.routePref, experience: p.experience, motorcycle: m ?? undefined, onboarded: true })); });
  const steps = [
    { title: 'You and your start', body: <><Field label="Name"><input className="field" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></Field><Field label="Phone (optional)" hint="Never verified and never shared."><input className="field" type="tel" value={p.phone} onChange={(e) => setP({ ...p, phone: e.target.value })} /></Field><div><p className="mb-1.5 text-sm font-medium text-dust">Where do your rides usually start?</p><PlacePicker value={p.home} onChange={(home) => setP({ ...p, home })} /></div></> },
    { title: 'Your motorcycle', body: <><p className="text-dust">This sets your fuel stops, range and daily distance. You can skip it and add it later.</p><BikeFields value={bike} onChange={setBike} /></> },
    { title: 'How you like to ride', body: <><TagPicker value={p.tags} onChange={(tags) => setP({ ...p, tags })} /><Choice label="Route preference" options={PREFS} value={p.routePref} onChange={(routePref) => setP({ ...p, routePref })} /><Choice label="Riding experience (optional)" options={EXPERIENCES} value={p.experience} onChange={(experience) => setP({ ...p, experience })} /></> },
  ];
  const s = steps[step]!;
  return <main className="mx-auto flex min-h-dvh max-w-lg flex-col px-6 py-8">
    <div className="flex items-center justify-between"><Logo className="w-24" /><span className="num text-xl text-dust">{step + 1} / 3</span></div>
    <div className="mt-4 h-1 overflow-hidden rounded-full bg-panel"><div className="h-full bg-signal transition-[width] duration-300" style={{ width: `${((step + 1) / 3) * 100}%` }} /></div>
    <div key={step} className="rise flex-1 space-y-6 py-10"><h1 className="text-5xl">{s.title}</h1>{s.body}<ErrorNote>{a.error}</ErrorNote></div>
    <div className="flex gap-3">{step > 0 && <Button kind="quiet" onClick={() => setStep(step - 1)}>Back</Button>}<Button className="flex-1" busy={a.busy === 'save'} onClick={() => (step < 2 ? setStep(step + 1) : void save())}>{step < 2 ? 'Continue' : 'Start riding'}</Button></div>
  </main>;
}

export interface BikeForm { brand: string; model: string; engineCc: string; mileageKmpl: string; tankLitres: string; category?: Motorcycle['category'] }
export const blankBike: BikeForm = { brand: '', model: '', engineCc: '', mileageKmpl: '', tankLitres: '' };
const n = (s: string) => (s.trim() && Number.isFinite(+s) ? +s : undefined);
export const toBike = (b: BikeForm): Motorcycle | null => b.brand.trim() && b.model.trim() ? { brand: b.brand.trim(), model: b.model.trim(), category: b.category ?? 'other', engineCc: n(b.engineCc), mileageKmpl: n(b.mileageKmpl), tankLitres: n(b.tankLitres) } : null;
export function BikeFields({ value: b, onChange }: { value: BikeForm; onChange(b: BikeForm): void }) {
  const inp = (k: Exclude<keyof BikeForm, 'category'>, label: string, ph?: string, num?: boolean) => <Field label={label}><input className="field" value={b[k]} placeholder={ph} inputMode={num ? 'decimal' : undefined} onChange={(e) => onChange({ ...b, [k]: num ? e.target.value.replace(/[^\d.]/g, '') : e.target.value })} /></Field>;
  return <><div className="grid grid-cols-2 gap-3">{inp('brand', 'Brand', 'Royal Enfield')}{inp('model', 'Model', 'Himalayan 450')}</div><Choice label="Type" options={BIKES} value={b.category} onChange={(category) => onChange({ ...b, category })} /><div className="grid grid-cols-3 items-end gap-3">{inp('engineCc', 'Engine (cc)', undefined, true)}{inp('mileageKmpl', 'Mileage (km/l)', undefined, true)}{inp('tankLitres', 'Tank (litres)', undefined, true)}</div></>;
}
export function TagPicker({ value, onChange, label = 'What pulls you out on a ride?' }: { value: Tag[]; onChange(t: Tag[]): void; label?: string }) {
  return <fieldset><legend className="mb-2 text-sm font-medium text-dust">{label}</legend><div className="flex flex-wrap gap-2">{TAG_LABELS.map((t) => { const on = value.includes(t.value); return <button key={t.value} type="button" aria-pressed={on} className={cx('chip', on && 'chip-on')} onClick={() => onChange(on ? value.filter((x) => x !== t.value) : [...value, t.value])}>{t.label}</button>; })}</div></fieldset>;
}
