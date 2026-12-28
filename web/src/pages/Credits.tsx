import { Logo, PageHead, RoadLoader, ErrorNote, useLoad } from '../ui';
import { SCENES } from '../scenes';
import type { PhotoCredit } from '@zuii/shared';

/** Every photographer and licence in one place, so the other screens stay clean. Opens without an account. */
export function Credits() {
  const l = useLoad<PhotoCredit[]>('/credits'), by = new Map<string, PhotoCredit[]>();
  for (const c of l.data ?? []) by.set(c.place, [...(by.get(c.place) ?? []), c]);
  return <main className="mx-auto max-w-3xl px-5 pt-6 pb-28">
    <Logo className="mb-6 w-24" />
    <PageHead title="Photo credits" back={true} />
    <p className="max-w-prose text-dust">Photos are from Wikimedia Commons, shared by the people below. They are resized, cropped and shaded to fit the screen. Destination text is from Wikipedia, CC BY-SA 4.0.</p>
    <Group title="Welcome screens" items={SCENES} />
    <ErrorNote>{l.error}</ErrorNote>{l.loading && <RoadLoader label="Loading" />}
    {[...by].map(([place, items]) => <Group key={place} title={place} items={items} />)}
  </main>;
}
const Group = ({ title, items }: { title: string; items: { name: string; credit: string; license: string; source: string }[] }) => <section className="mt-8"><h2 className="text-2xl">{title}</h2><ul className="mt-2 divide-y divide-seam">{items.map((x) => <li key={x.name + x.source}><a href={x.source} target="_blank" rel="noreferrer" className="block py-2.5 hover:underline"><span className="block">{x.name}</span><span className="block text-sm break-words text-dust">{x.credit}, {x.license}</span></a></li>)}</ul></section>;
