import { z } from 'zod';
import type { CostEstimate, CostInputs } from './cost';
import type { PlaceFacts } from './reports';

/** Where a fact came from. Rendered next to the number so estimates are never mistaken for verified data. */
export type Provenance = 'google' | 'osm' | 'wikipedia' | 'rider';

export const ROUTE_PREFS = ['direct', 'scenic', 'balanced', 'easy'] as const;
export const JOURNEY_TYPES = ['round', 'oneway', 'loop'] as const;
export const TAGS = ['mountains', 'ghats', 'coastal', 'peaceful', 'waterfalls', 'nature', 'history', 'photography', 'adventure', 'food', 'wildlife', 'desert', 'spiritual', 'scenic', 'weekend'] as const;
export const CATEGORIES = ['waterfall', 'viewpoint', 'lake', 'nature', 'historical', 'cultural', 'beach', 'wildlife', 'garden', 'adventure'] as const;
export const FACILITIES = ['fuel', 'food', 'stay', 'mechanic', 'medical'] as const;
export const EXPERIENCE = ['new', 'regular', 'seasoned'] as const;
export const BIKE_CATEGORIES = ['cruiser', 'sports', 'adventure', 'touring', 'commuter', 'other'] as const;
export const EXPENSE_CATEGORIES = ['fuel', 'food', 'accommodation', 'tolls', 'parking', 'entry', 'maintenance', 'other'] as const;

export type RoutePref = (typeof ROUTE_PREFS)[number];
export type JourneyType = (typeof JOURNEY_TYPES)[number];
export type Tag = (typeof TAGS)[number];
export type Category = (typeof CATEGORIES)[number];
export type FacilityKind = (typeof FACILITIES)[number];
export type Experience = (typeof EXPERIENCE)[number];

const lat = z.number().min(-90).max(90), lng = z.number().min(-180).max(180);
export const zPlace = z.object({ id: z.string().max(120).optional(), name: z.string().min(1).max(160), region: z.string().max(160).optional(), lat, lng });
export type Place = z.infer<typeof zPlace>;

export const zMotorcycle = z.object({
  brand: z.string().trim().min(1).max(60), model: z.string().trim().min(1).max(80),
  engineCc: z.number().min(40).max(3000).optional(), mileageKmpl: z.number().min(5).max(120).optional(),
  tankLitres: z.number().min(2).max(40).optional(), category: z.enum(BIKE_CATEGORIES),
});
export type Motorcycle = z.infer<typeof zMotorcycle>;

export const zContact = z.object({ name: z.string().trim().min(1).max(80), phone: z.string().trim().regex(/^\+?[0-9 ()-]{3,20}$/, 'Enter a valid phone number'), relation: z.string().trim().max(40).optional() });
export type EmergencyContact = z.infer<typeof zContact>;

export const zProfilePatch = z.object({
  name: z.string().trim().min(1).max(80), phone: z.string().trim().max(20), home: zPlace.nullable(),
  motorcycle: zMotorcycle.nullable(), experience: z.enum(EXPERIENCE), tags: z.array(z.enum(TAGS)).max(15),
  routePref: z.enum(ROUTE_PREFS), fuelPrice: z.number().min(20).max(500), contacts: z.array(zContact).max(5),
  medical: z.object({ bloodGroup: z.string().max(10).optional(), notes: z.string().max(500).optional() }), onboarded: z.boolean(),
}).partial();
export interface Profile {
  id: string; email: string; name: string; phone?: string; home?: Place | null; motorcycle?: Motorcycle | null; experience?: Experience;
  tags: Tag[]; routePref?: RoutePref; fuelPrice?: number; contacts: EmergencyContact[]; medical?: { bloodGroup?: string; notes?: string }; onboarded: boolean; createdAt: string;
}

export interface Photo { url: string; credit: string; license: string; source: string; landscape?: boolean }
export interface PhotoCredit { place: string; name: string; credit: string; license: string; source: string }
export interface Attraction { id: string; name: string; category: Category; lat: number; lng: number; description: string; image?: Photo; source: string }
export interface Destination {
  id: string; name: string; region: string; country: string; lat: number; lng: number; tags: Tag[];
  terrain: 'plains' | 'hills' | 'high-mountain' | 'coastal' | 'desert'; bestMonths: string; description: string; image?: Photo; attractions: Attraction[]; source: string;
}
export interface RoadDistance { km: number; rideMin: number; provider: 'google' | 'osm' }
export interface Recommendation { destination: Omit<Destination, 'attractions'> & { attractions: Pick<Attraction, 'id' | 'name' | 'category'>[] }; road?: RoadDistance; why: string[]; visited?: boolean; saved?: boolean }

