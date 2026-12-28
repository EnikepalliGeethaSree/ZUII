import { useCallback, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Check, LoaderCircle, LocateFixed, MapPin, X } from 'lucide-react';
import { useNavigate } from 'react-router';
import type { Photo as PhotoT, Place } from '@zuii/shared';
import { api, locate } from './api';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

export function Logo({ className }: { className?: string }) {
  return <svg viewBox="0 0 132 34" className={className} role="img" aria-label="ZUII"><g fill="none" stroke="currentColor" strokeWidth="5.500" strokeLinecap="round" strokeLinejoin="round"><path className="text-signal" stroke="currentColor" d="M4 5h22a4 4 0 0 1 2.900 6.800L6.500 28.800H32" /><path d="M47 5v15a9 9 0 0 0 9 9h5a9 9 0 0 0 9-9V5M89 5v24M108 5v24" /></g></svg>;
}
export const Spinner = ({ className = 'size-5' }) => <LoaderCircle className={cx('animate-spin', className)} aria-hidden />;

/** The wait indicator: a stretch of road going by. */
export const RoadLoader = ({ label }: { label: string }) => (
  <div className="flex flex-col items-center gap-3 py-14 text-dust" role="status">
    <svg viewBox="0 0 160 8" className="h-2 w-40"><path d="M0 4h160" stroke="var(--color-signal)" strokeWidth="4" className="roadline" /></svg><span className="text-sm">{label}</span>
  </div>
);

export function Button({ busy, kind = 'primary', className, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean; kind?: 'primary' | 'quiet' | 'line' }) {
  return <button type="button" {...p} disabled={p.disabled || busy} aria-busy={busy} className={cx({ primary: 'btn-primary', quiet: 'btn-quiet', line: 'btn-line' }[kind], className)}>{busy && <Spinner className="size-4" />}{children}</button>;
}

export function Photo({ photo, alt = '', className, eager }: { photo?: PhotoT; alt?: string; className?: string; eager?: boolean }) {
  const [bad, setBad] = useState(false);
  if (!photo || bad) return <div className={cx('grid place-items-center bg-panel text-seam', className)}><svg viewBox="0 0 64 64" className="size-16"><path d="M16 19h25a6 6 0 0 1 4.300 10.200L18 45h30" fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" /></svg></div>;
  return <img src={photo.url} alt={alt} loading={eager ? 'eager' : 'lazy'} decoding="async" onError={() => setBad(true)} className={cx('bg-panel object-cover', className)} />;
}

export function Sheet({ title, onClose, children, wide }: { title: string; onClose(): void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null), id = useId(), close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const last = document.activeElement as HTMLElement | null, el = ref.current!;
    el.focus(); document.body.style.overflow = 'hidden';
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current();
      if (e.key !== 'Tab') return;
      const f = [...el.querySelectorAll<HTMLElement>('a[href],button:not(:disabled),input,select,textarea')], a = f[0], z = f.at(-1);
      if (e.shiftKey && (document.activeElement === a || document.activeElement === el)) { e.preventDefault(); z?.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a?.focus(); }
    };
    addEventListener('keydown', key);
    return () => { removeEventListener('keydown', key); document.body.style.overflow = ''; last?.focus(); };
  }, []);
  return createPortal(
    <div className="fade fixed inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={id} className={cx('sheet flex max-h-[92dvh] w-full flex-col rounded-t-2xl bg-tar outline-none sm:rounded-2xl', wide ? 'sm:max-w-2xl' : 'sm:max-w-md')}>
        <header className="flex items-center justify-between gap-4 py-3 pr-3 pl-5"><h2 id={id} className="text-2xl">{title}</h2><IconButton label="Close" onClick={onClose}><X /></IconButton></header>
        <div className="overflow-y-auto px-5 pt-1 pb-[max(1.5rem,env(safe-area-inset-bottom))]">{children}</div>
      </div>
    </div>, document.body);
}

