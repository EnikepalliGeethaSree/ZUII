import { useNavigate, useParams } from 'react-router';
import type { Photo as P, Trip } from '@zuii/shared';
import { api } from '../api';
import { Button, ErrorNote, niceDate, Photo, RoadLoader, useAction, useLoad } from '../ui';

export function Join() {
  const { code } = useParams(), nav = useNavigate(), a = useAction(), l = useLoad<{ tripId: string; name: string; owner: string; days: number; riders: number; image?: P; startDate?: string }>(`/invites/${code}`);
  if (l.error) return <main className="mx-auto max-w-md p-6 pt-16"><ErrorNote>This invitation is no longer valid. Ask the trip owner for a new link.</ErrorNote></main>;
  if (!l.data) return <RoadLoader label="Opening invitation" />;
  const t = l.data;
  return <main className="mx-auto max-w-md px-5 pt-10 pb-28"><Photo photo={t.image} className="aspect-video w-full rounded-xl" /><h1 className="mt-6 text-5xl">{t.owner} invited you to ride</h1><p className="mt-3 text-lg text-dust">{t.name}, {t.days} day{t.days > 1 ? 's' : ''}{t.startDate ? ` from ${niceDate(t.startDate)}` : ''}. {t.riders} rider{t.riders > 1 ? 's' : ''} so far.</p><p className="mt-4">Members see the itinerary, your name, motorcycle and riding preferences. Your location stays private unless you turn sharing on.</p><div className="mt-6 space-y-3"><ErrorNote>{a.error}</ErrorNote><Button className="w-full" busy={a.busy === 'join'} onClick={() => void a.run('join', async () => { const x = await api.post<Trip>(`/invites/${code}`); nav(`/trips/${x.id}`, { replace: true }); })}>Join this trip</Button></div></main>;
}
