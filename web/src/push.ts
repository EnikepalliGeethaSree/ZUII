import { api } from './api';

export type PushState = 'on' | 'off' | 'blocked' | 'install' | 'unsupported';
const ios = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
const can = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const current = async () => (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) ?? null;
const body = (s: PushSubscription) => { const j = s.toJSON(); return { endpoint: j.endpoint, keys: { p256dh: j.keys?.p256dh, auth: j.keys?.auth } }; };

export async function pushState(): Promise<PushState> {
  if (!can()) return ios() && !installed() ? 'install' : 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  if (!(await navigator.serviceWorker.getRegistration())) return 'unsupported';
  const s = await current();
  if (!s || Notification.permission !== 'granted') return 'off';
  await api.post('/push', body(s)).catch(() => {}); // makes sure this phone is listed under whoever is signed in now
  return 'on';
}
export async function remindersOn(key: string): Promise<PushState> {
  if ((await Notification.requestPermission()) !== 'granted') return Notification.permission === 'denied' ? 'blocked' : 'off';
  const reg = await navigator.serviceWorker.ready;
  await (await reg.pushManager.getSubscription())?.unsubscribe(); // an old one may belong to different keys
  let s: PushSubscription;
  try { s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }); }
  catch { throw new Error('This browser refused to set up reminders. Try Chrome, Edge, Firefox or Safari.'); }
  try { await api.post('/push', body(s)); } catch (e) { await s.unsubscribe(); throw e; }
  return 'on';
}
/** Also runs at sign-out, so the next person on this phone does not get someone else's trips. */
export async function remindersOff() {
  try { if (!can()) return; const s = await current(); if (!s) return; await api.post('/push/off', { endpoint: s.endpoint }).catch(() => {}); await s.unsubscribe(); } catch { /* nothing to switch off */ }
}
