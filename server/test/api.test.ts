import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ChatMessage } from '@zuii/shared';
import { BLR, HOOK, KODAI, startServer } from './helpers';

let s: Awaited<ReturnType<typeof startServer>>;
type R = Awaited<ReturnType<typeof s.rider>>;
beforeAll(async () => { s = await startServer(); });
afterAll(() => s.close());
const newTrip = async (r: R, o = {}) => (await r.post('/trips', { origin: BLR, destination: KODAI, days: 3, ...o })).body;
const chat = (r: R) => { let id: string | undefined; return async (text: string): Promise<ChatMessage> => { const x = await r.post('/chat', { text, conversationId: id }); expect(x.status).toBe(200); id = x.body.id; return x.body.messages.at(-1); }; };

describe('auth and privacy', () => {
  it('registers, rejects duplicates and wrong passwords, and signs out', async () => {
    const a = await s.rider('auth');
    expect((await s.call(null, 'POST', '/auth/register', { email: 'AUTH@example.com', password: 'password1', name: 'x' })).status).toBe(409);
    expect((await s.call(null, 'POST', '/auth/login', { email: 'auth@example.com', password: 'wrongpass' })).status).toBe(401);
    expect((await s.call(null, 'GET', '/me')).status).toBe(401);
    await a.post('/auth/logout'); expect((await a.get('/me')).status).toBe(401);
  });
  it('keeps trips, conversations and expenses private', async () => {
    const a = await s.rider('priv1'), b = await s.rider('priv2'), t = await newTrip(a);
    const e = (await a.post(`/trips/${t.id}/expenses`, { category: 'fuel', amount: 500, date: '2026-12-28' })).body, c = (await a.post('/chat', { text: 'hello' })).body;
    for (const p of [`/trips/${t.id}`, `/trips/${t.id}/expenses`, `/conversations/${c.id}`, `/trips/${t.id}/photos`]) expect((await b.get(p)).status).toBe(404);
    expect((await b.post(`/trips/${t.id}/edit`, { edits: [{ op: 'setDays', days: 2 }] })).status).toBe(404);
    expect((await b.del(`/expenses/${e.id}`)).status).toBe(404); expect((await b.del(`/trips/${t.id}`)).status).toBe(404);
  });
  it('deletes an account and its data', async () => {
    const a = await s.rider('gone'), t = await newTrip(a); await a.post('/places/visited', { place: KODAI });
    expect((await a.del('/me')).status).toBe(200); expect((await a.get('/me')).status).toBe(401);
    expect(await s.store.get('trips', t.id)).toBeUndefined();
    expect((await s.call(null, 'POST', '/auth/login', { email: 'gone@example.com', password: 'password1' })).status).toBe(401);
  });
  it('does not expose secrets in the public config', async () => { const c = JSON.stringify((await s.call(null, 'GET', '/config')).body); expect(c).not.toContain('test_secret'); expect(c).not.toContain(HOOK); });
  it('validates input', async () => { const a = await s.rider('valid'); expect((await a.post('/trips', { origin: { name: 'x', lat: 200, lng: 0 }, destination: KODAI, days: 3 })).status).toBe(400); expect((await a.post('/trips', { origin: BLR, destination: BLR, days: 1 })).status).toBe(400); });
});

