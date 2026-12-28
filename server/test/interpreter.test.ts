import { describe, expect, it } from 'vitest';
import { emptyState, type ConvState } from '@zuii/shared';
import { interpret, mergeState, readMessage } from '../src/services/interpreter';

const now = new Date(2026, 11, 28); // a Monday
const read = (t: string, s: Partial<ConvState> = {}) => readMessage(t, { ...emptyState(), ...s }, now);
const trip = { tripId: 't', destination: { name: 'Ooty', lat: 11, lng: 76 } };

describe('reading riders', () => {
  it.each<[string, Partial<ConvState>, object]>([
    ['I have this weekend free. Where can I go?', {}, { intent: 'discover', days: 2, startDate: '2027-01-02' }],
    ['Suggest destinations within 200 km.', {}, { intent: 'discover', maxKm: 200 }],
    ['I want a peaceful mountain ride.', {}, { intent: 'discover', tags: ['mountains', 'peaceful'] }],
    ['Plan a three-day trip to Kodaikanal.', {}, { intent: 'plan', days: 3, destinationName: 'Kodaikanal' }],
    ['Plan a 2 day trip from Chennai to Pondy', {}, { intent: 'plan', days: 2, originName: 'Chennai', destinationName: 'Pondicherry' }],
    ['Can we avoid highways?', trip, { intent: 'refine', avoidHighways: true }],
    ['Make the route more scenic.', trip, { intent: 'refine', routePref: 'scenic' }],
    ['Not interested in that destination.', {}, { intent: 'reject' }],
    ['Show me something different.', {}, { intent: 'different' }],
    ['Remove Doddabetta', trip, { intent: 'remove_stop', stopName: 'doddabetta' }],
    ['Can we skip this stop?', trip, { intent: 'remove_stop' }],
    ['Find fuel stations along the way.', trip, { intent: 'facility', facility: 'fuel' }],
    ['Find a mechanic', {}, { intent: 'facility', facility: 'mechanic' }],
    ['Show medical facilities', {}, { intent: 'facility', facility: 'medical' }],
    ['Find accommodation nearby', {}, { intent: 'facility', facility: 'stay' }],
    ['What is my next checkpoint?', trip, { intent: 'next_stop' }],
    ['How much of the journey remains?', trip, { intent: 'remaining' }],
    ["I've already been to Coorg", {}, { intent: 'visited', destinationName: 'Coorg (Madikeri)' }],
    ['somewhere quiet but no beaches', {}, { tags: ['peaceful'], avoidTags: ['coastal'] }],
    ['between 200 and 350 km', {}, { minKm: 200, maxKm: 350 }],
    ['I have three days free. I want a peaceful scenic motorcycle ride.', {}, { intent: 'discover', days: 3, tags: ['peaceful'], routePref: 'scenic' }],
    ['3 days', { awaiting: 'days', destination: trip.destination }, { intent: 'refine', days: 3 }],
    ['Is this realistic?', trip, { intent: 'feasibility' }],
    ['What gear should I carry?', {}, { intent: 'question' }],
    ['starting 12 January', trip, { startDate: '2027-01-12' }],
  ])('%s', (text, state, want) => expect(read(text, state)).toMatchObject(want));

  it('keeps both constraints across messages', () => {
    let s = mergeState(emptyState(), read('a destination within 250 km')); s = mergeState(s, read('somewhere peaceful'));
    expect(s).toMatchObject({ maxKm: 250, tags: ['peaceful'] });
    s = mergeState(s, read('make it 400 km')); expect(s).toMatchObject({ maxKm: 400, tags: ['peaceful'] });
  });

  it('discards invented names from the model and survives bad output', async () => {
    const ai = (o: unknown) => ({ json: async () => o, text: async () => '' });
    expect((await interpret('a quiet ride please', emptyState(), [], ai({ intent: 'plan', destinationName: 'Atlantis' }), now)).destinationName).toBeUndefined();
    expect(await interpret('within 200 km', emptyState(), [], ai('nonsense'), now)).toMatchObject({ intent: 'discover', maxKm: 200 });
  });
});
