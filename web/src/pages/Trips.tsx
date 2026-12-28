import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Download } from 'lucide-react';
import type { TripSummary } from '@zuii/shared';
import { TripCard } from '../cards';
import { Button, cx, Empty, ErrorNote, PageHead, RoadLoader, useLoad } from '../ui';

const TABS: { label: string; test(t: TripSummary): boolean; empty: string }[] = [
  { label: 'Upcoming', test: (t) => t.status === 'confirmed', empty: 'Confirm a drafted trip and it will wait here until you ride.' },
  { label: 'Ongoing', test: (t) => t.status === 'active', empty: 'Start riding a confirmed trip to see it here.' },
  { label: 'Drafts', test: (t) => t.status === 'draft', empty: 'Every trip you plan is saved here until you confirm it.' },
  { label: 'Completed', test: (t) => t.status === 'completed', empty: 'Finished rides become your travel journal.' },
  { label: 'Group', test: (t) => t.isGroup, empty: 'Open a trip and invite other riders to plan it together.' },
];
export function Trips() {
  const l = useLoad<TripSummary[]>('/trips'), nav = useNavigate(), [pick, setPick] = useState<number>();
  const count = (i: number) => l.data?.filter(TABS[i]!.test).length ?? 0, first = [1, 0, 2, 3].find((i) => count(i)) ?? 0, tab = pick ?? first, list = l.data?.filter(TABS[tab]!.test) ?? [];
  const done = l.data?.filter((t) => t.status === 'completed') ?? [], km = done.reduce((n, t) => n + t.recordedKm, 0);
  return <main className="mx-auto max-w-4xl px-5 pt-4 pb-28 lg:pt-8 lg:pb-12">
    <PageHead title="My Trips" actions={<Button kind="quiet" onClick={() => nav('/downloads')}><Download className="size-5" />Downloads</Button>} />
    <div className="rail -mx-5 mb-6 px-5" role="group" aria-label="Trip status">{TABS.map((t, i) => <button key={t.label} type="button" aria-pressed={tab === i} className={cx('chip', tab === i && 'border-chalk bg-chalk text-asphalt')} onClick={() => setPick(i)}>{t.label}{count(i) > 0 && <span className="num text-base opacity-70">{count(i)}</span>}</button>)}</div>
    {l.error ? <ErrorNote>{l.error}</ErrorNote> : !l.data ? <RoadLoader label="Loading trips" /> : <>
      {tab === 3 && done.length > 0 && <dl className="mb-6 flex gap-10"><div><dt className="text-sm text-dust">Trips completed</dt><dd className="num text-4xl">{done.length}</dd></div><div><dt className="text-sm text-dust">Recorded by GPS</dt><dd className="num text-4xl">{km ? `${Math.round(km)} km` : 'None yet'}</dd></div></dl>}
      {list.length ? <ul className="space-y-3">{list.map((t) => <li key={t.id}><TripCard t={t} /></li>)}</ul> : <Empty title={`No ${TABS[tab]!.label.toLowerCase()} trips`} action={<Button onClick={() => nav('/')}>Plan a ride</Button>}>{TABS[tab]!.empty}</Empty>}</>}
  </main>;
}
