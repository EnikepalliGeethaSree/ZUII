import express, { type NextFunction, type Request, type Response } from 'express';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { applyCostPatch, FACILITIES, haversineKm, JOURNEY_TYPES, ROUTE_PREFS, TAGS, zAccess, zCostPatch, zEdit, zExpense, zPlace, zProfilePatch, zReport, type JournalPhoto, type Trip } from '@zuii/shared';
import { requireLocal, type AuthProvider, type Identity } from './auth';
import type { Store } from './db/store';
import { publicConfig, type Env } from './env';
import { AppError, bad, forbidden, notFound, type Fetcher } from './http';
import type { Providers } from './providers/types';
import { createAssistant } from './services/assistant';
import { asPlace, catalogue, destinationById, photoCredits } from './services/catalogue';
import { createCosts } from './services/costs';
import { recommendation } from './services/discovery';
import { alongDay, nearby } from './services/facilities';
import { offlinePackage, tripPdf } from './services/package';
import { createPayments } from './services/payments';
import { createPlanner } from './services/planner';
import { travelInfo } from './services/travel';
import { createReminders, zSubscription, type PushSender } from './services/reminders';
import { createReports } from './services/reports';
import { createRiders } from './services/riders';
import { balances, createTrips } from './services/trips';

export interface Deps { env: Env; store: Store; auth: AuthProvider; providers: Providers; fetcher?: Fetcher; push?: PushSender }

function limiter(max: number, windowMs: number, key: (q: Request) => string) {
  const hits = new Map<string, { n: number; reset: number }>();
  return (q: Request, _s: Response, next: NextFunction) => {
    const now = Date.now(), k = key(q);
    if (hits.size > 5000) for (const [a, h] of hits) if (h.reset < now) hits.delete(a);
    const h = hits.get(k);
    if (!h || h.reset < now) hits.set(k, { n: 1, reset: now + windowMs });
    else if (++h.n > max) throw new AppError(429, 'slow_down', 'Too many requests. Wait a minute and try again.');
    next();
  };
}
const zLatLng = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
const zId = z.string().min(1).max(200), zLocal = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d$/, 'Enter a date and time');

