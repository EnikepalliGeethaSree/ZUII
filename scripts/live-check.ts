/** Plans real trips against the live routing services and prints them. Run: npm run test:live */
import { allStops, fmtClock, fmtMin, validateJourney, type JourneySpec } from '../shared/src/index';
import { googleSetup, loadEnv } from '../server/src/env';
import { googlePlaces, googleRoutes } from '../server/src/providers/google';
import { osmPlaces, osrmRoutes } from '../server/src/providers/osm';
import { openMeteo } from '../server/src/providers/weather';
import { asPlace, destinationById } from '../server/src/services/catalogue';
import { alongDay, nearby } from '../server/src/services/facilities';
import { createPlanner } from '../server/src/services/planner';

const env = loadEnv(), google = googleSetup(env).on;
const p = { routes: google ? googleRoutes(env, fetch, osrmRoutes(env, fetch)) : osrmRoutes(env, fetch), places: google ? googlePlaces(env, fetch) : osmPlaces(env, fetch), weather: openMeteo(env, fetch) };
const planner = createPlanner(p);
const origin = (await p.places.geocode('Bengaluru'))[0]!;
console.log('Origin', origin);
const run = async (id: string, o: Partial<JourneySpec>) => {
  const destination = destinationById(id) ? asPlace(destinationById(id)!) : (await p.places.geocode(id))[0]!;
  const j = await planner.plan({ origin, destination, days: 3, type: 'round', routePref: 'balanced', avoidHighways: false, departMin: 390, tags: [], excluded: [], ...o }, { experience: 'regular' });
  console.log(`\n== ${destination.name} ${JSON.stringify(o)}: ${j.totals.distanceKm} km, ${fmtMin(j.totals.rideMin)}, ${allStops(j).length} stops, ${j.feasibility.rating}; errors: ${validateJourney(j).length}`);
  j.days.forEach((d, i) => console.log(`  Day ${i + 1} ${d.start.name} > ${d.stops.map((s) => s.name).join(' > ')} > ${d.end.name} | ${d.distanceKm} km ${fmtMin(d.rideMin)} | back by ${fmtClock(d.arriveMin)}`));
  console.log('  ', [...j.feasibility.reasons, ...j.notes].join('\n   '));
  return j;
};
const j = await run('kodaikanal', {});
await run('nandi-hills', { days: 1 });
await run('coorg-madikeri', { type: 'loop', routePref: 'scenic', avoidHighways: true });
await run('yelagiri', { days: 2 });
await run('leh', { days: 12, type: 'oneway' });
await run('Sakleshpur', { days: 2 });
console.log('\nFuel along day 1:', (await alongDay(p, 'fuel', j, 0)).slice(0, 5).map((f) => `${f.name} @${f.distanceKm} km`));
console.log('Mechanics near Kodaikanal:', (await nearby(p, 'mechanic', j.spec.destination)).slice(0, 3).map((f) => `${f.name} ${f.distanceKm} km`));
