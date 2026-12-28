/** Long rides stop for the night in a town and go on the next day. Uses the real map services. Usage: node e2e/nights.mjs [baseUrl] [screenshotDir] */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
const base = process.argv[2] ?? 'http://localhost:8787', dir = process.argv[3] ?? '.data/shots'; mkdirSync(dir, { recursive: true });
const b = await chromium.launch({ channel: 'chrome' }), ctx = await b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' }), p = await ctx.newPage(), problems = []; p.on('pageerror', (e) => problems.push(e.message));
const { token } = await (await ctx.request.post(`${base}/api/auth/register`, { data: { name: 'Test Rider', email: `nights${Date.now()}@example.com`, password: 'ride-more-1' } })).json(), headers = { Authorization: `Bearer ${token}` };
await ctx.request.patch(`${base}/api/me`, { headers, data: { onboarded: true } });
await p.goto(base); await p.evaluate((t) => { localStorage.setItem('zuii.token', t); localStorage.setItem('zuii.seen', '1'); }, token); await p.goto(base);
const send = async (t) => { await p.getByLabel('Message ZUII').fill(t); await p.getByRole('button', { name: 'Send' }).click(); };
for (const [text, asked] of [['Plan a 4 day trip to Kodaikanal from Eluru', 4], ['Plan a 2 day trip to Hampi from Hyderabad', 2], ['Plan a 3 day trip to Goa from Hyderabad', 3]]) {
  await p.goto(base); await send(text); await p.getByText(/is drafted/).waitFor({ timeout: 180000 }); console.log(`\n${text}\n  ${await p.getByText(/is drafted/).innerText()}`);
  const t = (await (await ctx.request.get(`${base}/api/trips`, { headers })).json())[0], j = (await (await ctx.request.get(`${base}/api/trips/${t.id}`, { headers })).json()).trip.journey;
  for (const [i, d] of j.days.entries()) console.log(`  Day ${i + 1}: ${d.start.name} -> ${d.end.name}, ${Math.round(d.distanceKm)} km, ${(d.rideMin / 60).toFixed(1)} h`);
  if (JSON.stringify(j.days).includes('Roadside halt')) problems.push(`${text}: a night has no town`);
  if (j.days.some((d) => d.rideMin > 420 * 1.2)) problems.push(`${text}: a day is still too long`);
  if (asked === 4) {
    await p.waitForTimeout(800); await p.screenshot({ path: `${dir}/nights-chat.png` });
    await p.goto(`${base}/trips/${t.id}`); await p.getByRole('heading', { name: 'Nights on the way' }).waitFor({ timeout: 60000 }); await p.waitForTimeout(1200); await p.screenshot({ path: `${dir}/nights-trip.png` }); await p.getByRole('heading', { name: 'Nights on the way' }).scrollIntoViewIfNeeded(); await p.screenshot({ path: `${dir}/nights-panel.png` });
    if (await p.evaluate(() => document.documentElement.scrollWidth - innerWidth) > 1) problems.push('trip page scrolls sideways');
    await p.getByRole('button', { name: 'Keep it to 4 days' }).click(); await p.getByRole('button', { name: 'Keep it to 4 days' }).waitFor({ state: 'detached', timeout: 90000 });
    const k = (await (await ctx.request.get(`${base}/api/trips/${t.id}`, { headers })).json()).trip.journey; console.log(`  Kept: ${k.days.length} days, ${k.feasibility.rating}`); if (k.days.length !== 4) problems.push('did not go back to 4 days');
  }
}
await b.close(); console.log(problems.length ? problems : '\nNo problems'); process.exit(problems.length ? 1 : 0);
