import { createHash } from 'node:crypto';
import * as webpush from 'web-push';
import { remindersFor, type Trip } from '@zuii/shared';
import { z } from 'zod';
import type { Store } from '../db/store';
import type { WeatherProvider } from '../providers/types';

// The server posts to this address, so only the browsers' own push services are accepted.
const HOSTS = [/^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/];
export const zSubscription = z.object({
  endpoint: z.url().max(1000).refine((u) => { const x = new URL(u); return x.protocol === 'https:' && !x.port && !x.username && HOSTS.some((h) => h.test(x.hostname)); }, 'This browser’s push service is not supported.'),
  keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(10).max(100) }),
});
export type Subscription = z.infer<typeof zSubscription>;
export interface PushMessage { title: string; body: string; url: string; tag: string }
export interface PushSender { send(s: Subscription, m: PushMessage): Promise<'ok' | 'gone' | 'failed'> }
interface SubDoc { id: string; ownerId: string; on: '1'; sub: Subscription }

export function webPush(v: { publicKey: string; privateKey: string; subject: string }): PushSender {
  return {
    async send(sub, m) {
      try { await webpush.sendNotification(sub, JSON.stringify(m), { vapidDetails: v, TTL: 3 * 3600, urgency: 'high', timeout: 10000 }); return 'ok'; }
      catch (e: any) { if (e.statusCode === 404 || e.statusCode === 410) return 'gone'; console.warn('[push]', e.statusCode ?? e.message); return 'failed'; }
    },
  };
}
const subId = (endpoint: string) => createHash('sha256').update(endpoint).digest('hex').slice(0, 40);
const LATE_MS = 2.5 * 36e5;

export function createReminders(store: Store, weather: WeatherProvider, sender?: PushSender) {
  const devices = (uid: string) => store.list<SubDoc>('pushSubs', { field: 'ownerId', value: uid });
  /** True if at least one device took it. Devices that have gone away are forgotten. */
  async function deliver(subs: SubDoc[], m: PushMessage) {
    const r = await Promise.all(subs.map(async (d) => { const x = await sender!.send(d.sub, m); if (x === 'gone') await store.del('pushSubs', d.id); return x; }));
    return r.includes('ok');
  }
  let running = false;
  return {
    enabled: !!sender,
    async add(uid: string, sub: Subscription) { // a phone belongs to whoever signed in on it last
      await store.put('pushSubs', { id: subId(sub.endpoint), ownerId: uid, on: '1', sub });
      for (const old of (await devices(uid)).slice(0, -10)) if (old.id !== subId(sub.endpoint)) await store.del('pushSubs', old.id);
    },
    async drop(uid: string, endpoint: string) { const d = await store.get<SubDoc>('pushSubs', subId(endpoint)); if (d?.ownerId === uid) await store.del('pushSubs', d.id); },
    async test(uid: string) { return sender ? deliver(await devices(uid), { title: 'Reminders are on', body: 'ZUII will nudge you before your trips.', url: '/trips', tag: 'test' }) : false; },
    /** Sends what is due. Each reminder is claimed first, so overlapping runs cannot send it twice. */
    async run(now = Date.now()): Promise<number> {
      if (!sender || running) return 0;
      running = true;
      let sent = 0;
      try {
        const by = new Map<string, SubDoc[]>();
        for (const d of await store.list<SubDoc>('pushSubs', { field: 'on', value: '1' })) by.set(d.ownerId, [...(by.get(d.ownerId) ?? []), d]);
        for (const [uid, subs] of by) for (const t of await store.list<Trip>('trips', { field: 'memberIds', value: uid, op: 'has' })) for (const r of remindersFor(t)) {
          if (r.at > now || now - r.at > LATE_MS) continue;
          const claim = { id: `${t.id}_${uid}_${r.id}`, tripId: t.id, at: new Date(now).toISOString() };
          let { title, body } = r;
          if (r.rain) {
            if (await store.get('sentReminders', claim.id)) continue;
            const d = t.journey.days[r.rain.day]!, w = await weather.forecast([{ day: r.rain.day, date: r.rain.date, place: t.journey.days.length === 1 ? t.journey.spec.destination : d.end }]);
            const day = w.status === 'ok' ? w.days[0] : undefined;
            if (!day?.warnings.length) continue;
            title = `${day.summary} on day ${r.rain.day + 1}`; body = `${day.place}: ${day.warnings[0]}`;
          }
          if (!(await store.create('sentReminders', claim))) continue;
          if (await deliver(subs, { title, body, url: `/trips/${t.id}`, tag: r.id })) sent++;
          else await store.del('sentReminders', claim.id); // tried again on the next run while it is still useful
        }
      } finally { running = false; }
      return sent;
    },
    async removeAll(uid: string) { for (const d of await devices(uid)) await store.del('pushSubs', d.id); },
  };
}
export type Reminders = ReturnType<typeof createReminders>;
