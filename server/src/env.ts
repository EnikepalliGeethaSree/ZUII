import type { PublicConfig } from '@zuii/shared';
import { DOWNLOAD_PRICE_PAISE } from '@zuii/shared';

const e = (k: string) => process.env[k]?.trim() || undefined;

export function loadEnv() {
  // `npm start` passes this, so production checks apply even if the env file is missing.
  if (process.argv.includes('--production')) process.env.NODE_ENV = 'production';
  const env = {
    production: e('NODE_ENV') === 'production',
    port: Number(e('PORT') ?? 8787),
    dataDir: e('DATA_DIR') ?? '.data',
    corsOrigin: e('CORS_ORIGIN'),
    trustProxy: Number(e('TRUST_PROXY') ?? 0),
    firebase: {
      projectId: e('FIREBASE_PROJECT_ID'), serviceAccount: e('FIREBASE_SERVICE_ACCOUNT_JSON'),
      webApiKey: e('FIREBASE_WEB_API_KEY'), appId: e('FIREBASE_WEB_APP_ID'), authDomain: e('FIREBASE_AUTH_DOMAIN'),
    },
    googleMode: e('GOOGLE_MAPS_MODE') ?? (e('NODE_ENV') === 'production' ? 'production' : 'demo'),
    googleServerKey: e('GOOGLE_MAPS_SERVER_KEY'), googleBrowserKey: e('GOOGLE_MAPS_BROWSER_KEY'),
    groqKey: e('GROQ_API_KEY'), groqModel: e('GROQ_MODEL') ?? 'openai/gpt-oss-120b', groqUrl: e('AI_BASE_URL') ?? 'https://api.groq.com/openai/v1',
    razorpay: { keyId: e('RAZORPAY_KEY_ID'), keySecret: e('RAZORPAY_KEY_SECRET'), webhookSecret: e('RAZORPAY_WEBHOOK_SECRET') },
    push: { publicKey: e('VAPID_PUBLIC_KEY'), privateKey: e('VAPID_PRIVATE_KEY'), subject: e('VAPID_SUBJECT') ?? e('RENDER_EXTERNAL_URL') ?? 'https://localhost' },
    cronSecret: e('CRON_SECRET'),
    osrmUrl: e('OSRM_URL') ?? 'https://router.project-osrm.org',
    nominatimUrl: e('NOMINATIM_URL') ?? 'https://nominatim.openstreetmap.org',
    overpassUrl: e('OVERPASS_URL') ?? 'https://overpass-api.de/api/interpreter',
    weatherUrl: e('WEATHER_URL') ?? 'https://api.open-meteo.com',
    countryCodes: e('GEOCODE_COUNTRIES') ?? 'in',
  };
  return env;
}
export type Env = ReturnType<typeof loadEnv>;

export const firebaseReady = (v: Env) => !!(v.firebase.projectId && v.firebase.webApiKey && v.firebase.serviceAccount);
export const pushReady = (v: Env) => !!(v.push.publicKey && v.push.privateKey);
export const paymentsReady = (v: Env) => !!(v.razorpay.keyId && v.razorpay.keySecret);

/**
 * Decides whether Google Maps may be used with these settings.
 * `fatal` problems would leak a key or run a test key for real users, so the server must not start with them.
 */
export function googleSetup(v: Env): { on: boolean; warnings: string[]; fatal: string[] } {
  const warnings: string[] = [], fatal: string[] = [], server = v.googleServerKey, browser = v.googleBrowserKey;
  if (!['demo', 'production'].includes(v.googleMode)) fatal.push('GOOGLE_MAPS_MODE must be "demo" or "production".');
  if (!server && !browser) return { on: false, warnings, fatal };
  if (!server || !browser) {
    warnings.push(`${server ? 'GOOGLE_MAPS_BROWSER_KEY' : 'GOOGLE_MAPS_SERVER_KEY'} is missing. Google Maps needs both keys, so OpenStreetMap is used instead.`);
    return { on: false, warnings, fatal };
  }
  let on = !fatal.length;
  // Anything in publicConfig reaches every visitor, so a server key that matches one of those values is exposed.
  const shared = server === browser ? 'GOOGLE_MAPS_BROWSER_KEY' : server === v.firebase.webApiKey ? 'FIREBASE_WEB_API_KEY' : undefined;
  if (v.production && v.googleMode === 'demo') fatal.push('GOOGLE_MAPS_MODE is "demo", but Google does not allow its demo key in production. Use production keys.');
  if (shared) {
    const msg = `GOOGLE_MAPS_SERVER_KEY is the same as ${shared}, which every visitor can see. Create a separate server key.`;
    if (v.production) fatal.push(msg);
    else if (v.googleMode === 'production') { warnings.push(`${msg} OpenStreetMap is used until then.`); on = false; }
    else warnings.push(`${msg} Allowed here only because this is local demo mode.`);
  }
  return { on: on && !fatal.length, warnings, fatal };
}

/** Only values that are designed to be public ever go in here. */
export function publicConfig(v: Env): PublicConfig {
  const fb = firebaseReady(v), google = googleSetup(v).on;
  return {
    auth: fb ? 'firebase' : 'local',
    firebase: fb ? { apiKey: v.firebase.webApiKey!, projectId: v.firebase.projectId!, authDomain: v.firebase.authDomain ?? `${v.firebase.projectId}.firebaseapp.com`, ...(v.firebase.appId ? { appId: v.firebase.appId } : {}) } : undefined,
    maps: google ? 'google' : 'osm', googleMapsKey: google ? v.googleBrowserKey : undefined,
    ai: !!v.groqKey, payments: paymentsReady(v), razorpayKeyId: paymentsReady(v) ? v.razorpay.keyId : undefined, pushKey: pushReady(v) ? v.push.publicKey : undefined, downloadPricePaise: DOWNLOAD_PRICE_PAISE,
  };
}
