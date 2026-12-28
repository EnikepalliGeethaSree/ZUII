import type { Attraction, Facility, FacilityKind, LatLng, Place, PlaceInfo, RoadDistance, WeatherReport } from '@zuii/shared';

export interface RouteLeg { distanceKm: number; rideMin: number; path: LatLng[] }
export interface RouteOption { legs: RouteLeg[]; distanceKm: number; rideMin: number; path: LatLng[]; highwayShare?: number }
/** Road network access. Every distance a rider sees comes from here. */
export interface RouteProvider {
  id: 'google' | 'osm';
  /** Alternatives are only returned for a plain A to B request; both Google and OSRM have that limit. */
  routes(points: LatLng[], opts?: { avoidHighways?: boolean }): Promise<RouteOption[]>;
  distances(origin: LatLng, to: LatLng[]): Promise<(RoadDistance | null)[]>;
}
export interface PlaceProvider {
  id: 'google' | 'osm';
  geocode(q: string): Promise<Place[]>;
  townNear(p: LatLng): Promise<Place | null>;
  attractions(p: LatLng, radiusKm: number): Promise<Attraction[]>;
  facilities(kind: FacilityKind, around: LatLng[], radiusKm: number): Promise<Omit<Facility, 'distanceKm'>[]>;
}
export interface WeatherProvider { forecast(points: { day: number; date: string; place: Place }[]): Promise<WeatherReport> }
export interface AiProvider { json(system: string, user: string): Promise<unknown>; text(system: string, turns: { role: 'user' | 'assistant'; content: string }[]): Promise<string> }
/** Opening hours and fees for named places, keyed by the id given. Throws if the source could not be read. */
export type InfoProvider = (stops: { id: string; name: string; lat: number; lng: number }[]) => Promise<Record<string, PlaceInfo>>;
export interface Providers { routes: RouteProvider; places: PlaceProvider; weather: WeatherProvider; info?: InfoProvider; ai?: AiProvider }