export const IconButton = ({ label, className, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) => <button type="button" aria-label={label} title={label} {...p} className={cx('grid size-11 shrink-0 place-items-center rounded-full text-chalk transition-colors hover:bg-panel [&_svg]:size-5', className)}>{children}</button>;
export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <label className="block"><span className="mb-1.5 block text-sm font-medium text-dust">{label}</span>{children}{hint && <span className="mt-1.5 block text-sm text-dust">{hint}</span>}</label>;
export const ErrorNote = ({ children }: { children?: ReactNode }) => children ? <p role="alert" className="rounded-lg bg-flare/12 px-4 py-3 text-[15px] text-flare">{children}</p> : null;

export function Choice<T extends string>({ label, options, value, onChange }: { label: string; options: readonly { value: T; label: string }[]; value?: NoInfer<T>; onChange(v: NoInfer<T>): void }) {
  return <fieldset><legend className="mb-2 text-sm font-medium text-dust">{label}</legend><div className="flex flex-wrap gap-2">{options.map((o) => <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)} className={cx('chip', value === o.value && 'chip-on')}>{o.label}</button>)}</div></fieldset>;
}
export const Empty = ({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) => <div className="rise mx-auto flex max-w-sm flex-col items-center gap-3 py-16 text-center"><h2 className="text-2xl">{title}</h2><p className="text-dust">{children}</p>{action}</div>;

export function PageHead({ title, back, actions, children }: { title: string; back?: string | true; actions?: ReactNode; children?: ReactNode }) {
  const nav = useNavigate();
  return <header className="mb-6"><div className="flex min-h-11 items-center gap-1">{back && <IconButton label="Back" className="-ml-3" onClick={() => (back === true ? nav(-1) : nav(back))}><ArrowLeft /></IconButton>}<h1 className="min-w-0 flex-1 text-4xl sm:text-5xl">{title}</h1>{actions}</div>{children}</header>;
}

export function useLoad<T>(path: string | null): { data?: T; error?: string; loading: boolean; reload(): void; set(v: T): void } {
  const [s, setS] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: !!path }), [n, setN] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    setS((x) => ({ ...x, loading: true, error: undefined }));
    api.get<T>(path).then((data) => live && setS({ data, loading: false }), (e) => live && setS((x) => ({ ...x, error: e.message, loading: false })));
    return () => { live = false; };
  }, [path, n]);
  return { ...s, reload: useCallback(() => setN((x) => x + 1), []), set: useCallback((data: T) => setS({ data, loading: false }), []) };
}
/** Runs an action with a busy flag and a readable error. */
export function useAction() {
  const [busy, setBusy] = useState<string | null>(null), [error, setError] = useState<string>();
  const run = useCallback(async (key: string, fn: () => Promise<unknown>) => { setBusy(key); setError(undefined); try { await fn(); return true; } catch (e) { setError((e as Error).message); return false; } finally { setBusy(null); } }, []);
  return { busy, error, run, setError };
}

export function PlacePicker({ value, onChange, placeholder = 'City or town', id }: { value?: Place | null; onChange(p: Place): void; placeholder?: string; id?: string }) {
  const [q, setQ] = useState(''), [open, setOpen] = useState(!value), [found, setFound] = useState<Place[]>(), a = useAction();
  const search = () => q.trim().length > 1 && void a.run('search', async () => setFound(await api.get<Place[]>(`/geocode?q=${encodeURIComponent(q.trim())}`)));
  const pick = (p: Place) => { onChange(p); setOpen(false); setFound(undefined); setQ(''); };
  const here = () => void a.run('here', async () => { const at = await locate(); const t = await api.get<Place | null>(`/reverse?lat=${at.lat}&lng=${at.lng}`).catch(() => null); pick({ name: 'Current location', ...t, ...at }); });
  if (!open && value) return <button type="button" onClick={() => setOpen(true)} className="field flex items-center gap-2 text-left"><MapPin className="size-4 shrink-0 text-signal" /><span className="flex-1 truncate">{value.name}{value.region && value.region !== value.name ? `, ${value.region}` : ''}</span><span className="text-sm text-dust">Change</span></button>;
  return <div className="space-y-2">
    <div className="flex gap-2"><input id={id} className="field min-w-0 flex-1" value={q} placeholder={placeholder} aria-label={placeholder} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); search(); } }} /><Button kind="quiet" busy={a.busy === 'search'} onClick={search}>Search</Button></div>
    <button type="button" onClick={here} className="inline-flex min-h-10 items-center gap-2 text-sm font-medium text-ember">{a.busy === 'here' ? <Spinner className="size-4" /> : <LocateFixed className="size-4" />}Use my location</button>
    {a.error && <ErrorNote>{a.error}</ErrorNote>}
    {found && <ul className="overflow-hidden rounded-lg bg-panel">{found.length ? found.map((p) => <li key={p.id}><button type="button" onClick={() => pick(p)} className="flex min-h-12 w-full items-center gap-2 px-4 py-2 text-left hover:bg-seam"><MapPin className="size-4 shrink-0 text-dust" /><span>{p.name}<span className="text-dust"> {p.region}</span></span></button></li>) : <li className="px-4 py-3 text-dust">No place by that name. Check the spelling or try the nearest town.</li>}</ul>}
  </div>;
}
export const Tick = ({ on }: { on: boolean }) => <span className={cx('grid size-6 shrink-0 place-items-center rounded-md border-2 transition-colors', on ? 'border-signal bg-signal text-asphalt' : 'border-dust/60')}>{on && <Check className="size-4" strokeWidth={3} />}</span>;
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const niceDate = (d?: string) => (d ? new Date(d.length === 10 ? `${d}T12:00` : d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
export const rupees = (n: number) => '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
