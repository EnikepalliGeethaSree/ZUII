import type { SharedTrip } from '@zuii/shared';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** Adds the trip's name and photo for link previews in WhatsApp. The page itself is the normal app. */
export function sharePage(html: string, t?: SharedTrip): string {
  if (!t) return html;
  const j = t.journey, n = j.days.length, title = esc(`${t.name} – ${n} ${n === 1 ? 'day' : 'days'}`), text = esc(`${t.by}'s trip on ZUII: ${Math.round(j.totals.distanceKm)} km, ${j.days.reduce((k, d) => k + d.stops.length, 0)} stops.`);
  const tags = `<title>${title}</title><meta name="robots" content="noindex" /><meta property="og:type" content="website" /><meta property="og:title" content="${title}" /><meta property="og:description" content="${text}" />${t.image?.url.startsWith('https://') ? `<meta property="og:image" content="${esc(t.image.url)}" />` : ''}`;
  return html.replace(/<title>[^<]*<\/title>/, () => tags);
}
