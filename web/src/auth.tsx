import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Auth } from 'firebase/auth';
import type { Profile, PublicConfig } from '@zuii/shared';
import { api, ApiError, loadConfig, wireAuth } from './api';
import { clearDocs, clearOffline } from './offline';
import { remindersOff } from './push';

const KEY = 'zuii.token', ME = 'zuii.me';
interface Session {
  config: PublicConfig; user: Profile | null; offline: boolean; setUser(p: Profile): void;
  login(email: string, password: string): Promise<void>; register(name: string, email: string, password: string): Promise<void>;
  google(): Promise<void>; reset(email: string): Promise<void>; logout(): Promise<void>; removeAccount(): Promise<void>;
}
const Ctx = createContext<Session>(null!);
export const useSession = () => useContext(Ctx);
export const useUser = () => useContext(Ctx).user!;

const FB: Record<string, string> = { 'auth/email-already-in-use': 'An account with this email already exists. Sign in instead.', 'auth/invalid-credential': 'That email and password do not match.', 'auth/weak-password': 'Use a longer password.', 'auth/too-many-requests': 'Too many attempts. Wait a few minutes.', 'auth/popup-closed-by-user': 'Google sign-in was closed before it finished.', 'auth/requires-recent-login': 'Sign in again before deleting your account.' };
const friendly = async <T,>(p: Promise<T>) => { try { return await p; } catch (e: any) { throw new Error(FB[e.code] ?? (e instanceof ApiError ? e.message : 'Sign-in failed. Try again.')); } };

export function SessionProvider({ children, fallback }: { children: ReactNode; fallback: (error?: string) => ReactNode }) {
  const [config, setConfig] = useState<PublicConfig>(), [fb, setFb] = useState<Auth>(), [error, setError] = useState<string>();
  const [user, setUserState] = useState<Profile | null>(null), [ready, setReady] = useState(false), [offline, setOffline] = useState(false);
  const setUser = (p: Profile | null) => { setUserState(p); if (p) localStorage.setItem(ME, JSON.stringify(p)); else localStorage.removeItem(ME); };
  const loadMe = async () => {
    try { setUser(await api.get<Profile>('/me')); setOffline(false); }
    catch (e) {
      const cached = localStorage.getItem(ME);
      if (e instanceof ApiError && e.status === 401) setUser(null);
      else if (cached) { setUserState(JSON.parse(cached)); setOffline(true); } // emergency details and downloads still work
      else throw e;
    }
  };
  useEffect(() => { (async () => {
    const c = await loadConfig();
    setConfig(c);
    if (c.auth === 'firebase') {
      const [{ initializeApp }, fa] = await Promise.all([import('firebase/app'), import('firebase/auth')]);
      const auth = fa.getAuth(initializeApp(c.firebase!));
      setFb(auth);
      wireAuth(async () => (await auth.currentUser?.getIdToken()) ?? null, () => setUser(null));
      await auth.authStateReady();
      if (auth.currentUser) await loadMe();
    } else {
      wireAuth(async () => localStorage.getItem(KEY), () => { localStorage.removeItem(KEY); setUser(null); });
      if (localStorage.getItem(KEY)) await loadMe();
    }
    setReady(true);
  })().catch((e) => setError(e.message)); }, []);
  useEffect(() => {
    const on = () => { if (user) void loadMe().catch(() => {}); }, off = () => setOffline(true);
    addEventListener('online', on); addEventListener('offline', off);
    return () => { removeEventListener('online', on); removeEventListener('offline', off); };
  }, [user]);

  const value = useMemo<Session | null>(() => config ? {
    config, user, offline, setUser,
    async login(email, password) {
      if (fb) await friendly(import('firebase/auth').then((m) => m.signInWithEmailAndPassword(fb, email, password)));
      else localStorage.setItem(KEY, (await api.post<{ token: string }>('/auth/login', { email, password })).token);
      await loadMe();
    },
    async register(name, email, password) {
      if (fb) await friendly(import('firebase/auth').then(async (m) => { const c = await m.createUserWithEmailAndPassword(fb, email, password); await m.updateProfile(c.user, { displayName: name }); await c.user.getIdToken(true); }));
      else localStorage.setItem(KEY, (await api.post<{ token: string }>('/auth/register', { name, email, password })).token);
      await loadMe();
    },
    async google() { await friendly(import('firebase/auth').then((m) => m.signInWithPopup(fb!, new m.GoogleAuthProvider()))); await loadMe(); },
    async reset(email) { await friendly(import('firebase/auth').then((m) => m.sendPasswordResetEmail(fb!, email))); },
    async logout() { await remindersOff(); if (fb) await fb.signOut(); else { await api.post('/auth/logout').catch(() => {}); localStorage.removeItem(KEY); } await clearOffline(); setUser(null); },
    async removeAccount() { const id = user?.id; await remindersOff(); await api.del('/me'); if (id) await clearDocs(id); if (fb) await fb.signOut().catch(() => {}); localStorage.removeItem(KEY); await clearOffline(); setUser(null); },
  } : null, [config, user, fb, offline]);

  if (!ready || !value) return fallback(error);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
