/** No photographer names show outside the Photo credits page. Usage: node e2e/credits.mjs [baseUrl] [screenshotDir] */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
const base = process.argv[2] ?? 'http://localhost:8787', dir = process.argv[3] ?? '.data/shots'; mkdirSync(dir, { recursive: true });
const b = await chromium.launch({ channel: 'chrome' }), ctx = await b.newContext({ viewport: { width: 390, height: 844 }, geolocation: { latitude: 16.7107, longitude: 81.0952 }, permissions: ['geolocation'], serviceWorkers: 'block' });
const p = await ctx.newPage(), problems = []; p.on('pageerror', (e) => problems.push(e.message));
const clean = async (at) => { if (/Photo: |CC BY(?!-SA 4\.0)/.test(await p.locator('body').innerText())) problems.push(`${at}: a photographer name is showing`); };
const click = (name) => p.getByRole('button', { name }).first().click();
await p.goto(base); for (const x of ['Next', 'Next', 'Get started']) { await clean('welcome'); await p.screenshot({ path: `${dir}/credits-welcome.png` }); await click(x); }
await clean('sign in'); await p.getByRole('link', { name: 'Photo credits' }).click(); await p.getByText('JzG, CC BY-SA 4.0').first().waitFor(); await p.getByRole('heading', { name: 'Kodaikanal' }).waitFor(); await p.screenshot({ path: `${dir}/credits-credits.png` });
if (await p.evaluate(() => document.documentElement.scrollWidth - innerWidth) > 1) problems.push('credits: scrolls sideways');
await p.goto(base); await click('Skip').catch(() => {}); await p.getByLabel('Name').fill('Test Rider'); await p.getByLabel('Email').fill(`credits2${Date.now()}@example.com`); await p.getByLabel('Password').fill('ride-more-1'); await click('Create account');
await p.getByLabel('City or town').waitFor(); await p.screenshot({ path: `${dir}/credits-setup.png` });
const auth = await p.evaluate(() => localStorage.getItem('zuii.token'));
const me = await ctx.request.patch(`${base}/api/me`, { headers: { Authorization: `Bearer ${auth}` }, data: { onboarded: true } }); if (!me.ok()) problems.push('setup skip failed ' + me.status());
for (const path of ['/explore/kodaikanal', '/profile']) { await p.goto(base + path); await p.getByRole('link', { name: 'Photo credits' }).waitFor({ timeout: 60000 }); await clean(path); }
await b.close(); console.log(problems.length ? problems : 'No problems'); process.exit(problems.length ? 1 : 0);
