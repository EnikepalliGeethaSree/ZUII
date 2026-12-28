import { useState } from 'react';
import { Copy, MessageCircle } from 'lucide-react';
import type { Trip } from '@zuii/shared';
import { api } from './api';
import { Button, ErrorNote, Sheet, useAction } from './ui';

export function ShareSheet({ t, setTrip, onClose }: { t: Trip; setTrip(t: Trip): void; onClose(): void }) {
  const a = useAction(), [copied, setCopied] = useState(false), link = t.shareCode ? `${location.origin}/s/${t.shareCode}` : '';
  const turn = (on: boolean) => a.run(on ? 'on' : 'off', async () => { setTrip(await api.post<Trip>(`/trips/${t.id}/share`, { on })); setCopied(false); });
  return <Sheet title="Share this trip" onClose={onClose}><div className="space-y-5">
    <p>Family and friends can see the plan without an account. They cannot change it.</p>
    <div className="grid grid-cols-2 gap-4 text-[15px]"><div><h3 className="mb-1 text-xl text-moss">They see</h3><p>Your first name, dates, route, places, timings and where you stay each night.</p></div><div><h3 className="mb-1 text-xl text-amber">They never see</h3><p>Where you are now, your exact starting point, costs, notes, contacts or documents.</p></div></div>
    <ErrorNote>{a.error}</ErrorNote>
    {link ? <><input readOnly className="field" aria-label="Trip link" value={link} onFocus={(e) => e.target.select()} />
      <a className="btn-primary w-full" href={`https://wa.me/?text=${encodeURIComponent(`${t.name}\n${link}`)}`} target="_blank" rel="noreferrer"><MessageCircle className="size-5" />Send on WhatsApp</a>
      <Button kind="quiet" className="w-full" onClick={() => void a.run('copy', async () => { await navigator.clipboard.writeText(link); setCopied(true); })}><Copy className="size-5" />{copied ? 'Copied' : 'Copy link'}</Button>
      <p className="text-sm text-dust">Anyone who has the link can open it, even if it is forwarded. It follows your changes until you stop sharing.</p>
      <Button kind="line" className="w-full text-flare" busy={a.busy === 'off'} onClick={() => void turn(false)}>Stop sharing</Button></>
      : <Button className="w-full" busy={a.busy === 'on'} onClick={() => void turn(true)}>Create a view-only link</Button>}
  </div></Sheet>;
}
