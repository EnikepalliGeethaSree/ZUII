import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ArrowLeft, Bookmark, CircleCheck, ExternalLink, Search, ThumbsDown } from 'lucide-react';
import { fmtMin, haversineKm, type Destination, type Recommendation, type RoadDistance, type Tag, type VisitedPlace } from '@zuii/shared';
import { api, locate } from '../api';
import { useUser } from '../auth';
import { DestinationCard } from '../cards';
import { PlanSheet } from '../PlanSheet';
import { TAG_LABELS } from '../labels';
import { MapView } from '../MapView';
import { Button, cap, cx, Empty, ErrorNote, IconButton, PageHead, Photo, RoadLoader, Tick, useAction, useLoad } from '../ui';
import { VisitedList } from './Visited';

const VIEWS = ['Discover', 'Near me', 'Saved', 'Visited'] as const;
export function Explore() {
  const user = useUser(), [view, setView] = useState<(typeof VIEWS)[number]>('Discover'), [here, setHere] = useState<{ lat: number; lng: number }>(), a = useAction();
  const l = useLoad<Recommendation[]>(view === 'Near me' && here ? `/destinations?lat=${here.lat}&lng=${here.lng}` : '/destinations');
  const [q, setQ] = useState(''), [tags, setTags] = useState<Tag[]>([]), [max, setMax] = useState(0), [all, setAll] = useState(false), [n, setN] = useState(18);
  const list = useMemo(() => (l.data ?? []).filter((r) => (view !== 'Discover' || all || !r.visited) && (view !== 'Saved' || r.saved) && tags.every((t) => r.destination.tags.includes(t)) && (!max || (r.road && r.road.km <= max)) && (!q || `${r.destination.name} ${r.destination.region} ${r.destination.attractions.map((x) => x.name).join(' ')}`.toLowerCase().includes(q.toLowerCase()))), [l.data, view, tags, max, q, all]);
  const change = (v: typeof view) => { if (v === 'Near me' && !here) void a.run('here', async () => { setHere(await locate()); setView(v); }); else setView(v); };
  return <main className="px-5 pt-4 pb-28 lg:px-12 lg:pt-8 lg:pb-12">
    <PageHead title="Explore" />
    <div className="rail -mx-5 mb-5 px-5" role="group" aria-label="View">{VIEWS.map((v) => <button key={v} type="button" aria-pressed={view === v} aria-busy={v === 'Near me' && a.busy === 'here'} className={cx('chip', view === v && 'border-chalk bg-chalk text-asphalt')} onClick={() => change(v)}>{v}</button>)}</div>
    {a.error && <div className="mb-5 max-w-xl"><ErrorNote>{a.error}</ErrorNote></div>}
    {view === 'Visited' ? <VisitedList /> : <>
      <div className="mb-6 space-y-3">
        <label className="relative block max-w-xl"><Search className="absolute top-3.5 left-4 size-5 text-dust" /><input className="field pl-12" placeholder="Destination, state or attraction" aria-label="Search destinations" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <div className="rail -mx-5 px-5 lg:flex-wrap">{(user.home || here) && [150, 300, 500].map((k) => <button key={k} type="button" aria-pressed={max === k} className={cx('chip', max === k && 'chip-on')} onClick={() => setMax(max === k ? 0 : k)}>Within {k} km</button>)}{TAG_LABELS.map((t) => { const on = tags.includes(t.value); return <button key={t.value} type="button" aria-pressed={on} className={cx('chip', on && 'chip-on')} onClick={() => setTags(on ? tags.filter((x) => x !== t.value) : [...tags, t.value])}>{t.label}</button>; })}</div>
        {view === 'Discover' && l.data?.some((r) => r.visited) && <button type="button" role="switch" aria-checked={all} className="flex min-h-11 items-center gap-3 text-[15px]" onClick={() => setAll(!all)}><Tick on={all} />Include places I have visited</button>}
      </div>
      {l.loading && !l.data ? <RoadLoader label="Measuring road distances" /> : l.error ? <ErrorNote>{l.error}</ErrorNote> : !list.length ? <Empty title={view === 'Saved' ? 'No saved places yet' : 'Nothing matches'}>{view === 'Saved' ? 'Open a destination and tap the bookmark to keep it here.' : 'Remove a filter, or ask ZUII on Home to plan a trip to any place by name.'}</Empty> : <>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">{list.slice(0, n).map((r) => <DestinationCard key={r.destination.id} r={r} />)}</div>
        {list.length > n && <div className="mt-8 text-center"><Button kind="quiet" onClick={() => setN(n + 18)}>Show more</Button></div>}</>}
    </>}
  </main>;
}

