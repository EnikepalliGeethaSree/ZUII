import { useMemo, type ReactNode } from 'react';
import { BedDouble, Clock, Coffee, Flag, Users } from 'lucide-react';
import { daySchedule, decodePolyline, factsLine, fmtClock, fmtMin, type Checkpoint, type Journey, type JourneyDay, type PlaceFacts, type PlaceInfo } from '@zuii/shared';
import type { Line, Pin } from './MapView';
import { cap, cx, niceDate, Photo } from './ui';

/** Map content comes from the same journey object the roadbook prints, so the two cannot disagree. */
export function useJourneyMap(j: Journey, day: number | null, onStop?: (id: string) => void): { lines: Line[]; pins: Pin[] } {
  return useMemo(() => {
    const lines: Line[] = j.days.map((d, i) => ({ path: d.legs.flatMap((l) => decodePolyline(l.geometry)), color: i % 2 ? '#ffb547' : '#ff5a0a', dim: day !== null && day !== i }));
    let n = 0;
    const pins: Pin[] = j.days.flatMap((d, i) => d.stops.map((s): Pin => { n++; return { id: s.id, lat: s.lat, lng: s.lng, label: String(n), title: s.name, kind: day !== null && day !== i ? 'skipped' : s.status === 'completed' ? 'done' : s.status === 'skipped' ? 'skipped' : 'stop', onClick: onStop && (() => onStop(s.id)) }; }));
    const seen = new Set<string>();
    for (const d of j.days) if (d.overnight && d.end.name !== j.spec.destination.name && !seen.has(d.end.name)) { seen.add(d.end.name); pins.push({ id: `n-${d.end.name}`, lat: d.end.lat, lng: d.end.lng, label: 'N', title: `Overnight: ${d.end.name}`, kind: 'night' }); }
    if (!j.spec.access) pins.push({ id: 'origin', ...at(j.spec.origin), label: 'S', title: `Start: ${j.spec.origin.name}`, kind: 'end' });
    pins.push({ id: 'dest', ...at(j.spec.destination), label: 'D', title: `Destination: ${j.spec.destination.name}`, kind: 'end' });
    return { lines, pins };
  }, [j, day]);
}
const at = (p: { lat: number; lng: number }) => ({ lat: p.lat, lng: p.lng });

