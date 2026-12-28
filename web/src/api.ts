import type { PublicConfig } from '@zuii/shared';

export class ApiError extends Error { constructor(public status: number, public code: string, message: string) { super(message); } }

let getToken: () => Promise<string | null> = async () => null;
let onSignedOut = () => {};
export const wireAuth = (t: typeof getToken, out: () => void) => { getToken = t; onSignedOut = out; };

async function request(method: string, path: string, body?: unknown): Promise<Response> {
  const token = await getToken();
  let r: Response;
  try {
    r = await fetch('/api' + path, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch { throw new ApiError(0, 'offline', 'You are offline. Connect to the internet and try again.'); }
  if (r.ok) return r;
  const e = (await r.json().catch(() => null))?.error;
  if (r.status === 401 && e?.code === 'signed_out' && token) onSignedOut();
  throw new ApiError(r.status, e?.code ?? 'error', e?.message ?? 'ZUII is not reachable right now. Try again in a moment.');
}
const json = async <T>(m: string, p: string, b?: unknown) => (await request(m, p, b)).json() as Promise<T>;
export const api = {
  get: <T>(p: string) => json<T>('GET', p), post: <T>(p: string, b: unknown = {}) => json<T>('POST', p, b), patch: <T>(p: string, b: unknown) => json<T>('PATCH', p, b), del: <T>(p: string) => json<T>('DELETE', p),
  blob: async (p: string) => (await request('GET', p)).blob(),
};

export async function loadConfig(): Promise<PublicConfig> {
  try { const c = await api.get<PublicConfig>('/config'); localStorage.setItem('zuii.config', JSON.stringify(c)); return c; }
  catch (e) { const c = localStorage.getItem('zuii.config'); if (c) return JSON.parse(c); throw e; }
}

export const locate = () => new Promise<{ lat: number; lng: number }>((ok, no) => {
  if (!navigator.geolocation) return no(new Error('This device cannot share its location.'));
  navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude }), (e) => no(new Error(e.code === 1 ? 'Location is blocked. Allow it in your browser settings, or type a place.' : 'Your location could not be found. Try again outdoors, or type a place.')), { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
});
