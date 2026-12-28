import type { Access, Experience, Place } from './model';

export type Way = 'ride' | 'train' | 'bus';
export const WAY_LABEL: Record<Way, string> = { ride: 'Ride there', train: 'Train', bus: 'Bus' };
/** What the server knows about getting somewhere. Train and bus times, fares and seats are not in here because no source is connected. */
export interface TravelFacts {
  road?: { km: number; rideMin: number }; comfortableMin: number; experience?: Experience; highMountain: boolean; mileageKmpl?: number;
  fuelPrice: number; fuelAssumed: boolean; weather?: string[]; hasMotorcycle: boolean;
}
export interface Fares { train?: number; bus?: number; rentalPerDay?: number }
export interface WayOption { by: Way; verdict: 'good' | 'stretch' | 'no' | 'depends'; why: string[]; costEach?: number; costNote: string }
export interface Comparison { options: WayOption[]; pick: Way; rental: boolean; headline: string; reason: string }

const hours = (m: number) => { const h = Math.round(m / 30) / 2; return `${h} hour${h === 1 ? '' : 's'}`; };
/** Compares only the cost of getting there, back and around, per person. Food, rooms and sights are left out because they apply either way. */
export function compareTravel(f: TravelFacts, days: number, fares: Fares = {}): Comparison {
  const max = f.comfortableMin, why: string[] = [];
  let verdict: WayOption['verdict'] = 'no', need = 0;
  if (!f.road) why.push('No road route was found.');
  else {
    const { km, rideMin } = f.road; need = Math.max(1, Math.ceil(rideMin / (max * 1.1)));
    why.push(`${Math.round(km)} km each way, about ${hours(rideMin)} of riding.`);
    if (days === 1) { verdict = rideMin * 2 <= max ? 'good' : rideMin * 2 <= max * 1.25 ? 'stretch' : 'no'; if (verdict !== 'good') why.push('There and back is a lot for one day.'); }
    else if (need * 2 > days) why.push(`Needs about ${need * 2} days on the road. You have ${days}.`);
    else { const there = days - need * 2; verdict = need === 1 ? 'good' : there >= need ? 'good' : 'stretch'; why.push(there > 0 ? `Leaves ${there} full ${there === 1 ? 'day' : 'days'} there.` : 'You ride both days, with sights along the way.'); }
    if (f.highMountain && f.experience === 'new') { if (verdict === 'good') verdict = 'stretch'; why.push('High-mountain roads are hard going for a newer rider.'); }
  }
  if (f.weather?.length) { if (verdict === 'good') verdict = 'stretch'; why.push(...f.weather); }
  if (!f.hasMotorcycle) why.push('You have not added a motorcycle to your profile.');
  const ride: WayOption = { by: 'ride', verdict, why, costEach: f.road && f.mileageKmpl ? Math.round(((f.road.km * 2) / f.mileageKmpl) * f.fuelPrice) : undefined, costNote: f.mileageKmpl ? `Fuel both ways${f.fuelAssumed ? ', at an estimated petrol price' : ''}` : 'Add your motorcycle mileage to see fuel cost' };
  const rental = !(f.highMountain && f.experience === 'new') && !f.weather?.length;
  const transit = (by: 'train' | 'bus'): WayOption => {
    const fare = fares[by], rent = rental ? fares.rentalPerDay : 0;
    return { by, verdict: 'depends', why: [`Your ${days} ${days === 1 ? 'day is' : 'days are'} spent there, with travel on top.`, `Check that a ${by} runs on your dates.`], costEach: fare != null && rent != null ? Math.round(fare * 2 + rent * days) : undefined, costNote: fare == null ? 'Add a ticket price to compare' : rent == null ? 'Add a rental price to compare' : rental ? 'Tickets both ways and bike rental' : 'Tickets both ways' };
  };
  const options = [ride, transit('train'), transit('bus')];
  const priced = options.slice(1).filter((o) => o.costEach != null).sort((x, y) => x.costEach! - y.costEach!), other = priced[0]?.by ?? 'train';
  const pick: Way = verdict === 'good' && f.hasMotorcycle ? 'ride' : verdict === 'stretch' && f.hasMotorcycle && !f.weather?.length ? 'ride' : other;
  const headline = pick === 'ride' ? (verdict === 'good' ? 'Ride it' : 'You can ride it, but it is a stretch') : rental ? 'Take a train or bus, and rent a bike there' : 'Take a train or bus';
  const reason = pick === 'ride' ? why.slice(0, 2).join(' ') : !f.hasMotorcycle && verdict === 'good' ? 'The ride is comfortable, but you have not added a motorcycle.' : why.slice(1).find((w) => !/^Leaves/.test(w)) ?? why[0]!;
  return { options, pick, rental, headline, reason };
}

const q = (p: Place) => encodeURIComponent(`${p.lat},${p.lng}`);
/** Where to look up what ZUII does not know. */
export const transitLinks = (from: Place, to: Place) => ({
  directions: `https://www.google.com/maps/dir/?api=1&origin=${q(from)}&destination=${q(to)}&travelmode=transit`,
  train: 'https://www.irctc.co.in/nget/train-search', bus: 'https://www.redbus.in/',
  rental: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`motorcycle rental near ${to.name}`)}`,
});
export const accessLabel = (a: Access) => `By ${a.by}${a.rental ? ', then a rented motorcycle' : ''}`;
