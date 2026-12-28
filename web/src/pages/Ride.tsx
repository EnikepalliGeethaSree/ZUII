import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Fuel, Phone, Volume2, VolumeX, X } from 'lucide-react';
import { dayPath, fmtClock, fmtMin, haversineKm, pathLengthKm, projectOnPath, type Facility, type LatLng, type Trip } from '@zuii/shared';
import { api } from '../api';
import { useUser } from '../auth';
import { FacilityList } from '../Chat';
import { MapView, type Line, type Pin } from '../MapView';
import { useJourneyMap } from '../roadbook';
import { Button, cx, ErrorNote, IconButton, RoadLoader, Sheet, useAction, useLoad } from '../ui';

const OFF_KM = 0.3, OFF_FIXES = 4, MOVING_KMH = 8;
interface Fix extends LatLng { kmh: number; accuracy: number; at: number }

export function Ride() {
  const { id } = useParams(), nav = useNavigate(), l = useLoad<{ trip: Trip }>(`/trips/${id}`), [day, setDay] = useState<number>();
  if (l.error && !l.data) return <main className="p-6"><ErrorNote>{l.error}</ErrorNote><Button className="mt-4" onClick={() => nav('/downloads')}>Open downloads</Button></main>;
  if (!l.data) return <RoadLoader label="Getting your ride ready" />;
  const t = l.data.trip;
  if (t.status !== 'active') return <main className="mx-auto max-w-md space-y-4 p-6 pt-20"><h1 className="text-4xl">This trip is not active</h1><p className="text-dust">Confirm it and tap Start riding first.</p><Button onClick={() => nav(`/trips/${t.id}`)}>Open trip</Button></main>;
  if (day === undefined) return <PreRide t={t} onGo={setDay} />;
  return <Riding t={t} day={day} setTrip={(trip) => l.set({ trip })} />;
}

function PreRide({ t, onGo }: { t: Trip; onGo(d: number): void }) {
  const nav = useNavigate(), days = t.journey.days, first = days.findIndex((d) => d.stops.some((s) => s.status === 'upcoming')), [d, setD] = useState(Math.max(0, first)), x = days[d]!;
  // Speaking once from a tap unlocks voice on iOS.
  const go = () => { say('Riding mode on. Ride safe.'); onGo(d); };
  return <main className="mx-auto flex min-h-dvh max-w-lg flex-col px-6 py-6"><div className="flex justify-end"><IconButton label="Close" onClick={() => nav(`/trips/${t.id}`)}><X /></IconButton></div>
    <div className="my-auto space-y-6 py-6"><h1 className="text-6xl">Day {d + 1}: {days.length === 1 ? t.journey.spec.destination.name : x.end.name}</h1><p className="text-xl text-chalk/85">{Math.round(x.distanceKm)} km, about {fmtMin(x.rideMin)} of riding. Sunset {fmtClock(x.sunsetMin)}.</p>{days.length > 1 && <div className="flex flex-wrap gap-2">{days.map((_, i) => <button key={i} type="button" aria-pressed={i === d} className={cx('chip', i === d && 'chip-on')} onClick={() => setD(i)}>Day {i + 1}</button>)}</div>}
      <ul className="space-y-3 border-l-2 border-dashed border-signal/70 pl-5"><li>Mount the phone and let the voice do the talking. Stop somewhere safe before you touch the screen.</li><li>Keep ZUII open with the screen on. Browsers stop GPS when the app is in the background.</li><li>This follows your planned route. It does not give turn-by-turn directions.</li></ul></div>
    <Button className="min-h-16 w-full text-lg" onClick={go}>Start day {d + 1}</Button></main>;
}

let muted = false;
function say(text: string) { if (muted || !('speechSynthesis' in window)) return; const u = new SpeechSynthesisUtterance(text); u.lang = 'en-IN'; u.rate = 0.95; speechSynthesis.speak(u); }

