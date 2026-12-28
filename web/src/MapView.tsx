import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { LatLng } from '@zuii/shared';
import { useSession } from './auth';
import { cx } from './ui';

export interface Line { path: LatLng[]; color: string; weight?: number; dash?: boolean; dim?: boolean }
export interface Pin { id: string; lat: number; lng: number; label?: string; title: string; kind: 'end' | 'stop' | 'done' | 'skipped' | 'night' | 'facility' | 'me' | 'rider'; onClick?(): void }
interface Props { lines: Line[]; pins: Pin[]; fitKey: string; follow?: LatLng | null; className?: string; label: string }

const LOOK: Record<Pin['kind'], [bg: string, fg: string, size: number]> = { end: ['#f6f1eb', '#0c0a09', 30], stop: ['#ff5a0a', '#0c0a09', 28], done: ['#86cf9a', '#0c0a09', 28], skipped: ['#4a423b', '#c9c0b8', 24], night: ['#1e1a17', '#ffb547', 28], facility: ['#5cb8ff', '#0c0a09', 20], me: ['#3d8bff', '#fff', 20], rider: ['#c79bff', '#0c0a09', 28] };
/** Frame the highlighted route; fall back to the pins when nothing is drawn. */
const frame = (p: Props) => { const on = p.lines.filter((l) => !l.dim).flatMap((l) => l.path); return on.length > 1 ? on : p.pins.filter((x) => x.kind !== 'rider' && x.kind !== 'me'); };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Draws whatever it is given. Google Maps when both keys are configured, OpenStreetMap otherwise. */
export function MapView(p: Props) { return useSession().config.maps === 'google' ? <GoogleView {...p} /> : <OsmView {...p} />; }

function OsmView(p: Props) {
  const el = useRef<HTMLDivElement>(null), map = useRef<L.Map>(null), layer = useRef<L.LayerGroup>(null), fit = useRef(() => {});
  useEffect(() => {
    const m = L.map(el.current!, { zoomControl: false, scrollWheelZoom: false }).setView([20.6, 78.9], 5);
    L.control.zoom({ position: 'topright' }).addTo(m);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(m);
    layer.current = L.layerGroup().addTo(m); map.current = m;
    const ro = new ResizeObserver(() => { m.invalidateSize({ animate: false }); fit.current(); }); ro.observe(el.current!);
    return () => { ro.disconnect(); m.remove(); };
  }, []);
  useEffect(() => {
    const g = layer.current!; g.clearLayers();
    for (const l of p.lines) if (l.path.length > 1) {
      if (!l.dim) L.polyline(l.path, { color: '#0c0a09', weight: (l.weight ?? 5) + 4, opacity: 0.8, interactive: false }).addTo(g);
      L.polyline(l.path, { color: l.color, weight: l.weight ?? 5, opacity: l.dim ? 0.35 : 1, dashArray: l.dash ? '2 10' : undefined, lineCap: 'round', interactive: false }).addTo(g);
    }
    for (const x of p.pins) {
      const [bg, fg, s] = LOOK[x.kind];
      const m = L.marker([x.lat, x.lng], { title: x.title, alt: x.title, zIndexOffset: x.kind === 'me' ? 1000 : x.kind === 'facility' ? -100 : 0, icon: L.divIcon({ className: '', iconSize: [s, s], html: `<span class="pin" style="width:${s}px;height:${s}px;background:${bg};color:${fg}">${esc(x.label ?? '')}</span>` }) }).addTo(g);
      if (x.onClick) m.on('click', x.onClick); else m.bindTooltip(esc(x.title));
    }
  }, [p.lines, p.pins]);
  fit.current = () => { const pts = frame(p); if (pts.length && !p.follow) map.current!.fitBounds(L.latLngBounds(pts.map((q) => [q.lat, q.lng])), { padding: [36, 36], maxZoom: 14, animate: false }); };
  useEffect(() => fit.current(), [p.fitKey]);
  useEffect(() => { if (p.follow) map.current!.setView([p.follow.lat, p.follow.lng], Math.max(14, map.current!.getZoom())); }, [p.follow?.lat, p.follow?.lng]);
  return <div ref={el} className={cx('h-full w-full', p.className)} role="region" aria-label={p.label} />;
}

