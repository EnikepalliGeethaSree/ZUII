import {
  accessLabel, allStops, compass, curvature, decodePolyline, encodePolyline, fmtClock, fmtMin, haversineKm, pathLengthKm, pointAtKm, projectOnPath, round1, sumTotals, summariseDay, sunTimes, validateJourney,
  type Access, type Attraction, type Category, type Checkpoint, type Edit, type Journey, type JourneyDay, type JourneySpec, type LatLng, type Leg, type Place, type RoutePref,
} from '@zuii/shared';
import { AppError, bad } from '../http';
import type { Providers, RouteOption } from '../providers/types';
import { destinationById } from './catalogue';
import { assess, comfortableRide, dayCap, fuelPlan, type Rider } from './feasibility';

/** Typical visit lengths in minutes. Shown to riders as estimates. */
const VISIT: Record<Category, number> = { waterfall: 60, viewpoint: 40, lake: 50, nature: 75, historical: 75, cultural: 45, beach: 60, wildlife: 120, garden: 50, adventure: 120 };
const TAG_CATS: Record<string, Category[]> = { waterfalls: ['waterfall'], nature: ['nature', 'waterfall', 'lake', 'wildlife', 'garden'], history: ['historical'], photography: ['viewpoint', 'waterfall', 'lake'], adventure: ['adventure', 'nature'], wildlife: ['wildlife'], coastal: ['beach'], spiritual: ['cultural'], scenic: ['viewpoint', 'lake'], mountains: ['viewpoint'], peaceful: ['lake', 'garden', 'nature'] };

interface Skeleton { start: Place; end: Place; stops: Attraction[]; via?: Place; overnight: boolean; depart?: number; until?: number }
const toStop = (a: Attraction, status: Checkpoint['status'] = 'upcoming', visitMin = VISIT[a.category]): Checkpoint => ({ ...a, visitMin, status });

// ---------- Pure day allocation ----------
export function allocateDays(days: number, oneWayMin: number, type: JourneySpec['type'], maxRide: number, places = Infinity) {
  // 1.1 of slack: a day a few minutes over comfortable should not burn a whole extra day.
  const need = Math.max(1, Math.ceil(oneWayMin / (maxRide * 1.1)));
  // Days with nothing left to see are better spent riding less per day.
  const sightDays = Math.max(1, Math.ceil(places / 4));
  if (type === 'oneway') { let out = Math.min(need, days); while (days - out > sightDays && oneWayMin / out > maxRide * 0.7) out++; return { out, stay: days - out, back: 0, needed: need }; }
  if (days === 1) return { out: 0, stay: 0, back: 0, needed: oneWayMin * 2 <= maxRide * 1.1 ? 1 : need * 2 };
  let out = Math.min(need, Math.floor(days / 2));
  while (days - (out + 1) * 2 >= sightDays && oneWayMin / out > maxRide * 0.7) out++;
  return { out, stay: days - out * 2, back: out, needed: need * 2 };
}

/** Visiting order with the least travel. Days hold at most five stops, so trying every order is cheap and exact. */
export function bestOrder<T extends LatLng>(start: LatLng, end: LatLng, stops: T[]): T[] {
  if (stops.length < 2) return stops;
  let best = stops, bestKm = Infinity;
  const walk = (at: LatLng, left: T[], got: T[], km: number) => {
    if (km >= bestKm) return;
    if (!left.length) { const t = km + haversineKm(at, end); if (t < bestKm) { bestKm = t; best = got; } return; }
    left.forEach((s, i) => walk(s, [...left.slice(0, i), ...left.slice(i + 1)], [...got, s], km + haversineKm(at, s)));
  };
  if (stops.length <= 7) walk(start, stops, [], 0);
  return best;
}

const localMin = (km: number) => (km * 1.45 * 60) / 32; // planning guess only; replaced by routed times before anyone sees it
const detour = (a: LatLng, s: LatLng, b: LatLng) => haversineKm(a, s) + haversineKm(s, b) - haversineKm(a, b);

export function rankAttractions(list: Attraction[], tags: string[]): Attraction[] {
  const liked = new Set(tags.flatMap((t) => TAG_CATS[t] ?? []));
  return list.map((a, i) => ({ a, s: i - (liked.has(a.category) ? 4 : 0) })).sort((x, y) => x.s - y.s).map((x) => x.a);
}

