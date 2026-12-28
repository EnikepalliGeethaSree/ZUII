import PDFDocument from 'pdfkit';
import { accessLabel, dayDate, dayPath, daySchedule, dayTitle, EMERGENCY_NUMBERS, fmtClock, fmtMin, journeyPath, PREF_LABEL, TYPE_LABEL, factsLine, type CostEstimate, type OfflinePackage, type PlaceFacts, type Profile, type Trip } from '@zuii/shared';

export const WORKS_OFFLINE = ['Day-by-day itinerary and checkpoint details', 'Checkpoint coordinates', 'Cost estimate and breakdown', 'The saved route drawn as a line', 'Checklist', 'Emergency numbers and your contacts'];
export const NEEDS_INTERNET = ['Map background tiles', 'Turn-by-turn navigation and rerouting', 'Finding fuel, food, stays or mechanics', 'Weather', 'Changing the itinerary'];

export function offlinePackage(t: Trip, p: Profile, cost?: CostEstimate, reports?: Record<string, PlaceFacts>): OfflinePackage {
  const { costs: _c, proposal: _p, group: _g, memberIds: _m, ownerId: _o, shareCode: _s, ...trip } = t;
  return {
    format: 'zuii-offline-trip', version: 1, generatedAt: new Date().toISOString(), trip, cost, reports, emergency: { numbers: EMERGENCY_NUMBERS, contacts: p.contacts, medical: p.medical },
    offline: WORKS_OFFLINE, needsInternet: NEEDS_INTERNET, attribution: [t.journey.provider === 'google' ? 'Routes: Google' : 'Routes and places: OpenStreetMap contributors (ODbL), OSRM', 'Descriptions: Wikipedia (CC BY-SA 4.0)'],
  };
}

const rs = (n: number) => `Rs ${Math.round(n).toLocaleString('en-IN')}`;
const C = { ink: '#14110f', mute: '#6b625b', line: '#ddd6cf', orange: '#ea4e00' };
const clip = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n).replace(/\s+\S*$/, '') + '...');
const ascii = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[–—−]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/₹/g, 'Rs ').replace(/÷/g, '/').replace(/×/g, 'x').replace(/[^\x20-\x7e\n]/g, '');

