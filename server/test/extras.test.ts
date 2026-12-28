import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allStops, decodePolyline, estimateCost, factsFrom, factsLine, haversineKm, remindersFor, type PlaceReport, type Trip } from '@zuii/shared';
import { loadEnv, publicConfig } from '../src/env';
import { sharePage } from '../src/sharepage';
import { createECDH, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import * as push from 'web-push';
import { createReminders, webPush, zSubscription, type PushMessage } from '../src/services/reminders';
import { tr, translateProps, useWords } from '../../web/src/i18n/index';
import { WORDS } from '../../web/src/i18n/words';
import { BLR, KODAI, startServer } from './helpers';

const rep = (o: Partial<PlaceReport>): PlaceReport => ({ uid: 'x', at: '2026-12-01T00:00:00Z', fee: null, parking: null, open: null, close: null, closedOn: [], seenOn: '2026-12-01', ...o });
const NOW = Date.parse('2026-12-28');
describe('reports from riders', () => {
  it('one wild price does not win, old reports drop out, and nothing is made up', () => {
    const f = factsFrom([rep({ fee: 50 }), rep({ fee: 9000, seenOn: '2026-12-20' }), rep({ fee: 50, seenOn: '2026-11-01' }), rep({ fee: 10, seenOn: '2020-01-01' })], NOW);
    expect(f.fee).toEqual({ amount: 50, low: 50, high: 9000, count: 3, latest: '2026-12-20' }); expect(f.parking).toBeUndefined(); expect(f.hours).toBeUndefined();
    expect(factsFrom([], NOW)).toEqual({}); expect(factsLine({})).toBeUndefined();
    expect(factsLine(factsFrom([rep({ fee: 0, open: '09:00', close: '17:30', closedOn: [2] })], NOW))!.text).toBe('Hours: 9:00 am to 5:30 pm, closed on Tuesday. Entry: free. Reported by a rider');
  });
});

describe('over the API', () => {
  let s: Awaited<ReturnType<typeof startServer>>; beforeAll(async () => { s = await startServer(); }); afterAll(() => s.close());
  const plan = async (r: any, o = {}) => (await r.post('/trips', { origin: BLR, destination: KODAI, days: 3, startDate: '2027-01-10', ...o })).body as Trip;

  it('takes reports only after a visit, hides who sent them, and uses them in the estimate', async () => {
    const a = await s.rider('repa'), b = await s.rider('repb'), t = await plan(a), u = `/trips/${t.id}`, stop = allStops(t.journey)[0]!, path = `${u}/reports/${encodeURIComponent(stop.id)}`, body = { fee: 40, parking: 20, seenOn: '2026-12-01' };
    expect((await a.post(path, body)).status).toBe(400); expect((await b.post(path, body)).status).toBe(404);
    await a.patch(`${u}/stops/${encodeURIComponent(stop.id)}`, { status: 'completed' });
    expect((await a.post(path, { seenOn: '2026-12-01' })).status).toBe(400); expect((await a.post(path, { ...body, fee: 999999 })).status).toBe(400); expect((await a.post(path, { ...body, seenOn: '2031-01-01' })).status).toBe(400);
    expect((await a.post(path, body)).status).toBe(200); await a.post(path, { ...body, fee: 45 }); // the second replaces the first
    const t2 = await plan(b), seen = (await b.get(`/trips/${t2.id}/reports`)).body; expect(seen.facts[stop.id].fee).toMatchObject({ amount: 45, count: 1 }); expect(seen.mine).toEqual({}); expect(JSON.stringify(seen)).not.toMatch(/uid|repa/);
    const e = (await b.get(`/trips/${t2.id}/cost`)).body.estimate, has = allStops(t2.journey).some((x) => x.id === stop.id); expect(has).toBe(true);
    expect(e.entries.find((x: any) => x.stopId === stop.id)).toMatchObject({ amount: 45, basis: 'rider' }); expect(e.lines.find((l: any) => l.key === 'parking')).toMatchObject({ total: 20, basis: 'rider' }); expect(e.missing.join()).toMatch(/parking at/);
    const own = (await b.patch(`/trips/${t2.id}/cost`, { entry: { [stop.id]: 10 }, extras: { parking: { amount: 5, per: 'group' } } })).body.estimate; expect(own.entries.find((x: any) => x.stopId === stop.id).basis).toBe('yours'); expect(own.lines.find((l: any) => l.key === 'parking').total).toBe(5);
    await a.del('/me'); expect((await b.get(`/trips/${t2.id}/reports`)).body.facts[stop.id]).toBeUndefined();
  });
  it('counts reported parking once per motorcycle, not per person', async () => {
    const r = await s.rider('park'), t = await plan(r), id = allStops(t.journey)[0]!.id, reports = { [id]: { parking: { amount: 20, low: 20, high: 20, count: 1, latest: '2026-12-01' } } };
    const park = (inputs: any) => estimateCost({ journey: t.journey, members: [{ id: 'a', name: 'A' }], reports, inputs }).lines.find((l) => l.key === 'parking')!.total;
    expect(park({ people: 2 })).toBe(40); expect(park({ people: 2, riders: { 'guest-1': { pillion: true } } })).toBe(20);
  });

  it('shares a trimmed view that stops working when switched off', async () => {
    const r = await s.rider('sharer'), o = await s.rider('other'), home = { ...BLR, name: 'Bengaluru', lat: 12.97161, lng: 77.59461 }, t = await plan(r, { origin: home }), u = `/trips/${t.id}`, stop = allStops(t.journey)[0]!;
    await r.patch(u, { notes: 'secret note' }); await r.patch(`${u}/stops/${encodeURIComponent(stop.id)}`, { status: 'completed' });
    expect((await o.post(`${u}/share`, { on: true })).status).toBe(404);
    const code = (await r.post(`${u}/share`, { on: true })).body.shareCode; expect((await r.post(`${u}/share`, { on: true })).body.shareCode).toBe(code);
    const v = await s.call(null, 'GET', `/shared/${code}`), text = JSON.stringify(v.body); expect(v.status).toBe(200);
    for (const x of ['secret note', 'example.com', '12.97161', '77.59461', 'ownerId', 'memberIds', 'checklist', 'completed', code]) expect(text).not.toContain(x);
    const j = v.body.journey, pts = [...j.days.flatMap((d: any) => [d.start, d.end, ...d.legs.flatMap((l: any) => decodePolyline(l.geometry))]), j.spec.origin]; expect(pts.length).toBeGreaterThan(5); for (const p of pts) expect(haversineKm(p, home)).toBeGreaterThan(2.9);
    expect(sharePage('<title>x</title>', { ...v.body, name: '"><script>' })).not.toContain('<script>');
    await r.post(`${u}/share`, { on: false }); expect((await s.call(null, 'GET', `/shared/${code}`)).status).toBe(404); expect((await s.call(null, 'GET', '/shared/short')).status).toBe(404);
    const again = (await r.post(`${u}/share`, { on: true })).body.shareCode; expect(again).not.toBe(code); await r.del(u); expect((await s.call(null, 'GET', `/shared/${again}`)).status).toBe(404);
  });

  it('sends each reminder once, at the right time, only to phones that still exist', async () => {
    const r = await s.rider('remind'), t = await plan(r, { access: { by: 'train', rental: true, arriveMin: 600 } }), uid = t.ownerId, u = `/trips/${t.id}`;
    expect((await r.patch(u, { travel: { outAt: 'soon' } })).status).toBe(400); await r.patch(u, { travel: { outAt: '2027-01-09T21:15' } }); await r.post(`${u}/confirm`);
    const sent: PushMessage[] = [], state = { answer: 'ok' as 'ok' | 'gone' | 'failed', warn: ['Heavy rain forecast.'] as string[] };
    const R = createReminders(s.store, { forecast: async (p) => ({ status: 'ok', roadConditions: '', days: [{ day: p[0]!.day, date: p[0]!.date, place: 'Kodaikanal', tempMax: 1, tempMin: 1, rainMm: 40, windKmh: 1, code: 65, summary: 'Rain', warnings: state.warn }] }) }, { send: async (_s, m) => { if (state.answer === 'ok') sent.push(m); return state.answer; } });
    const ist = (x: string) => Date.parse(`${x}:00+05:30`), sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'x'.repeat(40), auth: 'y'.repeat(20) } };
    expect(await R.run(ist('2027-01-08T18:05'))).toBe(0); await R.add(uid, sub); // nobody asked for them yet
    expect(await R.run(ist('2027-01-08T17:55'))).toBe(0);
    state.answer = 'failed'; expect(await R.run(ist('2027-01-08T18:05'))).toBe(0); state.answer = 'ok';
    expect(await R.run(ist('2027-01-08T18:10'))).toBe(1); expect(sent[0]).toMatchObject({ title: 'Your train to Kodaikanal is tomorrow', body: expect.stringContaining('9:15 pm'), url: u }); expect(await R.run(ist('2027-01-08T18:30'))).toBe(0);
    expect(await R.run(ist('2027-01-09T18:20'))).toBe(1); expect(sent[1]!.title).toMatch(/leaves at 9:15 pm/);
    state.warn = []; expect(await R.run(ist('2027-01-09T19:05'))).toBe(0); state.warn = ['Heavy rain forecast.']; expect(await R.run(ist('2027-01-09T19:25'))).toBe(1); expect(sent[2]).toMatchObject({ title: 'Rain on day 1' });
    expect(await R.run(ist('2027-01-12T12:00'))).toBe(0); // far too late to be useful
    state.answer = 'gone'; await R.run(ist('2027-01-10T19:05')); state.answer = 'ok'; expect(await R.run(ist('2027-01-10T19:15'))).toBe(0);
  });
  it('plans reminders only for confirmed trips with a date', async () => {
    const r = await s.rider('rem2'), t = await plan(r); expect(remindersFor(t)).toEqual([]);
    const list = remindersFor({ ...t, status: 'confirmed' }); expect(list[0]!.title).toMatch(/Pack for/); expect(list.some((x) => /ride to Kodaikanal is tomorrow/.test(x.title))).toBe(true); expect(remindersFor({ ...t, status: 'confirmed', journey: { ...t.journey, spec: { ...t.journey.spec, startDate: undefined } } })).toEqual([]);
  });
  it('the real push library signs and encrypts with our settings', async () => {
    const k = push.generateVAPIDKeys(), e = createECDH('prime256v1'); e.generateKeys();
    const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: e.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') } }, d = push.generateRequestDetails(sub, 'secret words', { vapidDetails: { ...k, subject: 'https://zuii.example' }, TTL: 60, urgency: 'high', timeout: 1000 });
    expect(d.headers.Authorization).toMatch(/^vapid t=/); expect(d.body!.length).toBeGreaterThan(20); expect(d.body!.toString('latin1')).not.toContain('secret words');
    const srv = createServer((_q, r) => r.end()).listen(0); await new Promise((r) => srv.once('listening', r)); const port = (srv.address() as any).port; // a refused delivery is reported, never thrown
    expect(await webPush({ ...k, subject: 'https://zuii.example' }).send({ ...sub, endpoint: `https://127.0.0.1:${port}/x` }, { title: 'a', body: 'b', url: '/', tag: 'c' })).toBe('failed'); srv.close();
  });
  it('only accepts real push services, and keeps private keys private', async () => {
    const keys = { p256dh: 'x'.repeat(40), auth: 'y'.repeat(20) }, ok = (endpoint: string) => zSubscription.safeParse({ endpoint, keys }).success;
    expect(ok('https://updates.push.services.mozilla.com/wpush/v2/x')).toBe(true); expect(ok('https://web.push.apple.com/x')).toBe(true);
    for (const bad of ['http://fcm.googleapis.com/x', 'https://localhost/x', 'https://169.254.169.254/x', 'https://fcm.googleapis.com.evil.com/x', 'https://evil.com/fcm.googleapis.com', 'https://fcm.googleapis.com:8443/x', 'https://a@fcm.googleapis.com/x']) expect(ok(bad), bad).toBe(false);
    const c = JSON.stringify(publicConfig({ ...loadEnv(), push: { publicKey: 'PUBLIC', privateKey: 'HIDDEN', subject: 'x' }, cronSecret: 'CRON' })); expect(c).toContain('PUBLIC'); expect(c).not.toMatch(/HIDDEN|CRON/);
    expect((await s.call(null, 'POST', '/cron/reminders', {}, { Authorization: 'Bearer ' })).status).toBe(404); expect((await s.call(null, 'POST', '/push', {})).status).toBe(401);
  });
});

