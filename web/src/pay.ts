import type { Trip } from '@zuii/shared';
import { api, ApiError } from './api';

let script: Promise<void> | undefined;
const loadCheckout = () => (script ??= new Promise<void>((ok, no) => { const s = document.createElement('script'); s.src = 'https://checkout.razorpay.com/v1/checkout.js'; s.onload = () => ok(); s.onerror = () => { script = undefined; no(new Error('The payment window could not open. Check your connection.')); }; document.head.append(s); }));
type Order = { alreadyOwned: true } | { alreadyOwned: false; orderId: string; amount: number; currency: string; keyId: string };

/** Resolves true only when our server has confirmed the payment with Razorpay. The browser's word is never enough. */
export async function buyDownload(trip: Trip, who: { name: string; email: string; phone?: string }): Promise<boolean> {
  const o = await api.post<Order>(`/trips/${trip.id}/order`);
  if (o.alreadyOwned) return true;
  await loadCheckout();
  return new Promise<boolean>((ok, no) => {
    const rz = new (window as any).Razorpay({
      key: o.keyId, order_id: o.orderId, amount: o.amount, currency: o.currency, name: 'ZUII', description: `Offline package: ${trip.name}`, prefill: { name: who.name, email: who.email, contact: who.phone }, theme: { color: '#ff5a0a' },
      modal: { ondismiss: () => ok(false) },
      handler: async (r: any) => {
        try { await api.post('/payments/verify', { orderId: r.razorpay_order_id, paymentId: r.razorpay_payment_id, signature: r.razorpay_signature }); ok(true); }
        catch (e) { no(e instanceof ApiError && e.status === 0 ? new Error('Your payment went through but we could not confirm it. Reconnect and tap the button again. You will not be charged twice.') : e); }
      },
    });
    rz.open();
  });
}
export function saveBlob(b: Blob, name: string) { const u = URL.createObjectURL(b), a = document.createElement('a'); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 10000); }
