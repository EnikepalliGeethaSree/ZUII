/** Plans a train trip in Chrome, switches it to riding and back. Usage: node e2e/rail.mjs [baseUrl] [screenshotDir] */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
const base = process.argv[2] ?? 'http://localhost:8787', dir = process.argv[3] ?? '.data/shots';
mkdirSync(dir, { recursive: true });
const b = await chromium.launch({ channel: 'chrome' }), ctx = await b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' }), p = await ctx.newPage(), problems = [];
p.on('pageerror', (e) => problems.push('page error: ' + e.message)); p.on('console', (m) => m.type() === 'error' && problems.push('console: ' + m.text().slice(0, 200)));
let n = 0;
const shot = async (name, full) => { await p.waitForTimeout(700); await p.screenshot({ path: `${dir}/rail${String(++n).padStart(2, '0')}-${name}.png`, fullPage: !!full }); if (await p.evaluate(() => document.documentElement.scrollWidth - innerWidth) > 1) problems.push(name + ': page scrolls sideways'); };
const click = (name, o = {}) => p.getByRole('button', { name, ...o }).first().click(), ready = () => p.waitForFunction(() => !document.querySelector('.roadline'), null, { timeout: 90000 });
const settle = () => p.getByRole('dialog').waitFor({ state: 'detached', timeout: 90000 });

await p.goto(base); await click('Skip'); await p.getByLabel('Name').fill('Meera'); await p.getByLabel('Email').fill(`rail${Date.now()}@example.com`); await p.getByLabel('Password').fill('ride-more-1'); await click('Create account');
await p.getByLabel('City or town').fill('Bengaluru'); await click('Search'); await p.getByRole('button', { name: /Bengaluru/ }).first().click(); await click('Continue');
await p.getByLabel('Brand').fill('Royal Enfield'); await p.getByLabel('Model').fill('Himalayan 450'); await click('Adventure'); await p.getByLabel(/Mileage/).fill('28'); await click('Continue');
await click('Mountains'); await click('Peaceful'); await click('Regular rider'); await click('Start riding'); await p.getByRole('heading', { name: /Where to next/ }).waitFor();
await p.goto(base + '/explore/munnar'); await ready(); await click('Plan this ride'); const d = p.getByRole('dialog');
await d.getByText('Too far').waitFor({ timeout: 60000 }); await d.getByRole('radiogroup', { name: 'How to get there' }).scrollIntoViewIfNeeded(); await shot('compare');
await d.getByRole('radio', { name: /Train/ }).click(); await d.getByLabel('Reach Munnar, day 1').fill('10:00'); await d.getByLabel(/^Leave Munnar, day/).fill('17:00'); await d.getByLabel(/Ticket, one way/).fill('450'); await d.getByLabel(/Bike rent/).fill('800'); await shot('train'); await d.getByLabel(/Bike rent/).scrollIntoViewIfNeeded(); await shot('train-details');
await d.getByRole('button', { name: 'Plan this trip' }).click(); await p.waitForURL(/trips\//, { timeout: 90000 }); await ready(); await p.getByText(/By train from Bengaluru, then a rented motorcycle/).first().waitFor(); await p.waitForTimeout(1500); await shot('trip', true);
const trip = p.url().split('?')[0], tab = async (t) => { await p.goto(`${trip}?tab=${t}`); await ready(); await p.waitForTimeout(2000); };
await tab('itinerary'); await shot('itinerary', true); await tab('map'); await p.waitForTimeout(2000); await shot('map', true); await tab('cost-estimate'); await shot('cost', true); await click('Edit Train or bus tickets'); await shot('tickets'); await p.keyboard.press('Escape'); await tab('checklist'); if (!(await p.getByText('Train tickets, both ways').count())) problems.push('checklist has no tickets'); await shot('checklist');
await tab('overview'); await click('Review and confirm'); await shot('review'); await p.getByRole('dialog').getByRole('button', { name: 'Close' }).click(); await settle();
await click('Change', { exact: true }); await d.getByRole('radio', { name: /Ride|motorcycle/i }).first().click(); await shot('switch'); await d.getByRole('button', { name: /^Save|^Update|^Recalculate|^Apply/ }).click(); await settle(); await ready(); await p.getByText(/Round trip from Bengaluru/).first().waitFor({ timeout: 60000 }); await shot('ridden');
await p.goto(base + '/trips'); await p.waitForTimeout(1500); await shot('trips');
console.log(problems.length ? 'PROBLEMS\n' + [...new Set(problems)].join('\n') : 'Rail walk finished with no errors'); await b.close(); process.exit(problems.length ? 1 : 0);
