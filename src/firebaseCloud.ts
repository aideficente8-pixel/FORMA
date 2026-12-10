import { initializeApp, getApps, deleteApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
  setPersistence,
  browserLocalPersistence,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  doc,
  runTransaction,
  onSnapshot,
  type Firestore,
} from 'firebase/firestore';
import type { Database } from './types';
import { mergeDatabases, stripDeviceOnlyFields, canonicalSyncFingerprint } from './syncEngine';

export type FirebaseWebConfig = {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
};

export type CloudUser = {
  uid: string;
  email: string;
};

const STORAGE_CONFIG_KEY = 'forma-firebase-config-v1';
const MAX_PAYLOAD_BYTES = 900_000; // stay safely under Firestore's 1 MiB document limit

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let cachedDb: Firestore | null = null;
let cachedConfigKey = '';

function readEnvConfig(): FirebaseWebConfig | null {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env || {};
  const apiKey = String(env.VITE_FIREBASE_API_KEY || '').trim();
  const authDomain = String(env.VITE_FIREBASE_AUTH_DOMAIN || '').trim();
  const projectId = String(env.VITE_FIREBASE_PROJECT_ID || '').trim();
  const appId = String(env.VITE_FIREBASE_APP_ID || '').trim();
  if (!apiKey || !authDomain || !projectId || !appId) return null;
  return {
    apiKey,
    authDomain,
    projectId,
    storageBucket: String(env.VITE_FIREBASE_STORAGE_BUCKET || '').trim() || undefined,
    messagingSenderId: String(env.VITE_FIREBASE_MESSAGING_SENDER_ID || '').trim() || undefined,
    appId,
  };
}

export function isEnvFirebaseConfigured(): boolean {
  return readEnvConfig() !== null;
}

export function readStoredFirebaseConfig(): FirebaseWebConfig | null {
  try {
    const raw = localStorage.getItem(STORAGE_CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.apiKey && parsed?.authDomain && parsed?.projectId && parsed?.appId) {
      return parsed as FirebaseWebConfig;
    }
  } catch {}
  return null;
}

export function getFirebaseConfig(): FirebaseWebConfig | null {
  return readEnvConfig() || readStoredFirebaseConfig();
}

/**
 * Accepts either valid JSON or a raw JS `const firebaseConfig = { apiKey: "...", ... };` snippet pasted from Firebase Console.
 */
export function parseFirebaseConfigSnippet(input: string): FirebaseWebConfig {
  const trimmed = (input || '').trim();
  if (!trimmed) throw new Error('Incolla il blocco firebaseConfig dalla Console Firebase');

  const extract = (key: string): string | undefined => {
    const re = new RegExp(`["']?${key}["']?\\s*:\\s*["']([^"']+)["']`);
    const m = trimmed.match(re);
    return m?.[1]?.trim();
  };

  let parsed: Partial<FirebaseWebConfig> = {};
  try {
    const obj = JSON.parse(trimmed);
    if (obj && typeof obj === 'object') parsed = obj;
  } catch {
    parsed = {
      apiKey: extract('apiKey'),
      authDomain: extract('authDomain'),
      projectId: extract('projectId'),
      storageBucket: extract('storageBucket'),
      messagingSenderId: extract('messagingSenderId'),
      appId: extract('appId'),
    };
  }

  if (!parsed.apiKey || !parsed.authDomain || !parsed.projectId || !parsed.appId) {
    throw new Error('Configurazione incompleta: servono almeno apiKey, authDomain, projectId e appId.');
  }

  return {
    apiKey: parsed.apiKey,
    authDomain: parsed.authDomain,
    projectId: parsed.projectId,
    storageBucket: parsed.storageBucket || undefined,
    messagingSenderId: parsed.messagingSenderId || undefined,
    appId: parsed.appId,
  };
}

export async function saveRuntimeFirebaseConfig(config: FirebaseWebConfig): Promise<void> {
  localStorage.setItem(STORAGE_CONFIG_KEY, JSON.stringify(config));
  if (cachedApp) {
    try {
      await deleteApp(cachedApp);
    } catch {}
    cachedApp = null;
    cachedAuth = null;
    cachedDb = null;
    cachedConfigKey = '';
  }
}

export async function clearRuntimeFirebaseConfig(): Promise<void> {
  localStorage.removeItem(STORAGE_CONFIG_KEY);
  if (cachedApp) {
    try {
      await deleteApp(cachedApp);
    } catch {}
    cachedApp = null;
    cachedAuth = null;
    cachedDb = null;
    cachedConfigKey = '';
  }
}