type Detail = Destination & { road?: RoadDistance; visited: boolean; saved: boolean; rejected: boolean };
export function DestinationPage() {
  const { id } = useParams(), nav = useNavigate(), user = useUser(), l = useLoad<Detail>(`/destinations/${id}`), [plan, setPlan] = useState(false), a = useAction();
  const d = l.data;
  const pins = useMemo(() => d ? [{ id: d.id, lat: d.lat, lng: d.lng, title: d.name, kind: 'end' as const }, ...d.attractions.map((x, i) => ({ id: x.id, lat: x.lat, lng: x.lng, title: x.name, label: String(i + 1), kind: 'stop' as const }))] : [], [d]);
  if (l.error) return <main className="p-5"><PageHead back="/explore" title="Not found" /><ErrorNote>{l.error}</ErrorNote></main>;
  if (!d) return <RoadLoader label="Loading destination" />;
  const toggle = (k: 'saved' | 'rejected') => a.run(k, async () => { const path = `/places/${k}/${d.id}`; await (d[k] ? api.del(path) : api.post(path)); l.set({ ...d, saved: false, rejected: false, [k]: !d[k] }); });
  const visited = () => a.run('visited', async () => {
    if (d.visited) { const p = await api.get<{ visited: VisitedPlace[] }>('/places'); for (const v of p.visited.filter((x) => x.placeId === d.id && x.kind === 'destination')) await api.del(`/places/visited/${v.id}`); } else await api.post('/places/visited', { place: { id: d.id, name: d.name, region: d.region, lat: d.lat, lng: d.lng } });
    l.set({ ...d, visited: !d.visited });
  });
  return <main className="pb-44 lg:pb-32">
    <section className="relative flex h-[56dvh] min-h-96 flex-col justify-between px-5 pt-3 pb-6 lg:px-12"><Photo eager photo={d.image} className="absolute inset-0 h-full w-full" /><div className="absolute inset-0 bg-linear-to-t from-asphalt via-asphalt/15 to-asphalt/50" />
      <div className="relative flex justify-between"><IconButton label="Back" className="bg-asphalt/70" onClick={() => nav(-1)}><ArrowLeft /></IconButton><IconButton label={d.saved ? 'Remove from saved' : 'Save'} aria-pressed={d.saved} className="bg-asphalt/70" onClick={() => void toggle('saved')}><Bookmark className={d.saved ? 'fill-signal text-signal' : ''} /></IconButton></div>
      <div className="relative"><p className="text-chalk/85">{d.region}</p><h1 className="text-6xl sm:text-8xl">{d.name}</h1></div></section>
    <div className="grid gap-10 px-5 pt-4 lg:grid-cols-[1.2fr_1fr] lg:px-12">
      <div className="space-y-8">
        <dl className="flex flex-wrap gap-x-10 gap-y-4">{d.road && user.home && <><Fact k={`By road from ${user.home.name}`} v={`${d.road.km} km`} /><Fact k="Riding time (estimate)" v={fmtMin(d.road.rideMin)} /></>}<Fact k="Best months" v={d.bestMonths.replace('-', ' to ')} /></dl>
        <p className="max-w-prose text-lg text-chalk/90">{d.description}</p>
        <div className="flex flex-wrap gap-2"><button type="button" aria-pressed={d.visited} className={cx('chip', d.visited && 'border-moss text-moss')} onClick={() => void visited()}><CircleCheck className="size-4" />{d.visited ? 'Visited' : 'I have been here'}</button><button type="button" aria-pressed={d.rejected} className={cx('chip', d.rejected && 'border-flare text-flare')} onClick={() => void toggle('rejected')}><ThumbsDown className="size-4" />{d.rejected ? 'Hidden from suggestions' : 'Not interested'}</button></div>
        <ErrorNote>{a.error}</ErrorNote>
        <section><h2 className="mb-4 text-3xl">Worth stopping for</h2><ul className="space-y-5">{d.attractions.map((x, i) => <li key={x.id} className="flex gap-4"><Photo photo={x.image} className="size-24 shrink-0 rounded-lg" /><div className="min-w-0"><h3 className="text-xl">{i + 1}. {x.name}</h3><p className="text-sm text-dust">{cap(x.category)}, {Math.round(haversineKm(d, x))} km from {d.name} in a straight line</p><p className="mt-1 line-clamp-2 text-[15px] text-chalk/85">{x.description}</p></div></li>)}</ul></section>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-dust"><a href={d.source} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">Text from Wikipedia, CC BY-SA 4.0<ExternalLink className="size-3.5" /></a><Link to="/credits" className="hover:underline">Photo credits</Link></p>
      </div>
      <div className="h-80 overflow-hidden rounded-xl lg:sticky lg:top-8 lg:h-[70dvh]"><MapView label={`Map of ${d.name}`} lines={NONE} pins={pins} fitKey={d.id} /></div>
    </div>
    <div className="fixed inset-x-0 bottom-[calc(4.1rem+env(safe-area-inset-bottom))] z-20 bg-linear-to-t from-asphalt from-60% to-transparent px-5 pt-8 pb-3 lg:bottom-0 lg:left-24 lg:px-12 lg:pb-6"><Button className="w-full sm:w-72" onClick={() => setPlan(true)}>Plan this ride</Button></div>
    {plan && <PlanSheet destination={{ id: d.id, name: d.name, region: d.region, lat: d.lat, lng: d.lng }} onClose={() => setPlan(false)} />}
  </main>;
}
const NONE: never[] = [];
const Fact = ({ k, v }: { k: string; v: string }) => <div><dt className="text-sm text-dust">{k}</dt><dd className="num mt-1 text-3xl">{v}</dd></div>;
