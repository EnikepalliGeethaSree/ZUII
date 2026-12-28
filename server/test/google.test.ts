import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { googleSetup, loadEnv, publicConfig, type Env } from '../src/env';
import { googlePlaces, googleRoutes } from '../src/providers/google';

const a = { lat: 12.97, lng: 77.59 }, b = { lat: 12.42, lng: 75.74 }, SERVER = 'server-key-1', BROWSER = 'browser-key-1';
const env = (o: Partial<Env> = {}): Env => ({ ...loadEnv(), production: false, googleMode: 'production', googleServerKey: SERVER, googleBrowserKey: BROWSER, ...o });
const reply = (status: number, reason?: string) => vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify([{ error: { status: 'X', message: `bad ${SERVER}`, details: [{ reason }] } }]), { status }));
const osm = [{ km: 250, rideMin: 330, provider: 'osm' as const }], backup = () => ({ distances: vi.fn(async () => osm) });
let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

describe('key setup', () => {
  it('sends browsers the browser key and never the server key', () => {
    const c = publicConfig(env());
    expect(c.googleMapsKey).toBe(BROWSER);
    expect(JSON.stringify(c)).not.toContain(SERVER);
  });
  it('uses OpenStreetMap and names the missing key when only one is set', () => {
    for (const [o, name] of [[{ googleServerKey: undefined }, 'GOOGLE_MAPS_SERVER_KEY'], [{ googleBrowserKey: undefined }, 'GOOGLE_MAPS_BROWSER_KEY']] as const) {
      expect(googleSetup(env(o))).toMatchObject({ on: false, fatal: [], warnings: [expect.stringContaining(`${name} is missing`)] });
      expect(publicConfig(env(o)).googleMapsKey).toBeUndefined();
    }
  });
  it('refuses to start in production with a shared key, a public Firebase key or demo mode', () => {
    expect(googleSetup(env({ production: true })).fatal).toEqual([]);
    expect(googleSetup(env({ production: true, googleServerKey: BROWSER })).fatal[0]).toContain('same as GOOGLE_MAPS_BROWSER_KEY');
    expect(googleSetup(env({ production: true, firebase: { ...loadEnv().firebase, webApiKey: SERVER } })).fatal[0]).toContain('same as FIREBASE_WEB_API_KEY');
    expect(googleSetup(env({ production: true, googleMode: 'demo' })).fatal[0]).toContain('demo');
    expect(googleSetup(env({ googleMode: 'prod' })).fatal).toHaveLength(1);
  });
  it('allows one shared key locally only in demo mode', () => {
    expect(googleSetup(env({ googleMode: 'demo', googleServerKey: BROWSER }))).toMatchObject({ on: true, fatal: [], warnings: [expect.any(String)] });
    const c = env({ googleServerKey: BROWSER });
    expect(googleSetup(c).on).toBe(false);
    expect(JSON.stringify(publicConfig(c))).not.toContain(BROWSER);
  });
});

describe('Google calls', () => {
  it('sends only the server key, in a header rather than the address', async () => {
    const f = reply(403);
    await googleRoutes(env(), f as any).routes([a, b]).catch(() => {});
    await googlePlaces(env(), f as any).geocode('Coorg').catch(() => {});
    expect(f).toHaveBeenCalledTimes(2);
    for (const [url, init] of f.mock.calls) { expect((init.headers as any)['X-Goog-Api-Key']).toBe(SERVER); expect(url).not.toContain('key'); }
  });
  it('never asks a demo key for a distance table', async () => {
    const f = reply(200), bk = backup();
    expect(await googleRoutes(env({ googleMode: 'demo' }), f as any, bk).distances(a, [b])).toEqual(osm);
    expect(f).not.toHaveBeenCalled();
    await expect(googleRoutes(env({ googleMode: 'demo' }), f as any).distances(a, [b])).rejects.toMatchObject({ code: 'maps_setup' });
  });
  it('falls back when Google refuses a table, without asking again each time', async () => {
    const f = reply(403, 'ACCESS_DENIED'), bk = backup(), r = googleRoutes(env(), f as any, bk);
    expect(await r.distances(a, [b])).toEqual(osm); await r.distances(a, [b]);
    expect(f).toHaveBeenCalledTimes(1); expect(bk.distances).toHaveBeenCalledTimes(2);
  });
  it('stops calling after a quota refusal, then tries again later', async () => {
    const f = reply(429, 'RATE_LIMIT_EXCEEDED'), r = googleRoutes(env(), f as any), now = Date.now();
    await expect(r.routes([a, b])).rejects.toMatchObject({ status: 503, code: 'maps_quota' });
    await expect(r.routes([b, a])).rejects.toMatchObject({ code: 'maps_quota' });
    expect(f).toHaveBeenCalledTimes(1);
    vi.spyOn(Date, 'now').mockReturnValue(now + 6 * 6e4);
    await expect(r.routes([b, a])).rejects.toMatchObject({ code: 'maps_quota' });
    expect(f).toHaveBeenCalledTimes(2);
  });
  it('tells the operator what to fix, and shows neither riders nor logs the key', async () => {
    const err = await googlePlaces(env(), reply(403, 'API_KEY_IP_ADDRESS_BLOCKED') as any).geocode('Coorg').catch((e) => e);
    expect(err.code).toBe('maps_setup');
    expect(err.message).not.toMatch(/key|IP|Google/);
    const log = JSON.stringify(warn.mock.calls);
    expect(log).toContain('public IP is not on the allowed list'); expect(log).not.toContain(SERVER);
  });
});
