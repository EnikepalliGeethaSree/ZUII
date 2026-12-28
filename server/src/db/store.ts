import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Collection =
  | 'accounts' | 'sessions' | 'profiles' | 'conversations' | 'trips' | 'expenses' | 'visitedDestinations' | 'savedDestinations'
  | 'rejectedDestinations' | 'payments' | 'entitlements' | 'journalPhotos' | 'groupLocations' | 'invites' | 'placeReports' | 'shares' | 'pushSubs' | 'sentReminders';
export type Doc = { id: string } & Record<string, any>;
export interface Where { field: string; value: string; op?: '==' | 'has' }

/** The only persistence surface the services see. SQLite for local use, Firestore in production. */
export interface Store {
  get<T = Doc>(c: Collection, id: string): Promise<T | undefined>;
  put<T extends { id: string }>(c: Collection, doc: T): Promise<T>;
  /** Fails (returns false) when the id is taken. */
  create<T extends { id: string }>(c: Collection, doc: T): Promise<boolean>;
  /** Atomic read-modify-write. Throwing inside `fn` aborts it. */
  update<T extends { id: string }>(c: Collection, id: string, fn: (cur: T | undefined) => T): Promise<T>;
  del(c: Collection, id: string): Promise<void>;
  list<T = Doc>(c: Collection, where: Where): Promise<T[]>;
}

export class SqliteStore implements Store {
  private db: DatabaseSync;
  constructor(dir: string) {
    if (dir !== ':memory:') mkdirSync(dir, { recursive: true });
    this.db = new DatabaseSync(dir === ':memory:' ? dir : join(dir, 'zuii.db'));
    this.db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS docs (c TEXT NOT NULL, id TEXT NOT NULL, owner TEXT, body TEXT NOT NULL, PRIMARY KEY (c, id)); CREATE INDEX IF NOT EXISTS docs_owner ON docs (c, owner);');
  }
  private read(c: string, id: string) {
    const r = this.db.prepare('SELECT body FROM docs WHERE c=? AND id=?').get(c, id) as { body: string } | undefined;
    return r && JSON.parse(r.body);
  }
  private write(c: string, doc: any) {
    this.db.prepare('INSERT INTO docs (c,id,owner,body) VALUES (?,?,?,?) ON CONFLICT(c,id) DO UPDATE SET owner=excluded.owner, body=excluded.body').run(c, doc.id, doc.ownerId ?? null, JSON.stringify(doc));
  }
  async get(c: Collection, id: string) { return this.read(c, id); }
  async put<T extends { id: string }>(c: Collection, doc: T) { this.write(c, doc); return doc; }
  async create<T extends { id: string }>(c: Collection, doc: T) {
    return this.db.prepare('INSERT OR IGNORE INTO docs (c,id,owner,body) VALUES (?,?,?,?)').run(c, doc.id, (doc as any).ownerId ?? null, JSON.stringify(doc)).changes === 1;
  }
  // Synchronous between read and write, so it is atomic within this process.
  async update<T extends { id: string }>(c: Collection, id: string, fn: (cur: T | undefined) => T) { const next = fn(this.read(c, id)); this.write(c, next); return next; }
  async del(c: Collection, id: string) { this.db.prepare('DELETE FROM docs WHERE c=? AND id=?').run(c, id); }
  async list<T>(c: Collection, w: Where): Promise<T[]> {
    const rows = w.field === 'ownerId'
      ? this.db.prepare('SELECT body FROM docs WHERE c=? AND owner=?').all(c, w.value)
      : w.op === 'has'
        ? this.db.prepare('SELECT body FROM docs WHERE c=? AND EXISTS (SELECT 1 FROM json_each(docs.body, ?) j WHERE j.value=?)').all(c, `$.${w.field}`, w.value)
        : this.db.prepare('SELECT body FROM docs WHERE c=? AND json_extract(body, ?)=?').all(c, `$.${w.field}`, w.value);
    return (rows as { body: string }[]).map((r) => JSON.parse(r.body));
  }
}
