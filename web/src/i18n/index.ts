/**
 * The interface is written in English. When another language is chosen, every piece of interface text is looked up in
 * words.ts as it is drawn; anything without a translation stays in English. See words.ts for how entries are written.
 */
export const LANGS = [{ value: 'en', label: 'English' }, { value: 'hi', label: 'हिन्दी' }, { value: 'te', label: 'తెలుగు' }, { value: 'kn', label: 'ಕನ್ನಡ' }] as const;
export type Lang = (typeof LANGS)[number]['value'];
export type Row = readonly [en: string, hi: string, te: string, kn: string];
const KEY = 'zuii.lang';
export const lang = (): Lang => { try { const v = localStorage.getItem(KEY); return LANGS.find((l) => l.value === v)?.value ?? 'en'; } catch { return 'en'; } };

let exact: Map<string, string> | undefined, patterns: { re: RegExp; to: string }[] = [], memo = new Map<string, string>();
const esc = (s: string) => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
export function useWords(rows: readonly Row[], l: Exclude<Lang, 'en'>) {
  const col = { hi: 1, te: 2, kn: 3 }[l] as 1 | 2 | 3;
  exact = new Map(); patterns = []; memo = new Map();
  for (const r of rows) {
    if (!r[0].includes('{')) { exact.set(r[0], r[col]); continue; }
    // {n} stands for a number, {0} and {1} for a name or a short phrase
    patterns.push({ to: r[col], re: new RegExp(`^${esc(r[0]).replace(/\{n\}/g, '(?<n>₹?[\\d.,]+)').replace(/\{([01])\}/g, '(?<g$1>.+?)')}$`) });
  }
}
export async function loadLang() {
  const l = lang();
  document.documentElement.lang = l;
  if (l === 'en') return;
  try { useWords((await import('./words')).WORDS, l); } catch { /* the words could not load, so stay in English */ }
}
export function tr(s: string): string {
  if (!exact || !s) return s;
  const hit = memo.get(s);
  if (hit !== undefined) return hit;
  const core = s.trim(), out = core ? look(core) : undefined, r = out === undefined ? s : s.replace(core, () => out);
  if (memo.size > 4000) memo.clear();
  memo.set(s, r);
  return r;
}
function look(core: string): string | undefined {
  const x = exact!.get(core);
  if (x !== undefined) return x;
  if (core.length > 200) return undefined;
  for (const p of patterns) { const g = core.match(p.re)?.groups; if (g) return p.to.replace(/\{([n01])\}/g, (_, k: string) => (k === 'n' ? g.n! : exact!.get(g[`g${k}`]!) ?? g[`g${k}`]!)); }
  return undefined;
}
export const setLang = (l: Lang) => { localStorage.setItem(KEY, l); location.reload(); };

const ATTRS = ['aria-label', 'placeholder', 'title', 'alt'] as const;
const flat = (x: unknown) => x == null || typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean';
/** Labels are translated on real page elements only, so translated text cannot reach the app's logic. Text children are translated everywhere, because library components such as links draw their own elements. */
export function translateProps(type: unknown, props: any) {
  if (!exact || !props || props.translate === 'no') return props;
  let next: any;
  if (typeof type === 'string') for (const k of ATTRS) if (typeof props[k] === 'string') { const v = tr(props[k]); if (v !== props[k]) (next ??= { ...props })[k] = v; }
  const c = props.children;
  if (typeof c === 'string') { const v = tr(c); if (v !== c) (next ??= { ...props }).children = v; }
  else if (Array.isArray(c)) {
    // "Day ", 2 is one phrase, so neighbouring text is looked up together and never in pieces
    let out: unknown[] | undefined;
    for (let i = 0; i < c.length; i++) {
      if (!flat(c[i])) continue;
      let end = i; while (end < c.length && flat(c[end])) end++;
      const text = c.slice(i, end).filter((x) => typeof x === 'string' || typeof x === 'number').join(''), v = tr(text);
      if (v !== text) { out ??= [...c]; out.fill(null, i, end); out[i] = v; }
      i = end;
    }
    if (out) (next ??= { ...props }).children = out;
  }
  return next ?? props;
}