function ensureFirebase(): { app: FirebaseApp; auth: Auth; firestore: Firestore } | null {
  const cfg = getFirebaseConfig();
  if (!cfg) return null;

  const key = `${cfg.projectId}|${cfg.apiKey}|${cfg.appId}`;
  if (cachedApp && cachedAuth && cachedDb && cachedConfigKey === key) {
    return { app: cachedApp, auth: cachedAuth, firestore: cachedDb };
  }

  const existing = getApps().find(a => a.name === 'forma-cloud');
  const app = existing || initializeApp(cfg, 'forma-cloud');
  const auth = getAuth(app);
  void setPersistence(auth, browserLocalPersistence).catch(() => {});

  let firestore: Firestore;
  try {
    firestore = initializeFirestore(app, {
      experimentalAutoDetectLongPolling: true,
    });
  } catch {
    firestore = getFirestore(app);
  }

  cachedApp = app;
  cachedAuth = auth;
  cachedDb = firestore;
  cachedConfigKey = key;
  return { app, auth, firestore };
}

export function isCloudConfigured(): boolean {
  return getFirebaseConfig() !== null;
}

export function friendlyFirebaseError(error: unknown): string {
  const code = (error as { code?: string })?.code || '';
  switch (code) {
    case 'auth/invalid-email':
      return 'Indirizzo email non valido.';
    case 'auth/user-disabled':
      return 'Questo account è stato disabilitato.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Email o password non corretti.';
    case 'auth/email-already-in-use':
      return 'Esiste già un account con questa email. Prova ad accedere.';
    case 'auth/weak-password':
      return 'La password deve avere almeno 6 caratteri.';
    case 'auth/operation-not-allowed':
      return 'Abilita "Email/Password" in Firebase Console → Authentication → Sign-in method.';
    case 'auth/network-request-failed':
      return 'Nessuna connessione internet. Riprova tra poco.';
    case 'auth/too-many-requests':
      return 'Troppi tentativi ravvicinati. Attendi un minuto e riprova.';
    case 'permission-denied':
      return 'Permesso Firestore negato: incolla le regole di firestore.rules in Firebase Console → Firestore → Rules.';
    default:
      return error instanceof Error ? error.message : 'Operazione Firebase non riuscita.';
  }
}

export function subscribeCloudAuth(listener: (user: CloudUser | null) => void): () => void {
  const ctx = ensureFirebase();
  if (!ctx) {
    listener(null);
    return () => {};
  }
  return onAuthStateChanged(ctx.auth, (user: User | null) => {
    if (user && user.email) {
      listener({ uid: user.uid, email: user.email });
    } else if (user) {
      listener({ uid: user.uid, email: user.uid });
    } else {
      listener(null);
    }
  });
}

export async function signUpCloud(email: string, password: string): Promise<CloudUser> {
  const ctx = ensureFirebase();
  if (!ctx) throw new Error('Configura prima Firebase.');
  try {
    const cred = await createUserWithEmailAndPassword(ctx.auth, email.trim(), password);
    return { uid: cred.user.uid, email: cred.user.email || email.trim() };
  } catch (err) {
    throw new Error(friendlyFirebaseError(err));
  }
}

export async function signInCloud(email: string, password: string): Promise<CloudUser> {
  const ctx = ensureFirebase();
  if (!ctx) throw new Error('Configura prima Firebase.');
  try {
    const cred = await signInWithEmailAndPassword(ctx.auth, email.trim(), password);
    return { uid: cred.user.uid, email: cred.user.email || email.trim() };
  } catch (err) {
    throw new Error(friendlyFirebaseError(err));
  }
}

export async function resetCloudPassword(email: string): Promise<void> {
  const ctx = ensureFirebase();
  if (!ctx) throw new Error('Configura prima Firebase.');
  try {
    await sendPasswordResetEmail(ctx.auth, email.trim());
  } catch (err) {
    throw new Error(friendlyFirebaseError(err));
  }
}

export async function signOutCloud(): Promise<void> {
  const ctx = ensureFirebase();
  if (!ctx) return;
  await signOut(ctx.auth);
}

/**
 * Strips device-local fields and oversized inline base64 tag images (>60KB) so the workspace JSON stays comfortably under Firestore's 1 MiB doc limit.
 */
export function compactWorkspaceForCloud(db: Database): Database {
  const clean = stripDeviceOnlyFields(db);
  clean.tags = (clean.tags || []).map(tag => {
    if (tag.image && tag.image.length > 60_000) {
      const { image: _img, ...rest } = tag;
      return rest;
    }
    return tag;
  });
  return clean;
}

function parseCloudPayload(raw: unknown): Database | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.version === 1 && Array.isArray(parsed.transactions) && Array.isArray(parsed.debts) && Array.isArray(parsed.tags)) {
      return parsed as Database;
    }
  } catch {}
  return null;
}

/**
 * Atomically merges local FORMA workspace into Firestore `users/{uid}/forma/workspace`.
 */
