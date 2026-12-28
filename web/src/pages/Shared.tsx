import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { MapPinned } from 'lucide-react';
import { allStops, dayDate, dayTitle, fmtMin, TYPE_LABEL, type SharedTrip } from '@zuii/shared';
import { MapView } from '../MapView';
import { Roadbook, useJourneyMap } from '../roadbook';
import { Button, Logo, niceDate, Photo, RoadLoader, useLoad } from '../ui';

/** What family and friends open from a link. No account, and nothing here can change the trip. */
export function Shared() {
  const { code } = useParams(), l = useLoad<SharedTrip>(`/shared/${encodeURIComponent(code!)}`), [map, setMap] = useState(false);
  if (l.error) return <main className="mx-auto grid min-h-dvh max-w-md place-content-center gap-4 p-6 text-center"><Logo className="mx-auto w-28" /><h1 className="text-4xl">This trip cannot be opened</h1><p className="text-dust">The link may have been switched off. Ask the person who sent it for a new one.</p><Link to="/" className="btn-primary">Open ZUII</Link></main>;
  if (!l.data) return <RoadLoader label="Opening trip" />;
  const t = l.data, j = t.journey, a = j.spec.access;
  return <main className="pb-16">
    <section className="relative px-5 pt-5 pb-6 lg:px-12"><div className="absolute inset-0 overflow-hidden"><Photo eager photo={t.image} className="h-full w-full opacity-60" /><div className="absolute inset-0 bg-linear-to-t from-asphalt via-asphalt/70 to-asphalt/40" /></div>
      <div className="relative mx-auto max-w-3xl"><Logo className="mb-20 w-24" /><p className="text-lg">{t.by} shared this trip with you</p><h1 className="mt-1 text-5xl sm:text-7xl">{j.spec.destination.name}</h1><p className="mt-2 text-lg text-chalk/85">{a ? `By ${a.by}` : TYPE_LABEL[j.spec.type]} from {j.spec.origin.name}{j.spec.startDate ? `, ${niceDate(j.spec.startDate)}` : ''}</p>{!t.confirmed && <p className="mt-2 text-amber">Still being planned, so it may change.</p>}
        <p className="mt-5 flex flex-wrap gap-x-8 gap-y-1"><span><b className="num text-3xl">{Math.round(j.totals.distanceKm)}</b> km</span><span><b className="num text-3xl">{j.days.length}</b> {j.days.length === 1 ? 'day' : 'days'}</span><span><b className="num text-3xl">{allStops(j).length}</b> places</span></p></div></section>
    <div className="mx-auto max-w-3xl space-y-12 px-5 pt-6 lg:px-0">
      <section>{map ? <ShareMap t={t} /> : <Button kind="quiet" onClick={() => setMap(true)}><MapPinned className="size-5" />Show the map</Button>}<p className="mt-2 text-sm text-dust">This is the plan, not a live position.{t.hiddenKm > 0 && ` The first ${t.hiddenKm} km around the start are left out.`}</p></section>
      {j.days.map((d, i) => <section key={i}><h2 className="text-4xl">Day {i + 1}{dayDate(j, i) && <span className="ml-3 text-2xl text-dust">{niceDate(dayDate(j, i))}</span>}</h2><p className="mt-1 mb-5 text-dust">{dayTitle(j, i)}. {Math.round(d.distanceKm)} km, {fmtMin(d.rideMin)} on the road.</p><Roadbook day={d} index={i} /></section>)}
      <section className="rounded-xl bg-tar p-6"><h2 className="text-3xl">Plan your own trip</h2><p className="mt-1 mb-4 text-dust">Tell ZUII where you want to go. Planning is free.</p><Link to="/" className="btn-primary">Open ZUII</Link></section>
      <Link to="/credits" className="text-xs text-dust hover:underline">Photo credits</Link>
    </div></main>;
}
function ShareMap({ t }: { t: SharedTrip }) { const m = useJourneyMap(t.journey, null); return <div className="h-[55dvh] overflow-hidden rounded-xl"><MapView label="Trip map" lines={m.lines.filter((x) => x.path.length > 1)} pins={m.pins} fitKey="shared" /></div>; }
