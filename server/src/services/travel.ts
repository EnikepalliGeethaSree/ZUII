import { DEFAULT_FUEL_PRICE, type Place, type Profile, type TravelFacts } from '@zuii/shared';
import type { Providers } from '../providers/types';
import { destinationById } from './catalogue';
import { comfortableRide } from './feasibility';

/** Everything ZUII actually knows about getting there. A missing road or forecast is reported as unknown, never filled in. */
export const travelInfo = (p: Providers) => async (rider: Profile, from: Place, to: Place, startDate?: string): Promise<TravelFacts> => {
  const [roads, forecast] = await Promise.all([
    p.routes.distances(from, [to]),
    startDate ? p.weather.forecast([{ day: 0, date: startDate, place: to }]).catch(() => undefined) : undefined,
  ]);
  const w = forecast?.status === 'ok' ? forecast.days[0]?.warnings.filter((x) => /thunder|heavy rain|visibility|ice/i.test(x)) : undefined;
  return {
    road: roads[0] ? { km: roads[0].km, rideMin: roads[0].rideMin } : undefined, comfortableMin: comfortableRide(rider), experience: rider.experience, highMountain: destinationById(to.id)?.terrain === 'high-mountain',
    mileageKmpl: rider.motorcycle?.mileageKmpl, hasMotorcycle: !!rider.motorcycle, fuelPrice: rider.fuelPrice ?? DEFAULT_FUEL_PRICE, fuelAssumed: rider.fuelPrice == null, weather: w?.length ? w : undefined,
  };
};
export type TravelInfo = ReturnType<typeof travelInfo>;