describe('conversation', () => {
  it('asks for the start once, keeps constraints, and never repeats rejected or visited places', async () => {
    const r = await s.rider('talk'), say = chat(r);
    expect((await say('Suggest destinations within 350 km')).text).toMatch(/start from/);
    const a = await say('Bengaluru'); expect(a.recommendations!.length).toBeGreaterThan(0); for (const x of a.recommendations!) expect(x.road!.km).toBeLessThanOrEqual(350);
    const b = await say('somewhere peaceful'); expect(b.recommendations!.length).toBeGreaterThan(0);
    for (const x of b.recommendations!) { expect(x.road!.km).toBeLessThanOrEqual(350); expect(x.destination.tags).toContain('peaceful'); }
    const no = b.recommendations![0]!.destination, been = b.recommendations![1]?.destination;
    await say(`Not interested in ${no.name}`); if (been) await say(`I have already been to ${been.name}`);
    const say2 = chat(r), seen: string[] = []; await say2('Peaceful rides within 350 km from Bengaluru');
    for (let i = 0; i < 6; i++) seen.push(...((await say2('show me something different')).recommendations ?? []).map((x) => x.destination.id));
    expect(seen).not.toContain(no.id); if (been) { expect(seen).not.toContain(been.id); const again = chat(r), all: string[] = []; await again('Peaceful rides within 350 km from Bengaluru, include places I have visited'); for (let i = 0; i < 6; i++) all.push(...((await again('something different')).recommendations ?? []).map((x) => x.destination.id)); expect([...all, been.id]).toContain(been.id); }
  });
  it('plans, edits by conversation, and answers about the trip without being told again', async () => {
    const r = await s.rider('plan'), say = chat(r);
    expect((await say('Plan a trip to Kodaikanal from Bengaluru')).text).toMatch(/How many days/);
    const p = await say('3 days'); expect(p.trip).toMatchObject({ days: 3, origin: 'Bengaluru', destination: 'Kodaikanal' });
    const id = p.trip!.id;
    expect((await say('Make the route more scenic')).changes!.join()).toMatch(/scenic/);
    expect((await say('make it 4 days')).trip!.days).toBe(4);
    const stop = (await r.get(`/trips/${id}`)).body.trip.journey.days.flatMap((d: any) => d.stops)[0];
    await say(`Remove ${stop.name}`); expect(JSON.stringify((await r.get(`/trips/${id}`)).body.trip.journey.days)).not.toContain(`"id":"${stop.id}"`);
    expect((await say('What is my next checkpoint?')).text).toMatch(/Next is/); expect((await say('Find the nearest fuel station')).facilities![0]!.name).toBe('Test Pump');
    expect((await say('Confirm this trip')).trip!.status).toBe('confirmed');
    expect((await say('make it 5 days')).text).toMatch(/only proposed/); expect((await r.get(`/trips/${id}`)).body.trip.journey.days).toHaveLength(4);
  });
  it('is honest about places it cannot find', async () => { expect((await chat(await s.rider('lost'))('Plan a 2 day trip to Qwertyville')).text).toMatch(/could not find/); });
});

describe('trip life cycle', () => {
  it('confirmed trips change only after approval; history records only what the rider confirms', async () => {
    const r = await s.rider('life'), t = await newTrip(r), u = `/trips/${t.id}`;
    await r.post(`${u}/confirm`); const e = (await r.post(`${u}/edit`, { edits: [{ op: 'setDays', days: 4 }] })).body;
    expect(e.proposed).toBe(true); expect(e.trip.journey.days).toHaveLength(3);
    expect((await r.post(`${u}/start`)).status).toBe(400);
    const after = (await r.post(`${u}/proposal`, { proposalId: e.trip.proposal.id, accept: true })).body; expect(after.journey.days).toHaveLength(4);
    await r.post(`${u}/start`); const stops = after.journey.days.flatMap((d: any) => d.stops);
    await r.patch(`${u}/stops/${stops[0].id}`, { status: 'completed' }); await r.post(`${u}/distance`, { km: 12.5 });
    const done = (await r.post(`${u}/complete`, { destinationVisited: true, stopIds: [stops[0].id] })).body; expect(done).toMatchObject({ status: 'completed', recordedKm: 12.5 });
    const v = (await r.get('/places')).body.visited; expect(v.map((x: any) => x.name).sort()).toEqual(['Kodaikanal', stops[0].name].sort());
    expect((await r.post(`${u}/edit`, { edits: [{ op: 'setDays', days: 2 }] })).status).toBe(400);
    await r.del(`/places/visited/${v[0].id}`); expect((await r.get('/places')).body.visited).toHaveLength(1);
  });
});