/** Fill each day with nearby places while there is honestly time for them. Leaving a day light is fine. */
export function fillDays(sk: Skeleton[], rides: number[], pool: Attraction[], cap: number | number[], only?: number): void {
  const left = [...pool];
  const limit = (d: Skeleton, i: number) => (sk.length === 1 ? 3 : d.start === d.end ? 4 : i === sk.length - 1 && d.end !== sk[0]!.start ? 3 : 2);
  // Stay days first: they have the most room, so they should get the best places.
  const order = sk.map((_, i) => i).sort((a, b) => Number(sk[a]!.start !== sk[a]!.end) - Number(sk[b]!.start !== sk[b]!.end));
  for (const i of only === undefined ? order : [only]) {
    const d = sk[i]!, stay = d.start === d.end && !d.via, a = d.start, b = d.via ?? d.end;
    const room = typeof cap === 'number' ? cap : cap[i]!;
    let time = rides[i]! * 1.17, seed: Attraction | undefined;
    while (d.stops.length < limit(d, i)) {
      const next = left
        .map((s, rank) => ({ s, cost: localMin(stay ? (seed ? 2 * haversineKm(seed, s) : 2 * haversineKm(a, s)) : detour(a, s, b)), rank }))
        .filter((x) => time + x.cost + VISIT[x.s.category] <= room - 45 && x.cost <= (stay ? 200 : 75))
        .sort((x, y) => (seed || !stay ? x.cost + x.rank * 6 - (y.cost + y.rank * 6) : x.rank - y.rank))[0];
      if (!next) break;
      d.stops.push(next.s);
      seed ??= next.s;
      time += next.cost + VISIT[next.s.category];
      left.splice(left.indexOf(next.s), 1);
    }
    d.stops = bestOrder(a, d.end, d.stops);
  }
}

// ---------- Route choice ----------
export function chooseRoute(opts: RouteOption[], pref: RoutePref, avoidHighways: boolean, avoid?: LatLng[]): RouteOption {
  const fastest = Math.min(...opts.map((o) => o.rideMin));
  const slack = avoidHighways ? 1.6 : { direct: 1, balanced: 1.2, easy: 1.3, scenic: 1.5 }[pref];
  const pool = opts.filter((o) => o.rideMin <= fastest * (avoid ? 1.5 : slack) + 0.01);
  const score = (o: RouteOption) => {
    const time = o.rideMin / fastest, curve = Math.min(1, curvature(o.path) / 150), nh = o.highwayShare ?? 0;
    if (avoid) return overlap(o.path, avoid) + time * 0.2;
    if (avoidHighways) return nh * 3 + time * 0.3;
    return { direct: time, balanced: time - curve * 0.3 + nh * 0.15, easy: time * 0.5 + curve, scenic: time * 0.2 - curve + nh * 0.6 }[pref];
  };
  return pool.sort((a, b) => score(a) - score(b))[0]!;
}

export function overlap(path: LatLng[], other: LatLng[]): number {
  const km = pathLengthKm(path), n = 40;
  let same = 0;
  for (let i = 1; i < n; i++) if (projectOnPath(pointAtKm(path, (km * i) / n), other).offRouteKm < 0.8) same++;
  return same / (n - 1);
}

/** Free hours at the destination: half an hour to settle in, and back an hour before the return. */
export const hoursThere = (a: Access) => ({ from: a.arriveMin == null ? 570 : a.arriveMin + 30, until: a.leaveMin == null ? 1080 : a.leaveMin - 60 });

