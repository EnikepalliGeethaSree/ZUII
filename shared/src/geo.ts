export interface LatLng { lat: number; lng: number }

const R = 6371;
const rad = (d: number) => (d * Math.PI) / 180;

/** Straight-line distance. Never present this to a rider as a road distance. */
export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function bearing(a: LatLng, b: LatLng): number {
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function compass(a: LatLng, b: LatLng): string {
  return ['North', 'North-east', 'East', 'South-east', 'South', 'South-west', 'West', 'North-west'][Math.round(bearing(a, b) / 45) % 8]!;
}

/** Google/OSRM encoded polyline, precision 5. */
export function decodePolyline(str: string): LatLng[] {
  const out: LatLng[] = [];
  let i = 0, lat = 0, lng = 0;
  const next = () => {
    let shift = 0, result = 0, b: number;
    do { b = str.charCodeAt(i++) - 63; result |= (b & 31) << shift; shift += 5; } while (b >= 32);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < str.length) { lat += next(); lng += next(); out.push({ lat: lat / 1e5, lng: lng / 1e5 }); }
  return out;
}

export function encodePolyline(points: LatLng[]): string {
  let out = '', pLat = 0, pLng = 0;
  const enc = (v: number) => {
    let n = v < 0 ? ~(v << 1) : v << 1, s = '';
    while (n >= 32) { s += String.fromCharCode((32 | (n & 31)) + 63); n >>= 5; }
    return s + String.fromCharCode(n + 63);
  };
  for (const p of points) {
    const lat = Math.round(p.lat * 1e5), lng = Math.round(p.lng * 1e5);
    out += enc(lat - pLat) + enc(lng - pLng);
    pLat = lat; pLng = lng;
  }
  return out;
}

export function pathLengthKm(path: LatLng[]): number {
  let km = 0;
  for (let i = 1; i < path.length; i++) km += haversineKm(path[i - 1]!, path[i]!);
  return km;
}

/** Average heading change per km: a measured proxy for how twisty a road is. */
export function curvature(path: LatLng[]): number {
  let turn = 0;
  for (let i = 2; i < path.length; i++) {
    const d = Math.abs(bearing(path[i - 1]!, path[i]!) - bearing(path[i - 2]!, path[i - 1]!));
    turn += Math.min(d, 360 - d);
  }
  return turn / Math.max(1, pathLengthKm(path));
}

export interface Projection { point: LatLng; offRouteKm: number; alongKm: number; index: number }

/** Snap a position to the nearest place on a path. `fromKm` avoids snapping backwards on out-and-back roads. */
export function projectOnPath(pos: LatLng, path: LatLng[], fromKm = 0): Projection {
  const kx = 111.32 * Math.cos(rad(pos.lat)), ky = 110.57;
  let best: Projection = { point: path[0] ?? pos, offRouteKm: Infinity, alongKm: 0, index: 0 };
  let along = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!, b = path[i]!;
    const seg = haversineKm(a, b);
    if (along + seg >= fromKm) {
      const ax = (a.lng - pos.lng) * kx, ay = (a.lat - pos.lat) * ky, bx = (b.lng - pos.lng) * kx, by = (b.lat - pos.lat) * ky;
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
      const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
      const off = Math.hypot(ax + t * dx, ay + t * dy);
      if (off < best.offRouteKm) best = { point: { lat: a.lat + t * (b.lat - a.lat), lng: a.lng + t * (b.lng - a.lng) }, offRouteKm: off, alongKm: along + t * seg, index: i };
    }
    along += seg;
  }
  return best;
}

export function pointAtKm(path: LatLng[], km: number): LatLng {
  let along = 0;
  for (let i = 1; i < path.length; i++) {
    const seg = haversineKm(path[i - 1]!, path[i]!);
    if (along + seg >= km && seg > 0) {
      const t = (km - along) / seg, a = path[i - 1]!, b = path[i]!;
      return { lat: a.lat + t * (b.lat - a.lat), lng: a.lng + t * (b.lng - a.lng) };
    }
    along += seg;
  }
  return path[path.length - 1]!;
}

/** Ramer-Douglas-Peucker simplification, tolerance in metres. */
export function simplifyPath(path: LatLng[], toleranceM = 12): LatLng[] {
  if (path.length < 3) return path;
  const keep = new Uint8Array(path.length);
  keep[0] = keep[path.length - 1] = 1;
  const stack: [number, number][] = [[0, path.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let max = 0, idx = 0;
    const seg = [path[s]!, path[e]!];
    for (let i = s + 1; i < e; i++) {
      const d = projectOnPath(path[i]!, seg).offRouteKm * 1000;
      if (d > max) { max = d; idx = i; }
    }
    if (max > toleranceM) { keep[idx] = 1; stack.push([s, idx], [idx, e]); }
  }
  return path.filter((_, i) => keep[i]);
}

/** Sunrise/sunset as minutes after local midnight (NOAA approximation, good to a few minutes). */
export function sunTimes(p: LatLng, date: Date, utcOffsetMin = 330): { sunrise: number; sunset: number } {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const g = ((2 * Math.PI) / 365) * ((date.getTime() - start) / 864e5 - 1);
  const eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const dec = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g);
  const cos = Math.cos(rad(90.833)) / (Math.cos(rad(p.lat)) * Math.cos(dec)) - Math.tan(rad(p.lat)) * Math.tan(dec);
  const ha = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
  const noon = 720 - 4 * p.lng - eq + utcOffsetMin;
  return { sunrise: Math.round(noon - 4 * ha), sunset: Math.round(noon + 4 * ha) };
}