/** The day as a rally roadbook: running kilometres down the left, what is there on the right. */
export function Roadbook({ day, index, action, info, facts, onFood, night }: { facts?: Record<string, PlaceFacts>; day: JourneyDay; index: number; action?(s: Checkpoint): ReactNode; info?: Record<string, PlaceInfo>; onFood?(km: number): void; night?: ReactNode }) {
  if (!day.legs.length) return <div className="rounded-xl bg-tar p-5"><p className="text-dust">An open day in {day.start.name}. Nothing is scheduled, so rest or explore.</p>{night && <div className="mt-3">{night}</div>}</div>;
  const rows = daySchedule(day);
  return <ol className="relative" aria-label={`Day ${index + 1} roadbook`}>
    <Row km={0} top title={day.start.name} sub={`Leave ${fmtClock(day.departMin)}`} />
    {rows.map(({ leg: l, km, stop, arriveMin, leaveMin, breaks }, i) => { const last = i === rows.length - 1; return <li key={i} className="contents">
      <div className="grid grid-cols-[4.25rem_1fr] gap-x-6"><span /><div className="space-y-1 border-l-2 border-dashed border-signal/70 py-4 pl-6 text-sm text-dust"><p>{Math.round(l.distanceKm)} km, about {fmtMin(l.rideMin)}{(l.highwayShare ?? 0) > 0.6 ? ', mostly highway' : ''}</p>{breaks.map((b, n) => <p key={n} className="flex flex-wrap items-center gap-x-2"><Coffee className="size-4 shrink-0" />{b.kind === 'lunch' ? 'Lunch' : 'Rest'} about {fmtClock(b.atMin)}, {b.min} min{b.kind === 'lunch' && onFood && <button type="button" className="min-h-11 font-medium text-ember" onClick={() => onFood(km - l.distanceKm / 2)}>Find places</button>}</p>)}</div></div>
      {stop ? <Row km={km} status={stop.status} title={stop.name} sub={`${cap(stop.category)}. Arrive ${fmtClock(arriveMin)}, leave ${fmtClock(leaveMin)}`} photo={stop} info={info?.[stop.id]} facts={facts?.[stop.id]}>{action?.(stop)}</Row> : <Row km={km} title={l.to} sub={last ? `Arrive about ${fmtClock(arriveMin)}${day.overnight ? ' and stay the night' : ''}` : `About ${fmtClock(arriveMin)}`} end={last} night={day.overnight && last}>{last ? night : null}</Row>}
    </li>; })}
  </ol>;
}
const Seen = ({ f }: { f?: PlaceFacts }) => { const l = factsLine(f); return l ? <p className="flex gap-2 text-chalk"><Users className="mt-0.5 size-4 shrink-0 text-moss" /><span>{l.text}, {niceDate(l.latest)}</span></p> : null; };
function Row({ km, title, sub, status, photo, info, facts, children, end, night, top }: { facts?: PlaceFacts; info?: PlaceInfo; km: number; title: string; sub: string; status?: Checkpoint['status']; photo?: Checkpoint; children?: ReactNode; end?: boolean; night?: boolean; top?: boolean }) {
  return <div className="grid grid-cols-[4.25rem_1fr] gap-x-6">
    <p className="pt-0.5 text-right"><span className="num text-[28px]">{km < 100 ? km.toFixed(1) : Math.round(km)}</span><span className="block text-xs text-dust">km</span></p>
    <div className={cx('relative pl-6', !end && 'border-l-2 border-dashed border-signal/70', end && 'border-l-2 border-transparent')}>
      <span className={cx('absolute top-1 -left-[11px] grid size-5 place-items-center rounded-full ring-4 ring-asphalt', status === 'completed' ? 'bg-moss' : status === 'skipped' ? 'bg-seam' : top || end ? 'bg-chalk text-asphalt' : 'bg-signal')}>{end && (night ? <BedDouble className="size-3" /> : <Flag className="size-3" />)}</span>
      <div className="flex gap-4"><div className="min-w-0 flex-1"><h3 className={cx('text-2xl', status === 'skipped' && 'text-dust line-through')}>{title}</h3><p className="mt-0.5 text-sm text-dust">{status === 'completed' ? 'Completed' : status === 'skipped' ? 'Skipped' : sub}</p></div>{photo?.image && <Photo photo={photo.image} className="size-20 shrink-0 rounded-lg sm:h-28 sm:w-40" />}</div>
      {photo && <p className="mt-2 line-clamp-3 max-w-prose text-[15px] text-chalk/85">{photo.description}</p>}
      {photo && <div className="mt-2 space-y-0.5 text-sm text-dust"><Seen f={facts} />{info?.hours || info?.fee ? <p className="flex gap-2"><Clock className="mt-0.5 size-4 shrink-0" /><span>{[info.hours && `Hours: ${info.hours}`, info.fee && `Entry: ${info.fee.text}`].filter(Boolean).join('. ')} <a className="underline underline-offset-2" href={info.url} target="_blank" rel="noreferrer">{info.source}, checked {niceDate(info.checkedAt.slice(0, 10))}</a></span></p> : <p>{info ? `Opening hours and entry fee are not listed on ${info.source}.` : 'Opening hours and entry fee have not been checked.'} Confirm before you go.</p>}<p><a className="underline-offset-2 hover:underline" href={`https://www.openstreetmap.org/?mlat=${photo.lat}&mlon=${photo.lng}#map=15/${photo.lat}/${photo.lng}`} target="_blank" rel="noreferrer">{photo.lat.toFixed(5)}, {photo.lng.toFixed(5)}</a></p></div>}{children && <div className="mt-1 -ml-2.5 flex flex-wrap items-center gap-1">{children}</div>}
    </div>
  </div>;
}
