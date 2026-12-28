/**
 * Riding mode and offline checks. Needs a server on a throwaway SQLite database, because it grants itself a
 * download entitlement directly in that file (there is no way to do that through the API).
 * Usage: node e2e/ride.mjs <baseUrl> <path to zuii.db> [screenshotDir]
 */
import { chromium } from 'playwright-core';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const [base, dbPath, dir = '.data/shots'] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });
let token; const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: b && JSON.stringify(b) }); if (!r.ok) throw new Error(`${m} ${p}: ${await r.text()}`); return r.headers.get('content-type').includes('json') ? r.json() : Buffer.from(await r.arrayBuffer()); };
token = (await call('POST', '/auth/register', { name: 'Test Rider', email: `ride${Date.now()}@example.com`, password: 'ride-more-1' })).token;
const me = await call('PATCH', '/me', { onboarded: true, contacts: [{ name: 'Asha', phone: '+91 98765 43210' }], medical: { bloodGroup: 'O+' }, motorcycle: { brand: 'Royal Enfield', model: 'Himalayan 450', category: 'adventure', mileageKmpl: 28, tankLitres: 17 } });
const t = await call('POST', '/trips', { origin: { name: 'Bengaluru', lat: 12.9716, lng: 77.5946 }, destination: { id: 'nandi-hills', name: 'Nandi Hills', lat: 13.38, lng: 77.7 }, days: 1 });
await call('POST', `/trips/${t.id}/confirm`); await call('POST', `/trips/${t.id}/start`);
const dec = (s) => { const o = []; let i = 0, a = 0, b = 0; const n = () => { let sh = 0, r = 0, c; do { c = s.charCodeAt(i++) - 63; r |= (c & 31) << sh; sh += 5; } while (c >= 32); return r & 1 ? ~(r >> 1) : r >> 1; }; while (i < s.length) { a += n(); b += n(); o.push({ latitude: a / 1e5, longitude: b / 1e5 }); } return o; };
const path = t.journey.days[0].legs.flatMap((l) => dec(l.geometry));

const b = await chromium.launch({ channel: 'chrome' }), ctx = await b.newContext({ viewport: { width: 390, height: 844 }, permissions: ['geolocation'], geolocation: { ...path[0], accuracy: 5 } });
await ctx.addInitScript((k) => { localStorage.setItem('zuii.token', k); window.said = []; window.speechSynthesis.speak = (u) => window.said.push(u.text); }, token);
const p = await ctx.newPage(); await p.goto(`${base}/ride/${t.id}`); await p.getByRole('button', { name: 'Start day 1' }).click(); await p.waitForTimeout(1500);
const num = async () => Number(await p.locator('section .num.text-7xl').innerText()), start = await num();
// Ride along the real road geometry, slowly enough between fixes to pass the speed sanity check.
let prev = path[0], km = 0; const hav = (a, c) => Math.hypot((a.latitude - c.latitude) * 110.57, (a.longitude - c.longitude) * 111.32 * Math.cos(a.latitude * Math.PI / 180));
const fixes = [];
for (const q of path.slice(1)) { const d = hav(prev, q), n = Math.max(1, Math.ceil(d / 0.05)); for (let i = 1; i <= n; i++) fixes.push({ latitude: prev.latitude + ((q.latitude - prev.latitude) * i) / n, longitude: prev.longitude + ((q.longitude - prev.longitude) * i) / n }); km += d; prev = q; if (km > 1.6) break; }
for (const q of fixes) { await ctx.setGeolocation({ ...q, accuracy: 5 }); await p.waitForTimeout(1000); }
const after = await num(); console.log(`rode ${km.toFixed(2)} km; next stop ${start} -> ${after} km`); assert(start - after > 0.8, 'progress should follow the GPS');
assert(await p.getByText('Stop safely to use the controls').isVisible(), 'controls lock while moving'); await p.screenshot({ path: `${dir}/ride-moving.png` });
for (let i = 0; i < 6; i++) { await ctx.setGeolocation({ latitude: prev.latitude + 0.006 + i * 0.0001, longitude: prev.longitude + 0.012, accuracy: 5 }); await p.waitForTimeout(1500); }
await p.getByText('Off the planned route').waitFor(); await p.getByRole('button', { name: 'Show a way back' }).waitFor({ timeout: 15000 }); await p.getByRole('button', { name: 'Show a way back' }).click(); await p.getByText(/Your plan is unchanged/).waitFor({ timeout: 30000 }); await p.waitForTimeout(1500); await p.screenshot({ path: `${dir}/ride-detour.png` });
assert.deepEqual((await call('GET', `/trips/${t.id}`)).trip.journey.days, t.journey.days, 'rerouting must not touch the trip');
console.log('voice:', await p.evaluate(() => window.said)); await p.getByRole('button', { name: 'Leave riding mode' }).click(); await p.waitForTimeout(1500);
console.log('recorded km:', (await call('GET', `/trips/${t.id}`)).trip.recordedKm);

const db = new DatabaseSync(dbPath), id = `${me.id}_${t.id}`; db.prepare('INSERT INTO docs (c,id,owner,body) VALUES (?,?,?,?)').run('entitlements', id, me.id, JSON.stringify({ id, ownerId: me.id, tripId: t.id })); db.close();
writeFileSync(`${dir}/trip.pdf`, await call('GET', `/trips/${t.id}/download/pdf`));
await p.goto(`${base}/trips/${t.id}`); await p.getByRole('button', { name: 'Download' }).click(); await p.getByRole('button', { name: 'Save to this device' }).click(); await p.getByText(/Saved on this device/).waitFor();
await p.evaluate(() => navigator.serviceWorker.ready); await p.reload(); await p.waitForTimeout(2000);
await ctx.setOffline(true); await p.goto(`${base}/downloads/${t.id}`); await p.getByRole('heading', { name: 'Day 1' }).waitFor({ timeout: 15000 }); await p.waitForTimeout(800); await p.screenshot({ path: `${dir}/offline.png` });
await p.goto(`${base}/emergency`); await p.getByText('Asha').waitFor(); await p.screenshot({ path: `${dir}/offline-emergency.png` });
await b.close(); console.log('Riding and offline checks passed');