export async function syncWorkspaceWithFirebase(
  uid: string,
  localDb: Database,
  deviceId: string
): Promise<{
  ok: boolean;
  revision?: number;
  updatedAt?: string;
  changed?: boolean;
  data?: Database;
  error?: string;
}> {
  const ctx = ensureFirebase();
  if (!ctx) return { ok: false, error: 'Firebase non configurato' };

  const ref = doc(ctx.firestore, 'users', uid, 'forma', 'workspace');
  const incoming = compactWorkspaceForCloud(localDb);

  try {
    const result = await runTransaction(ctx.firestore, async tx => {
      const snap = await tx.get(ref);
      const nowIso = new Date().toISOString();

      if (!snap.exists()) {
        const initial: Database = {
          ...incoming,
          syncMeta: {
            revision: 1,
            updatedAt: incoming.syncMeta?.updatedAt || nowIso,
          },
        };
        const payload = JSON.stringify(initial);
        if (new TextEncoder().encode(payload).length > MAX_PAYLOAD_BYTES) {
          throw new Error('Workspace troppo grande per un singolo documento Firestore.');
        }
        tx.set(ref, {
          version: 1,
          revision: 1,
          updatedAt: nowIso,
          lastDeviceId: deviceId,
          hash: canonicalSyncFingerprint(initial),
          payload,
          counts: {
            transactions: initial.transactions.length,
            debts: initial.debts.length,
            tags: initial.tags.length,
            bankPings: initial.bankPings?.length || 0,
            rules: initial.categorizationRules?.length || 0,
            savings: initial.savingsEntries?.length || 0,
          },
        });
        return { revision: 1, updatedAt: nowIso, changed: true, data: initial };
      }

      const cloudDoc = snap.data();
      const cloudDb = parseCloudPayload(cloudDoc?.payload);
      const currentRev = Number(cloudDoc?.revision || 0);
      const currentHash = String(cloudDoc?.hash || '');

      const merged = cloudDb
        ? mergeDatabases(cloudDb, incoming, { preserveLocalDeviceFields: false })
        : incoming;
      const nextHash = canonicalSyncFingerprint(merged);

      if (cloudDb && nextHash === currentHash) {
        return {
          revision: currentRev,
          updatedAt: String(cloudDoc?.updatedAt || nowIso),
          changed: false,
          data: cloudDb,
        };
      }

      const nextRev = currentRev + 1;
      const finalized: Database = {
        ...merged,
        syncMeta: {
          revision: nextRev,
          updatedAt: merged.syncMeta?.updatedAt || nowIso,
        },
      };
      const payload = JSON.stringify(finalized);
      if (new TextEncoder().encode(payload).length > MAX_PAYLOAD_BYTES) {
        throw new Error('Workspace troppo grande per un singolo documento Firestore.');
      }

      tx.set(ref, {
        version: 1,
        revision: nextRev,
        updatedAt: nowIso,
        lastDeviceId: deviceId,
        hash: nextHash,
        payload,
        counts: {
          transactions: finalized.transactions.length,
          debts: finalized.debts.length,
          tags: finalized.tags.length,
          bankPings: finalized.bankPings?.length || 0,
          rules: finalized.categorizationRules?.length || 0,
          savings: finalized.savingsEntries?.length || 0,
        },
      });
      return { revision: nextRev, updatedAt: nowIso, changed: true, data: finalized };
    });

    return {
      ok: true,
      revision: result.revision,
      updatedAt: result.updatedAt,
      changed: result.changed,
      data: result.data,
    };
  } catch (err) {
    return { ok: false, error: friendlyFirebaseError(err) };
  }
}

/**
 * Real-time listener on `users/{uid}/forma/workspace`.
 * Fires whenever another device (Mac or Android) commits a newer revision.
 */
export function subscribeCloudWorkspace(
  uid: string,
  onUpdate: (update: { revision: number; updatedAt: string; lastDeviceId?: string; data: Database }) => void,
  onError?: (message: string) => void
): () => void {
  const ctx = ensureFirebase();
  if (!ctx) return () => {};
  const ref = doc(ctx.firestore, 'users', uid, 'forma', 'workspace');
  return onSnapshot(
    ref,
    snap => {
      if (!snap.exists()) return;
      const d = snap.data();
      const parsed = parseCloudPayload(d?.payload);
      if (!parsed) return;
      onUpdate({
        revision: Number(d?.revision || 0),
        updatedAt: String(d?.updatedAt || new Date().toISOString()),
        lastDeviceId: typeof d?.lastDeviceId === 'string' ? d.lastDeviceId : undefined,
        data: parsed,
      });
    },
    err => {
      onError?.(friendlyFirebaseError(err));
    }
  );
}
