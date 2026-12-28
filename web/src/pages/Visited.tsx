import { useState } from 'react';
import { Link } from 'react-router';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import type { MarkedPlace, Place, VisitedPlace } from '@zuii/shared';
import { api } from '../api';
import { Button, Empty, ErrorNote, Field, IconButton, niceDate, Photo, PlacePicker, RoadLoader, Sheet, today, useAction, useLoad } from '../ui';

export function VisitedList() {
  const l = useLoad<{ visited: VisitedPlace[]; rejected: MarkedPlace[] }>('/places'), [add, setAdd] = useState(false), [edit, setEdit] = useState<VisitedPlace>(), a = useAction();
  if (!l.data) return l.error ? <ErrorNote>{l.error}</ErrorNote> : <RoadLoader label="Loading your places" />;
  return <div className="max-w-3xl space-y-10">
    <section><div className="mb-4 flex items-center justify-between gap-4"><h2 className="text-3xl">Places I've visited</h2><Button kind="quiet" onClick={() => setAdd(true)}><Plus className="size-5" />Add a place</Button></div>
      <ErrorNote>{a.error}</ErrorNote>
      {!l.data.visited.length ? <Empty title="Your map starts here">Add places you have already ridden to. ZUII will suggest somewhere new unless you ask to go back.</Empty> :
        <ul className="divide-y divide-seam">{l.data.visited.map((v) => <li key={v.id} className="flex items-center gap-3 py-4"><Photo photo={v.image} className="size-16 shrink-0 rounded-lg" /><div className="min-w-0 flex-1"><h3 className="truncate text-xl">{v.name}</h3><p className="text-sm text-dust">{[v.region, v.kind === 'checkpoint' && 'Checkpoint', v.visitedOn ? niceDate(v.visitedOn) : 'Date not set'].filter(Boolean).join(', ')}</p>{v.tripId ? <Link to={`/trips/${v.tripId}`} className="text-sm text-ember">{v.tripName}</Link> : <span className="text-sm text-dust">Added by you</span>}{v.notes && <p className="mt-1 text-[15px]">{v.notes}</p>}</div><IconButton label={`Edit ${v.name}`} onClick={() => setEdit(v)}><Pencil /></IconButton><IconButton label={`Remove ${v.name}`} onClick={() => void a.run(v.id, async () => { await api.del(`/places/visited/${v.id}`); l.reload(); })}><Trash2 /></IconButton></li>)}</ul>}
    </section>
    {l.data.rejected.length > 0 && <section><h2 className="mb-2 text-3xl">Not interested</h2><p className="mb-3 text-dust">ZUII does not suggest these.</p><ul className="flex flex-wrap gap-2">{l.data.rejected.map((r) => <li key={r.id}><button type="button" className="chip" onClick={() => void a.run(r.id, async () => { await api.del(`/places/rejected/${r.placeId}`); l.reload(); })}>{r.name}<span className="text-dust">Allow again</span></button></li>)}</ul></section>}
    {(add || edit) && <VisitSheet v={edit} onClose={() => { setAdd(false); setEdit(undefined); }} onSaved={l.reload} />}
  </div>;
}
function VisitSheet({ v, onClose, onSaved }: { v?: VisitedPlace; onClose(): void; onSaved(): void }) {
  const [place, setPlace] = useState<Place>(), [on, setOn] = useState(v?.visitedOn ?? ''), [notes, setNotes] = useState(v?.notes ?? ''), a = useAction();
  const save = async () => { if (await a.run('save', () => { const b = { visitedOn: on || undefined, notes }; return v ? api.patch(`/places/visited/${v.id}`, b) : api.post('/places/visited', { place, ...b }); })) { onSaved(); onClose(); } };
  return <Sheet title={v ? v.name : 'Add a visited place'} onClose={onClose}><div className="space-y-5">{!v && <PlacePicker value={place} onChange={setPlace} placeholder="Place you rode to" />}<Field label="Date (optional)"><input type="date" max={today()} className="field" value={on} onChange={(e) => setOn(e.target.value)} /></Field><Field label="Notes (optional)"><textarea className="field py-3" rows={3} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field><ErrorNote>{a.error}</ErrorNote><Button className="w-full" disabled={!v && !place} busy={a.busy === 'save'} onClick={() => void save()}>Save</Button></div></Sheet>;
}
