import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { DOWNLOAD_PRICE_PAISE, type Payment, type Trip } from '@zuii/shared';
import type { Env } from '../env';
import { paymentsReady } from '../env';
import type { Store } from '../db/store';
import { AppError, bad, fetchJson, notFound, type Fetcher } from '../http';

const eq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const hmac = (secret: string, body: string | Buffer) => createHmac('sha256', secret).update(body).digest('hex');
const now = () => new Date().toISOString();
const entId = (uid: string, tripId: string) => `${uid}_${tripId}`;

/** One entitlement per rider per trip. Only a payment confirmed by Razorpay's own API can create it. */
export function createPayments(store: Store, env: Env, f: Fetcher) {
  const rz = env.razorpay;
  const api = (path: string, init: RequestInit = {}) => fetchJson(f, 'Razorpay', `https://api.razorpay.com/v1${path}`, { ...init, tries: 1, headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(`${rz.keyId}:${rz.keySecret}`).toString('base64') } });
  const need = () => { if (!paymentsReady(env)) throw new AppError(503, 'payments_not_configured', 'Payments are not set up on this server yet, so downloads cannot be bought. Planning and viewing stay free.'); };
  const entitled = async (uid: string, tripId: string) => !!(await store.get('entitlements', entId(uid, tripId)));

  async function settle(orderId: string, paymentId: string): Promise<Payment> {
    const rec = (await store.list<Payment>('payments', { field: 'orderId', value: orderId }))[0];
    if (!rec) throw notFound('Payment');
    if (rec.status === 'paid') return rec;
    let p = await api(`/payments/${encodeURIComponent(paymentId)}`);
    if (p.order_id !== orderId || p.amount !== rec.amountPaise || p.currency !== 'INR') throw bad('This payment does not match the order.', 'payment_mismatch');
    if (p.status === 'authorized') p = await api(`/payments/${encodeURIComponent(paymentId)}/capture`, { method: 'POST', body: JSON.stringify({ amount: rec.amountPaise, currency: 'INR' }) });
    if (p.status !== 'captured') {
      if (p.status === 'failed') await store.update<Payment>('payments', rec.id, (c) => (c!.status === 'paid' ? c! : { ...c!, status: 'failed', paymentId, error: p.error_description ?? 'Payment failed', updatedAt: now() }));
      throw new AppError(402, 'payment_incomplete', p.status === 'failed' ? 'The payment failed and nothing was unlocked. You can try again.' : 'The payment has not gone through yet. We will unlock the download as soon as it does.');
    }
    const paid = await store.update<Payment>('payments', rec.id, (c) => ({ ...c!, status: 'paid', paymentId, error: undefined, updatedAt: now() }));
    await store.create('entitlements', { id: entId(rec.ownerId, rec.tripId), ownerId: rec.ownerId, tripId: rec.tripId, paymentId: rec.id, createdAt: now() } as any);
    return paid;
  }

  return {
    entitled,
    history: async (uid: string) => (await store.list<Payment>('payments', { field: 'ownerId', value: uid })).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    /** Reuses an open order, so double taps and retries can never produce two charges for one trip. */
    async order(uid: string, trip: Trip): Promise<{ alreadyOwned: true } | { alreadyOwned: false; orderId: string; amount: number; currency: string; keyId: string }> {
      if (await entitled(uid, trip.id)) return { alreadyOwned: true };
      need();
      if (trip.status === 'draft') throw bad('Confirm the itinerary before downloading it.');
      const open = (await store.list<Payment>('payments', { field: 'ownerId', value: uid })).filter((p) => p.tripId === trip.id && p.status !== 'paid');
      for (const p of open) {
        const o = await api(`/orders/${encodeURIComponent(p.orderId)}/payments`);
        const done = (o.items ?? []).find((x: any) => x.status === 'captured' || x.status === 'authorized');
        if (done) { await settle(p.orderId, done.id); return { alreadyOwned: true }; } // paid earlier, but the browser never told us
      }
      const lockId = entId(uid, trip.id);
      let rec = open[0];
      if (!rec) {
        const o = await api('/orders', { method: 'POST', body: JSON.stringify({ amount: DOWNLOAD_PRICE_PAISE, currency: 'INR', receipt: randomUUID().slice(0, 36), notes: { tripId: trip.id } }) });
        const made: Payment = { id: `order_${lockId}`, ownerId: uid, tripId: trip.id, tripName: trip.name, orderId: o.id, amountPaise: DOWNLOAD_PRICE_PAISE, currency: 'INR', status: 'created', createdAt: now(), updatedAt: now() };
        rec = (await store.create('payments', made)) ? made : (await store.get<Payment>('payments', made.id))!; // a concurrent request won: use its order
      }
      return { alreadyOwned: false, orderId: rec.orderId, amount: rec.amountPaise, currency: 'INR', keyId: rz.keyId! };
    },
    async verify(uid: string, input: { orderId: string; paymentId: string; signature: string }) {
      need();
      const rec = (await store.list<Payment>('payments', { field: 'orderId', value: input.orderId }))[0];
      if (!rec || rec.ownerId !== uid) throw notFound('Payment');
      if (!eq(hmac(rz.keySecret!, `${rec.orderId}|${input.paymentId}`), input.signature)) throw bad('The payment signature is not valid.', 'bad_signature');
      return settle(rec.orderId, input.paymentId);
    },
    async webhook(raw: Buffer, signature: string) {
      if (!rz.webhookSecret || !eq(hmac(rz.webhookSecret, raw), signature)) throw bad('Invalid signature.', 'bad_signature');
      const ev = JSON.parse(raw.toString('utf8')), p = ev.payload?.payment?.entity;
      if (!p?.order_id || !['payment.captured', 'payment.authorized', 'payment.failed', 'order.paid'].includes(ev.event)) return;
      try { await settle(p.order_id, p.id); }
      catch (e) { if (!(e instanceof AppError) || e.status >= 500 && e.code !== 'payment_incomplete') throw e; } // 5xx makes Razorpay retry
    },
  };
}
export type Payments = ReturnType<typeof createPayments>;
