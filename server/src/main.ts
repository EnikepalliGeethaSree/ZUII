import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import * as webpush from 'web-push';
import { createApp } from './app';
import { firebaseServices, LocalAuth, type AuthProvider } from './auth';
import { FirestoreStore } from './db/firestore';
import { SqliteStore, type Store } from './db/store';
import { firebaseReady, googleSetup, loadEnv, paymentsReady, pushReady } from './env';
import { googlePlaces, googleRoutes } from './providers/google';
import { groq } from './providers/groq';
import { osmPlaces, osrmRoutes } from './providers/osm';
import { osmPlaceInfo } from './providers/placeinfo';
import { openMeteo } from './providers/weather';
import { sharePage } from './sharepage';
import { webPush, type Reminders } from './services/reminders';

const env = loadEnv(), root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const setup = googleSetup(env), google = setup.on;
for (const w of setup.warnings) console.warn('[config]', w);
if (setup.fatal.length) { for (const x of setup.fatal) console.error('[config]', x); console.error('[config] ZUII did not start. Fix the settings above.'); process.exit(1); }
let store: Store, auth: AuthProvider;
if (firebaseReady(env)) { const fb = await firebaseServices(env.firebase.serviceAccount!); store = new FirestoreStore(fb.firestore); auth = fb.auth; }
else { store = new SqliteStore(resolve(root, env.dataDir)); auth = new LocalAuth(store); }

// On a developer's computer the reminder keys look after themselves. Production must be given its own, or every restart would cut phones off.
if (!pushReady(env) && !env.production) {
  const file = resolve(root, env.dataDir, 'push-keys.json');
  if (!existsSync(file)) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(webpush.generateVAPIDKeys()), { mode: 0o600 }); }
  Object.assign(env.push, JSON.parse(readFileSync(file, 'utf8')));
}

// Google's terms require its routes to be drawn on a Google map, so both keys switch together.
// The public OSRM server is for development only: in production it backs Google up only when OSRM_URL names your own.
const backup = !env.production || process.env.OSRM_URL ? osrmRoutes(env, fetch) : undefined;
const push = pushReady(env) ? webPush({ publicKey: env.push.publicKey!, privateKey: env.push.privateKey!, subject: env.push.subject }) : undefined;
const app = createApp({ env, store, auth, push, providers: {
  routes: google ? googleRoutes(env, fetch, backup) : osrmRoutes(env, fetch), places: google ? googlePlaces(env, fetch) : osmPlaces(env, fetch),
  weather: openMeteo(env, fetch), info: osmPlaceInfo(env, fetch), ai: env.groqKey ? groq(env, fetch) : undefined,
} });
const web = resolve(root, 'web/dist');
if ((env.production || process.argv.includes('--serve')) && existsSync(web)) { app.use(express.static(web, { index: false, setHeaders: (s, p) => { if (/[\\/]assets[\\/]/.test(p)) s.set('Cache-Control', 'public, max-age=31536000, immutable'); else s.set('Cache-Control', 'no-cache'); } })); app.get('/s/:code', async (q, s) => { s.set({ 'Cache-Control': 'no-cache', 'X-Robots-Tag': 'noindex' }).type('html').send(sharePage(readFileSync(resolve(web, 'index.html'), 'utf8'), await app.locals.shared(String(q.params.code)).catch(() => undefined))); }); app.use((_q, s) => { s.set('Cache-Control', 'no-cache').sendFile(resolve(web, 'index.html')); }); }
if (push) { const tick = () => void (app.locals.reminders as Reminders).run().catch((e) => console.warn('[reminders]', e.message)); setInterval(tick, 20 * 6e4).unref(); setTimeout(tick, 1e4).unref(); }
app.listen(env.port, () => console.log(`ZUII API on :${env.port} | data: ${firebaseReady(env) ? 'Firestore' : 'SQLite'} | maps: ${google ? `Google (${env.googleMode})` : 'OpenStreetMap'} | AI: ${env.groqKey ? env.groqModel : 'built-in rules'} | payments: ${paymentsReady(env) ? 'Razorpay' : 'not configured'} | reminders: ${push ? 'on' : 'not configured'}`));
