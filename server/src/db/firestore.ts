import type { Firestore } from 'firebase-admin/firestore';
import type { Collection, Store, Where } from './store';

const clean = <T>(v: T): T => JSON.parse(JSON.stringify(v)); // Firestore rejects undefined

export class FirestoreStore implements Store {
  constructor(private fs: Firestore) {}
  async get(c: Collection, id: string) { return (await this.fs.collection(c).doc(id).get()).data() as any; }
  async put<T extends { id: string }>(c: Collection, doc: T) { await this.fs.collection(c).doc(doc.id).set(clean(doc)); return doc; }
  async create<T extends { id: string }>(c: Collection, doc: T) {
    try { await this.fs.collection(c).doc(doc.id).create(clean(doc)); return true; }
    catch (e: any) { if (e.code === 6) return false; throw e; }
  }
  async update<T extends { id: string }>(c: Collection, id: string, fn: (cur: T | undefined) => T) {
    const ref = this.fs.collection(c).doc(id);
    return this.fs.runTransaction(async (tx) => { const next = fn((await tx.get(ref)).data() as T | undefined); tx.set(ref, clean(next)); return next; });
  }
  async del(c: Collection, id: string) { await this.fs.collection(c).doc(id).delete(); }
  async list<T>(c: Collection, w: Where) {
    const s = await this.fs.collection(c).where(w.field, w.op === 'has' ? 'array-contains' : '==', w.value).get();
    return s.docs.map((d) => d.data() as T);
  }
}
