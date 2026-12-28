import { expect, it } from 'vitest';
import { startServer } from './helpers';

it('lists every photo credit without an account', async () => {
  const s = await startServer(), r = await s.call(null, 'GET', '/credits'); s.close();
  expect(r.status).toBe(200); expect(r.body.length).toBeGreaterThan(200); for (const c of r.body) expect(c.credit && c.license && c.source).toBeTruthy();
});