function Riding({ t, day, setTrip }: { t: Trip; day: number; setTrip(t: Trip): void }) {
  const nav = useNavigate(), user = useUser(), a = useAction(), d = t.journey.days[day]!;
  const path = useMemo(() => dayPath(d), [t.journey, day]), line = useMemo(() => pathLengthKm(path), [path]), scale = line ? d.distanceKm / line : 1; // drawn line to road km
  const [fix, setFix] = useState<Fix>(), [gps, setGps] = useState<string>(), [quiet, setQuiet] = useState(muted), [along, setAlong] = useState(0), [off, setOff] = useState(false), [detour, setDetour] = useState<{ path: LatLng[]; distanceKm: number; rideMin: number }>();
  const [fuel, setFuel] = useState<Facility[]>(), [mates, setMates] = useState<{ uid: string; name: string; lat: number; lng: number }[]>([]);
  const ref = useRef({ along: 0, offCount: 0, off: false, started: false, last: undefined as Fix | undefined, unsent: 0, said: new Set<string>() });
  // Phones stop sending fixes once parked, so an old speed must not keep the controls locked.
  const seen = useRef(0), [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((n) => n + 1), 2000); return () => clearInterval(i); }, []);
  const sharing = !!t.group?.members.find((m) => m.uid === user.id)?.sharing, sharingRef = useRef(sharing); sharingRef.current = sharing;

  // Where each stop sits along the day's road, from the same legs the itinerary prints.
  const marks = useMemo(() => { let km = 0; return d.legs.map((g) => ({ name: g.to, km: (km += g.distanceKm), stop: d.stops.find((s) => s.name === g.to) })); }, [d]);
  const next = marks.find((m) => (m.stop ? m.stop.status === 'upcoming' : m.km > along + 0.2)) ?? marks.at(-1);
  const remaining = Math.max(0, d.distanceKm - along), toNext = next ? Math.max(0, next.km - along) : 0;
  const pace = d.distanceKm ? d.rideMin / d.distanceKm : 0, visits = d.stops.filter((s) => s.status === 'upcoming').reduce((n, s) => n + s.visitMin, 0);
  const now = new Date(), eta = now.getHours() * 60 + now.getMinutes() + remaining * pace + visits, kmh = fix && now.getTime() - seen.current < 8000 ? fix.kmh : 0, moving = kmh > MOVING_KMH;

  const flush = useCallback(() => { const r = ref.current, km = r.unsent; if (km < 0.3) return; r.unsent = 0; api.post(`/trips/${t.id}/distance`, { km: Math.min(100, km) }).catch(() => { r.unsent += km; }); }, [t.id]);
  useEffect(() => {
    if (!navigator.geolocation) { setGps('This device has no GPS access.'); return; }
    const w = navigator.geolocation.watchPosition((p) => {
      const r = ref.current, n: Fix = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, at: p.timestamp, kmh: 0 };
      setGps(undefined); seen.current = Date.now();
      const moved = r.last ? haversineKm(r.last, n) : 0, hrs = r.last ? (n.at - r.last.at) / 36e5 : 0;
      n.kmh = p.coords.speed != null && p.coords.speed >= 0 ? p.coords.speed * 3.6 : hrs > 0 ? moved / hrs : 0;
      if (n.accuracy > 60) { setFix({ ...n, kmh: Math.min(n.kmh, 200) }); return; } // show it, but do not measure with it
      if (r.last && moved > 0.012 && hrs > 0 && moved / hrs < 220) r.unsent += moved;
      if (!r.last || moved > 0.012) r.last = n;
      setFix(n);
      if (path.length > 1) {
        const hit = projectOnPath(n, path, r.started ? Math.max(0, r.along - 0.5) : 0);
        if (hit.offRouteKm < OFF_KM) { r.started = true; r.along = hit.alongKm; r.offCount = 0; setAlong(hit.alongKm * scale); if (r.off) { r.off = false; setOff(false); setDetour(undefined); say('Back on your route.'); } }
        else if (r.started && ++r.offCount === OFF_FIXES) { r.off = true; setOff(true); say('You have left the planned route. Stop somewhere safe if you want a way back.'); }
      }
      if (sharingRef.current && !r.said.has(`loc${Math.floor(n.at / 20000)}`)) { r.said.add(`loc${Math.floor(n.at / 20000)}`); void api.post(`/trips/${t.id}/location`, { lat: n.lat, lng: n.lng }).catch(() => {}); }
    }, (e) => setGps(e.code === 1 ? 'Location is blocked. Allow it in your browser settings to track this ride.' : 'Waiting for a GPS signal.'), { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
    const timer = setInterval(flush, 60000);
    return () => { navigator.geolocation.clearWatch(w); clearInterval(timer); flush(); };
  }, [path, flush]);
  useEffect(() => { // keep the screen awake
    let lock: any; const get = () => { if (document.visibilityState === 'visible') (navigator as any).wakeLock?.request('screen').then((x: any) => (lock = x)).catch(() => {}); };
    get(); document.addEventListener('visibilitychange', get);
    return () => { document.removeEventListener('visibilitychange', get); lock?.release().catch(() => {}); };
  }, []);
  useEffect(() => {
    if (!fix || !next || !ref.current.started) return;
    for (const k of [0.5, 2, 10]) if (toNext <= k) { const key = `${next.name}${k}`; if (!ref.current.said.has(key)) { for (const o of [0.5, 2, 10]) if (o >= k) ref.current.said.add(`${next.name}${o}`); say(k === 0.5 ? `${next.name} is close.` : `${next.name} in ${Math.round(toNext)} kilometres.`); } break; }
  }, [toNext, next?.name]);
  useEffect(() => { if (!t.group) return; const f = () => api.get<typeof mates>(`/trips/${t.id}/locations`).then((x) => setMates(x.filter((m) => m.uid !== user.id)), () => {}); void f(); const i = setInterval(f, 30000); return () => clearInterval(i); }, [t.id]);

  const m = useJourneyMap(t.journey, day);
  const lines = useMemo<Line[]>(() => (detour ? [...m.lines, { path: detour.path, color: '#5cb8ff', dash: true }] : m.lines), [m.lines, detour]);
  const pins = useMemo<Pin[]>(() => [...m.pins, ...mates.map((x) => ({ id: x.uid, lat: x.lat, lng: x.lng, title: x.name, label: x.name[0], kind: 'rider' as const })), ...(fix ? [{ id: 'me', lat: fix.lat, lng: fix.lng, title: 'You', kind: 'me' as const }] : [])], [m.pins, mates, fix]);
  const setStop = (status: 'completed' | 'skipped') => next?.stop && a.run(status, async () => setTrip(await api.patch<Trip>(`/trips/${t.id}/stops/${encodeURIComponent(next.stop!.id)}`, { status })));
  const back = () => fix && next && a.run('back', async () => { const to = next.stop ?? d.end; setDetour(await api.post(`/trips/${t.id}/reroute`, { from: { lat: fix.lat, lng: fix.lng }, to: { lat: to.lat, lng: to.lng } })); });
  const findFuel = () => fix && a.run('fuel', async () => setFuel(await api.get<Facility[]>(`/facilities?kind=fuel&lat=${fix.lat}&lng=${fix.lng}`)));
  const atEnd = ref.current.started && remaining < 1;
  return <main className="flex h-dvh flex-col lg:flex-row">
    <div className="relative min-h-0 flex-1"><MapView label="Ride map" lines={lines} pins={pins} fitKey={`${day}`} follow={fix ?? null} />
      <div className="absolute top-3 left-3 flex gap-2 pt-[env(safe-area-inset-top)]"><IconButton label="Leave riding mode" className="size-14 bg-asphalt/90" onClick={() => nav(`/trips/${t.id}`)}><X /></IconButton><IconButton label={quiet ? 'Turn voice on' : 'Mute voice'} className="size-14 bg-asphalt/90" onClick={() => { muted = !quiet; setQuiet(!quiet); if (muted) speechSynthesis?.cancel(); }}>{quiet ? <VolumeX /> : <Volume2 />}</IconButton></div>
      {fix && <p className="absolute bottom-7 left-3 rounded-lg bg-asphalt/90 px-3 py-2"><span className="num text-3xl">{Math.round(kmh)}</span> <span className="text-sm text-dust">km/h</span></p>}</div>
    <section className="shrink-0 bg-asphalt px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] lg:flex lg:w-96 lg:flex-col lg:justify-center" aria-live="off">
      {(gps || off) && <div className={cx('mb-3 rounded-lg px-4 py-3 font-semibold', off && !gps ? 'bg-amber text-asphalt' : 'bg-panel')} role="alert">{gps ?? (detour ? `Way back: ${detour.distanceKm.toFixed(1)} km, about ${fmtMin(detour.rideMin)}. Shown in blue. Your plan is unchanged.` : 'Off the planned route')}{off && !gps && !detour && !moving && <button type="button" className="ml-3 min-h-11 underline" onClick={() => void back()}>Show a way back</button>}</div>}
      <p className="text-dust">{atEnd ? 'You have reached' : next?.stop ? 'Next checkpoint' : 'Riding to'}</p>
      <div className="flex items-end justify-between gap-4"><h1 className="line-clamp-2 text-4xl">{next?.name ?? d.end.name}</h1><p className="shrink-0"><span className="num text-7xl text-signal">{toNext < 10 ? toNext.toFixed(1) : Math.round(toNext)}</span><span className="ml-1 text-dust">km</span></p></div>
      <div className="my-3 h-2 overflow-hidden rounded-full bg-panel" role="progressbar" aria-label="Day progress" aria-valuenow={Math.round((along / (d.distanceKm || 1)) * 100)} aria-valuemin={0} aria-valuemax={100}><div className="h-full bg-signal" style={{ width: `${Math.min(100, (along / (d.distanceKm || 1)) * 100)}%` }} /></div>
      <dl className="flex justify-between"><div><dt className="text-sm text-dust">Left today</dt><dd className="num text-2xl">{Math.round(remaining)} km</dd></div><div className="text-right"><dt className="text-sm text-dust">Day ends about (est.)</dt><dd className="num text-2xl">{fmtClock(eta)}</dd></div></dl>
      {a.error && <div className="mt-3"><ErrorNote>{a.error}</ErrorNote></div>}
      <div className="mt-4 grid grid-cols-2 gap-2">{moving ? <p className="col-span-2 grid min-h-14 place-items-center rounded-lg bg-panel px-4 text-center text-dust">Stop safely to use the controls</p> : <>{next?.stop && <><Button className="min-h-14" busy={a.busy === 'completed'} onClick={() => void setStop('completed')}>Visited it</Button><Button kind="quiet" className="min-h-14" busy={a.busy === 'skipped'} onClick={() => void setStop('skipped')}>Skip stop</Button></>}<Button kind="quiet" className="min-h-14" disabled={!fix} busy={a.busy === 'fuel'} onClick={() => void findFuel()}><Fuel className="size-5" />Fuel nearby</Button></>}
        <Button className={cx('min-h-14 bg-flare hover:bg-flare', moving && 'col-span-2')} onClick={() => nav('/emergency')}><Phone className="size-5" />Emergency</Button></div>
    </section>
    {fuel && <Sheet title="Fuel near you" onClose={() => setFuel(undefined)}><p className="text-sm text-dust">Straight-line distances. Opening hours are not verified.</p>{fuel.length ? <FacilityList items={fuel.slice(0, 8)} /> : <p className="py-4">No fuel stations are listed within 30 km.</p>}</Sheet>}
  </main>;
}
