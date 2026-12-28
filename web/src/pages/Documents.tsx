import { useEffect, useMemo, useState } from 'react';
import { FileText, FilePlus2, Trash2 } from 'lucide-react';
import { useUser } from '../auth';
import { DOC_KINDS, DOC_MAX_MB, DOC_TYPES, listDocs, removeDoc, saveDoc, type DocKind, type WalletDoc } from '../offline';
import { Button, Choice, ErrorNote, Field, IconButton, niceDate, PageHead, RoadLoader, Sheet, Tick, today, useAction } from '../ui';

const KIND: Record<DocKind, string> = { ticket: 'Ticket', stay: 'Hotel booking', licence: 'Driving licence', rc: 'RC', insurance: 'Insurance', puc: 'PUC', id: 'Photo ID', other: 'Other' };
const ONE_TRIP: DocKind[] = ['ticket', 'stay'];
type TripRef = { id: string; name: string; journey?: { spec: { startDate?: string }; days: unknown[] } };

export function Documents() {
  return <main className="mx-auto max-w-3xl px-5 pt-4 pb-28 lg:pt-8"><PageHead back title="Tickets and documents" /><Wallet /></main>;
}
/** Reads and writes this phone's own storage only, so it works with no signal and nothing is uploaded. */
export function Wallet({ trip }: { trip?: TripRef }) {
  const user = useUser(), [all, setAll] = useState<WalletDoc[]>(), [add, setAdd] = useState(false), [view, setView] = useState<WalletDoc>(), [failed, setFailed] = useState(false);
  const load = () => listDocs(user.id).then(setAll, () => { setAll([]); setFailed(true); });
  useEffect(() => { void load(); }, [user.id]);
  if (!all) return <RoadLoader label="Opening storage" />;
  const start = trip?.journey?.spec.startDate, last = start ? new Date(Date.parse(start) + (trip!.journey!.days.length - 1) * 864e5).toISOString().slice(0, 10) : today();
  const groups = trip ? [['For this trip', all.filter((d) => d.tripId === trip.id)], ['Carry on every trip', all.filter((d) => !d.tripId)]] as const : [['Carry on every trip', all.filter((d) => !d.tripId)], ['Trip tickets and bookings', all.filter((d) => d.tripId)]] as const;
  return <div className="space-y-6"><p className="text-dust">Kept on this phone only and never uploaded. They open without signal. Keep the originals too: clearing browser data or losing the phone removes these copies.</p>
    {failed ? <ErrorNote>This browser does not allow storage, so documents cannot be kept here.</ErrorNote> : <Button kind="quiet" onClick={() => setAdd(true)}><FilePlus2 className="size-5" />Add a document</Button>}
    {groups.map(([title, list]) => list.length > 0 && <section key={title}><h3 className="mb-1 text-xl">{title}</h3><ul className="divide-y divide-seam">{list.map((d) => <li key={d.id}><button type="button" className="flex min-h-16 w-full items-center gap-4 py-3 text-left hover:text-ember" onClick={() => setView(d)}><FileText className="size-6 shrink-0 text-signal" /><span className="min-w-0 flex-1"><span className="block font-semibold">{KIND[d.kind]}</span><span className="block truncate text-sm text-dust">{[d.name, !trip && d.tripName].filter(Boolean).join(', ')}</span></span>{d.expiresOn && <span className={d.expiresOn < last ? 'text-sm font-medium text-flare' : 'text-sm text-dust'}>{d.expiresOn < today() ? 'Expired' : d.expiresOn < last ? 'Expires before you are back' : `Valid to ${niceDate(d.expiresOn)}`}</span>}</button></li>)}</ul></section>)}
    {add && <AddDoc trip={trip} ownerId={user.id} onClose={() => setAdd(false)} onDone={() => { setAdd(false); void load(); }} />}
    {view && <ViewDoc d={view} onClose={() => setView(undefined)} onGone={() => { setView(undefined); void load(); }} />}
  </div>;
}
function AddDoc({ trip, ownerId, onClose, onDone }: { trip?: TripRef; ownerId: string; onClose(): void; onDone(): void }) {
  const [kind, setKind] = useState<DocKind>(trip ? 'ticket' : 'licence'), [file, setFile] = useState<File>(), [exp, setExp] = useState(''), [only, setOnly] = useState(!!trip), a = useAction();
  const pick = (k: DocKind) => { setKind(k); setOnly(!!trip && ONE_TRIP.includes(k)); };
  const save = () => a.run('s', async () => {
    if (!file) throw new Error('Choose a photo or PDF first.');
    if (!DOC_TYPES.includes(file.type)) throw new Error('Use a photo (JPEG, PNG or WebP) or a PDF.');
    if (file.size > DOC_MAX_MB * 1048576) throw new Error(`Choose a file under ${DOC_MAX_MB} MB.`);
    try { await saveDoc({ id: crypto.randomUUID(), ownerId, tripId: only && trip ? trip.id : '', tripName: only ? trip?.name : undefined, kind, name: file.name.slice(0, 120), file: new Blob([await file.arrayBuffer()], { type: file.type }), expiresOn: exp || undefined, addedAt: new Date().toISOString() }); }
    catch { throw new Error('This phone has no room to keep that file.'); }
    await navigator.storage?.persist?.(); onDone();
  });
  return <Sheet title="Add a document" onClose={onClose}><div className="space-y-5"><Choice label="What is it?" options={DOC_KINDS.map((k) => ({ value: k, label: KIND[k] }))} value={kind} onChange={pick} />
    <Field label="Photo or PDF"><input type="file" accept={DOC_TYPES.join()} className="field py-2.5" onChange={(e) => setFile(e.target.files?.[0])} /></Field>
    {!ONE_TRIP.includes(kind) && <Field label="Valid until (optional)"><input type="date" className="field" value={exp} onChange={(e) => setExp(e.target.value)} /></Field>}
    {trip && <button type="button" role="switch" aria-checked={only} className="flex min-h-11 items-center gap-3 text-left" onClick={() => setOnly(!only)}><Tick on={only} />Only for this trip</button>}
    <ErrorNote>{a.error}</ErrorNote><Button className="w-full" busy={a.busy === 's'} disabled={!file} onClick={() => void save()}>Keep on this phone</Button></div></Sheet>;
}
function ViewDoc({ d, onClose, onGone }: { d: WalletDoc; onClose(): void; onGone(): void }) {
  const url = useMemo(() => URL.createObjectURL(d.file), [d]), [sure, setSure] = useState(false), pdf = d.file.type === 'application/pdf';
  return <Sheet title={KIND[d.kind]} wide onClose={onClose}><div className="space-y-4">{!pdf && <img src={url} alt={d.name} className="max-h-[65dvh] w-full rounded-lg object-contain" />}<div className="flex flex-wrap items-center gap-2"><a className={pdf ? 'btn-primary' : 'btn-quiet'} href={url} target="_blank" rel="noreferrer">{pdf ? 'Open PDF' : 'Open full size'}</a><a className="btn-line" href={url} download={d.name}>Save a copy</a>{sure ? <Button className="bg-flare" onClick={() => void removeDoc(d.id).then(onGone)}>Remove for good</Button> : <IconButton label="Remove document" onClick={() => setSure(true)}><Trash2 /></IconButton>}</div><p className="truncate text-sm text-dust">{d.name}</p></div></Sheet>;
}
