import { randomUUID } from 'node:crypto';
import {
  allStops, compareTravel, emptyState, type CostEstimate, fmtMin, haversineKm, nightHalts, tripSummary, type ChatMessage, type Conversation, type ConvState, type Edit, type JourneySpec, type LatLng, type Place, type Profile, type Trip,
} from '@zuii/shared';
import type { Store } from '../db/store';
import { AppError, notFound } from '../http';
import type { Providers } from '../providers/types';
import type { Costs } from './costs';
import { asPlace, destinationById, findDestinations } from './catalogue';
import { discover } from './discovery';
import { nearby } from './facilities';
import type { TravelInfo } from './travel';
import { interpret, mergeState, type Reading } from './interpreter';
import type { Planner } from './planner';
import type { Riders } from './riders';
import type { Trips } from './trips';

const rs = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const BUDGET_NAME = { total: 'trip', perPerson: 'per person', food: 'food', fuel: 'fuel' };
type Reply = Omit<ChatMessage, 'id' | 'role' | 'at'>;
const FAC_WORD = { fuel: 'fuel stations', food: 'food stops', stay: 'places to stay', mechanic: 'mechanics', medical: 'medical facilities' };

export function specFrom(s: ConvState, p: Profile): JourneySpec {
  return { origin: s.origin!, destination: s.destination!, days: s.days!, type: s.type ?? 'round', routePref: s.routePref ?? p.routePref ?? 'balanced', avoidHighways: s.avoidHighways ?? false, startDate: s.startDate, departMin: 390, tags: [...new Set([...s.tags, ...p.tags])], excluded: [], ...(s.by === 'train' || s.by === 'bus' ? { type: 'round' as const, access: { by: s.by, rental: true } } : {}) };
}

const keepLabel = (n: number) => `Keep it to ${n} day${n === 1 ? '' : 's'}`;
const listed = (x: string[]) => (x.length < 2 ? x.join('') : `${x.slice(0, -1).join(', ')} and ${x.at(-1)}`);

export function describe(s: ConvState): string {
  const b: string[] = [];
  if (s.tags.length) b.push(s.tags.join(', '));
  if (s.avoidTags.length) b.push(`no ${s.avoidTags.join(' or ')}`);
  if (s.minKm) b.push(`at least ${s.minKm} km`);
  if (s.maxKm) b.push(`within ${s.maxKm} km`);
  if (s.budget) b.push(s.budget.total ? `${rs(s.budget.total)} budget` : `${rs(s.budget.perPerson!)} each`);
  if (s.days) b.push(`${s.days} day${s.days > 1 ? 's' : ''}`);
  return b.join(', ');
}