// ---------- Journey: the single object the overview, itinerary, map, PDF and riding mode all read ----------
export type StopStatus = 'upcoming' | 'completed' | 'skipped';
export interface Checkpoint { id: string; name: string; category: Category; lat: number; lng: number; description: string; image?: Photo; visitMin: number; status: StopStatus; source: string }
export interface Leg { from: string; to: string; distanceKm: number; rideMin: number; geometry: string; highwayShare?: number; options: number }
export interface JourneyDay {
  start: Place; end: Place; stops: Checkpoint[]; legs: Leg[];
  distanceKm: number; rideMin: number; sightMin: number; breakMin: number; totalMin: number;
  departMin: number; arriveMin: number; sunsetMin: number; overnight: boolean;
  /** A place the day must pass through: the turnaround of a day trip, or the destination when the night is spent elsewhere. */
  via?: Place;
}
export interface Feasibility { rating: 'comfortable' | 'demanding' | 'not-recommended'; reasons: string[]; suggestions: { label: string; edit: Edit }[] }
export interface FuelPlan { litres: number; cost: number; pricePerLitre: number; priceAssumed: boolean; rangeKm: number; refuelStops: number }
/** Reaching the destination by train or bus. Times are the traveller's own ticket times, in minutes after midnight. */
export const zAccess = z.object({ by: z.enum(['train', 'bus']), rental: z.boolean(), arriveMin: z.number().int().min(0).max(1439).optional(), leaveMin: z.number().int().min(0).max(1439).optional() });
export type Access = z.infer<typeof zAccess>;
export interface JourneySpec {
  origin: Place; destination: Place; days: number; type: JourneyType; routePref: RoutePref; avoidHighways: boolean;
  startDate?: string; departMin: number; tags: Tag[]; excluded: string[];
  /** The days the rider asked for, when ZUII added nights on the way because the riding did not fit. */
  askedDays?: number;
  /** Visit lengths the rider chose, in minutes, by checkpoint id. */
  visits?: Record<string, number>;
  /** Set when the trip starts and ends at the destination instead of being ridden from the origin. */
  access?: Access;
}
/** Opening hours and fees as listed by a named source on a given day. Absent fields mean the source lists nothing. */
export interface PlaceInfo { hours?: string; fee?: { amount?: number; text: string }; source: string; url?: string; checkedAt: string }
export interface Journey {
  spec: JourneySpec; days: JourneyDay[];
  totals: { distanceKm: number; rideMin: number; sightMin: number; breakMin: number; totalMin: number };
  direction: string; feasibility: Feasibility; fuel?: FuelPlan; notes: string[]; provider: 'google' | 'osm'; generatedAt: string;
}

export const zEdit = z.discriminatedUnion('op', [
  z.object({ op: z.literal('removeStop'), stopId: z.string().max(160) }),
  z.object({ op: z.literal('addStop'), stopId: z.string().max(160), day: z.number().int().min(0).max(30).optional() }),
  z.object({ op: z.literal('moveStop'), stopId: z.string().max(160), day: z.number().int().min(0).max(30), position: z.number().int().min(0).max(20) }),
  z.object({ op: z.literal('setDays'), days: z.number().int().min(1).max(21) }),
  z.object({ op: z.literal('setType'), type: z.enum(JOURNEY_TYPES) }),
  z.object({ op: z.literal('setRoutePref'), routePref: z.enum(ROUTE_PREFS) }),
  z.object({ op: z.literal('setAvoidHighways'), value: z.boolean() }),
  z.object({ op: z.literal('setStartDate'), date: z.iso.date().nullable() }),
  z.object({ op: z.literal('setDeparture'), departMin: z.number().int().min(180).max(1080), day: z.number().int().min(0).max(30).optional() }),
  z.object({ op: z.literal('setVisit'), stopId: z.string().max(160), minutes: z.number().int().min(10).max(600) }),
  z.object({ op: z.literal('setOvernight'), day: z.number().int().min(0).max(30), place: zPlace, allNights: z.boolean().optional() }),
  z.object({ op: z.literal('setAccess'), access: zAccess.nullable() }),
  z.object({ op: z.literal('regenerateDay'), day: z.number().int().min(0).max(30) }),
]);
export type Edit = z.infer<typeof zEdit>;

export interface Member { uid: string; name: string; role: 'owner' | 'rider'; budget?: number; motorcycle?: string; experience?: Experience; tags: Tag[]; sharing: boolean }
export interface Poll { id: string; options: { id: string; name: string }[]; votes: Record<string, string>; open: boolean }
export interface Group { inviteCode: string; members: Member[]; poll?: Poll }
export interface Proposal { id: string; by: string; byName: string; summary: string[]; journey: Journey; approvals: string[]; needs: string[]; createdAt: string }
export interface ChecklistItem { id: string; label: string; group: string; done: boolean }
export type TripStatus = 'draft' | 'confirmed' | 'active' | 'completed';
export interface Trip {
  id: string; ownerId: string; memberIds: string[]; name: string; status: TripStatus; journey: Journey; checklist: ChecklistItem[];
  proposal?: Proposal | null; group?: Group | null; image?: Photo; createdAt: string; updatedAt: string; startedAt?: string; completedAt?: string;
  recordedKm: number; notes?: string; favourite?: boolean; revision: number;
  costs?: CostInputs; placeInfo?: Record<string, PlaceInfo>;
  /** When the traveller's own train or bus leaves, as local time. Only used for reminders. */
  travel?: { outAt?: string; homeAt?: string };
  /** Set while a view-only link is switched on. */
  shareCode?: string | null;
}
export type TripSummary = Pick<Trip, 'id' | 'name' | 'status' | 'image' | 'updatedAt' | 'completedAt' | 'recordedKm' | 'favourite'> & {
  origin: string; destination: string; days: number; distanceKm: number; rideMin: number; startDate?: string; by?: Access['by']; rating: Feasibility['rating']; isGroup: boolean; hasProposal: boolean;
};
export const tripSummary = (t: Trip): TripSummary => ({
  id: t.id, name: t.name, status: t.status, image: t.image, updatedAt: t.updatedAt, completedAt: t.completedAt, recordedKm: t.recordedKm, favourite: t.favourite,
  origin: t.journey.spec.origin.name, destination: t.journey.spec.destination.name, days: t.journey.days.length, distanceKm: t.journey.totals.distanceKm,
  rideMin: t.journey.totals.rideMin, startDate: t.journey.spec.startDate, by: t.journey.spec.access?.by, rating: t.journey.feasibility.rating, isGroup: !!t.group, hasProposal: !!t.proposal,
});

