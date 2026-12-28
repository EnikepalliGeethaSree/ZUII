import { Bookmark, CircleCheck, Mountain, ThumbsDown } from 'lucide-react';
import { Link } from 'react-router';
import { fmtMin, type Recommendation, type TripSummary } from '@zuii/shared';
import { RATING } from './labels';
import { cx, niceDate, Photo, Button, cap } from './ui';

export const plain = (name: string) => name.replace(/\s*\(.*\)/, '');
export function DestinationCard({ r, onPlan, onReject, className }: { r: Recommendation; onPlan?(): void; onReject?(): void; className?: string }) {
  const d = r.destination;
  return <article className={cx('flex flex-col overflow-hidden rounded-xl bg-tar', className)}>
    <Link to={`/explore/${d.id}`} className="group relative block aspect-[4/3] overflow-hidden">
      <Photo photo={d.image} className="h-full w-full transition-transform duration-500 group-hover:scale-[1.04]" />
      <div className="absolute inset-0 bg-linear-to-t from-asphalt/90 via-asphalt/10 to-transparent" />
      <div className="absolute top-3 right-3 flex gap-2">{r.visited && <span className="inline-flex items-center gap-1 rounded-full bg-asphalt/80 px-2.5 py-1 text-xs font-medium text-moss"><CircleCheck className="size-3.5" />Visited</span>}{r.saved && <span className="rounded-full bg-asphalt/80 p-1.5 text-ember"><Bookmark className="size-3.5 fill-current" aria-label="Saved" /></span>}</div>
      <div className="absolute inset-x-4 bottom-3 flex items-end justify-between gap-3"><div className="min-w-0"><h3 className="text-[27px]">{d.name}</h3><p className="text-sm text-chalk/80">{d.region}</p></div>{r.road && <div className="shrink-0 text-right"><p className="num text-2xl">{r.road.km}<span className="ml-1 text-sm">km</span></p><p className="text-xs text-chalk/80">about {fmtMin(r.road.rideMin)}</p></div>}</div>
    </Link>
    {(onPlan || onReject) && <div className="flex flex-1 flex-col gap-3 p-4">
      <p className="line-clamp-2 text-[15px] text-chalk/90">{r.why.length ? `${cap(r.why.join(', '))}.` : d.description}</p>
      <p className="flex items-start gap-2 text-sm text-dust"><Mountain className="mt-0.5 size-4 shrink-0" /><span className="line-clamp-1">{d.attractions.slice(0, 3).map((a) => a.name).join(', ')}</span></p>
      <div className="mt-auto flex gap-2">{onPlan && <Button className="flex-1 px-3" onClick={onPlan}>Plan this ride</Button>}{onReject && <Button kind="quiet" className="px-4" aria-label={`Not interested in ${d.name}`} title="Not interested" onClick={onReject}><ThumbsDown className="size-5" /></Button>}</div>
    </div>}
  </article>;
}

const STATUS = { draft: 'Draft', confirmed: 'Confirmed', active: 'Riding now', completed: 'Completed' };
export function TripCard({ t }: { t: TripSummary }) {
  return <Link to={`/trips/${t.id}`} className="group flex overflow-hidden rounded-xl bg-tar transition-colors hover:bg-panel">
    <Photo photo={t.image} className="w-28 shrink-0 sm:w-44" />
    <div className="min-w-0 flex-1 p-4">
      <p className="flex flex-wrap gap-x-3 text-sm font-medium"><span className={t.status === 'active' ? 'text-signal' : 'text-dust'}>{STATUS[t.status]}</span>{t.by && <span className="text-dust">By {t.by}</span>}{t.isGroup && <span className="text-dust">Group</span>}{t.hasProposal && <span className="text-amber">Change waiting</span>}</p>
      <h3 className="mt-1 truncate text-2xl">{t.name}</h3>
      <p className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm text-dust"><span><b className="num text-lg text-chalk">{Math.round(t.distanceKm)}</b> km</span><span><b className="num text-lg text-chalk">{t.days}</b> day{t.days > 1 ? 's' : ''}</span>{t.status === 'completed' ? <span>{niceDate(t.completedAt)}</span> : <span className={RATING[t.rating].tone}>{RATING[t.rating].label}</span>}{t.startDate && t.status !== 'completed' && <span>{niceDate(t.startDate)}</span>}</p>
    </div>
  </Link>;
}
