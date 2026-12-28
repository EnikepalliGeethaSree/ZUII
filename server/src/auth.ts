import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Store } from './db/store';
import { AppError, bad, conflict } from './http';

export interface Identity { uid: string; email: string; name: string }
export interface AuthProvider { verify(token: string): Promise<Identity>; removeUser(uid: string): Promise<void> }

const kdf = promisify(scrypt) as (p: string, s: Buffer, n: number) => Promise<Buffer>;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const unauth = () => new AppError(401, 'signed_out', 'Your session has ended. Sign in again.');
const TTL = 30 * 864e5;

/** Email and password accounts for running ZUII without a Firebase project. */
export class LocalAuth implements AuthProvider {
  constructor(private store: Store) {}
  private async session(a: { id: string; uid: string; name: string }) {
    const token = randomBytes(32).toString('base64url');
    await this.store.put('sessions', { id: sha(token), ownerId: a.uid, email: a.id, name: a.name, exp: Date.now() + TTL });
    return { token };
  }
  async register(email: string, password: string, name: string) {
    const id = email.toLowerCase(), salt = randomBytes(16), hash = await kdf(password, salt, 64);
    const acc = { id, uid: randomUUID(), ownerId: '', name, salt: salt.toString('hex'), hash: hash.toString('hex') };
    acc.ownerId = acc.uid;
    if (!(await this.store.create('accounts', acc))) throw conflict('An account with this email already exists. Sign in instead.', 'email_taken');
    return this.session(acc);
  }
  async login(email: string, password: string) {
    const a: any = await this.store.get('accounts', email.toLowerCase());
    const hash = await kdf(password, Buffer.from(a?.salt ?? '00', 'hex'), 64); // same work whether or not the account exists
    if (!a || !timingSafeEqual(hash, Buffer.from(a.hash, 'hex'))) throw new AppError(401, 'bad_credentials', 'That email and password do not match.');
    return this.session(a);
  }
  async logout(token: string) { await this.store.del('sessions', sha(token)); }
  async verify(token: string) {
    const s: any = await this.store.get('sessions', sha(token));
    if (!s || s.exp < Date.now()) throw unauth();
    return { uid: s.ownerId, email: s.email, name: s.name };
  }
  async removeUser(uid: string) {
    for (const c of ['accounts', 'sessions'] as const) for (const d of await this.store.list<{ id: string }>(c, { field: 'ownerId', value: uid })) await this.store.del(c, d.id);
  }
}

export async function firebaseServices(serviceAccountJson: string) {
  const { initializeApp, cert } = await import('firebase-admin/app');
  const { getAuth } = await import('firebase-admin/auth');
  const { getFirestore } = await import('firebase-admin/firestore');
  let account;
  try { account = JSON.parse(serviceAccountJson); } catch { throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON in .env is not valid JSON. Paste the whole file and wrap it in single quotes: '{ ... }'"); }
  const app = initializeApp({ credential: cert(account) });
  const auth = getAuth(app);
  const provider: AuthProvider = {
    async verify(token) {
      try { const t = await auth.verifyIdToken(token, true); return { uid: t.uid, email: t.email ?? '', name: t.name ?? '' }; } catch { throw unauth(); }
    },
    removeUser: (uid) => auth.deleteUser(uid),
  };
  return { auth: provider, firestore: getFirestore(app) };
}

export const requireLocal = (a: AuthProvider): LocalAuth => { if (a instanceof LocalAuth) return a; throw bad('Sign-in is handled by Firebase.'); };
