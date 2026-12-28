import { useEffect, useState } from 'react';
import { BellRing } from 'lucide-react';
import { remindersFor, type Trip } from '@zuii/shared';
import { api } from './api';
import { useSession } from './auth';
import { pushState, remindersOff, remindersOn, type PushState } from './push';
import { Button, ErrorNote, Field, Sheet, useAction } from './ui';

const SAY: Record<PushState, string> = {
  on: 'Reminders are on for this phone.', off: 'Get a notification before you leave, and when rain is forecast.', blocked: 'Notifications are blocked for ZUII. Allow them in your browser settings, then come back.',
  install: 'On an iPhone, add ZUII to your home screen first: tap Share, then Add to Home Screen. Open it from there and switch reminders on.', unsupported: 'This browser cannot receive reminders from ZUII. They still show here.',
};
export function DeviceReminders() {
  const { config } = useSession(), a = useAction(), [state, setState] = useState<PushState>(), [msg, setMsg] = useState('');
  useEffect(() => { void pushState().then(setState, () => setState('unsupported')); }, []);
  if (!config.pushKey) return <p className="text-dust">Notifications are not set up on this server yet. Reminders still show on each trip.</p>;
  if (!state) return <p className="text-dust">Checking this phone</p>;
  return <div className="space-y-3"><p className={state === 'on' ? 'text-moss' : 'text-dust'}>{SAY[state]}</p><ErrorNote>{a.error}</ErrorNote>{msg && <p role="status">{msg}</p>}
    {state === 'off' && <Button busy={a.busy === 'on'} onClick={() => void a.run('on', async () => setState(await remindersOn(config.pushKey!)))}><BellRing className="size-5" />Turn on reminders</Button>}
    {state === 'on' && <div className="flex flex-wrap gap-2"><Button kind="quiet" busy={a.busy === 'test'} onClick={() => void a.run('test', async () => setMsg((await api.post<{ sent: boolean }>('/push/test')).sent ? 'Sent. It should appear in a moment.' : 'The test could not be delivered. Turn reminders off and on again.'))}>Send a test</Button><Button kind="line" busy={a.busy === 'off'} onClick={() => void a.run('off', async () => { await remindersOff(); setMsg(''); setState('off'); })}>Turn off</Button></div>}</div>;
}

const when = (at: number) => new Date(at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
export function ReminderSection({ t, setTrip }: { t: Trip; setTrip(t: Trip): void }) {
  const [open, setOpen] = useState(false), by = t.journey.spec.access?.by, list = remindersFor(t).filter((r) => r.at > Date.now()), draft = t.status === 'draft';
  return <section><div className="flex items-center justify-between"><h2 className="text-3xl">Reminders</h2>{by && <Button kind="line" className="min-h-11 px-4" onClick={() => setOpen(true)}>{t.travel?.outAt || t.travel?.homeAt ? 'Change times' : by === 'train' ? 'Add train times' : 'Add bus times'}</Button>}</div>
    {draft || !t.journey.spec.startDate ? <p className="mt-2 text-dust">{draft ? 'Confirm this trip, with a start date, to get reminders.' : 'Set a start date to get reminders.'}</p> : <><ul className="mt-3 space-y-3">{list.slice(0, 5).map((r) => <li key={r.id}><p className="text-sm text-dust">{when(r.at)}</p><p className="font-semibold">{r.title}</p><p className="text-[15px] text-dust">{r.body}</p></li>)}</ul>{!list.length && <p className="mt-2 text-dust">No reminders left for this trip.</p>}<div className="mt-4 rounded-xl bg-tar p-4"><DeviceReminders /></div></>}
    {open && by && <TimesSheet t={t} by={by} setTrip={setTrip} onClose={() => setOpen(false)} />}</section>;
}
function TimesSheet({ t, by, setTrip, onClose }: { t: Trip; by: 'train' | 'bus'; setTrip(t: Trip): void; onClose(): void }) {
  const [out, setOut] = useState(t.travel?.outAt ?? ''), [home, setHome] = useState(t.travel?.homeAt ?? ''), a = useAction();
  const save = async () => { if (await a.run('s', async () => setTrip(await api.patch<Trip>(`/trips/${t.id}`, { travel: { ...(out ? { outAt: out } : {}), ...(home ? { homeAt: home } : {}) } })))) onClose(); };
  return <Sheet title={by === 'train' ? 'Your train times' : 'Your bus times'} onClose={onClose}><div className="space-y-5"><p className="text-dust">Copy these from your ticket. They are used for reminders only and do not change your plan.</p><Field label={by === 'train' ? 'Train from home leaves' : 'Bus from home leaves'}><input type="datetime-local" className="field" value={out} onChange={(e) => setOut(e.target.value)} /></Field><Field label={by === 'train' ? 'Train back leaves' : 'Bus back leaves'}><input type="datetime-local" className="field" value={home} onChange={(e) => setHome(e.target.value)} /></Field><ErrorNote>{a.error ?? (out && home && home <= out ? 'The way back leaves before the way there.' : undefined)}</ErrorNote><Button className="w-full" busy={a.busy === 's'} disabled={!!out && !!home && home <= out} onClick={() => void save()}>Save</Button></div></Sheet>;
}
