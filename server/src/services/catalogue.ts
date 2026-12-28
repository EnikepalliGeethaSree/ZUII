import type { Destination, PhotoCredit, Place } from '@zuii/shared';
import data from '../../data/destinations.json';

export const catalogue = data.destinations as unknown as Destination[];
const byId = new Map(catalogue.map((d) => [d.id, d]));
/** Who took each photo in the app, for the Photo credits page. */
export const photoCredits: PhotoCredit[] = catalogue.flatMap((d) => [d, ...d.attractions].flatMap((x) => (x.image ? [{ place: d.name, name: x.name, credit: x.image.credit, license: x.image.license, source: x.image.source }] : [])));
export const destinationById = (id?: string) => (id ? byId.get(id) : undefined);

const ALIASES: Record<string, string> = {
  coorg: 'coorg-madikeri', madikeri: 'coorg-madikeri', kodagu: 'coorg-madikeri', chikmagalur: 'chikkamagaluru', kodai: 'kodaikanal', udhagamandalam: 'ooty', araku: 'araku-valley',
  puducherry: 'pondicherry', pondy: 'pondicherry', mamallapuram: 'mahabalipuram', goa: 'goa-panaji', panjim: 'goa-panaji', panaji: 'goa-panaji', spiti: 'spiti-valley-kaza', kaza: 'spiti-valley-kaza',
  ladakh: 'leh', cherrapunji: 'sohra-cherrapunji', sohra: 'sohra-cherrapunji', cherrapunjee: 'sohra-cherrapunji', malvan: 'malvan-tarkarli', tarkarli: 'malvan-tarkarli', alleppey: 'alappuzha', alibag: 'alibaug',
  rann: 'dholavira-white-rann', dholavira: 'dholavira-white-rann', dharamshala: 'mcleod-ganj', mcleodganj: 'mcleod-ganj', dharamsala: 'mcleod-ganj', biligiriranga: 'br-hills', 'nandi hill': 'nandi-hills',
};
const norm = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
const NAMES: [string, Destination][] = [
  ...catalogue.map((d): [string, Destination] => [norm(d.name.replace(/\s*\(.*\)/, '')), d]),
  ...Object.entries(ALIASES).flatMap(([a, id]): [string, Destination][] => (byId.has(id) ? [[norm(a), byId.get(id)!]] : [])),
].sort((a, b) => b[0].length - a[0].length);

/** Every catalogue destination named in the text, in the order mentioned. */
export function findDestinations(text: string): Destination[] {
  let t = norm(text);
  const hits: [number, Destination][] = [];
  for (const [n, d] of NAMES) {
    const i = t.indexOf(n);
    if (i >= 0) { if (!hits.some((h) => h[1] === d)) hits.push([i, d]); t = t.slice(0, i) + ' '.repeat(1) + '#'.repeat(n.length - 2) + ' ' + t.slice(i + n.length); }
  }
  return hits.sort((a, b) => a[0] - b[0]).map((h) => h[1]);
}
export const asPlace = (d: Destination): Place => ({ id: d.id, name: d.name, region: d.region, lat: d.lat, lng: d.lng });

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function inSeason(best: string, month: number): boolean {
  const [a, b] = best.split('-').map((m) => MONTHS.indexOf(m)) as [number, number];
  return a <= b ? month >= a && month <= b : month >= a || month <= b;
}
