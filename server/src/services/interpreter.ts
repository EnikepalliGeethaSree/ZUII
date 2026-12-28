import { z } from 'zod';
import { JOURNEY_TYPES, ROUTE_PREFS, TAGS, type ConvState, type FacilityKind, type JourneyType, type RoutePref, type Tag } from '@zuii/shared';
import type { AiProvider } from '../providers/types';
import { findDestinations } from './catalogue';

export const INTENTS = ['discover', 'plan', 'refine', 'reject', 'different', 'remove_stop', 'add_stop', 'move_stop', 'set_visit', 'redo_day', 'set_overnight', 'cost', 'compare', 'facility', 'next_stop', 'remaining', 'feasibility', 'confirm', 'visited', 'greeting', 'reset', 'question'] as const;
export type Intent = (typeof INTENTS)[number];
export interface Reading {
  intent: Intent; days?: number; maxKm?: number; minKm?: number; tags: Tag[]; avoidTags: Tag[]; dropTags: Tag[]; routePref?: RoutePref; avoidHighways?: boolean; type?: JourneyType; startDate?: string;
  includeVisited?: boolean; originName?: string; destinationName?: string; stopName?: string; facility?: FacilityKind;
  /** 1-based, as riders say it. */
  by?: 'ride' | 'train' | 'bus'; day?: number; departMin?: number; visitMin?: number; overnightName?: string; budget?: { total?: number; perPerson?: number };
}
/** Precise commands the rules read reliably. The model may not reinterpret them. */
const EXACT = new Set<Intent>(['move_stop', 'set_visit', 'redo_day', 'set_overnight', 'cost', 'compare']);

const NUM: Record<string, number> = { a: 1, one: 1, single: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const TAG_WORDS: [Tag, RegExp][] = [
  ['mountains', /\b(mountains?|hills?|hill station|peaks?|himalayas?)\b/], ['ghats', /\b(ghats?|twist(y|ies)|hairpins?|curvy)\b/], ['coastal', /\b(coast(al)?|beach(es)?|sea|ocean|seaside)\b/],
  ['peaceful', /\b(peaceful|quiet|calm|serene|relax(ing|ed)?|less crowded|no crowds?|offbeat|tranquil)\b/], ['waterfalls', /\b(water\s?falls?)\b/], ['nature', /\b(nature|forests?|green(ery)?|lakes?)\b/],
  ['history', /\b(histor(y|ic|ical)|heritage|forts?|ruins|palaces?|monuments?)\b/], ['photography', /\b(photo(s|graphy|graphic|genic)?|sunsets?|sunrises?)\b/], ['adventure', /\b(adventur(e|ous)|trek(king)?|off-?road(ing)?|thrill(ing)?)\b/],
  ['food', /\b(food exploration|food trail|cuisine|foodie|good food|seafood)\b/], ['wildlife', /\b(wildlife|safari|tigers?|elephants?|birds?)\b/], ['desert', /\b(desert|dunes?)\b/], ['spiritual', /\b(spiritual|temples?|pilgrimage|monaster(y|ies))\b/],
];
const NEG = String.raw`(?:no|not|avoid|without|skip|don'?t want|other than|except|less)\s+(?:any\s+|the\s+|a\s+|more\s+|crowded\s+)?`;
const FAC: [FacilityKind, RegExp][] = [
  ['fuel', /\b(fuel|petrol|gas station|bunk|diesel)\b/], ['mechanic', /\b(mechanics?|repair|puncture|workshop|garage|breakdown)\b/], ['medical', /\b(hospitals?|medical|doctor|clinic|ambulance|pharmacy)\b/],
  ['stay', /\b(accommodation|hotels?|lodges?|stay nearby|places? to (stay|sleep)|rooms?|homestays?)\b/], ['food', /\b(restaurants?|eat|dhabas?|breakfast|lunch|dinner|cafes?|food (stops?|places?|near(by)?|along))\b/],
];
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const plus = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function readDate(t: string, now: Date): string | undefined {
  if (/\bday after tomorrow\b/.test(t)) return iso(plus(now, 2));
  if (/\btomorrow\b/.test(t)) return iso(plus(now, 1));
  if (/\btoday\b/.test(t)) return iso(now);
  const sat = (6 - now.getDay() + 7) % 7;
  if (/\bnext weekend\b/.test(t)) return iso(plus(now, sat + 7));
  if (/\b(this|the coming|coming) weekend\b/.test(t)) return iso(now.getDay() === 0 ? now : plus(now, sat));
  const m = t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/) ?? t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})\b/);
  if (m) {
    const [day, mon] = /^\d/.test(m[1]!) ? [+m[1]!, MON.indexOf(m[2]!)] : [+m[2]!, MON.indexOf(m[1]!)];
    const d = new Date(now.getFullYear(), mon, day);
    if (d.getMonth() !== mon) return undefined;
    if (d < plus(now, -1)) d.setFullYear(d.getFullYear() + 1);
    return iso(d);
  }
  return undefined;
}

