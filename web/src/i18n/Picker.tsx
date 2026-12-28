import { useState } from 'react';
import { Languages } from 'lucide-react';
import { cx, Sheet } from '../ui';
import { lang, LANGS, setLang } from './index';

export const langName = () => LANGS.find((l) => l.value === lang())!.label;
export function LanguagePicker() {
  const now = lang();
  return <div className="space-y-4"><ul className="space-y-2">{LANGS.map((l) => <li key={l.value}><button type="button" lang={l.value} aria-pressed={now === l.value} className={cx('flex min-h-14 w-full items-center rounded-lg border px-4 text-left text-lg', now === l.value ? 'border-signal bg-signal/10' : 'border-seam hover:border-dust')} onClick={() => (now === l.value ? undefined : setLang(l.value))}>{l.label}</button></li>)}</ul>
    <p className="text-sm text-dust">Hindi, Telugu and Kannada are new. The main screens are translated. Chat, place descriptions and some details stay in English.</p></div>;
}
export function LanguageButton() {
  const [open, setOpen] = useState(false);
  return <><button type="button" className="inline-flex min-h-11 items-center gap-2 px-2 text-[15px] font-medium" onClick={() => setOpen(true)}><Languages className="size-5" />{langName()}</button>{open && <Sheet title="Language" onClose={() => setOpen(false)}><LanguagePicker /></Sheet>}</>;
}
