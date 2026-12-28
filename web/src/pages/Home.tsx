import { useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { History, SquarePen, Trash2 } from 'lucide-react';
import type { Recommendation, TripSummary } from '@zuii/shared';
import { api } from '../api';
import { useUser } from '../auth';
import { DestinationCard, plain, TripCard } from '../cards';
import { Composer, Messages, useChat } from '../Chat';
import { ErrorNote, IconButton, Logo, niceDate, Photo, Sheet, useLoad } from '../ui';

const ASKS = ['I have this weekend free. Where can I go?', 'A peaceful mountain ride within 300 km', 'Three days by the coast', 'Somewhere with waterfalls'];

export function Home() {
  const { id } = useParams(), nav = useNavigate(), user = useUser(), [hist, setHist] = useState(false);
  const chat = useChat(id, undefined, (c) => { if (c.id !== id) nav(`/chat/${c.id}`); });
  const open = !!id || !!chat.pending;
  const top = <div className="flex items-center justify-between"><Link to="/" className="lg:hidden"><Logo className="w-20" /></Link><div className="ml-auto flex">{open && <IconButton label="New conversation" onClick={() => { chat.reset(); nav('/'); }}><SquarePen /></IconButton>}<IconButton label="Recent conversations" onClick={() => setHist(true)}><History /></IconButton></div></div>;
  return <>
    {open ? <main className="mx-auto flex min-h-dvh max-w-3xl flex-col px-5 pt-3 pb-24 lg:pb-0">
      <div className="sticky top-0 z-10 -mx-5 bg-asphalt/95 px-5 py-1 backdrop-blur">{top}</div>
      <div className="flex-1 py-4 pb-10"><Messages list={chat.conv?.messages ?? []} pending={chat.pending} error={chat.error} onSend={chat.send} /></div>
      <div className="sticky bottom-[calc(4.1rem+env(safe-area-inset-bottom))] bg-linear-to-t from-asphalt from-70% to-transparent pt-6 pb-3 lg:bottom-0 lg:pb-5"><Composer onSend={chat.send} busy={!!chat.pending} placeholder="Ask, change or refine anything" /></div>
    </main> : <Start name={user.name.split(' ')[0]!} top={top} onSend={chat.send} error={chat.error} />}
    {hist && <Recent onClose={() => setHist(false)} />}
  </>;
}

function Start({ name, top, onSend, error }: { name: string; top: ReactNode; onSend(t: string): void; error?: string }) {
  const user = useUser(), dest = useLoad<Recommendation[]>('/destinations'), trips = useLoad<TripSummary[]>('/trips');
  const picks = useMemo(() => (dest.data ?? []).filter((r) => !r.visited && (!user.home || (r.road && r.road.km > 40))).sort((a, b) => score(b, user.tags) - score(a, user.tags)).slice(0, 8), [dest.data, user]);
  const hero = picks[new Date().getDate() % Math.max(1, Math.min(4, picks.length))], next = trips.data?.find((t) => t.status === 'active') ?? trips.data?.find((t) => t.status === 'confirmed');
  return <main className="pb-28 lg:pb-12">
    <section className="relative flex min-h-[74dvh] flex-col px-5 pt-3 pb-8 lg:px-12">
      <div className="absolute inset-0 overflow-hidden">{hero && <Photo eager photo={hero.destination.image} className="drift h-full w-full" />}<div className="absolute inset-0 bg-linear-to-t from-asphalt via-asphalt/50 to-asphalt/50" /></div>
      <div className="relative">{top}</div>
      <div className="relative mt-auto w-full max-w-2xl">
        <h1 className="rise text-6xl sm:text-7xl">Where to next, {name}?</h1>
        <div className="mt-6"><Composer onSend={onSend} busy={false} placeholder="Three days free, somewhere quiet" /></div>
        {error && <div className="mt-3"><ErrorNote>{error}</ErrorNote></div>}
        <div className="rail -mx-5 mt-4 px-5 sm:mx-0 sm:flex-wrap sm:px-0">{ASKS.map((a) => <button key={a} type="button" className="chip bg-asphalt/60 backdrop-blur" onClick={() => onSend(a)}>{a}</button>)}</div>
        {hero && <Link to={`/explore/${hero.destination.id}`} className="mt-5 inline-block text-sm text-chalk/80 hover:underline">Pictured: {hero.destination.name}{hero.road && user.home ? `, ${hero.road.km} km from ${user.home.name}` : ''}</Link>}
      </div>
    </section>
    <div className="space-y-10 px-5 lg:px-12">
      {next && <section><h2 className="mb-4 text-3xl">{next.status === 'active' ? 'You are on this ride' : 'Coming up'}</h2><div className="max-w-2xl"><TripCard t={next} /></div></section>}
      {picks.length > 0 && <section><h2 className="mb-4 text-3xl">{user.home ? `New rides from ${user.home.name}` : 'Places to ride to'}</h2><div className="rail -mx-5 snap-x scroll-px-5 px-5 lg:-mx-12 lg:scroll-px-12 lg:px-12">{picks.map((r) => <DestinationCard key={r.destination.id} r={r} className="w-64 shrink-0 snap-start" onPlan={() => onSend(`Plan a trip to ${plain(r.destination.name)}`)} />)}</div>{!user.home && <p className="mt-3 text-dust">Add your starting point in <Link to="/profile" className="text-ember underline">Profile</Link> to see road distances.</p>}</section>}
    </div>
  </main>;
}
const score = (r: Recommendation, tags: string[]) => r.destination.tags.filter((t) => tags.includes(t)).length * 2 - (r.road ? Math.abs(r.road.km - 250) / 120 : 3);

function Recent({ onClose }: { onClose(): void }) {
  const l = useLoad<{ id: string; title: string; updatedAt: string }[]>('/conversations'), nav = useNavigate();
  return <Sheet title="Recent conversations" onClose={onClose}>{l.data?.length === 0 && <p className="py-6 text-dust">Nothing yet. Ask ZUII where to ride and it will show up here.</p>}<ErrorNote>{l.error}</ErrorNote>
    <ul className="divide-y divide-seam">{l.data?.map((c) => <li key={c.id} className="flex items-center"><button type="button" className="min-w-0 flex-1 py-3 text-left" onClick={() => { onClose(); nav(`/chat/${c.id}`); }}><p className="truncate font-medium">{c.title}</p><p className="text-sm text-dust">{niceDate(c.updatedAt)}</p></button><IconButton label={`Delete ${c.title}`} onClick={() => void api.del(`/conversations/${c.id}`).then(l.reload)}><Trash2 /></IconButton></li>)}</ul></Sheet>;
}
