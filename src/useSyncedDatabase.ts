import { useState, useEffect, useRef, useCallback, type Dispatch, type SetStateAction } from 'react';
import type { Database } from './types';
import { recordTombstones, mergeDatabases, canonicalSyncFingerprint } from './syncEngine';
import {
  isAndroidNative,
  isWorkspaceSyncConfigured,
  fetchWorkspaceSyncStatus,
  syncWorkspaceWithMac,
} from './nativePingBridge';
import {
  isCloudConfigured,
  subscribeCloudAuth,
  subscribeCloudWorkspace,
  syncWorkspaceWithFirebase,
  type CloudUser,
} from './firebaseCloud';

const key = 'forma-budget-v1';
const revKey = 'forma-data-revision';
const workspaceKey = 'forma-backup-workspace';

export type BackupStatus = { state: 'saving' | 'saved' | 'error'; at?: string };
export type WorkspaceSyncStatus = {
  mode: 'cloud' | 'local_mac';
  state: 'idle' | 'syncing' | 'synced' | 'offline' | 'unconfigured' | 'error';
  revision: number;
  at?: string;
  message?: string;
};

export default function useSyncedDatabase(initializer: () => Database) {
  const [db, rawSet] = useState(initializer);
  const [backup, setBackup] = useState<BackupStatus>({ state: 'saving' });
  const [cloudUser, setCloudUser] = useState<CloudUser | null>(null);
  const [cloudConfigEpoch, setCloudConfigEpoch] = useState(0);
  const [workspaceSync, setWorkspaceSync] = useState<WorkspaceSyncStatus>(() => ({
    mode: isCloudConfigured() ? 'cloud' : 'local_mac',
    state: isAndroidNative() ? 'unconfigured' : 'idle',
    revision: 0,
  }));
  const [error, setError] = useState('');

  const ref = useRef(db);
  const cloudUserRef = useRef<CloudUser | null>(null);
  const expected = useRef('');
  const revision = useRef(0);
  const alive = useRef(true);
  const syncingRef = useRef(false);
  const syncTimerRef = useRef<number | null>(null);
  const lastSyncedFingerprintRef = useRef('');
  ref.current = db;
  cloudUserRef.current = cloudUser;

  const workspace = useRef('');
  if (!workspace.current) {
    try {
      workspace.current = localStorage.getItem(workspaceKey) || crypto.randomUUID();
      localStorage.setItem(workspaceKey, workspace.current);
    } catch {
      workspace.current = crypto.randomUUID();
    }
  }

  const refreshCloudAuth = useCallback(() => {
    setCloudConfigEpoch(n => n + 1);
  }, []);

  const saveBackup = useCallback(async (data: Database, rev: number) => {
    if (isAndroidNative()) {
      if (alive.current) setBackup({ state: 'saved', at: new Date().toISOString() });
      return;
    }
    setBackup(s => ({ ...s, state: 'saving' }));
    try {
      const response = await fetch('/api/backups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId: workspace.current, revision: rev, data }),
      });
      if (!response.ok) throw Error();
      const result = await response.json();
      if (alive.current) setBackup({ state: 'saved', at: result.at });
    } catch {
      if (alive.current) setBackup(s => ({ ...s, state: 'error' }));
    }
  }, []);

  const lock = useCallback(async (fn: () => void) => {
    if (navigator.locks) await navigator.locks.request('forma-save', fn);
    else fn();
  }, []);

  const persistMerged = useCallback(
    (merged: Database) => {
      void lock(() => {
        try {
          const serialized = JSON.stringify(merged);
          const rev = Number(localStorage.getItem(revKey) || 0) + 1;
          localStorage.setItem(key, serialized);
          localStorage.setItem(revKey, String(rev));
          revision.current = rev;
          expected.current = serialized;
          ref.current = merged;
          rawSet(merged);
          setError('');
          void saveBackup(merged, rev);
        } catch {
          setError('Salvataggio locale dopo sync non riuscito.');
        }
      });
    },
    [lock, saveBackup]
  );

  const applyRemoteMerge = useCallback(
    (remoteData: Database, remoteRev: number, remoteUpdatedAt: string, mode: 'cloud' | 'local_mac') => {
      const latestLocal = ref.current;
      const remoteWithRev: Database = {
        ...remoteData,
        syncMeta: {
          revision: remoteRev,
          updatedAt: remoteUpdatedAt,
        },
      };
      const merged = mergeDatabases(latestLocal, remoteWithRev, {
        preserveLocalDeviceFields: true,
      });
      merged.syncMeta = {
        revision: remoteRev || merged.syncMeta?.revision || 0,
        updatedAt: merged.syncMeta?.updatedAt || new Date().toISOString(),
        lastSyncedAt: new Date().toISOString(),
        deviceId: workspace.current,
      };

      const beforeFp = canonicalSyncFingerprint(latestLocal);
      const afterFp = canonicalSyncFingerprint(merged);
      lastSyncedFingerprintRef.current = afterFp;

      if (beforeFp !== afterFp || (latestLocal.syncMeta?.revision || 0) !== (merged.syncMeta.revision || 0)) {
        persistMerged(merged);
      }

      const rev = merged.syncMeta.revision || 0;
      const at = merged.syncMeta.lastSyncedAt;
      if (alive.current) {
        setWorkspaceSync({
          mode,
          state: 'synced',
          revision: rev,
          at,
          message: mode === 'cloud' ? `Cloud sincronizzato (rev ${rev})` : `Sincronizzato (rev ${rev})`,
        });
      }
      return rev;
    },
    [persistMerged]
  );

  const syncWorkspaceNow = useCallback(
    async (opts?: { force?: boolean }): Promise<{ ok: boolean; revision?: number; message: string }> => {
      const current = ref.current;
      const user = cloudUserRef.current;

      // Priority 1: Firebase Cloud Account Sync (works anywhere, Mac + Android, even with Mac off)
      if (user) {
        if (syncingRef.current) {
          return { ok: true, revision: current.syncMeta?.revision || 0, message: 'Sync cloud già in corso' };
        }
        syncingRef.current = true;
        if (alive.current) {
          setWorkspaceSync(prev => ({ ...prev, mode: 'cloud', state: 'syncing', message: 'Sincronizzazione Cloud…' }));
        }
        try {
          const res = await syncWorkspaceWithFirebase(user.uid, current, workspace.current);
          if (!res.ok || !res.data) {
            if (alive.current) {
              setWorkspaceSync(prev => ({
                ...prev,
                mode: 'cloud',
                state: 'error',
                message: res.error || 'Sync cloud non riuscito',
              }));
            }
            return { ok: false, message: res.error || 'Sync cloud non riuscito' };
          }
          const rev = applyRemoteMerge(
            res.data,
            res.revision || res.data.syncMeta?.revision || 0,
            res.updatedAt || res.data.syncMeta?.updatedAt || new Date().toISOString(),
            'cloud'
          );
          return { ok: true, revision: rev, message: `Cloud sincronizzato · rev ${rev}` };
        } finally {
          syncingRef.current = false;
        }
      }

      // Priority 2: Local Mac LAN/Tailscale Sync (fallback when not logged into Cloud)
      const settings = current.pingSettings;
      if (!isWorkspaceSyncConfigured(settings)) {
        if (alive.current) {
          setWorkspaceSync({
            mode: isCloudConfigured() ? 'cloud' : 'local_mac',
            state: 'unconfigured',
            revision: current.syncMeta?.revision || 0,
            message: isCloudConfigured()
              ? 'Accedi al tuo Account FORMA per sincronizzare nel Cloud'
              : 'Accedi con Cloud Account oppure inserisci URL Mac + Token',
          });
        }
        return { ok: false, message: 'Accedi al tuo account Cloud o configura il server Mac' };
      }

      if (!opts?.force && settings?.autoSyncWorkspace === false) {
        return { ok: false, message: 'Sync automatico disattivato' };
      }

      if (syncingRef.current) {
        return { ok: true, revision: current.syncMeta?.revision || 0, message: 'Sync già in corso' };
      }

      syncingRef.current = true;
      if (alive.current) {
        setWorkspaceSync(prev => ({ ...prev, mode: 'local_mac', state: 'syncing', message: 'Sincronizzazione Mac ↔ Android…' }));
      }

      try {
        const res = await syncWorkspaceWithMac(current, workspace.current, settings);
        if (!res.ok || !res.data) {
          if (alive.current) {
            setWorkspaceSync(prev => ({
              ...prev,
              mode: 'local_mac',
              state: 'offline',
              message: res.error || 'Server Mac non raggiungibile',
            }));
          }
          return { ok: false, message: res.error || 'Server Mac non raggiungibile' };
        }

        const rev = applyRemoteMerge(
          res.data,
          res.revision || res.data.syncMeta?.revision || 0,
          res.updatedAt || res.data.syncMeta?.updatedAt || new Date().toISOString(),
          'local_mac'
        );
        return { ok: true, revision: rev, message: `Workspace sincronizzato · rev ${rev}` };
      } finally {
        syncingRef.current = false;
      }
    },
    [applyRemoteMerge]
  );

  const scheduleSync = useCallback(() => {
    if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
    syncTimerRef.current = window.setTimeout(() => {
      syncTimerRef.current = null;
      const current = ref.current;
      const hasCloud = Boolean(cloudUserRef.current);
      if (!hasCloud && (current.pingSettings?.autoSyncWorkspace === false || !isWorkspaceSyncConfigured(current.pingSettings))) {
        return;
      }
      const fp = canonicalSyncFingerprint(current);
      if (fp !== lastSyncedFingerprintRef.current) {
        void syncWorkspaceNow();
      }
    }, 1500);
  }, [syncWorkspaceNow]);

  const setDb: Dispatch<SetStateAction<Database>> = useCallback(
    update => {
      const base = expected.current;
      void lock(() => {
        try {
          const stored = localStorage.getItem(key);
          const latest: Database = stored ? JSON.parse(stored) : ref.current;
          if (typeof update !== 'function' && stored && base && stored !== base) {
            ref.current = latest;
            expected.current = stored;
            rawSet(latest);
            setError('Un’altra scheda ha aggiornato i dati. La modifica non è stata applicata: riprova.');
            return;
          }
          const rawNext = typeof update === 'function' ? (update as (db: Database) => Database)(latest) : update;
          const next = recordTombstones(latest, rawNext);
          if (next.syncMeta) next.syncMeta.deviceId = workspace.current;

          const serialized = JSON.stringify(next);
          const rev = Number(localStorage.getItem(revKey) || 0) + 1;
          localStorage.setItem(key, serialized);
          localStorage.setItem(revKey, String(rev));
          revision.current = rev;
          expected.current = serialized;
          ref.current = next;
          rawSet(next);
          setError('');
          void saveBackup(next, rev);
          scheduleSync();
        } catch {
          setError('Salvataggio non riuscito. Esporta un backup prima di chiudere Forma.');
        }
      });
    },
    [lock, saveBackup, scheduleSync]
  );

  // Subscribe to Firebase Auth state (re-runs if user configures Firebase at runtime)
  useEffect(() => {
    const unsub = subscribeCloudAuth(user => {
      if (!alive.current) return;
      cloudUserRef.current = user;
      setCloudUser(user);
      if (!user) {
        setWorkspaceSync(prev => ({
          ...prev,
          mode: isCloudConfigured() ? 'cloud' : 'local_mac',
          state: isAndroidNative() && !isWorkspaceSyncConfigured(ref.current.pingSettings) ? 'unconfigured' : 'idle',
        }));
      }
    });
    return () => unsub();
  }, [cloudConfigEpoch]);

  // Real-time Firestore listener + initial cloud merge when signed in
  useEffect(() => {
    if (!cloudUser) return;
    void syncWorkspaceNow({ force: true });
    const unsub = subscribeCloudWorkspace(
      cloudUser.uid,
      remote => {
        if (!alive.current) return;
        const localFp = canonicalSyncFingerprint(ref.current);
        const remoteFp = canonicalSyncFingerprint(remote.data);
        if (remote.lastDeviceId === workspace.current && localFp === remoteFp) {
          setWorkspaceSync({
            mode: 'cloud',
            state: 'synced',
            revision: remote.revision,
            at: new Date().toISOString(),
            message: `Cloud sincronizzato (rev ${remote.revision})`,
          });
          return;
        }
        applyRemoteMerge(remote.data, remote.revision, remote.updatedAt, 'cloud');
      },
      errMsg => {
        if (!alive.current) return;
        setWorkspaceSync(prev => ({ ...prev, mode: 'cloud', state: 'error', message: errMsg }));
      }
    );
    return () => unsub();
  }, [cloudUser, syncWorkspaceNow, applyRemoteMerge]);

  // Initial storage load + local Mac fallback polling
  useEffect(() => {
    alive.current = true;
    void lock(() => {
      try {
        const stored = localStorage.getItem(key);
        if (stored) {
          expected.current = stored;
          const next = JSON.parse(stored);
          ref.current = next;
          rawSet(next);
        } else {
          expected.current = JSON.stringify(ref.current);
          localStorage.setItem(key, expected.current);
        }
        revision.current = Number(localStorage.getItem(revKey) || 0);
        void saveBackup(ref.current, revision.current);
      } catch {
        setError('Salvataggio locale non disponibile');
      }
    });

    const bootTimer = window.setTimeout(() => {
      if (alive.current && !cloudUserRef.current && isWorkspaceSyncConfigured(ref.current.pingSettings)) {
        void syncWorkspaceNow();
      }
    }, 600);

    const poll = window.setInterval(async () => {
      if (!alive.current || document.visibilityState !== 'visible') return;
      if (cloudUserRef.current) return; // Firestore onSnapshot handles cloud real-time!
      const current = ref.current;
      if (current.pingSettings?.autoSyncWorkspace === false) return;
      if (!isWorkspaceSyncConfigured(current.pingSettings)) return;
      const status = await fetchWorkspaceSyncStatus(current.pingSettings);
      if (!status || !alive.current) return;
      const localRev = current.syncMeta?.revision || 0;
      const localFp = canonicalSyncFingerprint(current);
      if ((status.exists && status.revision !== localRev) || (localFp && localFp !== lastSyncedFingerprintRef.current)) {
        void syncWorkspaceNow();
      }
    }, 15000);

    const onFocus = () => {
      if (!alive.current) return;
      if (cloudUserRef.current) {
        void syncWorkspaceNow();
        return;
      }
      if (ref.current.pingSettings?.autoSyncWorkspace === false) return;
      if (isWorkspaceSyncConfigured(ref.current.pingSettings)) {
        void syncWorkspaceNow();
      }
    };

    const onStorage = (event: StorageEvent) => {
      if (event.key !== key || !event.newValue) return;
      try {
        const next = JSON.parse(event.newValue);
        expected.current = event.newValue;
        ref.current = next;
        rawSet(next);
        setError('');
      } catch {
        setError('Aggiornamento da un’altra scheda non leggibile');
      }
    };

    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);

    return () => {
      alive.current = false;
      window.clearTimeout(bootTimer);
      window.clearInterval(poll);
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [lock, saveBackup, syncWorkspaceNow]);

  return {
    db,
    setDb,
    backup,
    cloudUser,
    refreshCloudAuth,
    workspaceSync,
    syncWorkspaceNow,
    error,
    workspaceId: workspace.current,
  };
}
