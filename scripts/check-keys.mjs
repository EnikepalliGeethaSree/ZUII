/** Fails the build if a Google key, private key or any server-only setting ended up in the web app. Never prints a value. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

const SECRET = ['GOOGLE_MAPS_SERVER_KEY', 'FIREBASE_SERVICE_ACCOUNT_JSON', 'GROQ_API_KEY', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET', 'VAPID_PRIVATE_KEY', 'CRON_SECRET'];
const dir = process.argv[2] ?? 'web/dist';
if (!existsSync(dir)) { console.error(`Key check: ${dir} does not exist. Build the web app first.`); process.exit(1); }
const envs = [process.env, ...['.env', '.env.production'].filter(existsSync).map((f) => parseEnv(readFileSync(f, 'utf8')))];
const values = SECRET.flatMap((name) => envs.map((e) => ({ name, value: e[name]?.trim() }))).filter((x) => x.value && x.value.length >= 8);
const found = new Set();
for (const f of readdirSync(dir, { recursive: true, withFileTypes: true })) {
  if (!f.isFile()) continue;
  const path = join(f.parentPath, f.name), text = readFileSync(path, 'latin1');
  for (const { name, value } of values) if (text.includes(value)) found.add(`${path}: value of ${name}`);
  for (const name of SECRET) if (text.includes(name)) found.add(`${path}: mentions ${name}`);
  if (/AIza[\w-]{35}/.test(text)) found.add(`${path}: a Google API key`);
  if (/-----BEGIN (RSA )?PRIVATE KEY-----\s*[A-Za-z0-9+/]/.test(text)) found.add(`${path}: a private key`);
}
if (found.size) { console.error('Key check failed. These must not reach browsers:\n' + [...found].join('\n')); process.exit(1); }
console.log('Key check passed: no server keys in the web app');