describe('languages', () => {
  it('has every phrase in all four languages, once, with the same blanks', () => {
    const blanks = (x: string) => (x.match(/\{[n01]\}/g) ?? []).sort().join(), script = [/[\u0900-\u097f]/, /[\u0c00-\u0c7f]/, /[\u0c80-\u0cff]/];
    expect(new Set(WORDS.map((r) => r[0])).size).toBe(WORDS.length);
    for (const r of WORDS) for (const i of [1, 2, 3] as const) { expect(blanks(r[i]), r[0]).toBe(blanks(r[0])); expect(r[i], r[0]).toMatch(script[i - 1]!); }
  });
  it('translates page text and labels, leaves the rest alone', () => {
    expect(tr('Save')).toBe('Save'); useWords(WORDS, 'hi');
    expect(tr('Save')).toBe('सेव करें'); expect(tr('Kodaikanal')).toBe('Kodaikanal'); expect(tr(' km')).toBe(' किमी');
    expect(translateProps('h2', { children: ['Day ', 2, undefined] }).children.join('')).toBe('दिन 2'); expect(translateProps('p', { children: ['Where to next, ', 'Asha', '?'] }).children.join('')).toBe('Asha, अब कहाँ चलें?'); expect(translateProps('span', { children: [{}, ' day', 's'] }).children).toEqual([{}, ' दिन', null]);
    expect(translateProps('button', { 'aria-label': 'Close', value: 'Close' })).toEqual({ 'aria-label': 'बंद करें', value: 'Close' });
    const props = { title: 'Save' }; expect(translateProps(() => null, props)).toBe(props); // component props are never touched
  });
});
