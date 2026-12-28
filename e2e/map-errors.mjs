/** Checks the map with a rejected browser key and with no connection to Google. Usage: node e2e/map-errors.mjs baseUrl email password tripId [screenshotDir] */
import { chromium } from 'playwright-core';
const [base, email, password, trip, dir = '.data'] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome' }); let bad = 0;
const check = (name, ok) => { console.log(ok ? 'ok  ' : 'FAIL', name); if (!ok) bad++; };
for (const mode of ['normal', 'refused', 'network']) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' }), p = await ctx.newPage(), google = [];
  let block = mode === 'network';
  p.on('request', (r) => /googleapis\.com/.test(r.url()) && google.push(new URL(r.url())));
  if (mode === 'refused') await p.route('**/api/config', async (r) => { const x = await r.fetch(), j = await x.json(); await r.fulfill({ json: { ...j, googleMapsKey: 'AIza' + 'x'.repeat(35) } }); });
  await p.route('https://maps.googleapis.com/maps/api/js?*', (r) => (block ? r.abort() : r.continue()));
  await p.goto(base); await p.getByText('Skip').click(); await p.getByText('Sign in', { exact: true }).last().click();
  await p.getByLabel('Email').fill(email); await p.getByLabel('Password').fill(password); await p.getByRole('button', { name: /^sign in$/i }).last().click();
  await p.getByRole('heading', { name: /Where to next/ }).waitFor({ timeout: 30000 });
  await p.goto(`${base}/trips/${trip}?tab=map`); await p.waitForTimeout(7000);
  await p.screenshot({ path: `${dir}/map-${mode}.png` });
  if (mode === 'normal') check('map draws', await p.locator('.gm-style').count() > 0);
  if (mode === 'refused') check('rejected key shows a clear message', await p.getByText('The map is not available right now').isVisible());
  if (mode === 'network') { check('failed load offers a retry', await p.getByText('The map did not load').isVisible()); block = false; await p.getByRole('button', { name: 'Try again' }).click(); await p.locator('.gm-style').first().waitFor({ timeout: 15000 }).catch(() => {}); check('retry draws the map', await p.locator('.gm-style').count() > 0); }
  check(`${mode}: browser never calls Routes or Places`, !google.some((u) => /^(routes|places)\./.test(u.hostname)));
  await ctx.close();
}
await b.close(); process.exit(bad ? 1 : 0);
