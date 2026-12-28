import { openDB, type IDBPDatabase } from 'idb';
import type { OfflinePackage } from '@zuii/shared';

export const DOC_KINDS = ['ticket', 'stay', 'licence', 'rc', 'insurance', 'puc', 'id', 'other'] as const;
export type DocKind = (typeof DOC_KINDS)[number];
/** Kept in this browser only. Nothing here is ever uploaded. `tripId` is empty for papers that go on every trip. */
export interface WalletDoc { id: string; ownerId: string; tripId: string; tripName?: string; kind: DocKind; name: string; file: Blob; expiresOn?: string; addedAt: string }

let conn: Promise<IDBPDatabase> | undefined;
const db = () => (conn ??= openDB('zuii', 2, {
  upgrade(d, from) { if (from < 1) d.createObjectStore('packages', { keyPath: 'trip.id' }); if (from < 2) d.createObjectStore('docs', { keyPath: 'id' }).createIndex('owner', 'ownerId'); },
  blocking(_c, _b, e) { (e.target as IDBDatabase).close(); conn = undefined; }, terminated() { conn = undefined; },
}).catch((e) => { conn = undefined; throw e; }));
export const savePackage = async (p: OfflinePackage) => { await (await db()).put('packages', p); };
export const getPackage = async (id: string): Promise<OfflinePackage | undefined> => (await db()).get('packages', id);
export const listPackages = async (): Promise<OfflinePackage[]> => (await db()).getAll('packages');
export const clearOffline = async () => { try { await (await db()).clear('packages'); } catch { /* storage unavailable */ } };

export const DOC_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
export const DOC_MAX_MB = 10;
export const listDocs = async (ownerId: string): Promise<WalletDoc[]> => (await (await db()).getAllFromIndex('docs', 'owner', ownerId)).sort((a, b) => b.addedAt.localeCompare(a.addedAt));
export const saveDoc = async (d: WalletDoc) => { await (await db()).put('docs', d); };
export const removeDoc = async (id: string) => { await (await db()).delete('docs', id); };
export const clearDocs = async (ownerId: string) => { try { for (const d of await listDocs(ownerId)) await removeDoc(d.id); } catch { /* storage unavailable */ } };