export function createAssistant(store: Store, prov: Providers, planner: Planner, riders: Riders, trips: Trips, costs: Costs, travel: TravelInfo) {
  async function resolve(name: string): Promise<Place | null> {
    const d = findDestinations(name)[0];
    if (d) return asPlace(d);
    return (await prov.places.geocode(name))[0] ?? null;
  }
  const matchStop = (trip: Trip, name: string) => {
    const q = name.toLowerCase().replace(/\b(the|that|this|stop|checkpoint)\b/g, '').trim(), all = allStops(trip.journey);
    return all.filter((s) => q && (s.name.toLowerCase().includes(q) || q.includes(s.name.toLowerCase())));
  };

  async function suggest(state: ConvState, p: Profile, lead = ''): Promise<Reply> {
    if (!state.origin) { state.awaiting = 'origin'; return { text: `${lead}Where will you start from? Name a city, or share your location.`, chips: ['Use my location'] }; }
    const r = await discover(prov, state, p, await riders.known(p.id));
    const names = r.recommendations.map((x) => x.destination);
    state.lastShown = names.map((d) => d.id);
    state.shown = r.exhausted ? state.lastShown : [...new Set([...state.shown, ...state.lastShown])];
    const what = describe(state);
    if (!names.length) {
      const bits = r.closest ? ` The closest match is ${r.closest.place.name}, ${r.closest.km} km by road.` : '';
      return { text: `${lead}Nothing left in the ZUII catalogue fits ${what || 'that'} from ${state.origin.name}.${bits} You can loosen a limit, or name any place and I will plan it.`, chips: [...(r.closest ? [`Within ${Math.ceil(r.closest.km / 50) * 50} km`, `Plan a trip to ${r.closest.place.name}`] : []), 'Include places I have visited'] };
    }
    return { text: `${lead}${r.exhausted ? 'You have seen every match, so here are earlier ones again. ' : ''}${names.length === 1 ? 'One ride fits' : `${names.length} rides fit`} from ${state.origin.name}${what ? ` (${what})` : ''}.`, recommendations: r.recommendations, chips: ['Show me something different', ...(state.maxKm ? [] : ['Within 200 km']), ...(state.tags.includes('peaceful') ? [] : ['Somewhere peaceful'])].slice(0, 3) };
  }

  async function makePlan(state: ConvState, p: Profile): Promise<Reply> {
    if (!state.destination) return suggest(state, p);
    if (!state.origin) { state.awaiting = 'origin'; return { text: `${state.destination.name} it is. Where will you start from?`, chips: ['Use my location'] }; }
    if (!state.days) { state.awaiting = 'days'; return { text: `How many days do you have for ${state.destination.name}?`, chips: ['1 day', '2 days', '3 days', '4 days'] }; }
    const t = await trips.create(p, specFrom(state, p), state.budget ? { budget: state.budget } : undefined), cost = await costs.estimate(t);
    state.tripId = t.id;
    const f = t.journey.feasibility, stops = allStops(t.journey).length;
    const n = t.journey.spec.days, asked = t.journey.spec.askedDays, halts = nightHalts(t.journey);
    const nights = `${asked ? `That is too much riding for ${asked} day${asked === 1 ? '' : 's'}, so I planned ${n}. ` : ''}${halts.length ? `You stop for the night at ${listed(halts)} on the way and ride on the next morning. ` : ''}`;
    const verdict = f.rating === 'comfortable' ? 'It is a comfortable ride for you.' : `${f.rating === 'demanding' ? 'This is a demanding ride.' : 'I would not recommend this as it stands.'} ${f.reasons[0]}`;
    return { text: `${nights}Your ${n}-day ride to ${state.destination.name} is drafted${t.journey.spec.access ? `, going by ${t.journey.spec.access.by} and renting a motorcycle there. I have not checked that a ${t.journey.spec.access.by} runs, so look that up before you confirm` : ''}: ${Math.round(t.journey.totals.distanceKm)} km by road${t.journey.spec.access ? ' once there' : ''}, about ${fmtMin(t.journey.totals.rideMin)} of riding and ${stops} checkpoint${stops === 1 ? '' : 's'}. ${verdict} ${costLine(cost)} Review the itinerary and costs, then confirm when it looks right.`, trip: tripSummary(t), changes: t.journey.notes, chips: [...(asked ? [keepLabel(asked)] : []), ...f.suggestions.map((s) => s.label).slice(0, 2), ...(t.journey.spec.access ? [] : [...(state.routePref === 'scenic' ? [] : ['Make the route more scenic']), 'Avoid highways']), 'Confirm this trip'].slice(0, 4) };
  }

  /** Says what the estimate covers and what it leaves out, in one breath. */
  function costLine(c: CostEstimate): string {
    const over = c.budget.filter((b) => b.over > 0);
    return `Estimated cost is ${rs(c.total)}${c.people > 1 ? `, or ${rs(c.perPerson)} each for ${c.people}` : ''}${c.missing.length ? `, not counting ${c.missing.slice(0, 3).join(', ')}` : ''}.${over.map((b) => ` That is ${rs(b.over)} over your ${BUDGET_NAME[b.kind]} budget of ${rs(b.limit)}.`).join('')}`;
  }
  async function costReply(t: Trip): Promise<Reply> {
    const c = await costs.estimate(t), over = c.budget.some((b) => b.over > 0), within = c.budget.length > 0 && !over;
    return { text: `${costLine(c)}${within ? ' That is within your budget.' : ''} Every figure can be changed under Cost estimate.`, changes: c.lines.filter((l) => l.basis !== 'missing').map((l) => `${l.label}: ${rs(l.total)}${l.basis === 'estimate' ? ' (ZUII estimate)' : ''}`), chips: c.suggestions.filter((s) => s.edit?.op === 'setDays' || s.edit?.op === 'removeStop').map((s) => (s.edit!.op === 'setDays' ? `Make it ${(s.edit as { days: number }).days} days` : s.label)).slice(0, 3), trip: tripSummary(t) };
  }

  async function applyEdits(state: ConvState, p: Profile, edits: Edit[]): Promise<Reply> {
    const r = await trips.edit(p, state.tripId!, edits);
    const j = r.proposed ? r.trip.proposal!.journey : r.trip.journey;
    const text = r.proposed ? (r.trip.memberIds.length > 1 ? 'I have proposed this change to your group. Nothing changes until everyone approves.' : 'This trip is confirmed, so I have only proposed the change. Open the trip to accept or discard it.') : `Done. The trip is now ${Math.round(j.totals.distanceKm)} km over ${j.days.length} day${j.days.length > 1 ? 's' : ''}. ${costLine(await costs.estimate(r.trip))}`;
    return { text, changes: [...r.summary, ...j.notes], trip: tripSummary(r.trip) };
  }

  const FAQ: [RegExp, string][] = [
    [/\b(gear|wear|carry|pack|checklist)\b/, 'Start with a full-face helmet, jacket, gloves and boots, then rain gear, your licence, RC, insurance and PUC, a puncture kit and a first-aid kit. Every trip has an editable checklist with all of this.'],
    [/\b(price|cost|free|charge|pay|₹|rs\.?)\b/, 'Planning, saving, viewing and changing trips is free. The only charge is ₹9 per trip if you choose to download the offline package, and you can download it again without paying twice.'],
    [/\boffline\b/, 'The ₹9 package stores your itinerary, checkpoint coordinates, route line, checklist and emergency details for use without signal. Navigation, facility search and weather still need internet.'],
    [/\b(who are you|what (can|do) you do|help)\b/, 'I find motorcycle destinations, plan routes on real roads, check whether the plan is realistic, and help while you ride. Tell me how long you have and what kind of ride you want.'],
  ];

  async function answer(text: string, state: ConvState, trip: Trip | undefined, history: ChatMessage[]): Promise<Reply> {
    if (prov.ai) {
      const facts = trip && { name: trip.name, status: trip.status, totals: trip.journey.totals, days: trip.journey.days.map((d, i) => ({ day: i + 1, from: d.start.name, to: d.end.name, km: d.distanceKm, stops: d.stops.map((s) => s.name) })), feasibility: trip.journey.feasibility.reasons, estimatedCost: await costs.estimate(trip).then((c) => ({ total: c.total, perPerson: c.perPerson, lines: c.lines.map((l) => ({ item: l.label, rupees: l.total, basis: l.basis })), notIncluded: c.missing })) };
      try {
        const t = await prov.ai.text(`You are ZUII, a motorcycle travel companion for riders in India. Answer in at most four plain sentences, no headings. Use only the trip facts given for distances, times, coordinates or road conditions; if a fact is missing, say you do not have it. Never claim a road is safe or open. Put rider safety first. Known constraints: ${describe(state) || 'none'}. Trip: ${JSON.stringify(facts ?? null)}`, [...history.slice(-8).map((m) => ({ role: m.role === 'rider' ? ('user' as const) : ('assistant' as const), content: m.text })), { role: 'user', content: text }]);
        if (t.trim()) return { text: t.trim() };
      } catch (e) { console.warn('[ai] answer failed:', (e as Error).message); }
    }
    const hit = FAQ.find(([re]) => re.test(text.toLowerCase()));
    return { text: hit?.[1] ?? 'I did not catch a ride in that. I can suggest places, plan a trip to somewhere you name, change a plan, or find fuel, mechanics and hospitals.', chips: ['Suggest a weekend ride', 'Within 200 km', 'Somewhere peaceful'] };
  }

  async function respond(text: string, state: ConvState, p: Profile, history: ChatMessage[], here?: LatLng): Promise<{ state: ConvState; reply: Reply }> {
    let trip = state.tripId ? await trips.get(p.id, state.tripId).catch(() => undefined) : undefined;
    if (!trip) state.tripId = undefined;
    const sug = trip?.journey.feasibility.suggestions.find((s) => s.label.toLowerCase() === text.trim().toLowerCase());
    if (sug) { if (sug.edit.op === 'setDays') state.days = sug.edit.days; if (sug.edit.op === 'setAccess') state.by = sug.edit.access?.by ?? 'ride'; if (sug.edit.op === 'setType') state.type = sug.edit.type; if (sug.edit.op === 'setRoutePref') state.routePref = sug.edit.routePref; return { state, reply: await applyEdits(state, p, [sug.edit]) }; }

    const keep = trip?.journey.spec.askedDays;
    if (keep && text.trim().toLowerCase() === keepLabel(keep).toLowerCase()) { state.days = keep; return { state, reply: await applyEdits(state, p, [{ op: 'setDays', days: keep }]) }; }

    const r: Reading = await interpret(text, state, trip ? allStops(trip.journey).map((s) => s.name) : [], prov.ai);
    if (r.intent === 'reset') return { state: { ...emptyState(), origin: state.origin }, reply: { text: 'Fresh start. How long do you have, and what kind of ride are you after?' } };
    const before = state, awaited = state.awaiting;
    state = mergeState(state, r);
    state.awaiting = undefined;
    if (!state.origin && p.home) state.origin = p.home;
    if (/\b(use )?my (current )?location\b/i.test(text) && here) state.origin = { ...(await prov.places.townNear(here).catch(() => null) ?? { name: 'Current location' }), ...here };
    if (r.originName) {
      const o = await resolve(r.originName);
      if (!o) { state.awaiting = 'origin'; return { state, reply: { text: `I could not find "${r.originName}" on the map. Which city or town is it near?` } }; }
      state.origin = o;
    }
    if (!trip && ['remove_stop', 'add_stop', 'move_stop', 'set_visit', 'redo_day', 'set_overnight', 'cost', 'confirm'].includes(r.intent)) return { state, reply: { text: 'There is no trip in this conversation yet. Tell me where you want to ride and I will plan one.' } };
    if (trip && r.budget) {
      await costs.patch(p.id, trip.id, { budget: { total: r.budget.total ?? null, perPerson: r.budget.perPerson ?? null } });
      trip = await trips.get(p.id, trip.id);
      if (r.days == null && !r.destinationName && !r.type && !r.routePref && r.departMin == null) return { state, reply: await costReply(trip) };
    }
    const known = r.destinationName ? await resolve(r.destinationName) : null;

    switch (r.intent) {
      case 'greeting': return { state, reply: { text: `Hello ${p.name.split(' ')[0]}. How long do you have, and what kind of ride are you after?`, chips: ['I have this weekend free', 'A peaceful mountain ride', 'Within 200 km'] } };
      case 'visited': {
        const target = known ?? (state.lastShown.length === 1 ? asPlace(destinationById(state.lastShown[0])!) : null);
        if (!target) return { state, reply: { text: 'Which place have you already been to?', chips: state.lastShown.map((id) => `I have been to ${destinationById(id)!.name}`) } };
        await riders.addVisited(p.id, { placeId: target.id ?? target.name, name: target.name, region: target.region, lat: target.lat, lng: target.lng, kind: 'destination', via: 'manual', image: destinationById(target.id)?.image });
        return { state, reply: before.lastShown.length ? await suggest(state, p, `Noted, ${target.name} is in your visited places. `) : { text: `Noted. ${target.name} is in your visited places, so I will not suggest it unless you ask.` } };
      }
      case 'reject': {
        const targets = known ? [known] : state.lastShown.length === 1 ? [asPlace(destinationById(state.lastShown[0])!)] : [];
        if (!targets.length && state.lastShown.length > 1) return { state, reply: { text: 'Which one should I drop?', chips: [...state.lastShown.map((id) => `Not interested in ${destinationById(id)!.name}`), 'Show me something different'] } };
        if (!targets.length && state.destination) targets.push(state.destination);
        for (const t of targets) await riders.mark('rejectedDestinations', p.id, { placeId: t.id ?? t.name, name: t.name, region: t.region, image: destinationById(t.id)?.image });
        if (targets.some((t) => t.id === state.destination?.id)) { state.destination = undefined; state.tripId = undefined; }
        return { state, reply: await suggest(state, p, targets.length ? `I will not suggest ${targets.map((t) => t.name).join(' or ')} again. ` : '') };
      }
      case 'different': return { state, reply: await suggest(state, p) };
      case 'facility': {
        const next = trip && allStops(trip.journey).find((s) => s.status === 'upcoming'), D = trip?.journey.spec.destination;
        const at = here ?? (trip?.status === 'active' ? next : undefined) ?? D ?? state.destination ?? state.origin;
        if (!at) return { state, reply: { text: `Share your location and I will find ${FAC_WORD[r.facility!]} near you.`, chips: ['Use my location'] } };
        const list = await nearby(prov, r.facility!, at), label = here ? 'you' : (at as Place).name;
        return { state, reply: list.length ? { text: `${list.length} ${FAC_WORD[r.facility!]} near ${label}. Distances are straight-line. Call ahead: opening hours are not verified.${r.facility === 'medical' ? ' In an emergency, call 112.' : ''}`, facilities: list.slice(0, 6) } : { text: `No ${FAC_WORD[r.facility!]} are listed within 30 km of ${label}. Map data can be incomplete, so ask locally too.` } };
      }
      case 'next_stop': {
        if (!trip) return { state, reply: { text: 'There is no trip in this conversation yet. Plan one and I will keep track of its checkpoints.' } };
        const s = allStops(trip.journey).find((x) => x.status === 'upcoming');
        return { state, reply: { text: s ? `Next is ${s.name} on day ${s.day + 1}.${here ? ` It is ${Math.round(haversineKm(here, s))} km away in a straight line.` : ''} ${s.description.split('. ')[0]}.`.replace('..', '.') : `No checkpoints left. You finish at ${trip.journey.days.at(-1)!.end.name}.`, trip: tripSummary(trip) } };
      }
      case 'remaining': {
        if (!trip) return { state, reply: { text: 'There is no trip in this conversation yet.' } };
        const all = allStops(trip.journey), done = all.filter((s) => s.status !== 'upcoming').length, i = all.find((s) => s.status === 'upcoming')?.day ?? trip.journey.days.length - 1;
        const km = trip.journey.days.slice(i).reduce((n, d) => n + d.distanceKm, 0);
        return { state, reply: { text: `${done} of ${all.length} checkpoints are behind you. From the start of day ${i + 1} there are ${Math.round(km)} km left. Riding mode shows the exact figure from your GPS position.`, trip: tripSummary(trip) } };
      }
      case 'remove_stop': case 'add_stop': {
        if (r.intent === 'remove_stop') {
          const hits = matchStop(trip!, r.stopName ?? '');
          if (hits.length !== 1) return { state, reply: { text: hits.length ? 'More than one checkpoint matches. Which one?' : 'Which checkpoint should I remove?', chips: (hits.length ? hits : allStops(trip!.journey)).slice(0, 6).map((s) => `Remove ${s.name}`) } };
          return { state, reply: await applyEdits(state, p, [{ op: 'removeStop', stopId: hits[0]!.id }]) };
        }
        const pool = (await planner.attractionsFor(trip!.journey.spec.destination)).filter((a) => !allStops(trip!.journey).some((s) => s.id === a.id)), q = (r.stopName ?? '').toLowerCase();
        const a = pool.find((x) => q && (x.name.toLowerCase().includes(q) || q.includes(x.name.toLowerCase())));
        if (!a) return { state, reply: { text: pool.length ? `I can only add places I can verify near ${trip!.journey.spec.destination.name}. These are available:` : 'Every verified place nearby is already in your trip.', chips: pool.slice(0, 5).map((x) => `Add ${x.name}`) } };
        return { state, reply: await applyEdits(state, p, [{ op: 'addStop', stopId: a.id }]) };
      }
      case 'compare': {
        const to = known ?? state.destination;
        if (!to) return { state, reply: { text: 'Where are you thinking of going? Name the place and I will compare riding with a train or bus.' } };
        if (known && known.id !== trip?.journey.spec.destination.id) state.tripId = undefined;
        state.destination = to;
        if (!state.origin) { state.awaiting = 'origin'; return { state, reply: { text: 'Where will you start from?', chips: ['Use my location'] } }; }
        const days = state.days ?? 2, c = compareTravel(await travel(p, state.origin, to, state.startDate), days), ride = c.options[0]!;
        return { state, reply: { text: `For ${days} ${days === 1 ? 'day' : 'days'} in ${to.name}: ${c.headline.charAt(0).toLowerCase()}${c.headline.slice(1)}. ${c.reason}${ride.costEach ? ` Riding uses about ${rs(ride.costEach)} of fuel both ways.` : ''} I have no train or bus times or fares, so check those before you decide.`, chips: trip && state.tripId ? (trip.journey.spec.access ? ['Ride there instead'] : ['Take the train instead', 'Take the bus instead']) : [`Plan ${days} days in ${to.name} by bike`, `Plan ${days} days in ${to.name} by train`, `Plan ${days} days in ${to.name} by bus`] } };
      }
      case 'cost': return { state, reply: await costReply(trip!) };
      case 'move_stop': case 'set_visit': {
        const hits = matchStop(trip!, r.stopName ?? '');
        if (hits.length !== 1) return { state, reply: { text: hits.length ? 'More than one checkpoint matches. Use its full name.' : `That checkpoint is not in this trip. It has ${allStops(trip!.journey).map((s) => s.name).join(', ') || 'no checkpoints yet'}.` } };
        if (r.intent === 'set_visit') return { state, reply: r.visitMin! < 10 || r.visitMin! > 600 ? { text: 'A visit can be between 10 minutes and 10 hours.' } : await applyEdits(state, p, [{ op: 'setVisit', stopId: hits[0]!.id, minutes: r.visitMin! }]) };
        const to = trip!.journey.days[r.day! - 1];
        if (!to) return { state, reply: { text: `This trip has ${trip!.journey.days.length} days.` } };
        return { state, reply: await applyEdits(state, p, [{ op: 'moveStop', stopId: hits[0]!.id, day: r.day! - 1, position: to.stops.length }]) };
      }
      case 'redo_day': return { state, reply: await applyEdits(state, p, [{ op: 'regenerateDay', day: (r.day ?? 1) - 1 }]) };
      case 'set_overnight': {
        const nights = trip!.journey.days.map((d, i) => ({ d, i })).filter((x) => x.d.overnight), D = trip!.journey.spec.destination;
        if (!nights.length) return { state, reply: { text: 'This trip has no overnight stay.' } };
        const same = nights.every((n) => haversineKm(n.d.end, nights[0]!.d.end) < 0.05);
        if (r.day == null && !same) return { state, reply: { text: 'Which night should I change?', chips: nights.map((n) => `Stay in ${r.overnightName} on night ${n.i + 1}`) } };
        const place = (await prov.places.geocode(`${r.overnightName}, ${D.region ?? ''}`))[0] ?? (await prov.places.geocode(r.overnightName!))[0];
        if (!place) return { state, reply: { text: `I could not find "${r.overnightName}" on the map. Try the nearest town.` } };
        return { state, reply: await applyEdits(state, p, [{ op: 'setOvernight', day: r.day != null ? r.day - 1 : nights[0]!.i, place: { id: place.id, name: place.name, region: place.region, lat: place.lat, lng: place.lng }, allNights: r.day == null }]) };
      }
      case 'confirm': {
        if (trip!.status === 'draft') trip = await trips.confirm(p.id, trip!.id);
        return { state, reply: { text: `${trip!.name} is confirmed and saved to My Trips, free. If you want it without signal, the offline package is ₹9.`, trip: tripSummary(trip!) } };
      }
      case 'feasibility': {
        const sameTrip = trip && (!known || known.id === trip.journey.spec.destination.id) && r.days == null;
        if (!sameTrip) { if (known) { state.destination = known; state.tripId = undefined; } return { state, reply: await makePlan(state, p) }; }
        const f = trip!.journey.feasibility;
        return { state, reply: { text: `${{ comfortable: 'Yes, this is comfortable for you.', demanding: 'It is doable, but demanding.', 'not-recommended': 'I would not ride it like this.' }[f.rating]} ${f.reasons.join(' ')}`, chips: f.suggestions.map((s) => s.label) } };
      }
      case 'question': return { state, reply: await answer(text, state, trip, history) };
    }

    // discover, plan, refine
    if (r.destinationName && !known) return { state, reply: { text: `I could not find "${r.destinationName}" on the map. Check the spelling, or tell me the nearest town.` } };
    if (known) {
      if (haversineKm(known, state.destination ?? { lat: 0, lng: 0 }) > 1) state.tripId = undefined;
      state.destination = known;
      return { state, reply: await makePlan(state, p) };
    }
    if (state.tripId && trip && r.intent !== 'discover' && !r.originName) {
      const s = trip.journey.spec, edits: Edit[] = [];
      if (r.days && r.days !== s.days) edits.push({ op: 'setDays', days: r.days });
      if (r.type && r.type !== s.type) edits.push({ op: 'setType', type: r.type });
      if (r.routePref && r.routePref !== s.routePref) edits.push({ op: 'setRoutePref', routePref: r.routePref });
      if (r.avoidHighways != null && r.avoidHighways !== s.avoidHighways) edits.push({ op: 'setAvoidHighways', value: r.avoidHighways });
      const was = s.access?.by ?? 'ride';
      if (r.by && r.by !== was) edits.push({ op: 'setAccess', access: r.by === 'ride' ? null : { by: r.by, rental: s.access?.rental ?? true } });
      if (r.departMin != null) edits.push({ op: 'setDeparture', departMin: r.departMin, ...(r.day ? { day: r.day - 1 } : {}) });
      if (r.startDate && r.startDate !== s.startDate) edits.push({ op: 'setStartDate', date: r.startDate });
      if (edits.length) return { state, reply: await applyEdits(state, p, edits) };
      if (!r.tags.length && !r.maxKm && !r.minKm) return { state, reply: { text: 'That is already how this trip is set up.', trip: tripSummary(trip) } };
    }
    if (r.intent === 'discover') { state.destination = undefined; state.tripId = undefined; }
    // Answering "how many days" or "where from" continues the plan in progress.
    if (state.destination && (awaited || r.intent !== 'discover')) return { state, reply: await makePlan(state, p) };
    return { state, reply: await suggest(state, p) };
  }

  const load = async (uid: string, id: string) => { const c = await store.get<Conversation>('conversations', id); if (c?.ownerId !== uid) throw notFound('Conversation'); return c; };
  return {
    load,
    list: async (uid: string) => (await store.list<Conversation>('conversations', { field: 'ownerId', value: uid })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 30).map(({ id, title, updatedAt }) => ({ id, title, updatedAt })),
    async remove(uid: string, id: string) { await load(uid, id); await store.del('conversations', id); },
    async send(p: Profile, input: { conversationId?: string; text: string; here?: LatLng; tripId?: string }): Promise<Conversation> {
      const at = new Date().toISOString();
      const c: Conversation = input.conversationId ? await load(p.id, input.conversationId) : { id: randomUUID(), ownerId: p.id, title: input.text.slice(0, 60), state: emptyState(), messages: [], createdAt: at, updatedAt: at };
      if (input.tripId && input.tripId !== c.state.tripId) {
        const s = (await trips.get(p.id, input.tripId)).journey.spec;
        c.state = { ...c.state, tripId: input.tripId, origin: s.origin, destination: s.destination, days: s.days, type: s.type, routePref: s.routePref, avoidHighways: s.avoidHighways, by: s.access?.by ?? 'ride' };
      }
      const mine: ChatMessage = { id: randomUUID(), role: 'rider', text: input.text, at };
      let reply: Reply;
      try { const r = await respond(input.text, structuredClone(c.state), p, c.messages, input.here); c.state = r.state; reply = r.reply; }
      catch (e) { if (!(e instanceof AppError)) throw e; reply = { text: e.message, chips: e.status >= 500 ? [input.text.slice(0, 60)] : undefined }; }
      c.messages = [...c.messages, mine, { ...reply, id: randomUUID(), role: 'zuii' as const, at: new Date().toISOString() }].slice(-80);
      c.updatedAt = new Date().toISOString();
      await store.put('conversations', c);
      return c;
    },
  };
}