/** Deterministic reading of a message. Always runs, so ZUII works with no AI provider configured. */
export function readMessage(text: string, state: ConvState, now = new Date()): Reading {
  const t = ` ${text.toLowerCase().replace(/[’]/g, "'").replace(/(\d),(\d{3})/g, '$1$2')} `;
  const r: Reading = { intent: 'question', tags: [], avoidTags: [], dropTags: [] };

  const n = String.raw`(\d{1,2}|a|one|single|two|three|four|five|six|seven|eight|nine|ten)`;
  const nights = t.match(new RegExp(String.raw`\b${n}[\s-]nights?\b`)), days = t.match(new RegExp(String.raw`\b${n}[\s-]*(?:full\s)?days?\b(?!\s*after)`));
  const num = (s: string) => NUM[s] ?? Number(s);
  if (days && !/\bdays? ago\b/.test(t)) r.days = num(days[1]!);
  else if (nights) r.days = num(nights[1]!) + 1;
  else if (/\blong weekend\b/.test(t)) r.days = 3;
  else if (/\bweekend\b/.test(t)) r.days = 2;
  else if (/\b(day trip|same day|day ride)\b/.test(t)) r.days = 1;
  else if (/\b(a|one) week\b/.test(t)) r.days = 7;
  else if (state.awaiting === 'days' && /^\s*\d{1,2}\s*$/.test(t)) r.days = Number(t);
  if (r.days != null && (r.days < 1 || r.days > 21)) r.days = undefined;

  const km = String.raw`(\d{2,4})\s*(?:kms?|kilomet(?:er|re)s?)`;
  const min = t.match(new RegExp(String.raw`(?:more than|at least|over|beyond|minimum(?: of)?|min)\s+${km}`)), dist = t.match(new RegExp(String.raw`\b${km}\b`));
  const between = t.match(/\b(\d{2,4})\s*(?:kms?)?\s*(?:-|to|and)\s*(\d{2,4})\s*(?:kms?|kilomet)/);
  if (between && +between[1]! < +between[2]!) { r.minKm = +between[1]!; r.maxKm = +between[2]!; }
  else if (min) r.minKm = +min[1]!;
  else if (dist) r.maxKm = /\b(around|about|roughly|approximately)\s+\d/.test(t) ? Math.round(+dist[1]! * 1.15) : +dist[1]!;

  for (const [tag, re] of TAG_WORDS) {
    if (!re.test(t)) continue;
    if (new RegExp(NEG + `(?:${re.source})`).test(t) && !(tag === 'peaceful' && /no crowd|less crowded/.test(t))) r.avoidTags.push(tag);
    else r.tags.push(tag);
  }
  if (/\b(avoid|no|without|skip|not|off)\s+(the\s+|any\s+)?(national\s+)?highways?\b/.test(t)) r.avoidHighways = true;
  else if (/\b(highways? (is|are) (fine|ok)|allow highways?|use highways?)\b/.test(t)) r.avoidHighways = false;
  if (/\b(more )?scenic\b/.test(t)) r.routePref = 'scenic';
  else if (/\b(direct route|direct|fastest|quickest|shortest)\b/.test(t)) r.routePref = 'direct';
  else if (/\bbalanced\b/.test(t)) r.routePref = 'balanced';
  else if (/\b(easy (riding|roads?|ride|route)|easier (roads?|route)|good roads?|smooth roads?)\b/.test(t)) r.routePref = 'easy';
  if (/\bone[\s-]?way\b/.test(t)) r.type = 'oneway'; else if (/\bloop\b|different (road|route|way) back/.test(t)) r.type = 'loop'; else if (/\b(round[\s-]?trip|return trip|and back)\b/.test(t)) r.type = 'round';
  r.startDate = readDate(t, now);
  if (/\b(include|including|even|okay with|ok with|fine with)\b.*\b(visited|been)\b|\bvisited places? (are|is) (fine|ok)|\b(repeat|revisit)\b/.test(t)) r.includeVisited = true;
  else if (/\b(new places?|not visited|haven'?t (been|visited)|exclude visited|somewhere new)\b/.test(t)) r.includeVisited = false;

  // Times, days and money
  const dayNo = t.match(/\b(?:day|night)\s*(\d{1,2})\b/);
  if (dayNo) r.day = +dayNo[1]!;
  const dep = t.match(/\b(?:leave|leaving|start|starting|depart|departing|set off|head out)\b[^.?!]{0,30}?\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/);
  if (dep && +dep[1]! >= 1 && +dep[1]! <= 12) { const m = ((+dep[1]! % 12) + (dep[3] === 'pm' ? 12 : 0)) * 60 + +(dep[2] ?? 0); if (m >= 180 && m <= 1080) r.departMin = m; }
  const cash = t.match(/\bbudget\b[^\d₹.?!]{0,20}(?:₹|rs\.?|inr)?\s*(\d{3,7}|\d{1,3}(?:\.\d)?\s*k)\b(?!\s*(?:kms?|kilomet))/) ?? t.match(/\b(?:under|within|below|max(?:imum)?|less than|up to)\s+(?:₹|rs\.?|inr)\s*(\d{3,7}|\d{1,3}(?:\.\d)?\s*k)\b/) ?? t.match(/\b(?:under|within|below|max(?:imum)?|less than|up to)\s+(\d{3,7}|\d{1,3}(?:\.\d)?\s*k)\s*(?:rupees|rs|inr)\b/) ?? t.match(/(?:₹|\brs\.?|\binr)\s*(\d{3,7}|\d{1,3}(?:\.\d)?\s*k)\s+budget\b/);
  if (cash) { const v = /k/.test(cash[1]!) ? parseFloat(cash[1]!) * 1000 : +cash[1]!; r.budget = /\b(per (person|head|rider)|each|a (head|person))\b/.test(t) ? { perPerson: v } : { total: v }; }

  const way = t.match(/\b(?:by|take|taking|catch|on|via)\s+(?:a\s+|the\s+)?(train|bus)\b/) ?? t.match(/\b(train|bus)\s+(?:instead|trip|journey)\b/), versus = /\b(ride|bike|motorcycle|train|bus)\b[^.?!]{0,40}\b(or|vs\.?|versus)\b[^.?!]{0,30}\b(ride|bike|motorcycle|train|bus)\b|\bcompare\b.*\b(train|bus|ride)\b|\bhow (should|do|can) i (get|go|travel|reach)\b/.test(t);
  if (!versus) { if (way) r.by = way[1] as 'train' | 'bus'; else if (/\b(ride (there )?instead|by (bike|motorcycle)|ride all the way)\b/.test(t)) r.by = 'ride'; }

  // Names
  const raw = ` ${text} `;
  const STOP = String.raw`(?=\s+(?:to|for|in|on|with|within|and|this|next|tomorrow|today|by|via|under|over|around|avoiding|without|please|as|because|but|where|suggest|starting|from)\b|\s+\d|[,.?!;]|\s*$)`;
  const from = raw.match(new RegExp(String.raw`\b(?:from|starting (?:at|from|in)|start(?:ing)? (?:at|from|in)|i(?:'m| am) (?:in|at|from)|i live in|based in)\s+(?!here|my|the\s+(?:destination|start)|home)([A-Za-z][A-Za-z .'-]{1,40}?)${STOP}`, 'i'));
  if (from) r.originName = from[1]!.trim();
  else if (state.awaiting === 'origin' && /^[A-Za-z][A-Za-z ,.'-]{1,50}$/.test(text.trim())) r.originName = text.trim();
  const named = findDestinations(text).filter((d) => !r.originName || !findDestinations(r.originName).includes(d));
  if (named[0]) r.destinationName = named[0].name;
  else {
    const to = raw.match(new RegExp(String.raw`\b(?:trip to|ride to|go to|going to|travel to|journey to|tour to|tour of|visit|head to|plan)\s+(?!a\b|an\b|the\b|me\b|my\b|this\b|it\b|some|any|another|new\b|places?|where|something|one\b|two\b|three\b|four\b|five\b)([A-Za-z][A-Za-z .'-]{1,40}?)${STOP}`, 'i'));
    if (to && !/^(ride|trip|weekend|destination|route|journey|visited)s?$/i.test(to[1]!.trim())) r.destinationName = to[1]!.trim();
  }

  // Intent, most specific first
  const fac = FAC.find(([, re]) => re.test(t));
  const removing = t.match(/\b(?:remove|drop|delete|skip|take out|cut|leave out)\s+(.{2,60}?)\s*(?:from .*|please|today|stop|checkpoint)?[.?!]*\s*$/);
  const adding = t.match(/\b(?:add|include)\s+(.{2,60}?)\s*(?:to (?:the |my )?(?:trip|plan|itinerary|day.*)|please)?[.?!]*\s*$/);
  const has = !!state.tripId;
  const visit = t.match(/\b(?:spend|allow|give|stay(?: for)?)\s+(?:about\s+)?(half an hour|(\d+(?:\.\d+)?|an?|one|two|three|four|five)\s*(hours?|hrs?|minutes?|mins?))\s+(?:at|in|for)\s+(.{2,60}?)[.?!]*\s*$/);
  const move = t.match(/\bmove\s+(.{2,60}?)\s+to\s+(?:the\s+)?day\s*(\d{1,2})\b/), redo = /\b(regenerate|redo|re-?plan|re-?do|change|new plan for|different (?:plan|places|stops) (?:for|on))\s+(?:the\s+)?day\s*\d{1,2}\s*[.?!]*\s*$/.test(t);
  const sleep = raw.match(/\b(?:stay|sleep|halt|overnight|spend the night)\s+(?:overnight\s+|the night\s+)?(?:in|at)\s+([A-Za-z][A-Za-z .'-]{1,50}?)(?=\s+(?:on|for|instead|please)\b|[,.?!]|\s*$)/i);
  if (/\b(start over|reset|new conversation|forget (everything|that|all))\b/.test(t)) r.intent = 'reset';
  else if (/\b((already |have |'ve )+(been to|visited|seen|done|gone to)|i visited|i went to)\b/.test(t) && r.includeVisited === undefined && (r.destinationName || state.lastShown.length)) r.intent = 'visited';
  else if (fac && /\b(find|show|nearest|closest|nearby|near|along|where|need|any|search|locate)\b/.test(t)) { r.intent = 'facility'; r.facility = fac[0]; }
  else if (/\bnext (checkpoint|stop|place)\b/.test(t)) r.intent = 'next_stop';
  else if (/\b(how (much|far|long)|what).{0,30}\b(remain(s|ing)?|left|to go)\b|\bremaining (distance|journey)\b/.test(t)) r.intent = 'remaining';
  else if (versus) r.intent = 'compare';
  else if (has && visit) { r.intent = 'set_visit'; r.stopName = visit[4]!.trim(); r.visitMin = visit[1] === 'half an hour' ? 30 : Math.round((NUM[visit[2]!] ?? (visit[2] === 'an' ? 1 : +visit[2]!)) * (/^h/.test(visit[3]!) ? 60 : 1)); }
  else if (has && move) { r.intent = 'move_stop'; r.stopName = move[1]!.trim(); r.day = +move[2]!; }
  else if (has && redo) r.intent = 'redo_day';
  else if (has && sleep) { r.intent = 'set_overnight'; r.overnightName = sleep[1]!.trim(); r.destinationName = undefined; }
  else if (has && !r.budget && /\b(cost|costs|expens(e|es|ive)|how much (money|will|would|does)|budget)\b/.test(t) && !/\b(download|offline|package|app|zuii)\b/.test(t)) r.intent = 'cost';
  else if (has && removing && !r.avoidHighways) { r.intent = 'remove_stop'; r.stopName = removing[1]!.trim(); }
  else if (has && adding && r.includeVisited === undefined) { r.intent = 'add_stop'; r.stopName = adding[1]!.trim(); }
  else if (/\b(not interested|don'?t like|not (that|this) one|dislike|don'?t want to go|not keen)\b/.test(t)) r.intent = 'reject';
  else if (/\b(something (else|different|new)|(show|suggest|give)( me)? (others?|another|more|different|new)|other (options|destinations|places)|different (destinations?|places?|options?)|somewhere else|new options)\b/.test(t)) r.intent = 'different';
  else if (/\b(feasib|realistic|too (much|far|long|tiring)|is (it|this|that) (possible|doable|safe|practical)|can i (do|manage|make) (it|this|that)|doable)/.test(t)) r.intent = 'feasibility';
  else if (has && /\b(confirm|looks? good|save (it|this|the trip)|lock it|perfect|approve|go ahead)\b/.test(t)) r.intent = 'confirm';
  else {
    const constraint = r.days != null || r.maxKm != null || r.minKm != null || r.tags.length || r.avoidTags.length || r.routePref || r.avoidHighways != null || r.type || r.startDate || r.includeVisited != null || r.originName || r.departMin != null || r.budget || r.by;
    const asks = /\b(where|suggest|recommend|destinations?|places? to (go|ride|visit)|ideas?|somewhere|options)\b/.test(t);
    const wh = /^\s*(what|why|how|when|which|who|is|are|does|do|should|tell me)\b/.test(t);
    if (r.destinationName && !(wh && !constraint)) r.intent = 'plan';
    else if (asks && !(wh && !constraint && !/\b(go|ride)\b/.test(t))) r.intent = 'discover';
    else if (/^\s*(hi|hello|hey|namaste|good (morning|evening|afternoon))\b/.test(t) && !constraint) r.intent = 'greeting';
    else if (constraint) r.intent = state.awaiting === 'days' || state.destination || has ? 'refine' : 'discover';
    else if (/\bplan\b/.test(t)) r.intent = state.destination ? 'plan' : 'discover';
  }
  if (r.intent === 'question') r.destinationName = undefined;
  return r;
}

const nul = <T extends z.ZodType>(s: T) => s.nullish().catch(undefined).transform((v) => v ?? undefined);
const zAi = z.object({
  intent: z.enum(INTENTS), days: nul(z.number().int().min(1).max(21)), maxKm: nul(z.number().min(20).max(6000)), minKm: nul(z.number().min(10).max(6000)),
  day: nul(z.number().int().min(1).max(21)), departMin: nul(z.number().int().min(180).max(1080)), tags: z.array(z.enum(TAGS)).catch([]), avoidTags: z.array(z.enum(TAGS)).catch([]), dropTags: z.array(z.enum(TAGS)).catch([]), routePref: nul(z.enum(ROUTE_PREFS)), avoidHighways: nul(z.boolean()), type: nul(z.enum(JOURNEY_TYPES)),
  startDate: nul(z.iso.date()), includeVisited: nul(z.boolean()), originName: nul(z.string().max(60)), destinationName: nul(z.string().max(60)), stopName: nul(z.string().max(80)), facility: nul(z.enum(['fuel', 'food', 'stay', 'mechanic', 'medical'])),
});

/** The model only fills in a form. It never supplies places, distances or coordinates; those are resolved and checked afterwards. */
export async function interpret(text: string, state: ConvState, stops: string[], ai?: AiProvider, now = new Date()): Promise<Reading> {
  const base = readMessage(text, state, now);
  if (!ai) return base;
  const system = `You read messages from motorcycle riders and return one JSON object. Fields: intent (one of ${INTENTS.join(', ')}), days, maxKm, minKm, tags, avoidTags, dropTags (each from: ${TAGS.join(', ')}), routePref (${ROUTE_PREFS.join('|')}), avoidHighways, type (${JOURNEY_TYPES.join('|')}), startDate (YYYY-MM-DD), day (trip day number the message is about), departMin (departure time in minutes after midnight), includeVisited, originName, destinationName, stopName, facility (fuel|food|stay|mechanic|medical).
Only include what THIS message states or changes. Use null for anything not mentioned. Never invent a place, number or date. dropTags is for preferences the rider withdraws. "visited" means they say they have already been somewhere. "refine" means changing constraints of the current plan. "question" is for general questions.
Today is ${iso(now)}. Current state: ${JSON.stringify({ ...state, shown: undefined, lastShown: state.lastShown })}. Checkpoints in the current trip: ${JSON.stringify(stops)}.`;
  try {
    const a = zAi.parse(await ai.json(system, text));
    const named = (s?: string) => (s && text.toLowerCase().includes(s.toLowerCase().split(/[ ,(]/)[0]!) ? s : undefined); // a name the rider did not type is discarded
    return { ...base, ...Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined)), originName: named(a.originName) ?? base.originName, destinationName: named(a.destinationName) ?? base.destinationName, intent: EXACT.has(base.intent) ? base.intent : EXACT.has(a.intent) ? 'question' : a.intent, stopName: EXACT.has(base.intent) ? base.stopName : a.stopName ?? base.stopName, day: base.day ?? a.day, departMin: base.departMin ?? a.departMin, days: base.days ?? a.days, maxKm: base.maxKm ?? a.maxKm, startDate: base.startDate ?? a.startDate, tags: [...new Set([...base.tags, ...a.tags])].filter((x) => !a.avoidTags.includes(x)), avoidTags: [...new Set([...base.avoidTags, ...a.avoidTags])] } as Reading;
  } catch (e) { console.warn('[ai] fell back to built-in reading:', (e as Error).message); return base; }
}

/** Merge a reading into the running state. Constraints persist until the rider changes them. */
export function mergeState(s: ConvState, r: Reading): ConvState {
  const n: ConvState = structuredClone(s);
  for (const k of ['days', 'maxKm', 'minKm', 'routePref', 'avoidHighways', 'type', 'startDate', 'includeVisited', 'by'] as const) if (r[k] !== undefined) (n as any)[k] = r[k];
  if (n.minKm && n.maxKm && n.minKm > n.maxKm) { if (r.maxKm) n.minKm = undefined; else n.maxKm = undefined; }
  if (r.budget) n.budget = r.budget;
  n.avoidTags = [...new Set([...n.avoidTags, ...r.avoidTags])].filter((t) => !r.tags.includes(t));
  n.tags = [...new Set([...n.tags, ...r.tags])].filter((t) => !n.avoidTags.includes(t) && !r.dropTags.includes(t));
  return n;
}