export function tripPdf(t: Trip, p: Profile, cost: CostEstimate, reports: Record<string, PlaceFacts> = {}): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: 48, bufferPages: true, info: { Title: ascii(t.name), Author: 'ZUII' } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((ok, no) => { doc.on('data', (c) => chunks.push(c)); doc.on('end', () => ok(Buffer.concat(chunks))); doc.on('error', no); });
  const j = t.journey, L = 48, W = doc.page.width - 96, bottom = () => doc.page.height - 64;
  const room = (h: number) => { if (doc.y + h > bottom()) doc.addPage(); };
  const text = (s: string, o: { size?: number; bold?: boolean; color?: string; x?: number; w?: number; gap?: number } = {}) => doc.font(o.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(o.size ?? 10).fillColor(o.color ?? C.ink).text(ascii(s), o.x ?? L, doc.y, { width: o.w ?? W, lineGap: 2 }).moveDown(o.gap ?? 0.2);
  const heading = (s: string) => { room(80); doc.moveDown(0.8); text(s, { size: 15, bold: true, gap: 0.3 }); };

  doc.rect(0, 0, doc.page.width, 128).fill('#0c0a09');
  doc.font('Helvetica-Bold').fontSize(13).fillColor('#ff5a0a').text('ZUII', L, 34, { characterSpacing: 3 });
  doc.fontSize(24).fillColor('#fff').text(ascii(t.name), L, 58, { width: W, height: 30, ellipsis: true });
  doc.font('Helvetica').fontSize(10).fillColor('#c9c0b8').text(ascii(`${j.spec.access ? accessLabel(j.spec.access) : TYPE_LABEL[j.spec.type]}  |  ${j.days.length} day${j.days.length > 1 ? 's' : ''}  |  ${Math.round(j.totals.distanceKm)} km  |  ${fmtMin(j.totals.rideMin)} riding (estimate)${j.spec.startDate ? `  |  from ${j.spec.startDate}` : ''}`), L, 94);
  doc.y = 148;

  // Route sketch: the same geometry the app's map draws.
  const path = journeyPath(j).length > 1 ? journeyPath(j) : [j.spec.destination, j.spec.destination], k = Math.cos((path[0]!.lat * Math.PI) / 180);
  const xs = path.map((q) => q.lng * k), ys = path.map((q) => -q.lat);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), H = 190, s = Math.min((W - 40) / (Math.max(...xs) - x0 || 1), (H - 40) / (Math.max(...ys) - y0 || 1));
  const top = doc.y, ox = L + (W - (Math.max(...xs) - x0) * s) / 2, oy = top + (H - (Math.max(...ys) - y0) * s) / 2;
  const at = (q: { lat: number; lng: number }): [number, number] => [ox + (q.lng * k - x0) * s, oy + (-q.lat - y0) * s];
  doc.roundedRect(L, top, W, H, 6).fill('#f6f2ee');
  for (const d of j.days) { const pts = dayPath(d); if (pts.length < 2) continue; doc.moveTo(...at(pts[0]!)); for (const q of pts.slice(1)) doc.lineTo(...at(q)); doc.lineWidth(1.8).strokeColor(C.orange).stroke(); }
  for (const d of j.days) for (const c of d.stops) doc.circle(...at(c), 3).fillAndStroke('#fff', C.ink);
  for (const c of j.spec.access ? [j.spec.destination] : [j.spec.origin, j.spec.destination]) { const [x, y] = at(c); doc.circle(x, y, 4).fill(C.ink); doc.font('Helvetica-Bold').fontSize(9).fillColor(C.ink).text(ascii(c.name), Math.min(x + 7, L + W - 90), y - 4, { lineBreak: false }); }
  doc.y = top + H + 6;
  text('Route line only. This is not turn-by-turn navigation.', { size: 8, color: C.mute });

  heading('Overview');
  const rows: [string, string][] = [['Route', `${j.spec.origin.name} to ${j.spec.destination.name}${j.spec.access ? ` ${accessLabel(j.spec.access).toLowerCase()}` : `, heading ${j.direction.toLowerCase()}`}`], ['Preference', PREF_LABEL[j.spec.routePref] + (j.spec.avoidHighways ? ', avoiding highways' : '')], ['Riding / sights / breaks', `${fmtMin(j.totals.rideMin)} / ${fmtMin(j.totals.sightMin)} / ${fmtMin(j.totals.breakMin)}`], ['Feasibility', `${{ comfortable: 'Comfortable', demanding: 'Demanding', 'not-recommended': 'Not recommended' }[j.feasibility.rating]}. ${j.feasibility.reasons.join(' ')}`]];
  rows.push(['Cost (estimate)', `${rs(cost.total)} in all${cost.people > 1 ? `, ${rs(cost.perPerson)} per person` : ''}. See the breakdown below.`]);
  if (j.fuel?.rangeKm) rows.push(['Refuelling', `${j.fuel.refuelStops} stops on a ${j.fuel.rangeKm} km tank`]);
  for (const [a, b] of rows) { room(30); const y = doc.y; doc.font('Helvetica').fontSize(9).fillColor(C.mute).text(a, L, y, { width: 120 }); doc.y = y; text(b, { x: L + 130, w: W - 130, gap: 0.35 }); }
  for (const n of j.notes) { room(24); text(`Note: ${n}`, { size: 9, color: C.mute }); }

  j.days.forEach((d, i) => {
    heading(`Day ${i + 1}: ${dayTitle(j, i)}${dayDate(j, i) ? `, ${dayDate(j, i)}` : ''}`);
    text(`${Math.round(d.distanceKm)} km  |  riding ${fmtMin(d.rideMin)}  |  leave ${fmtClock(d.departMin)}, arrive about ${fmtClock(d.arriveMin)}  |  sunset ${fmtClock(d.sunsetMin)}`, { size: 9, color: C.mute, gap: 0.5 });
    for (const { leg: l, km, stop: c, arriveMin, breaks } of daySchedule(d)) {
      room(c ? 66 : 26);
      const y = doc.y;
      doc.font('Helvetica-Bold').fontSize(11).fillColor(C.orange).text(km.toFixed(1), L, y, { width: 50, align: 'right' });
      doc.y = y; text(l.to, { x: L + 64, w: W - 64, bold: true, size: 11, gap: 0.05 });
      text(`Arrive about ${fmtClock(arriveMin)}. ${l.distanceKm} km from ${l.from}, about ${fmtMin(l.rideMin)} riding${breaks.length ? `, with ${breaks.map((b) => (b.kind === 'lunch' ? `lunch around ${fmtClock(b.atMin)}` : `a ${b.min} min rest`)).join(' and ')}` : ''}`, { x: L + 64, w: W - 64, size: 9, color: C.mute, gap: 0.1 });
      if (c) { text(clip(c.description, 260), { x: L + 64, w: W - 64, size: 9, gap: 0.1 }); text(`${c.category}, allow ${fmtMin(c.visitMin)}  |  ${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}`, { x: L + 64, w: W - 64, size: 8, color: C.mute, gap: 0.1 }); const pi = t.placeInfo?.[c.id]; if (pi?.hours || pi?.fee) text(`${[pi.hours && `Hours: ${pi.hours}`, pi.fee && `Entry: ${pi.fee.text}`].filter(Boolean).join('  |  ')}  (${pi.source}, ${pi.checkedAt.slice(0, 10)})`, { x: L + 64, w: W - 64, size: 8, color: C.mute, gap: 0.1 }); const seen = factsLine(reports[c.id]); if (seen) text(`${seen.text}, latest ${seen.latest}`, { x: L + 64, w: W - 64, size: 8, color: C.mute, gap: 0.1 }); doc.moveDown(0.5); }
    }
    if (d.overnight) text(`Overnight: ${d.end.name}`, { bold: true });
  });

  heading('Estimated cost');
  const BASIS = { published: 'listed price', rider: 'reported by riders', yours: 'your figure', estimate: 'ZUII estimate', missing: 'not included' };
  const money = (a: string, note: string, b: string, bold = false) => { room(note ? 32 : 20); const y = doc.y; doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(10).fillColor(C.ink).text(b, L + W - 110, y, { width: 110, align: 'right' }); doc.y = y; text(a, { w: W - 130, bold, gap: 0.05 }); if (note) text(note, { w: W - 130, size: 8, color: C.mute, gap: 0.35 }); };
  for (const l of cost.lines) money(l.label, `${BASIS[l.basis]}${l.date ? `, ${l.date}` : ''}: ${l.note}`, l.basis === 'missing' ? '-' : rs(l.total));
  if (cost.contingency) money(`Contingency (${cost.contingencyPct}%)`, '', rs(cost.contingency));
  money('Total estimate', '', rs(cost.total), true);
  if (cost.people > 1) for (const r of cost.riders) money(r.name, '', rs(r.total));
  if (cost.missing.length) text(`Not included: ${cost.missing.join(', ')}.`, { size: 9, color: C.mute });
  for (const b of cost.budget) if (b.over) text(`Over the ${{ total: 'trip', perPerson: 'per person', food: 'food', fuel: 'fuel' }[b.kind]} budget of ${rs(b.limit)} by ${rs(b.over)}.`, { size: 9 });
  text('Estimates are for planning. They are not quotes, and real prices will differ.', { size: 8, color: C.mute });

  heading('Checklist');
  for (const g of [...new Set(t.checklist.map((c) => c.group))]) { room(40); text(g, { bold: true, size: 10 }); text(t.checklist.filter((c) => c.group === g).map((c) => `[${c.done ? 'x' : ' '}] ${c.label}`).join('    '), { size: 9, gap: 0.5 }); }
  heading('Emergency');
  text(EMERGENCY_NUMBERS.map((n) => `${n.label}: ${n.number}`).join('    '));
  if (p.contacts.length) text(p.contacts.map((c) => `${c.name}${c.relation ? ` (${c.relation})` : ''}: ${c.phone}`).join('    '));
  if (p.medical?.bloodGroup) text(`Blood group: ${p.medical.bloodGroup}`);
  if (p.medical?.notes) text(`Medical notes: ${p.medical.notes}`);
  heading('What works offline');
  text(`Offline: ${WORKS_OFFLINE.join('; ')}.`, { size: 9 }); text(`Needs internet: ${NEEDS_INTERNET.join('; ')}.`, { size: 9 });
  text(offlinePackage(t, p).attribution.join('. ') + '.', { size: 8, color: C.mute });

  const { count } = doc.bufferedPageRange();
  for (let i = 0; i < count; i++) { doc.switchToPage(i); doc.page.margins.bottom = 0; doc.font('Helvetica').fontSize(8).fillColor(C.mute).text(`ZUII  |  ${ascii(t.name)}  |  ${i + 1} / ${count}`, L, doc.page.height - 34, { width: W, align: 'center', lineBreak: false }); }
  doc.end();
  return done;
}