describe('payments', () => {
  const ready = async (n: string) => { const r = await s.rider(n), t = await newTrip(r); await r.post(`/trips/${t.id}/confirm`); return { r, u: `/trips/${t.id}` }; };
  it('is free until download, unlocks after verified payment, and never charges twice', async () => {
    const { r, u } = await ready('pay');
    expect((await r.get(`${u}/download/pdf`)).status).toBe(402);
    const [o1, o2] = await Promise.all([r.post(`${u}/order`), r.post(`${u}/order`)]); expect(o1.body.orderId).toBe(o2.body.orderId); expect(o1.body.amount).toBe(900);
    const o = o1.body.orderId; s.rz.pay('pay_ok', o);
    expect((await r.post('/payments/verify', { orderId: o, paymentId: 'pay_ok', signature: 'forged' })).status).toBe(400); expect((await r.get(`${u}/download/pdf`)).status).toBe(402);
    expect((await r.post('/payments/verify', { orderId: o, paymentId: 'pay_ok', signature: s.rz.sign(o, 'pay_ok') })).body.status).toBe('paid');
    for (let i = 0; i < 2; i++) { const pdf = await r.get(`${u}/download/pdf`); expect(pdf.status).toBe(200); expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-'); }
    const pkg = (await r.get(`${u}/download/package`)).body; expect(pkg.trip.journey.days[0].legs[0].geometry.length).toBeGreaterThan(3); expect(pkg.needsInternet.join()).toMatch(/Turn-by-turn/);
    expect((await r.post(`${u}/order`)).body).toEqual({ alreadyOwned: true });
    const e = (await r.post(`${u}/edit`, { edits: [{ op: 'setDays', days: 4 }] })).body; await r.post(`${u}/proposal`, { proposalId: e.trip.proposal.id, accept: true });
    expect((await r.get(`${u}/download/package`)).body.trip.journey.days).toHaveLength(4);
  });
  it('failed, mismatched and someone else\'s payments unlock nothing', async () => {
    const { r, u } = await ready('fail'), o = (await r.post(`${u}/order`)).body.orderId, v = (p: string) => ({ orderId: o, paymentId: p, signature: s.rz.sign(o, p) });
    s.rz.pay('pay_bad', o, 'failed'); expect((await r.post('/payments/verify', v('pay_bad'))).status).toBe(402);
    s.rz.pay('pay_small', o, 'captured', 100); expect((await r.post('/payments/verify', v('pay_small'))).status).toBe(400); delete s.rz.state.payments.pay_small;
    expect((await r.get(`${u}/download/pdf`)).status).toBe(402); expect((await r.get('/payments')).body[0].status).toBe('failed');
    const other = await s.rider('thief'); s.rz.pay('pay_x', o); expect((await other.post('/payments/verify', v('pay_x'))).status).toBe(404);
    expect((await r.post(`${u}/order`)).body.alreadyOwned).toBe(true); // recovers a payment the browser never reported
  });
  it('accepts only signed webhooks, and repeats are harmless', async () => {
    const { r, u } = await ready('hook'), o = (await r.post(`${u}/order`)).body.orderId; s.rz.pay('pay_h', o);
    const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_h', order_id: o } } } }), sig = createHmac('sha256', HOOK).update(body).digest('hex');
    expect((await s.call(null, 'POST', '/payments/webhook', body, { 'x-razorpay-signature': 'nope' })).status).toBe(400); expect((await r.get(`${u}/download/package`)).status).toBe(402);
    for (let i = 0; i < 2; i++) expect((await s.call(null, 'POST', '/payments/webhook', body, { 'x-razorpay-signature': sig })).status).toBe(200);
    expect((await r.get(`${u}/download/package`)).status).toBe(200);
  });
  it('says so when payments are not configured', async () => { const x = await startServer({ payments: false }), r = await x.rider('nopay'), t = (await r.post('/trips', { origin: BLR, destination: KODAI, days: 2 })).body; await r.post(`/trips/${t.id}/confirm`); expect((await r.post(`/trips/${t.id}/order`)).body.error.code).toBe('payments_not_configured'); x.close(); });
});

describe('groups', () => {
  it('needs everyone to approve, splits shared costs, and shares location only with consent', async () => {
    const a = await s.rider('lead'), b = await s.rider('mate'), t = await newTrip(a), u = `/trips/${t.id}`;
    const code = (await a.post(`${u}/group`)).body.group.inviteCode; expect((await b.get(`/invites/${code}`)).body.riders).toBe(1); await b.post(`/invites/${code}`); await a.post(`${u}/confirm`);
    const e = (await b.post(`${u}/edit`, { edits: [{ op: 'setDays', days: 4 }] })).body; expect(e.trip.journey.days).toHaveLength(3);
    expect((await a.post(`${u}/proposal`, { proposalId: e.trip.proposal.id, accept: true })).body.journey.days).toHaveLength(4);
    await a.post(`${u}/expenses`, { category: 'fuel', amount: 1000, date: '2026-12-28', shared: true }); await a.post(`${u}/expenses`, { category: 'food', amount: 99, date: '2026-12-28' });
    const x = (await b.get(`${u}/expenses`)).body; expect(x.expenses).toHaveLength(1); expect(Object.values(x.balances).sort()).toEqual([-500, 500]);
    expect((await b.post(`${u}/location`, { lat: 12, lng: 77 })).status).toBe(403);
    await b.patch(`${u}/member`, { sharing: true }); await b.post(`${u}/location`, { lat: 12, lng: 77 }); expect((await a.get(`${u}/locations`)).body).toHaveLength(1);
    await b.patch(`${u}/member`, { sharing: false }); expect((await a.get(`${u}/locations`)).body).toHaveLength(0);
    await a.post(`${u}/poll`, { destinationIds: ['ooty', 'munnar'] }); expect((await b.post(`${u}/vote`, { optionId: 'ooty' })).body.group.poll.votes).not.toEqual({});
    expect((await b.post(`${u}/start`)).status).toBe(403); await b.del(u); expect((await b.get(u)).status).toBe(404); expect((await a.get(u)).status).toBe(200);
  });
});
