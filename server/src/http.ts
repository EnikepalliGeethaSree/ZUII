export class AppError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
export const notFound = (what: string) => new AppError(404, 'not_found', `${what} not found.`);
export const forbidden = () => new AppError(403, 'forbidden', 'You do not have access to this.');
export const bad = (msg: string, code = 'invalid') => new AppError(400, code, msg);
export const conflict = (msg: string, code = 'conflict') => new AppError(409, code, msg);
export const upstream = (name: string) => new AppError(503, 'upstream_unavailable', `${name} is not responding right now. Try again in a moment.`);

export type Fetcher = typeof fetch;
const UA = 'ZUII/0.1 (motorcycle trip planner)';

export async function fetchJson<T = any>(f: Fetcher, name: string, url: string, init: RequestInit & { timeoutMs?: number; tries?: number } = {}): Promise<T> {
  const { timeoutMs = 20000, tries = 2, ...rest } = init;
  for (let i = 0; ; i++) {
    try {
      const r = await f(url, { ...rest, headers: { 'User-Agent': UA, Accept: 'application/json', ...rest.headers }, signal: AbortSignal.timeout(timeoutMs) });
      if (r.ok) return (await r.json()) as T;
      const body = (await r.text()).slice(0, 300);
      if (r.status < 500 && r.status !== 429) { console.warn(`[${name}] ${r.status}`, body); throw new AppError(502, 'upstream_rejected', `${name} could not handle that request.`); }
      console.warn(`[${name}] ${r.status}, attempt ${i + 1}`);
    } catch (err) {
      if (err instanceof AppError) throw err;
      console.warn(`[${name}] ${(err as Error).name}, attempt ${i + 1}`);
    }
    if (i + 1 >= tries) throw upstream(name);
    await new Promise((r) => setTimeout(r, 1200 * (i + 1)));
  }
}

/** Serialises calls with a minimum gap, as the public OSM services require. */
export function throttle(gapMs: number) {
  let tail: Promise<unknown> = Promise.resolve(), last = 0;
  return <T>(fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(async () => {
      const wait = last + gapMs - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      last = Date.now();
      return fn();
    });
    tail = run.catch(() => undefined);
    return run;
  };
}

export class Cache<T> {
  private m = new Map<string, { v: Promise<T>; exp: number }>();
  constructor(private ttlMs: number, private max = 500) {}
  get(key: string, make: () => Promise<T>): Promise<T> {
    const hit = this.m.get(key);
    if (hit && hit.exp > Date.now()) return hit.v;
    const v = make();
    this.m.set(key, { v, exp: Date.now() + this.ttlMs });
    v.catch(() => this.m.delete(key));
    if (this.m.size > this.max) this.m.delete(this.m.keys().next().value!);
    return v;
  }
}
