import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Navigation, Phone } from 'lucide-react';
import type { ChatMessage, Conversation, Facility, LatLng } from '@zuii/shared';
import { api, locate } from './api';
import { DestinationCard, plain, TripCard } from './cards';
import { ErrorNote, Spinner } from './ui';

const NEAR = /\b(near(est|by| me)?|closest|next (checkpoint|stop))\b/i;

/** Conversation state and sending, shared by Home and the trip workspace. */
export function useChat(initialId?: string, tripId?: string, onReply?: (c: Conversation) => void) {
  const [conv, setConv] = useState<Conversation>(), [pending, setPending] = useState<string>(), [error, setError] = useState<string>(), here = useRef<LatLng>(undefined);
  useEffect(() => {
    if (tripId) return;
    if (!initialId) { setConv(undefined); return; }
    if (conv?.id !== initialId) api.get<Conversation>(`/conversations/${initialId}`).then(setConv, (e) => setError(e.message));
  }, [initialId]);
  const send = async (text: string) => {
    if (pending || !text.trim()) return;
    setPending(text); setError(undefined);
    try {
      // Location is only asked for when the rider's own words call for it.
      if (/my (current )?location/i.test(text)) here.current = await locate();
      else if (NEAR.test(text)) here.current = await locate().catch(() => undefined);
      const c = await api.post<Conversation>('/chat', { text, conversationId: conv?.id, here: here.current, tripId });
      setConv(c); onReply?.(c);
    } catch (e) { setError((e as Error).message); } finally { setPending(undefined); }
  };
  return { conv, pending, error, send, reset: () => { setConv(undefined); setError(undefined); } };
}

export function Composer({ onSend, busy, placeholder }: { onSend(t: string): void; busy: boolean; placeholder: string }) {
  const [t, setT] = useState(''), go = () => { if (t.trim() && !busy) { onSend(t.trim()); setT(''); } };
  return <form onSubmit={(e) => { e.preventDefault(); go(); }} className="flex items-end gap-2 rounded-2xl border border-seam bg-panel p-1.5 pl-4 transition-colors focus-within:border-signal">
    <textarea rows={1} value={t} maxLength={1000} aria-label="Message ZUII" placeholder={placeholder} onChange={(e) => setT(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); go(); } }} className="field-sizing-content max-h-36 min-h-11 min-w-0 flex-1 resize-none bg-transparent py-2.5 text-base outline-none placeholder:text-dust" />
    <button type="submit" aria-label="Send" disabled={!t.trim() || busy} className="grid size-11 shrink-0 place-items-center rounded-xl bg-signal text-asphalt transition-colors hover:bg-ember">{busy ? <Spinner /> : <ArrowUp className="size-5" strokeWidth={2.5} />}</button>
  </form>;
}

export function Messages({ list, pending, error, onSend }: { list: ChatMessage[]; pending?: string; error?: string; onSend(t: string): void }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end', behavior: list.length > 2 ? 'smooth' : 'auto' }); }, [list.length, pending]);
  return <div className="space-y-6" aria-live="polite">
    {list.map((m, i) => <Bubble key={m.id} m={m} last={i === list.length - 1 && !pending} onSend={onSend} />)}
    {pending && <><Mine text={pending} /><div className="flex items-center gap-3 text-dust" role="status"><svg viewBox="0 0 64 6" className="h-1.5 w-16"><path d="M0 3h64" stroke="var(--color-signal)" strokeWidth="4" className="roadline" /></svg>Checking the roads</div></>}
    <ErrorNote>{error}</ErrorNote><div ref={end} className="h-px scroll-mb-40" />
  </div>;
}
const Mine = ({ text }: { text: string }) => <div className="flex justify-end"><p className="max-w-[85%] rounded-2xl rounded-br-md bg-seam px-4 py-2.5 whitespace-pre-wrap">{text}</p></div>;

function Bubble({ m, last, onSend }: { m: ChatMessage; last: boolean; onSend(t: string): void }) {
  if (m.role === 'rider') return <Mine text={m.text} />;
  return <div className="rise space-y-4">
    <p className="max-w-prose text-[17px] whitespace-pre-wrap">{m.text}</p>
    {!!m.changes?.length && <ul className="max-w-prose space-y-1 text-[15px] text-dust">{m.changes.map((c) => <li key={c} className="flex gap-2.5"><span className="mt-2.5 h-0.5 w-3 shrink-0 bg-signal" />{c}</li>)}</ul>}
    {!!m.recommendations?.length && <div className="rail -mx-5 snap-x px-5 pb-1 sm:mx-0 sm:px-0">{m.recommendations.map((r) => <DestinationCard key={r.destination.id} r={r} className="w-[78vw] max-w-72 shrink-0 snap-center" onPlan={last ? () => onSend(`Plan a trip to ${plain(r.destination.name)}`) : undefined} onReject={last ? () => onSend(`Not interested in ${plain(r.destination.name)}`) : undefined} />)}</div>}
    {m.trip && <div className="max-w-xl"><TripCard t={m.trip} /></div>}
    {!!m.facilities?.length && <div className="max-w-xl rounded-xl bg-tar px-4"><FacilityList items={m.facilities} /></div>}
    {last && !!m.chips?.length && <div className="flex flex-wrap gap-2">{m.chips.map((c) => <button key={c} type="button" className="chip" onClick={() => onSend(c)}>{c}</button>)}</div>}
  </div>;
}

export const FacilityList = ({ items, note = 'away' }: { items: Facility[]; note?: string }) => <ul className="divide-y divide-seam">{items.map((f) => <li key={f.id} className="flex items-center gap-2 py-3"><div className="min-w-0 flex-1"><p className="truncate font-medium">{f.name}</p><p className="truncate text-sm text-dust">{f.distanceKm} km {note}{f.address ? `, ${f.address}` : ''}</p></div>{f.phone && <a href={`tel:${f.phone.split(/[;,]/)[0]}`} aria-label={`Call ${f.name}`} className="grid size-11 shrink-0 place-items-center rounded-full bg-panel text-ember"><Phone className="size-5" /></a>}<a href={`https://www.google.com/maps/dir/?api=1&destination=${f.lat},${f.lng}`} target="_blank" rel="noreferrer" aria-label={`Directions to ${f.name}`} className="grid size-11 shrink-0 place-items-center rounded-full bg-panel text-ember"><Navigation className="size-5" /></a></li>)}</ul>;
