import type { Journey, JourneyDay, Photo, Place, Trip } from './model';
import { decodePolyline, encodePolyline, haversineKm, type LatLng } from './geo';

/** What anyone with a share link can see. Built field by field, so nothing new on a trip is ever shared by accident. */
export interface SharedTrip { name: string; by: string; confirmed: boolean; image?: Photo; journey: Journey; hiddenKm: number }
export const HIDE_START_KM = 3;

/** Removes the exact start (often someone's home) and everything that says where the rider is now. */
export function sharedView(t: Trip, by: string): SharedTrip {
  const j = t.journey, O = j.spec.origin, near = (p: LatLng) => haversineKm(p, O) < HIDE_START_KM;
  const path = j.days.flatMap((d) => d.legs.flatMap((l) => decodePolyline(l.geometry))), edge = path.find((p) => !near(p)) ?? j.spec.destination;
  const blur = (p: Place): Place => ({ name: p.name, ...(p.region ? { region: p.region } : {}), ...(near(p) ? { lat: edge.lat, lng: edge.lng } : { lat: p.lat, lng: p.lng }) });
  const days = j.days.map((d): JourneyDay => ({
    start: blur(d.start), end: blur(d.end), ...(d.via ? { via: blur(d.via) } : {}),
    stops: d.stops.map((s) => ({ id: s.id, name: s.name, category: s.category, lat: s.lat, lng: s.lng, description: s.description, image: s.image, visitMin: s.visitMin, source: s.source, status: 'upcoming' })),
    legs: d.legs.map((l) => ({ from: l.from, to: l.to, distanceKm: l.distanceKm, rideMin: l.rideMin, highwayShare: l.highwayShare, options: l.options, geometry: encodePolyline(decodePolyline(l.geometry).filter((p) => !near(p))) })),
    distanceKm: d.distanceKm, rideMin: d.rideMin, sightMin: d.sightMin, breakMin: d.breakMin, totalMin: d.totalMin, departMin: d.departMin, arriveMin: d.arriveMin, sunsetMin: d.sunsetMin, overnight: d.overnight,
  }));
  const s = j.spec;
  return {
    name: t.name, by: by.trim().split(/\s+/)[0] || 'A rider', confirmed: t.status !== 'draft', image: t.image, hiddenKm: !s.access ? HIDE_START_KM : 0,
    journey: {
      spec: { origin: blur(O), destination: { name: s.destination.name, ...(s.destination.region ? { region: s.destination.region } : {}), lat: s.destination.lat, lng: s.destination.lng }, days: s.days, type: s.type, routePref: s.routePref, avoidHighways: s.avoidHighways, startDate: s.startDate, departMin: s.departMin, tags: [], excluded: [], ...(s.access ? { access: s.access } : {}) },
      days, totals: j.totals, direction: j.direction, feasibility: { rating: j.feasibility.rating, reasons: [], suggestions: [] }, notes: [], provider: j.provider, generatedAt: j.generatedAt,
    },
  };
}
