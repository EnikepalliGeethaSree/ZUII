import { z } from 'zod';

// Prices and timings from riders who have been there. Never mixed up with listed prices, and never shown with a name.
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time such as 09:30');
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
export const zReport = z.object({
  fee: z.number().min(0).max(10000).nullable().default(null), parking: z.number().min(0).max(2000).nullable().default(null),
  open: clock.nullable().default(null), close: clock.nullable().default(null), closedOn: z.array(z.number().int().min(0).max(6)).max(6).default([]), seenOn: z.iso.date(),
}).refine((r) => (r.open == null) === (r.close == null), 'Add both the opening and the closing time.').refine((r) => r.fee != null || r.parking != null || r.open != null || r.closedOn.length > 0, 'Add at least one thing you saw.');
export type ReportInput = z.infer<typeof zReport>;
export interface PlaceReport extends ReportInput { uid: string; at: string }
export interface Reported { amount: number; low: number; high: number; count: number; latest: string }
export interface PlaceFacts { fee?: Reported; parking?: Reported; hours?: { text: string; count: number; latest: string } }

const RECENT = 5, MAX_AGE_MS = 730 * 864e5;
const price = (rows: { v: number; on: string }[]): Reported | undefined => {
  if (!rows.length) return undefined;
  const s = rows.map((r) => r.v).sort((a, b) => a - b);
  return { amount: s[Math.floor(s.length / 2)]!, low: s[0]!, high: s.at(-1)!, count: rows.length, latest: rows[0]!.on }; // the middle report, so one wrong entry among several does not decide the price
};
const hm = (t: string) => { const [h, m] = t.split(':').map(Number) as [number, number]; return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; };
export const hoursText = (r: Pick<ReportInput, 'open' | 'close' | 'closedOn'>) => [r.open && r.close ? `${hm(r.open)} to ${hm(r.close)}` : '', r.closedOn.length ? `closed on ${[...r.closedOn].sort().map((d) => WEEKDAYS[d]).join(' and ')}` : ''].filter(Boolean).join(', ');

/** The last few reports from the past two years, newest first. */
export function factsFrom(reports: PlaceReport[], now = Date.now()): PlaceFacts {
  const list = reports.filter((r) => now - Date.parse(r.seenOn) < MAX_AGE_MS).sort((a, b) => b.seenOn.localeCompare(a.seenOn) || b.at.localeCompare(a.at));
  const of = (k: 'fee' | 'parking') => price(list.filter((r) => r[k] != null).slice(0, RECENT).map((r) => ({ v: r[k]!, on: r.seenOn })));
  const hours = list.map((r) => ({ t: hoursText(r), on: r.seenOn })).filter((h) => h.t).slice(0, RECENT), n = (t: string) => hours.filter((h) => h.t === t).length;
  const best = [...hours].sort((a, b) => n(b.t) - n(a.t))[0], fee = of('fee'), parking = of('parking'); // stable sort: ties go to the newest
  return { ...(fee ? { fee } : {}), ...(parking ? { parking } : {}), ...(best ? { hours: { text: best.t, count: n(best.t), latest: best.on } } : {}) };
}
export const reportedBy = (count: number) => (count === 1 ? 'reported by a rider' : `reported by ${count} riders`);
export const reportedPrice = (r: Reported) => (r.low === r.high ? (r.amount ? `₹${r.amount}` : 'free') : `₹${r.low} to ₹${r.high}`);
/** One line for a place, or nothing when no rider has reported it. */
export function factsLine(f?: PlaceFacts): { text: string; latest: string } | undefined {
  const parts = [f?.hours && { t: `Hours: ${f.hours.text}`, ...f.hours }, f?.fee && { t: `Entry: ${reportedPrice(f.fee)}`, ...f.fee }, f?.parking && { t: `Parking: ${reportedPrice(f.parking)}`, ...f.parking }].filter((x) => !!x);
  if (!parts.length) return undefined;
  return { text: `${parts.map((p) => p.t).join('. ')}. ${reportedBy(Math.max(...parts.map((p) => p.count))).replace(/^r/, 'R')}`, latest: parts.map((p) => p.latest).sort().at(-1)! };
}
