import type { Trip } from './model';
import { dayDate, fmtClock } from './journey';

/** `rain` reminders are only sent if the forecast for that day carries a warning. */
export interface Reminder { id: string; at: number; title: string; body: string; rain?: { day: number; date: string } }
const at = (date: string, time: string) => Date.parse(`${date}T${time}:00+05:30`); // trips are planned in Indian time
const shift = (date: string, days: number) => new Date(Date.parse(date) + days * 864e5).toISOString().slice(0, 10);
const clock = (local: string) => { const [h, m] = local.slice(11, 16).split(':').map(Number) as [number, number]; return fmtClock(h * 60 + m); };
const CARRY = ['Documents', 'Travel', 'Rented motorcycle'];

/** Everything worth a nudge for a confirmed trip, in time order. The same list is shown in the app and sent to the phone. */
export function remindersFor(t: Pick<Trip, 'status' | 'journey' | 'travel' | 'checklist'>): Reminder[] {
  const j = t.journey, start = j.spec.startDate, a = j.spec.access, out: Reminder[] = [], place = j.spec.destination.name;
  if (!start || (t.status !== 'confirmed' && t.status !== 'active')) return out;
  const went = a ? t.travel?.outAt : undefined, home = a ? t.travel?.homeAt : undefined, first = went && went.slice(0, 10) < start ? went.slice(0, 10) : start;
  const left = t.checklist.filter((c) => !c.done && CARRY.includes(c.group)).map((c) => c.label);
  if (left.length) out.push({ id: `pack-${first}`, at: at(shift(first, -2), '18:00'), title: `Pack for ${place}`, body: `Still to tick off: ${left.slice(0, 3).join(', ')}${left.length > 3 ? ` and ${left.length - 3} more` : ''}.` });
  const ride = (id: string, when: string, to: string) => {
    const eve = at(shift(when.slice(0, 10), -1), '18:00'), leaves = at(when.slice(0, 10), when.slice(11, 16));
    out.push({ id: `${id}-eve-${when}`, at: eve, title: `Your ${a!.by} ${to} is tomorrow`, body: `It leaves at ${clock(when)}. Keep your ticket and photo ID ready.` });
    out.push({ id: `${id}-soon-${when}`, at: leaves - 3 * 36e5, title: `Your ${a!.by} ${to} leaves at ${clock(when)}`, body: 'Three hours to go. Check its live status before you set off.' });
  };
  if (went) ride('out', went, `to ${place}`);
  else if (a) out.push({ id: `ticket-${start}`, at: at(shift(start, -2), '18:30'), title: `Check your ${a.by} to ${place}`, body: `Your trip starts there in 2 days${a.arriveMin != null ? `, at ${fmtClock(a.arriveMin)}` : ''}. Look at your ticket for when to leave home.` });
  else out.push({ id: `start-${start}`, at: at(shift(start, -1), '18:00'), title: `Your ride to ${place} is tomorrow`, body: `You planned to leave at ${fmtClock(j.days[0]!.departMin)}. Check tyres, fuel and lights tonight.` });
  if (home) ride('home', home, 'home');
  j.days.forEach((_, day) => { const date = dayDate(j, day)!; out.push({ id: `rain-${date}`, at: at(shift(date, -1), '19:00'), title: `Weather check for day ${day + 1}`, body: 'You hear from ZUII only if the forecast has a warning.', rain: { day, date } }); });
  return out.sort((x, y) => x.at - y.at);
}
