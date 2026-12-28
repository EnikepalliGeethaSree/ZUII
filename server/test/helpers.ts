import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { haversineKm, type LatLng } from '@zuii/shared';
import { createApp } from '../src/app';
import { LocalAuth } from '../src/auth';
import { SqliteStore } from '../src/db/store';
import { loadEnv } from '../src/env';
import type { Providers, RouteOption } from '../src/providers/types';

/** A fake road network: every road is 1.3x the straight line, ridden at 50 km/h. */
export function road(points: LatLng[], bend = 0.02, factor = 1.3, highwayShare = 0.5): RouteOption {
  const legs = points.slice(1).map((b, i) => {
    const a = points[i]!, km = haversineKm(a, b) * factor;
    return { distanceKm: km, rideMin: (km / 50) * 60, path: [a, { lat: (a.lat + b.lat) / 2 + bend, lng: (a.lng + b.lng) / 2 + bend }, b] };
  });
  return { legs, distanceKm: legs.reduce((n, l) => n + l.distanceKm, 0), rideMin: legs.reduce((n, l) => n + l.rideMin, 0), path: legs.flatMap((l) => l.path), highwayShare };
}
export const fakeProviders = (): Providers => ({
  routes: { id: 'osm', routes: async (p) => (p.length === 2 ? [road(p), road(p, 0.5, 1.4, 0.1)] : [road(p)]), distances: async (o, to) => to.map((t) => ({ km: Math.round(haversineKm(o, t) * 1.3), rideMin: Math.round(haversineKm(o, t) * 1.56), provider: 'osm' })) },
  places: {
    id: 'osm', townNear: async (p) => ({ name: `Town ${p.lat.toFixed(1)}`, ...p }), attractions: async () => [],
    geocode: async (q) => (/bengaluru|bangalore/i.test(q) ? [{ id: 'blr', name: 'Bengaluru', lat: 12.9716, lng: 77.5946 }] : /chennai/i.test(q) ? [{ id: 'maa', name: 'Chennai', lat: 13.0827, lng: 80.2707 }] : []),
    facilities: async (kind, at) => [{ id: 'f1', kind, name: 'Test Pump', lat: at[0]!.lat + 0.01, lng: at[0]!.lng, provider: 'osm' }],
  },
  weather: { forecast: async () => ({ status: 'no-date', days: [], roadConditions: '' }) },
});

export const SECRET = 'test_secret', HOOK = 'hook_secret';
/** Stands in for Razorpay's API so tests can decide what it reports. */
export function fakeRazorpay() {
  const state = { orders: 0, payments: {} as Record<string, any> };
  const fetcher = (async (url: string, init: any) => {
    const path = String(url).replace('https://api.razorpay.com/v1', ''), json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (path === '/orders' && init.method === 'POST') return json({ id: `order_${++state.orders}`, amount: JSON.parse(init.body).amount });
    if (/^\/orders\/.+\/payments$/.test(path)) return json({ items: Object.values(state.payments).filter((p) => p.order_id === path.split('/')[2]) });
    const p = state.payments[path.split('/')[2]!];
    if (path.endsWith('/capture')) p.status = 'captured';
    return p ? json(p) : new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;
  const pay = (id: string, order_id: string, status = 'captured', amount = 900) => (state.payments[id] = { id, order_id, status, amount, currency: 'INR' });
  return { state, fetcher, pay, sign: (o: string, p: string) => createHmac('sha256', SECRET).update(`${o}|${p}`).digest('hex') };
}

export async function startServer(opts: { payments?: boolean; providers?: Partial<Providers> } = {}) {
  const store = new SqliteStore(':memory:'), rz = fakeRazorpay();
  const env = { ...loadEnv(), razorpay: opts.payments === false ? { keyId: undefined, keySecret: undefined, webhookSecret: undefined } : { keyId: 'rzp_test', keySecret: SECRET, webhookSecret: HOOK } };
  const server = createApp({ env, store, auth: new LocalAuth(store), providers: { ...fakeProviders(), ...opts.providers }, fetcher: rz.fetcher }).listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const call = async (token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    const type = r.headers.get('content-type') ?? '';
    return { status: r.status, body: type.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) } as { status: number; body: any };
  };
  const rider = async (name: string) => {
    const r = await call(null, 'POST', '/auth/register', { email: `${name}@example.com`, password: 'password1', name });
    const t: string = r.body.token;
    return { token: t, get: (p: string) => call(t, 'GET', p), post: (p: string, b: unknown = {}) => call(t, 'POST', p, b), patch: (p: string, b: unknown) => call(t, 'PATCH', p, b), del: (p: string) => call(t, 'DELETE', p) };
  };
  return { call, rider, rz, store, close: () => server.close() };
}
export const BLR = { id: 'blr', name: 'Bengaluru', lat: 12.9716, lng: 77.5946 };
export const KODAI = { id: 'kodaikanal', name: 'Kodaikanal', lat: 10.23, lng: 77.48 };