/** The browser key is public by design. It arrives through /api/config and must be limited to this website in Google Cloud. */
let loading: Promise<void> | undefined, refused = false;
const onRefused = new Set<() => void>();
const loadGoogle = (key: string) => (loading ??= new Promise<void>((ok, no) => {
  const w = window as any, s = document.createElement('script');
  const fail = () => { clearTimeout(slow); loading = undefined; s.remove(); no(new Error()); }, slow = setTimeout(fail, 20000);
  w.__zuiiMap = () => { clearTimeout(slow); ok(); };
  // Google calls this when it rejects the key: wrong website, API not allowed, billing off or invalid.
  w.gm_authFailure = () => { refused = true; onRefused.forEach((f) => f()); };
  s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&loading=async&callback=__zuiiMap`; s.async = true; s.onerror = fail;
  document.head.append(s);
}));

function GoogleView(p: Props) {
  const key = useSession().config.googleMapsKey!, el = useRef<HTMLDivElement>(null), map = useRef<google.maps.Map>(null), drawn = useRef<{ setMap(m: null): void }[]>([]);
  const [ready, setReady] = useState(false), [err, setErr] = useState<'' | 'network' | 'refused'>(refused ? 'refused' : ''), [attempt, setAttempt] = useState(0);
  useEffect(() => { const f = () => setErr('refused'); onRefused.add(f); return () => void onRefused.delete(f); }, []);
  useEffect(() => { let live = true; if (refused) return; loadGoogle(key).then(() => { if (!live) return; map.current = new google.maps.Map(el.current!, { center: { lat: 20.6, lng: 78.9 }, zoom: 5, disableDefaultUI: true, zoomControl: true, gestureHandling: 'cooperative', colorScheme: 'DARK' as any }); setReady(true); }, () => live && setErr('network')); return () => { live = false; }; }, [key, attempt]);
  useEffect(() => {
    if (!ready) return;
    drawn.current.forEach((d) => d.setMap(null)); drawn.current = [];
    for (const l of p.lines) drawn.current.push(new google.maps.Polyline({ map: map.current, path: l.path, strokeColor: l.color, strokeWeight: l.weight ?? 5, strokeOpacity: l.dim ? 0.35 : 1, clickable: false }));
    for (const x of p.pins) {
      const [bg, fg, s] = LOOK[x.kind];
      const m = new google.maps.Marker({ map: map.current, position: { lat: x.lat, lng: x.lng }, title: x.title, label: x.label ? { text: x.label, color: fg, fontWeight: '700' } : undefined, icon: { path: google.maps.SymbolPath.CIRCLE, scale: s / 2, fillColor: bg, fillOpacity: 1, strokeColor: '#0c0a09', strokeWeight: 3 } });
      if (x.onClick) m.addListener('click', x.onClick);
      drawn.current.push(m);
    }
  }, [ready, p.lines, p.pins]);
  useEffect(() => { const pts = frame(p); if (!ready || !pts.length) return; const b = new google.maps.LatLngBounds(); pts.forEach((q) => b.extend({ lat: q.lat, lng: q.lng })); map.current!.fitBounds(b, 40); }, [ready, p.fitKey]);
  useEffect(() => { if (ready && p.follow) { map.current!.panTo(p.follow); if ((map.current!.getZoom() ?? 0) < 14) map.current!.setZoom(14); } }, [ready, p.follow?.lat, p.follow?.lng]);
  return <div className={cx('gm-host relative h-full w-full', p.className)} role="region" aria-label={p.label}><div ref={el} className="h-full w-full" />{err && <div className="absolute inset-0 grid place-content-center justify-items-center gap-4 bg-panel p-6 text-center" role="status"><p className="max-w-72 text-dust">{err === 'refused' ? 'The map is not available right now. Your route and stops are still in the itinerary.' : 'The map did not load. Check your connection.'}</p>{err === 'network' && <button className="btn-line" onClick={() => { setErr(''); setAttempt((n) => n + 1); }}>Try again</button>}</div>}</div>;
}