export function createApp({ env, store, auth, providers, fetcher = fetch, push }: Deps) {
  const planner = createPlanner(providers), riders = createRiders(store), trips = createTrips(store, planner, riders), reports = createReports(store), reminders = createReminders(store, providers.weather, push);
  const payments = createPayments(store, env, fetcher), costs = createCosts(store, providers, trips, reports), travel = travelInfo(providers), assistant = createAssistant(store, providers, planner, riders, trips, costs, travel);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.trustProxy);
  app.use((q, s, next) => {
    s.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY', 'Permissions-Policy': 'geolocation=(self), camera=(), microphone=()' });
    if (env.corsOrigin && q.headers.origin === env.corsOrigin) s.set({ 'Access-Control-Allow-Origin': env.corsOrigin, 'Access-Control-Allow-Headers': 'authorization,content-type', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE', Vary: 'Origin' });
    if (q.method === 'OPTIONS') return void s.sendStatus(204);
    next();
  });
  // The webhook signature covers the raw bytes, so this route must come before the JSON parser.
  app.post('/api/payments/webhook', express.raw({ type: '*/*', limit: '200kb' }), async (q, s) => { await payments.webhook(q.body, String(q.headers['x-razorpay-signature'] ?? '')); s.json({ ok: true }); });
  app.use('/api/trips/:id/photos', express.json({ limit: '900kb' }));
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_q, s) => void s.json({ ok: true }));
  app.get('/api/config', (_q, s) => void s.json(publicConfig(env)));
  // Public on purpose: whoever holds the link may look. It only ever returns the trimmed view.
  app.get('/api/credits', (_q, s) => void s.set('Cache-Control', 'public, max-age=3600').json(photoCredits));
  app.get('/api/shared/:code', limiter(60, 6e4, (q) => `share:${q.ip}`), async (q, s) => { s.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }).json(await trips.shared(String(q.params.code))); });
  // For hosts that put the server to sleep: a scheduled job calls this to send what is due.
  app.post('/api/cron/reminders', limiter(20, 6e4, (q) => `cron:${q.ip}`), async (q, s) => {
    const hash = (x: string) => createHash('sha256').update(x).digest(), given = String(q.headers.authorization ?? '').replace(/^Bearer /, '');
    if (!env.cronSecret || !timingSafeEqual(hash(given), hash(env.cronSecret))) throw notFound('Endpoint');
    s.json({ sent: await reminders.run() });
  });
  app.locals.reminders = reminders; app.locals.shared = trips.shared;
  const gate = limiter(20, 6e4, (q) => `auth:${q.ip}`);
  const zCred = z.object({ email: z.email().max(200), password: z.string().min(8, 'Use at least 8 characters').max(200) });
  app.post('/api/auth/register', gate, async (q, s) => { const b = zCred.extend({ name: z.string().trim().min(1).max(80) }).parse(q.body); s.json(await requireLocal(auth).register(b.email, b.password, b.name)); });
  app.post('/api/auth/login', gate, async (q, s) => { const b = z.object({ email: z.string().max(200), password: z.string().max(200) }).parse(q.body); s.json(await requireLocal(auth).login(b.email, b.password)); });

  const api = express.Router();
  const token = (q: Request) => String(q.headers.authorization ?? '').replace(/^Bearer /, '');
  api.use(async (q, s, next) => {
    const t = token(q);
    if (!t) throw new AppError(401, 'signed_out', 'Sign in to continue.');
    s.locals.user = await auth.verify(t);
    next();
  });
  api.use(limiter(240, 6e4, (q) => `api:${q.res!.locals.user.uid}`));
  const heavy = limiter(30, 6e4, (q) => `heavy:${q.res!.locals.user.uid}`); // anything that spends upstream quota
  const me = (s: Response) => s.locals.user as Identity;
  const id = (q: Request) => String(q.params.id);

  api.post('/auth/logout', async (q, s) => { await requireLocal(auth).logout(token(q)); s.json({ ok: true }); });
  api.get('/me', async (_q, s) => void s.json(await riders.profile(me(s))));
  api.patch('/me', async (q, s) => void s.json(await riders.patch(me(s), zProfilePatch.parse(q.body))));
  api.delete('/me', async (_q, s) => {
    const { uid } = me(s);
    for (const t of await trips.full(uid)) await trips.remove(uid, t.id);
    await reports.removeAll(uid); await reminders.removeAll(uid);
    for (const c of ['conversations', 'expenses', 'visitedDestinations', 'savedDestinations', 'rejectedDestinations', 'entitlements', 'journalPhotos'] as const) for (const d of await store.list<{ id: string }>(c, { field: 'ownerId', value: uid })) await store.del(c, d.id);
    // Payment records are kept for accounting, with the link to the person removed.
    for (const p of await payments.history(uid)) await store.put('payments', { ...p, ownerId: 'deleted', tripName: 'Deleted' });
    await store.del('profiles', uid);
    await auth.removeUser(uid);
    s.json({ ok: true });
  });

  // ---------- Conversations ----------
  api.get('/conversations', async (_q, s) => void s.json(await assistant.list(me(s).uid)));
  api.get('/conversations/:id', async (q, s) => void s.json(await assistant.load(me(s).uid, id(q))));
  api.delete('/conversations/:id', async (q, s) => { await assistant.remove(me(s).uid, id(q)); s.json({ ok: true }); });
  api.post('/chat', heavy, async (q, s) => { const b = z.object({ conversationId: zId.optional(), text: z.string().trim().min(1).max(1000), here: zLatLng.optional(), tripId: zId.optional() }).parse(q.body); s.json(await assistant.send(await riders.profile(me(s)), b)); });

  // ---------- Explore ----------
  api.get('/destinations', async (q, s) => {
    const k = await riders.known(me(s).uid), p = await riders.profile(me(s)), b = z.object({ lat: z.coerce.number().optional(), lng: z.coerce.number().optional() }).parse(q.query);
    const from = b.lat != null && b.lng != null ? { lat: b.lat, lng: b.lng } : p.home ?? undefined;
    const list = from ? [...catalogue].sort((x, y) => haversineKm(from, x) - haversineKm(from, y)) : catalogue;
    // Road distances only for the nearest page: the rest are fetched on their own detail view.
    const near = list.slice(0, 40), roads = from ? await providers.routes.distances(from, near).catch(() => []) : [];
    s.json(list.map((d, i) => recommendation(d, k, roads[i] ?? undefined)));
  });
  api.get('/destinations/:id', async (q, s) => {
    const d = destinationById(id(q)); if (!d) throw notFound('Destination');
    const p = await riders.profile(me(s)), k = await riders.known(me(s).uid);
    const road = p.home ? (await providers.routes.distances(p.home, [d]).catch(() => []))[0] : undefined;
    s.json({ ...d, road: road ?? undefined, visited: k.visited.has(d.id), saved: k.saved.has(d.id), rejected: k.rejected.has(d.id) });
  });
  api.get('/geocode', heavy, async (q, s) => void s.json(await providers.places.geocode(z.string().trim().min(2).max(100).parse(q.query.q))));
  api.get('/reverse', heavy, async (q, s) => { const p = z.object({ lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180) }).parse(q.query); s.json(await providers.places.townNear(p)); });
  api.post('/travel', heavy, async (q, s) => { const b = z.object({ origin: zPlace, destination: zPlace, startDate: z.iso.date().optional() }).parse(q.body); s.json(await travel(await riders.profile(me(s)), b.origin, b.destination, b.startDate)); });
  api.get('/facilities', heavy, async (q, s) => { const b = z.object({ kind: z.enum(FACILITIES), lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180) }).parse(q.query); s.json(await nearby(providers, b.kind, b)); });

  api.get('/places', async (_q, s) => { const { uid } = me(s); const [visited, saved, rejected] = await Promise.all([riders.visited(uid), riders.marked('savedDestinations', uid), riders.marked('rejectedDestinations', uid)]); s.json({ visited, saved, rejected }); });
  api.post('/places/visited', async (q, s) => {
    const b = z.object({ place: zPlace, visitedOn: z.iso.date().optional(), notes: z.string().max(1000).optional() }).parse(q.body), d = destinationById(b.place.id);
    const pl = d ? asPlace(d) : b.place;
    s.json(await riders.addVisited(me(s).uid, { placeId: pl.id ?? pl.name, name: pl.name, region: pl.region, lat: pl.lat, lng: pl.lng, kind: 'destination', via: 'manual', visitedOn: b.visitedOn, notes: b.notes, image: d?.image }));
  });
  api.patch('/places/visited/:id', async (q, s) => void s.json(await riders.editVisited(me(s).uid, id(q), z.object({ visitedOn: z.iso.date().optional(), notes: z.string().max(1000).optional() }).parse(q.body))));
  api.delete('/places/visited/:id', async (q, s) => { await riders.removeVisited(me(s).uid, id(q)); s.json({ ok: true }); });
  for (const [path, col] of [['saved', 'savedDestinations'], ['rejected', 'rejectedDestinations']] as const) {
    api.post(`/places/${path}/:id`, async (q, s) => { const d = destinationById(id(q)); if (!d) throw notFound('Destination'); await riders.mark(col, me(s).uid, { placeId: d.id, name: d.name, region: d.region, image: d.image }); s.json({ ok: true }); });
    api.delete(`/places/${path}/:id`, async (q, s) => { await riders.unmark(col, me(s).uid, id(q)); s.json({ ok: true }); });
  }

  // ---------- Trips ----------
  const zNew = z.object({ origin: zPlace, destination: zPlace, days: z.number().int().min(1).max(21), type: z.enum(JOURNEY_TYPES).default('round'), routePref: z.enum(ROUTE_PREFS).default('balanced'), avoidHighways: z.boolean().default(false), startDate: z.iso.date().optional(), departMin: z.number().int().min(180).max(1080).default(390), tags: z.array(z.enum(TAGS)).max(15).default([]), excluded: z.array(zId).max(50).default([]), budget: z.number().positive().max(1e7).optional(), access: zAccess.optional(), fare: z.number().min(0).max(1e6).optional(), rentalPerDay: z.number().min(0).max(1e6).optional() });
  api.get('/trips', async (_q, s) => void s.json(await trips.list(me(s).uid)));
  api.post('/trips', heavy, async (q, s) => { const b = zNew.parse(q.body), d = destinationById(b.destination.id); const { budget, fare, rentalPerDay, ...spec } = b, a = b.access;
    const extras = { ...(a && fare != null ? { tickets: { amount: fare * 2, per: 'rider' as const } } : {}), ...(a?.rental && rentalPerDay != null ? { rental: { amount: rentalPerDay * b.days, per: 'rider' as const } } : {}) }; s.json(await trips.create(await riders.profile(me(s)), { ...spec, destination: d ? asPlace(d) : b.destination }, budget || Object.keys(extras).length ? applyCostPatch(undefined, { ...(budget ? { budget: { total: budget } } : {}), extras }, new Date().toISOString().slice(0, 10)) : undefined)); });
  api.get('/trips/:id', async (q, s) => { const { uid } = me(s), t = await trips.get(uid, id(q)); s.json({ trip: t, entitled: await payments.entitled(uid, t.id) }); });
  api.delete('/trips/:id', async (q, s) => { await trips.remove(me(s).uid, id(q)); s.json({ ok: true }); });
  api.patch('/trips/:id', async (q, s) => { const b = z.object({ name: z.string().trim().min(1).max(100), notes: z.string().max(5000), favourite: z.boolean(), checklist: z.array(z.object({ id: zId, label: z.string().trim().min(1).max(120), group: z.string().max(40), done: z.boolean() })).max(100), travel: z.object({ outAt: zLocal.optional(), homeAt: zLocal.optional() }) }).partial().parse(q.body); s.json(await trips.update(me(s).uid, id(q), (t) => ({ ...t, ...b }))); });
  api.get('/trips/:id/suggestions', async (q, s) => { const t = await trips.get(me(s).uid, id(q)), have = new Set(t.journey.days.flatMap((d) => d.stops.map((x) => x.id))); s.json((await planner.attractionsFor(t.journey.spec.destination)).filter((a) => !have.has(a.id))); });
  api.post('/trips/:id/edit', heavy, async (q, s) => void s.json(await trips.edit(await riders.profile(me(s)), id(q), z.array(zEdit).min(1).max(10).parse(q.body.edits))));
  api.post('/trips/:id/proposal', async (q, s) => { const b = z.object({ proposalId: zId, accept: z.boolean() }).parse(q.body); s.json(await trips.decide(me(s).uid, id(q), b.proposalId, b.accept)); });
  api.post('/trips/:id/confirm', async (q, s) => void s.json(await trips.confirm(me(s).uid, id(q))));
  api.post('/trips/:id/start', async (q, s) => void s.json(await trips.start(me(s).uid, id(q))));
  api.post('/trips/:id/complete', async (q, s) => void s.json(await trips.complete(me(s).uid, id(q), z.object({ destinationVisited: z.boolean(), stopIds: z.array(zId).max(100), date: z.iso.date().optional(), notes: z.string().max(5000).optional() }).parse(q.body))));
  api.patch('/trips/:id/stops/:stopId', async (q, s) => void s.json(await trips.stopStatus(me(s).uid, id(q), String(q.params.stopId), z.enum(['upcoming', 'completed', 'skipped']).parse(q.body.status))));
  api.post('/trips/:id/distance', async (q, s) => { const t = await trips.recordKm(me(s).uid, id(q), z.number().positive().max(100).parse(q.body.km)); s.json({ recordedKm: t.recordedKm }); });
  api.get('/trips/:id/weather', async (q, s) => {
    const j = (await trips.get(me(s).uid, id(q))).journey, start = j.spec.startDate;
    s.json(await providers.weather.forecast(start ? j.days.map((d, day) => ({ day, date: new Date(Date.parse(start) + day * 864e5).toISOString().slice(0, 10), place: j.days.length === 1 ? j.spec.destination : d.end })) : []));
  });
  api.get('/trips/:id/facilities', heavy, async (q, s) => { const b = z.object({ kind: z.enum(FACILITIES), day: z.coerce.number().int().min(0) }).parse(q.query), t = await trips.get(me(s).uid, id(q)); if (!t.journey.days[b.day]) throw bad('That day does not exist.'); s.json(await alongDay(providers, b.kind, t.journey, b.day)); });
  /** A temporary way back to the plan. It is returned to the rider and never written to the trip. */
  api.post('/trips/:id/reroute', heavy, async (q, s) => {
    const b = z.object({ from: zLatLng, to: zLatLng }).parse(q.body); await trips.get(me(s).uid, id(q));
    const r = (await providers.routes.routes([b.from, b.to]))[0]; if (!r) throw new AppError(422, 'no_road', 'No road route was found from here.');
    s.json({ distanceKm: r.distanceKm, rideMin: Math.round(r.rideMin), path: r.path });
  });

  api.get('/trips/:id/cost', async (q, s) => void s.json(await costs.get(me(s).uid, id(q))));
  api.patch('/trips/:id/cost', async (q, s) => void s.json(await costs.patch(me(s).uid, id(q), zCostPatch.parse(q.body))));
  api.post('/trips/:id/place-info', heavy, async (q, s) => void s.json(await costs.placeInfo(me(s).uid, id(q))));

  // ---------- Reports from riders, sharing, reminders ----------
  api.get('/trips/:id/reports', async (q, s) => { const { uid } = me(s), t = await trips.get(uid, id(q)); s.json({ facts: await reports.facts(t), mine: await reports.mine(t, uid) }); });
  api.post('/trips/:id/reports/:stopId', async (q, s) => { const { uid } = me(s), t = await trips.get(uid, id(q)); await reports.add(t, uid, String(q.params.stopId), zReport.parse(q.body)); s.json({ facts: await reports.facts(t), mine: await reports.mine(t, uid) }); });
  api.delete('/trips/:id/reports/:stopId', async (q, s) => { const { uid } = me(s), t = await trips.get(uid, id(q)); await reports.remove(uid, String(q.params.stopId)); s.json({ facts: await reports.facts(t), mine: await reports.mine(t, uid) }); });
  api.post('/trips/:id/share', async (q, s) => void s.json(await trips.share(me(s).uid, id(q), z.object({ on: z.boolean() }).parse(q.body).on)));
  api.post('/push', async (q, s) => { if (!reminders.enabled) throw bad('Reminders are not set up on this server.'); await reminders.add(me(s).uid, zSubscription.parse(q.body)); s.json({ ok: true }); });
  api.post('/push/off', async (q, s) => { await reminders.drop(me(s).uid, z.object({ endpoint: z.string().max(1000) }).parse(q.body).endpoint); s.json({ ok: true }); });
  api.post('/push/test', heavy, async (_q, s) => void s.json({ sent: await reminders.test(me(s).uid) }));

  api.get('/trips/:id/expenses', async (q, s) => { const { uid } = me(s), t = await trips.get(uid, id(q)), expenses = await trips.expenses(uid, t.id); s.json({ expenses, balances: t.memberIds.length > 1 ? balances(expenses, t.memberIds) : null }); });
  api.post('/trips/:id/expenses', async (q, s) => void s.json(await trips.addExpense(await riders.profile(me(s)), id(q), zExpense.parse(q.body))));
  api.delete('/expenses/:id', async (q, s) => { await trips.removeExpense(me(s).uid, id(q)); s.json({ ok: true }); });

  // ---------- Journal ----------
  api.get('/trips/:id/photos', async (q, s) => { await trips.get(me(s).uid, id(q)); s.json(await store.list<JournalPhoto>('journalPhotos', { field: 'tripId', value: id(q) })); });
  api.post('/trips/:id/photos', async (q, s) => {
    const { uid } = me(s), b = z.object({ dataUrl: z.string().max(800_000).regex(/^data:image\/(jpeg|webp);base64,[A-Za-z0-9+/=]+$/), caption: z.string().max(200).default('') }).parse(q.body);
    await trips.get(uid, id(q));
    if ((await store.list('journalPhotos', { field: 'tripId', value: id(q) })).length >= 30) throw bad('A trip can hold up to 30 photos.');
    s.json(await store.put('journalPhotos', { id: randomUUID(), ownerId: uid, tripId: id(q), ...b, createdAt: new Date().toISOString() }));
  });
  api.delete('/photos/:id', async (q, s) => { const p: any = await store.get('journalPhotos', id(q)); if (p?.ownerId !== me(s).uid) throw notFound('Photo'); await store.del('journalPhotos', id(q)); s.json({ ok: true }); });

  // ---------- Groups ----------
  api.post('/trips/:id/group', async (q, s) => void s.json(await trips.makeGroup(await riders.profile(me(s)), id(q))));
  api.get('/invites/:id', async (q, s) => void s.json(await trips.preview(id(q))));
  api.post('/invites/:id', async (q, s) => void s.json(await trips.join(await riders.profile(me(s)), id(q))));
  api.patch('/trips/:id/member', async (q, s) => { const b = z.object({ budget: z.number().min(0).max(1e7), tags: z.array(z.enum(TAGS)).max(15), sharing: z.boolean() }).partial().parse(q.body), { uid } = me(s); const t = await trips.setMember(uid, id(q), b); if (b.sharing === false) await store.del('groupLocations', `${t.id}_${uid}`); s.json(t); });
  api.post('/trips/:id/poll', async (q, s) => { const ids = z.array(zId).min(2).max(5).parse(q.body.destinationIds); s.json(await trips.startPoll(me(s).uid, id(q), ids.map((x) => { const d = destinationById(x); if (!d) throw notFound('Destination'); return { id: d.id, name: d.name }; }))); });
  api.post('/trips/:id/vote', async (q, s) => void s.json(await trips.vote(me(s).uid, id(q), zId.parse(q.body.optionId))));
  api.post('/trips/:id/poll/close', async (q, s) => void s.json(await trips.closePoll(me(s).uid, id(q))));
  const sharing = (t: Trip, uid: string) => t.group?.members.find((m) => m.uid === uid)?.sharing;
  api.post('/trips/:id/location', async (q, s) => {
    const { uid } = me(s), b = zLatLng.parse(q.body), t = await trips.get(uid, id(q));
    if (!sharing(t, uid)) throw forbidden(); // consent is checked on every write
    await store.put('groupLocations', { id: `${t.id}_${uid}`, ownerId: uid, tripId: t.id, uid, name: t.group!.members.find((m) => m.uid === uid)!.name, ...b, at: Date.now() }); s.json({ ok: true });
  });
  api.get('/trips/:id/locations', async (q, s) => { const t = await trips.get(me(s).uid, id(q)); s.json((await store.list<any>('groupLocations', { field: 'tripId', value: t.id })).filter((l) => sharing(t, l.uid) && Date.now() - l.at < 30 * 6e4).map(({ uid, name, lat, lng, at }) => ({ uid, name, lat, lng, at }))); });

  // ---------- Payments and downloads ----------
  api.get('/payments', async (_q, s) => void s.json(await payments.history(me(s).uid)));
  api.post('/trips/:id/order', heavy, async (q, s) => { const { uid } = me(s); s.json(await payments.order(uid, await trips.get(uid, id(q)))); });
  api.post('/payments/verify', heavy, async (q, s) => { const p = await payments.verify(me(s).uid, z.object({ orderId: zId, paymentId: zId, signature: z.string().max(200) }).parse(q.body)); s.json({ status: p.status, tripId: p.tripId }); });
  const paidTrip = async (q: Request, s: Response) => { const { uid } = me(s), t = await trips.get(uid, id(q)); if (!(await payments.entitled(uid, t.id))) throw new AppError(402, 'payment_required', 'Buy this download for ₹9 to unlock it.'); return t; };
  api.get('/trips/:id/download/pdf', async (q, s) => { const t = await paidTrip(q, s); s.type('application/pdf').attachment(`zuii-${t.journey.spec.destination.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`).send(await tripPdf(t, await riders.profile(me(s)), await costs.estimate(t), await reports.facts(t))); });
  api.get('/trips/:id/download/package', async (q, s) => { const t = await paidTrip(q, s); s.json(offlinePackage(t, await riders.profile(me(s)), await costs.estimate(t), await reports.facts(t))); });

  app.use('/api', api);
  app.use('/api', () => { throw notFound('Endpoint'); });
  app.use((e: any, _q: Request, s: Response, next: NextFunction) => {
    if (s.headersSent) return next(e);
    if (e instanceof AppError) return void s.status(e.status).json({ error: { code: e.code, message: e.message } });
    if (e instanceof z.ZodError) { const i = e.issues[0]!; return void s.status(400).json({ error: { code: 'invalid', message: `${i.path.length ? `${i.path.join('.')}: ` : ''}${i.message}` } }); }
    if (e?.type === 'entity.too.large' || e?.type === 'entity.parse.failed') return void s.status(e.status).json({ error: { code: 'invalid', message: 'That request could not be read.' } });
    console.error(e);
    s.status(500).json({ error: { code: 'server_error', message: 'Something went wrong on our side. Try again.' } });
  });
  return app;
}