export const zExpense = z.object({ category: z.enum(EXPENSE_CATEGORIES), amount: z.number().positive().max(1e7), note: z.string().trim().max(120).default(''), date: z.iso.date(), shared: z.boolean().default(false), among: z.array(z.string().max(160)).max(20).optional() });
export interface Expense extends z.infer<typeof zExpense> { id: string; tripId: string; paidBy: string; paidByName: string; createdAt: string }

export interface VisitedPlace { id: string; placeId: string; name: string; region?: string; lat: number; lng: number; kind: 'destination' | 'checkpoint'; via: 'manual' | 'trip'; tripId?: string; tripName?: string; visitedOn?: string; notes?: string; image?: Photo; createdAt: string }
export interface MarkedPlace { id: string; placeId: string; name: string; region?: string; image?: Photo; createdAt: string }
export interface JournalPhoto { id: string; tripId: string; dataUrl: string; caption: string; createdAt: string }

export interface Facility { id: string; kind: FacilityKind; name: string; lat: number; lng: number; distanceKm: number; phone?: string; address?: string; provider: 'google' | 'osm' }
export interface DayWeather { day: number; date: string; place: string; tempMax: number; tempMin: number; rainMm: number; rainChance?: number; windKmh: number; visibilityKm?: number; code: number; summary: string; warnings: string[] }
export interface WeatherReport { status: 'ok' | 'no-date' | 'out-of-range' | 'unavailable'; provider?: string; fetchedAt?: string; days: DayWeather[]; message?: string; roadConditions: string }

// ---------- Conversation ----------
export interface ConvState {
  origin?: Place; destination?: Place; days?: number; maxKm?: number; minKm?: number; tags: Tag[]; avoidTags: Tag[]; routePref?: RoutePref; avoidHighways?: boolean;
  type?: JourneyType; startDate?: string; includeVisited?: boolean; by?: 'ride' | 'train' | 'bus'; budget?: { total?: number; perPerson?: number }; shown: string[]; lastShown: string[]; awaiting?: 'origin' | 'days' | 'destination'; tripId?: string;
}
export const emptyState = (): ConvState => ({ tags: [], avoidTags: [], shown: [], lastShown: [] });
export interface ChatMessage { id: string; role: 'rider' | 'zuii'; text: string; at: string; recommendations?: Recommendation[]; trip?: TripSummary; facilities?: Facility[]; changes?: string[]; chips?: string[] }
export interface Conversation { id: string; ownerId: string; title: string; state: ConvState; messages: ChatMessage[]; createdAt: string; updatedAt: string }

export type PaymentStatus = 'created' | 'paid' | 'failed';
export interface Payment { id: string; ownerId: string; tripId: string; tripName: string; orderId: string; paymentId?: string; amountPaise: number; currency: 'INR'; status: PaymentStatus; error?: string; createdAt: string; updatedAt: string }
export interface OfflinePackage { format: 'zuii-offline-trip'; version: 1; generatedAt: string; trip: Omit<Trip, 'proposal' | 'group' | 'memberIds' | 'ownerId' | 'shareCode'>; cost?: CostEstimate; reports?: Record<string, PlaceFacts>; emergency: { numbers: { label: string; number: string }[]; contacts: EmergencyContact[]; medical?: Profile['medical'] }; offline: string[]; needsInternet: string[]; attribution: string[] }

export interface PublicConfig {
  auth: 'firebase' | 'local'; firebase?: Record<string, string>; maps: 'google' | 'osm'; googleMapsKey?: string; ai: boolean; payments: boolean; razorpayKeyId?: string; pushKey?: string; downloadPricePaise: number;
}
export const DOWNLOAD_PRICE_PAISE = 900;
export const EMERGENCY_NUMBERS = [
  { label: 'All emergencies', number: '112' }, { label: 'Ambulance', number: '108' }, { label: 'Police', number: '100' }, { label: 'Highway helpline (NHAI)', number: '1033' },
];