export function createPlanner(p: Providers) {
  async function attractionsFor(dest: Place): Promise<Attraction[]> {
    const known = destinationById(dest.id)?.attractions ?? [];
    if (known.length >= 5) return known;
    try {
      const extra = (await p.places.attractions(dest, 25)).filter((x) => !known.some((k) => haversineKm(k, x) < 0.4 || k.name.toLowerCase() === x.name.toLowerCase()));
      const out = [...known];
      for (const x of extra) if (out.length < 8 && !out.some((k) => haversineKm(k, x) < 0.3 || k.name.toLowerCase() === x.name.toLowerCase())) out.push(x);
      return out;
    } catch { return known; } // The plan is still valid with fewer places.
  }

  async function routeDay(d: Skeleton, spec: JourneySpec, notes: string[], avoid?: LatLng[]): Promise<Leg[]> {
    const stops: { name: string; lat: number; lng: number }[] = [...d.stops];
    if (d.via) {
      // Single-day return: the destination is the turnaround, placed where it adds least distance.
      let at = 0, best = Infinity;
      for (let i = 0; i <= stops.length; i++) { const seq = [d.start, ...stops.slice(0, i), d.via, ...stops.slice(i), d.end]; const km = seq.slice(1).reduce((n, x, k) => n + haversineKm(seq[k]!, x), 0); if (km < best) { best = km; at = i; } }
      stops.splice(at, 0, d.via);
    }
    const seq = [d.start, ...stops, d.end].filter((x, i, a) => !i || haversineKm(a[i - 1]!, x) > 0.05 || x !== d.end);
    const legs: Leg[] = [];
    const leg = (i: number, r: { distanceKm: number; rideMin: number; path: LatLng[] }, highwayShare: number | undefined, options: number) =>
      legs.push({ from: seq[i]!.name, to: seq[i + 1]!.name, distanceKm: round1(r.distanceKm), rideMin: Math.round(r.rideMin), geometry: encodePolyline(r.path.length > 1 ? r.path : [seq[i]!, seq[i + 1]!]), highwayShare: highwayShare == null ? undefined : Math.round(highwayShare * 100) / 100, options });
    const none = () => new AppError(422, 'no_road', `No road route was found for ${seq.map((s) => s.name).join(' to ')}.`);
    let i = 0;
    while (i < seq.length - 1) {
      const long = haversineKm(seq[i]!, seq[i + 1]!) > 40;
      let j = i + 1;
      // Long legs are routed alone so the preference can pick between real alternatives; short hops share a request.
      if (!long) while (j < seq.length - 1 && haversineKm(seq[j]!, seq[j + 1]!) <= 40) j++;
      const opts = await p.routes.routes(seq.slice(i, j + 1), { avoidHighways: spec.avoidHighways });
      if (!opts.length) throw none();
      const pick = j === i + 1 ? chooseRoute(opts, spec.routePref, spec.avoidHighways, long ? avoid : undefined) : opts[0]!;
      if (long && avoid && overlap(pick.path, avoid) > 0.7) notes.push(`No sensibly different road exists for the return towards ${seq[j]!.name}, so part of this loop retraces your route.`);
      pick.legs.forEach((l, k) => leg(i + k, l, pick.highwayShare, opts.length));
      i = j;
    }
    return legs;
  }

  async function realise(spec: JourneySpec, sk: Skeleton[], rider: Rider, needed: number, notes: string[], status = new Map<string, Checkpoint['status']>(), trim: boolean | number = true, spare: Attraction[] = []): Promise<Journey> {
    const cap = dayCap(rider), days: JourneyDay[] = [];
    let outbound: LatLng[] = [];
    for (let i = 0; i < sk.length; i++) {
      const d = sk[i]!;
      const date = spec.startDate ? new Date(Date.parse(spec.startDate) + i * 864e5) : new Date();
      const homeward = spec.type === 'loop' && i > 0 && d.start !== d.end && outbound.length > 1;
      const build = async () => summariseDay({
        start: d.start, end: d.end, stops: d.stops.map((s) => toStop(s, status.get(s.id), spec.visits?.[s.id])), legs: await routeDay(d, spec, notes, homeward ? outbound : undefined),
        departMin: d.depart ?? spec.departMin, sunsetMin: sunTimes(d.end, date).sunset, overnight: i < sk.length - 1, ...(d.via ? { via: d.via } : {}),
      });
      let day = await build();
      for (let n = 0; (trim === true || trim === i) && n < 2 && d.stops.length && (day.totalMin > cap + 45 || day.arriveMin > day.sunsetMin || day.arriveMin > (d.until ?? Infinity)); n++) {
        const via = d.via ?? d.end;
        const worst = [...d.stops].sort((a, b) => detour(d.start, b, via) + VISIT[b.category] / 4 - detour(d.start, a, via) - VISIT[a.category] / 4)[0]!;
        // Swap in something closer if there is one, rather than leaving a hole in the day.
        const near = spare.find((x) => !sk.some((o) => o.stops.includes(x)) && x !== worst && detour(d.start, x, via) < Math.min(12, detour(d.start, worst, via) / 2));
        d.stops = bestOrder(d.start, d.end, [...d.stops.filter((s) => s !== worst), ...(near ? [near] : [])]);
        notes.push(`Left out ${worst.name} so day ${i + 1} is not overloaded. You can add it back.`);
        day = await build();
      }
      if (d.start !== d.end && spec.type === 'loop' && i < sk.length / 2) outbound = outbound.concat(day.legs.flatMap((l) => decodePolyline(l.geometry)));
      days.push(day);
    }
    const legs = days.flatMap((d) => d.legs), long = legs.filter((l) => l.distanceKm > 40);
    if (spec.avoidHighways && p.routes.id === 'osm') {
      const nh = legs.reduce((n, l) => n + (l.highwayShare ?? 0) * l.distanceKm, 0) / Math.max(1, legs.reduce((n, l) => n + l.distanceKm, 0));
      notes.push(nh > 0.05 ? `About ${Math.round(nh * 100)}% of this route is still national highway. It is the lowest share among the routes offered.` : 'This route stays almost entirely off national highways.');
    }
    if (spec.routePref !== 'direct' && long.length && long.every((l) => l.options === 1)) notes.push('Only one practical road was found for the long stretches, so the route preference made no difference there.');
    const totals = sumTotals(days);
    const j: Journey = {
      spec, days, totals, direction: compass(spec.origin, spec.destination), feasibility: assess(spec, days, rider, needed), fuel: spec.access ? undefined : fuelPlan(totals.distanceKm, rider),
      notes: [...new Set(notes)], provider: p.routes.id, generatedAt: new Date().toISOString(),
    };
    const errors = validateJourney(j);
    if (errors.length) { console.error('[planner] rejected journey', errors); throw new AppError(422, 'invalid_journey', `I could not build a journey that passes our checks: ${errors[0]}.`); }
    return j;
  }

  async function overnightStops(path: LatLng[], n: number, avoid: Place[]): Promise<Place[]> {
    const km = pathLengthKm(path), out: Place[] = [];
    for (let i = 1; i < n; i++) {
      const mid = (km * i) / n, at = pointAtKm(path, mid);
      let town: Place | undefined;
      // A rider needs a real town to sleep in, so look a little earlier and later along the road before giving up.
      for (const off of [0, -12, 12, -25, 25]) {
        const spot = pointAtKm(path, mid + off), t = await p.places.townNear(spot).catch(() => null);
        if (t && haversineKm(t, spot) < 15 && ![...avoid, ...out].some((a) => haversineKm(a, t) < 5)) { town = t; break; }
      }
      out.push(town ?? { name: `Roadside halt, ${Math.round((km * i) / n)} km in`, lat: at.lat, lng: at.lng });
    }
    return out;
  }

  /** Train and bus trips: every day starts and ends at the destination, inside the hours the tickets leave free. */
  async function planThere(spec: JourneySpec, rider: Rider, a: Access): Promise<Journey> {
    const D = spec.destination, notes: string[] = [], last = spec.days - 1, w = hoursThere(a);
    if (a.arriveMin == null || a.leaveMin == null) notes.push(`Planned as if you arrive by ${fmtClock(w.from)} on day 1 and leave after ${fmtClock(w.until)} on day ${spec.days}. Add your ticket times to fit the days around them.`);
    if (spec.days === 1 && w.until - w.from < 60) throw bad('Your return leaves before you have an hour there. Check the ticket times or add a day.');
    const pool = rankAttractions((await attractionsFor(D)).filter((x) => !spec.excluded.includes(x.id)), spec.tags);
    const sk: Skeleton[] = Array.from({ length: spec.days }, (_, i) => ({ start: D, end: D, stops: [], overnight: i < last, depart: i === 0 ? w.from : undefined, until: i === last ? w.until : undefined }));
    if (!pool.length) notes.push(`No verified sightseeing places were found near ${D.name}, so the days are left open.`);
    fillDays(sk, sk.map(() => 0), pool, sk.map((d) => Math.min(dayCap(rider), Math.min(d.until ?? Infinity, sunTimes(D, spec.startDate ? new Date(spec.startDate) : new Date()).sunset) - (d.depart ?? spec.departMin))));
    const empty = sk.findIndex((d) => !d.stops.length);
    if (empty >= 0 && pool.length) notes.push(`Day ${empty + 1} is left open. ${empty === 0 || empty === last ? 'Your travel times leave little room that day, or everything' : 'Everything'} verified nearby is already in the plan.`);
    return realise({ ...spec, type: 'round', avoidHighways: spec.avoidHighways }, sk, rider, spec.days, notes, undefined, true, pool);
  }

  /** With `addNights`, a ride too long for the days asked gets more of them, with a night in a town between. Otherwise the days are kept and the ride is called out as too long. */
  async function plan(spec: JourneySpec, rider: Rider, addNights = false): Promise<Journey> {
    if (haversineKm(spec.origin, spec.destination) < 3) throw bad('Your start and destination are the same place. Pick somewhere further out.');
    if (spec.access) return planThere(spec, rider, spec.access);
    const notes: string[] = [];
    const opts = await p.routes.routes([spec.origin, spec.destination], { avoidHighways: spec.avoidHighways });
    if (!opts.length) throw new AppError(422, 'no_road', `There is no road route from ${spec.origin.name} to ${spec.destination.name}.`);
    const main = chooseRoute(opts, spec.routePref, spec.avoidHighways), max = comfortableRide(rider);
    const pool = rankAttractions((await attractionsFor(spec.destination)).filter((x) => !spec.excluded.includes(x.id)), spec.tags);
    let a = allocateDays(spec.days, main.rideMin, spec.type, max, pool.length);
    // Just over comfortable is the rider's call. Past about 8 hours a day (for a regular rider) it is not.
    const daily = a.out ? main.rideMin / a.out : main.rideMin * 2;
    if (addNights && daily > max * 1.15 && a.needed > spec.days && spec.days < 21) {
      spec = { ...spec, days: Math.min(21, a.needed), askedDays: spec.days };
      a = allocateDays(spec.days, main.rideMin, spec.type, max, pool.length);
    }
    const O = spec.origin, D = spec.destination, sk: Skeleton[] = [];
    if (spec.days === 1 && spec.type !== 'oneway') sk.push({ start: O, end: O, via: D, stops: [], overnight: false });
    else {
      const halts = a.out > 1 ? await overnightStops(main.path, a.out, [O, D]) : [];
      const out = [O, ...halts, D];
      for (let i = 0; i < a.out; i++) sk.push({ start: out[i]!, end: out[i + 1]!, stops: [], overnight: true });
      for (let i = 0; i < a.stay; i++) sk.push({ start: D, end: D, stops: [], overnight: true });
      const back = [...out].reverse();
      for (let i = 0; i < a.back; i++) sk.push({ start: back[i]!, end: back[i + 1]!, stops: [], overnight: true });
    }
    const perDay = (d: Skeleton) => (d.via ? main.rideMin * 2 : d.start === d.end ? 0 : main.rideMin / a.out);
    // Only days that touch the destination get sightseeing; halts on the way are for rest.
    const idx = sk.map((d, i) => i).filter((i) => sk[i]!.via || sk[i]!.start === D || sk[i]!.end === D);
    const touching = idx.map((i) => sk[i]!);
    if (!pool.length) notes.push(`No verified sightseeing places were found near ${D.name}, so the days are left open.`);
    fillDays(touching, touching.map(perDay), pool, dayCap(rider));
    const empty = sk.findIndex((d) => d.start === d.end && !d.via && !d.stops.length);
    if (empty >= 0 && pool.length) notes.push(`Day ${empty + 1} is left open. Everything verified nearby is already in the plan.`);
    return realise(spec, sk, rider, a.needed, notes, undefined, true, pool);
  }

  const skeletonOf = (j: Journey): Skeleton[] => j.days.map((d, i) => ({
    until: j.spec.access && i === j.days.length - 1 ? hoursThere(j.spec.access).until : undefined,
    start: d.start, end: d.end, overnight: d.overnight, depart: d.departMin === j.spec.departMin ? undefined : d.departMin, stops: d.stops.map(({ visitMin: _v, status: _s, ...a }) => a),
    via: d.via ?? (!j.spec.access && j.spec.days === 1 && j.spec.type !== 'oneway' ? j.spec.destination : undefined),
  })).map((d) => (haversineKm(d.start, d.end) < 0.05 ? { ...d, end: d.start } : d));

  /** Applies rider-requested edits and returns a new, fully re-validated journey. The input is never changed. */
  async function edit(j: Journey, edits: Edit[], rider: Rider): Promise<{ journey: Journey; summary: string[] }> {
    const spec: JourneySpec = structuredClone(j.spec), sk = skeletonOf(j), summary: string[] = [];
    const grown = spec.askedDays;
    let replan = false, trim: false | number = false;
    const D = spec.destination, near = (a: LatLng, b: LatLng) => haversineKm(a, b) < 0.05, touches = (d: Skeleton) => !!d.via || haversineKm(d.start, D) < 60 || haversineKm(d.end, D) < 60;
    const status = new Map(allStops(j).map((s) => [s.id, s.status]));
    for (const e of edits) switch (e.op) {
      case 'removeStop': {
        const day = sk.findIndex((d) => d.stops.some((s) => s.id === e.stopId));
        if (day < 0) throw bad('That checkpoint is not in this trip.');
        const s = sk[day]!.stops.find((x) => x.id === e.stopId)!;
        sk[day]!.stops = sk[day]!.stops.filter((x) => x !== s);
        spec.excluded = [...new Set([...spec.excluded, s.id])];
        summary.push(`Removed ${s.name} from day ${day + 1}`); break;
      }
      case 'addStop': {
        if (sk.some((d) => d.stops.some((s) => s.id === e.stopId))) throw bad('That place is already in this trip.');
        const s = (await attractionsFor(spec.destination)).find((x) => x.id === e.stopId);
        if (!s) throw bad('That place is not a verified attraction for this destination.');
        const usable = sk.map((d, i) => ({ d, i })).filter(({ d }) => touches(d));
        const target = e.day != null ? sk[e.day] : usable.sort((x, y) => x.d.stops.length + detour(x.d.start, s, x.d.via ?? x.d.end) / 15 - (y.d.stops.length + detour(y.d.start, s, y.d.via ?? y.d.end) / 15))[0]?.d;
        if (!target) throw bad('That day does not exist.');
        if (target.stops.length >= 7) throw bad('That day is already full.');
        target.stops = bestOrder(target.start, target.end, [...target.stops, s]);
        spec.excluded = spec.excluded.filter((x) => x !== s.id);
        summary.push(`Added ${s.name} to day ${sk.indexOf(target) + 1}`); break;
      }
      case 'moveStop': {
        const from = sk.find((d) => d.stops.some((s) => s.id === e.stopId)), to = sk[e.day];
        if (!from || !to) throw bad('That checkpoint or day does not exist.');
        const s = from.stops.find((x) => x.id === e.stopId)!;
        from.stops = from.stops.filter((x) => x !== s);
        to.stops.splice(Math.min(e.position, to.stops.length), 0, s);
        summary.push(`Moved ${s.name} to day ${e.day + 1}, stop ${Math.min(e.position, to.stops.length) + 1}`); break;
      }
      case 'setDays': if (e.days !== spec.days) { summary.push(`Changed from ${spec.days} to ${e.days} day${e.days > 1 ? 's' : ''}`); spec.days = e.days; delete spec.askedDays; replan = true; } break;
      case 'setAccess': {
        if (JSON.stringify(e.access ?? null) === JSON.stringify(spec.access ?? null)) break;
        summary.push(e.access ? `Getting there ${accessLabel(e.access).toLowerCase()}` : 'Riding there from home');
        if (e.access) { spec.access = e.access; spec.type = 'round'; } else delete spec.access;
        replan = true; break;
      }
      case 'setType': if (spec.access) throw bad('Journey type applies to rides from home. Change how you get there first.'); if (e.type !== spec.type) { summary.push(`Changed to ${{ round: 'a round trip', oneway: 'one way', loop: 'a loop' }[e.type]}`); spec.type = e.type; replan = true; } break;
      case 'setRoutePref': if (e.routePref !== spec.routePref) { spec.routePref = e.routePref; summary.push(`Route preference is now ${e.routePref}`); } break;
      case 'setAvoidHighways': if (e.value !== spec.avoidHighways) { spec.avoidHighways = e.value; summary.push(e.value ? 'Avoiding highways where possible' : 'Highways allowed again'); } break;
      case 'setStartDate': spec.startDate = e.date ?? undefined; summary.push(e.date ? `Starting on ${e.date}` : 'Start date cleared'); break;
      case 'setDeparture':
        if (e.day == null) { spec.departMin = e.departMin; summary.push(`Leaving at ${fmtClock(e.departMin)} each day`); break; }
        if (!sk[e.day]) throw bad('That day does not exist.');
        sk[e.day]!.depart = e.departMin; summary.push(`Day ${e.day + 1} now leaves at ${fmtClock(e.departMin)}`); break;
      case 'setVisit': {
        const s = sk.flatMap((d) => d.stops).find((x) => x.id === e.stopId);
        if (!s) throw bad('That checkpoint is not in this trip.');
        spec.visits = { ...spec.visits, [s.id]: e.minutes }; summary.push(`${fmtMin(e.minutes)} at ${s.name}`); break;
      }
      case 'setOvernight': {
        const old = sk[e.day]?.end;
        if (!old || e.day >= sk.length - 1) throw bad('There is no overnight stay on that day.');
        // Further away than this is a different trip, not a different bed.
        if (haversineKm(old, e.place) > 60) throw bad(`${e.place.name} is ${Math.round(haversineKm(old, e.place))} km from ${old.name}. Pick somewhere within 60 km, or plan a trip there instead.`);
        const nights = e.allNights ? sk.map((_, i) => i).filter((i) => i < sk.length - 1 && near(sk[i]!.end, old)) : [e.day];
        for (const n of nights) { sk[n]!.end = e.place; sk[n + 1]!.start = e.place; }
        if (!sk.some((d) => near(d.start, D) || near(d.end, D) || (d.via && near(d.via, D)))) sk[nights[0]!]!.via = D;
        for (const d of sk) { if (d.start !== d.end && near(d.start, d.end)) d.end = d.start; if (d.via && d.start !== d.end && (near(d.via, d.end) || near(d.via, d.start))) d.via = undefined; }
        for (const i of new Set(nights.flatMap((n) => [n, n + 1]))) sk[i]!.stops = bestOrder(sk[i]!.start, sk[i]!.end, sk[i]!.stops);
        summary.push(`Staying at ${e.place.name} ${nights.length > 1 ? `for ${nights.length} nights` : `on night ${e.day + 1}`}`); break;
      }
      case 'regenerateDay': {
        const d = sk[e.day];
        if (!d) throw bad('That day does not exist.');
        if (!touches(d)) throw bad(`Day ${e.day + 1} is a riding day between towns, so there are no other places to suggest.`);
        const current = d.stops, taken = new Set(sk.flatMap((x) => x.stops.map((s) => s.id)));
        const fresh = rankAttractions((await attractionsFor(D)).filter((x) => !taken.has(x.id) && !spec.excluded.includes(x.id)), spec.tags);
        if (!fresh.length) throw bad(`Every place ZUII can verify near ${D.name} is already in this trip. Remove a stop or reorder the day instead.`, 'no_change');
        d.stops = [];
        const mid = d.via ?? d.end;
        fillDays(sk, sk.map((x) => (x === d ? ((haversineKm(d.start, mid) + haversineKm(mid, d.end)) * 1.35 * 60) / 45 : 0)), [...fresh, ...current], d.until == null ? dayCap(rider) : Math.min(dayCap(rider), d.until - (d.depart ?? spec.departMin)), e.day);
        if (!d.stops.some((s) => fresh.includes(s))) throw bad(`No other verified places fit into day ${e.day + 1}.`, 'no_change');
        trim = e.day; summary.push(`New plan for day ${e.day + 1}: ${d.stops.map((s) => s.name).join(', ')}`); break;
      }
    }
    if (!summary.length) throw bad('That is already how this trip is set up.', 'no_change');
    const fixed = j.notes.filter((n) => /verified/.test(n));
    const needed = () => allocateDays(spec.days, j.days.filter((d) => haversineKm(d.start, d.end) > 0.05).reduce((n, d) => n + d.rideMin, 0) / (spec.type === 'oneway' ? 1 : 2), spec.type, comfortableRide(rider)).needed;
    // Another kind of trip may fit the days first asked for, so start from those again.
    const regrow = replan && grown != null && spec.askedDays != null;
    if (regrow) { spec.days = grown; delete spec.askedDays; }
    const journey = replan ? await plan(spec, rider, regrow) : await realise(spec, sk, rider, needed(), fixed, status, trim);
    const km = Math.round(journey.totals.distanceKm - j.totals.distanceKm), min = journey.totals.rideMin - j.totals.rideMin;
    if (km || Math.abs(min) >= 5) summary.push(`${km >= 0 ? '+' : '−'}${Math.abs(km)} km and ${min >= 0 ? '+' : '−'}${fmtMin(Math.abs(min))} of riding`);
    return { journey, summary };
  }

  return { plan, edit, attractionsFor };
}
export type Planner = ReturnType<typeof createPlanner>;
