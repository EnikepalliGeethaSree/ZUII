import { haversineKm, type PlaceInfo } from '@zuii/shared';
import type { Env } from '../env';
import { fetchJson, type Fetcher } from '../http';
import type { InfoProvider } from './types';

const COMMON = new Set(['falls', 'fall', 'waterfall', 'waterfalls', 'temple', 'lake', 'fort', 'view', 'point', 'viewpoint', 'beach', 'park', 'national', 'wildlife', 'sanctuary', 'garden', 'gardens', 'hill', 'hills', 'peak', 'museum', 'palace', 'church', 'dam', 'cave', 'caves', 'sri', 'shri', 'the', 'and', 'of', 'botanical', 'government', 'state', 'house', 'tower', 'memorial', 'monument', 'island', 'valley', 'forest', 'reserve']);
const words = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !COMMON.has(w));
/** Same place only if the distinctive part of the name agrees. A wrong opening time is worse than none. */
export const sameName = (a: string, b: string) => { const x = words(a), y = words(b); return x.length > 0 && y.length > 0 && (x.join('') === y.join('') || x.every((w) => y.includes(w)) || y.every((w) => x.includes(w))); };

export function readFee(t: Record<string, string>): PlaceInfo['fee'] {
  if (t.charge) {
    const nums = t.charge.match(/\d+(?:\.\d+)?/g) ?? [], inr = /₹|\brs\b\.?|\binr\b/i.test(t.charge);
    // Lists such as "20 INR adult, 10 INR child" are shown as written; no single price is picked from them.
    return { text: t.charge.slice(0, 120), ...(inr && nums.length === 1 ? { amount: Number(nums[0]) } : {}) };
  }
  if (t.fee === 'no') return { amount: 0, text: 'Free entry' };
  if (t.fee === 'yes') return { text: 'An entry fee applies. The amount is not listed.' };
  return undefined;
}

/** Opening hours and fees from OpenStreetMap, whichever map provider is in use: its licence allows them to be kept with the trip. */
export function osmPlaceInfo(env: Env, f: Fetcher): InfoProvider {
  return async (stops) => {
    const q = stops.slice(0, 60).map((s) => { const a = `(around:500,${s.lat.toFixed(5)},${s.lng.toFixed(5)})[name]`; return `nwr${a}[opening_hours];nwr${a}[fee];nwr${a}[charge];`; }).join('');
    const j = await fetchJson(f, 'Places data', env.overpassUrl, { method: 'POST', body: new URLSearchParams({ data: `[out:json][timeout:25];(${q});out center 300;` }), timeoutMs: 30000 });
    if (j.remark && !j.elements?.length) throw new Error('lookup incomplete');
    const checkedAt = new Date().toISOString(), out: Record<string, PlaceInfo> = {};
    for (const s of stops.slice(0, 60)) {
      const hit = (j.elements as any[]).map((x) => ({ x, t: x.tags ?? {}, km: haversineKm(s, { lat: x.lat ?? x.center?.lat, lng: x.lon ?? x.center?.lon }) }))
        .filter((h) => h.km < 0.6 && [h.t.name, h.t['name:en'], h.t.alt_name].some((n) => n && sameName(n, s.name))).sort((a, b) => a.km - b.km);
      const hours = hit.find((h) => h.t.opening_hours), fee = hit.find((h) => readFee(h.t)), from = hours ?? fee;
      out[s.id] = { source: 'OpenStreetMap', checkedAt, ...(hours ? { hours: String(hours.t.opening_hours).slice(0, 200) } : {}), ...(fee ? { fee: readFee(fee.t) } : {}), ...(from ? { url: `https://www.openstreetmap.org/${from.x.type}/${from.x.id}` } : {}) };
    }
    return out;
  };
}
