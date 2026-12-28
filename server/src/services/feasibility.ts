import { DEFAULT_FUEL_PRICE, fmtClock, fmtMin, type Experience, type Feasibility, type FuelPlan, type JourneyDay, type JourneySpec, type Motorcycle, type Profile } from '@zuii/shared';
import { hoursThere } from './planner';
import { destinationById, inSeason } from './catalogue';

const RIDE: Record<Experience, number> = { new: 300, regular: 420, seasoned: 540 };

export type Rider = Pick<Profile, 'experience' | 'motorcycle' | 'fuelPrice'>;
/** Comfortable riding minutes per day for this rider on this motorcycle. */
export function comfortableRide(r: Rider): number {
  const c = r.motorcycle?.category;
  return RIDE[r.experience ?? 'regular'] - (c === 'commuter' ? 60 : c === 'sports' ? 30 : 0);
}
export const dayCap = (r: Rider) => ({ new: 540, regular: 630, seasoned: 720 })[r.experience ?? 'regular'];

export function fuelPlan(km: number, r: Rider): FuelPlan | undefined {
  const m: Motorcycle | null | undefined = r.motorcycle;
  if (!m?.mileageKmpl) return undefined;
  const litres = km / m.mileageKmpl, rangeKm = m.tankLitres ? Math.round(m.tankLitres * m.mileageKmpl) : 0;
  const price = r.fuelPrice ?? DEFAULT_FUEL_PRICE;
  // Refuel with 20% in reserve, starting from a full tank.
  return { litres: Math.round(litres * 10) / 10, cost: Math.round(litres * price), pricePerLitre: price, priceAssumed: r.fuelPrice == null, rangeKm, refuelStops: rangeKm ? Math.max(0, Math.ceil(km / (rangeKm * 0.8)) - 1) : 0 };
}

export function assess(spec: JourneySpec, days: JourneyDay[], rider: Rider, daysNeeded: number): Feasibility {
  const max = comfortableRide(rider), riding = !spec.access || spec.access.rental, until = spec.access ? hoursThere(spec.access).until : Infinity;
  const reasons: string[] = [], suggestions: Feasibility['suggestions'] = [];
  let level = 0;
  const flag = (l: number, why: string) => { level = Math.max(level, l); reasons.push(why); };

  days.forEach((d, i) => {
    const n = days.length > 1 ? `Day ${i + 1}` : 'This ride';
    if (d.rideMin > max * 1.4 || d.rideMin > 660) flag(2, `${n} has ${fmtMin(d.rideMin)} ${riding ? 'in the saddle' : 'on the road'}. That is well past the ${fmtMin(max)} that suits your profile.`);
    else if (d.rideMin > max) flag(1, `${n} has ${fmtMin(d.rideMin)} of riding, above the ${fmtMin(max)} that suits your profile.`);
    if (i === days.length - 1 && d.legs.length && d.arriveMin > until) flag(2, `${n} gets back around ${fmtClock(d.arriveMin)}, too late for your ${spec.access!.by} home. Remove a stop or leave earlier.`);
    const late = d.arriveMin - d.sunsetMin;
    if (d.legs.length && late > 120) flag(2, `${n} would finish around ${fmtClock(d.arriveMin)}, long after sunset at ${fmtClock(d.sunsetMin)}.`);
    else if (d.legs.length && late > 0) flag(1, `${n} finishes around ${fmtClock(d.arriveMin)}, after sunset at ${fmtClock(d.sunsetMin)}.`);
  });
  const dest = destinationById(spec.destination.id);
  if (riding && dest?.terrain === 'high-mountain') {
    if ((rider.experience ?? 'regular') === 'new') flag(1, 'High-mountain roads are hard going for a newer rider.');
    if (!spec.access && ['sports', 'cruiser', 'commuter'].includes(rider.motorcycle?.category ?? '')) flag(1, `High-mountain roads can be rough, and a ${rider.motorcycle!.category} motorcycle is not built for them.`);
  }
  if (dest) {
    const month = spec.startDate ? Number(spec.startDate.slice(5, 7)) - 1 : new Date().getMonth();
    if (!inSeason(dest.bestMonths, month)) flag(dest.terrain === 'high-mountain' ? 1 : 0, `${dest.name} is usually best from ${dest.bestMonths.replace('-', ' to ')}. ${dest.terrain === 'high-mountain' ? 'Passes may be closed outside that window.' : 'Expect less settled weather.'}`);
  }
  const need = Math.max(daysNeeded, spec.days + 1);
  if (level > 0 && days.some((d) => d.rideMin > max || d.arriveMin > d.sunsetMin) && need <= 21) suggestions.push({ label: `Spread it over ${need} days`, edit: { op: 'setDays', days: need } });
  if (level > 0 && !spec.access && days.some((d) => d.rideMin > max)) suggestions.push({ label: 'Take a train and rent a bike there', edit: { op: 'setAccess', access: { by: 'train', rental: true } } });
  if (level > 0 && !spec.access && spec.type !== 'oneway') suggestions.push({ label: 'Ride one way only', edit: { op: 'setType', type: 'oneway' } });
  if (level > 0 && !spec.access && spec.routePref !== 'direct') suggestions.push({ label: 'Use the direct route', edit: { op: 'setRoutePref', routePref: 'direct' } });
  if (!reasons.length) reasons.push(`Every day stays within ${fmtMin(max)} ${riding ? 'of riding' : 'on the road'} and ends before sunset.`);
  return { rating: level === 2 ? 'not-recommended' : level === 1 ? 'demanding' : 'comfortable', reasons, suggestions };
}
