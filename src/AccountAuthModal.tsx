import { useState } from 'react';
import { Cloud, CloudOff, LogOut, RefreshCw, ShieldCheck, X, KeyRound, Mail, Lock } from 'lucide-react';
import {
  isCloudConfigured,
  isEnvFirebaseConfigured,
  getFirebaseConfig,
  parseFirebaseConfigSnippet,
  saveRuntimeFirebaseConfig,
  clearRuntimeFirebaseConfig,
  signInCloud,
  signUpCloud,
  resetCloudPassword,
  signOutCloud,
  type CloudUser,
} from './firebaseCloud';
import type { WorkspaceSyncStatus } from './useSyncedDatabase';
import type { Database } from './types';

type Props = {
  db: Database;
  cloudUser: CloudUser | null;
  workspaceSync: WorkspaceSyncStatus;
  onClose: () => void;
  onRefreshCloud: () => void;
  onSyncNow: () => Promise<{ ok: boolean; revision?: number; message: string }>;
  onNotice: (text: string) => void;
};

export default function AccountAuthModal({
  db,
  cloudUser,
  workspaceSync,
  onClose,
  onRefreshCloud,
  onSyncNow,
  onNotice,
}: Props) {
  const [configured, setConfigured] = useState(() => isCloudConfigured());
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [snippet, setSnippet] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const envConfigured = isEnvFirebaseConfigured();
  const activeCfg = getFirebaseConfig();

  const handleSaveConfig = async () => {
    setError('');
    setInfo('');
    try {
      const parsed = parseFirebaseConfigSnippet(snippet);
      await saveRuntimeFirebaseConfig(parsed);
      setConfigured(true);
      onRefreshCloud();
      setInfo(`Firebase collegato (${parsed.projectId}). Ora puoi creare il tuo account o accedere.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Configurazione non valida');
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    if (!email.trim() || !password) {
      setError('Inserisci email e password.');
      return;
    }
    if (mode === 'signup') {
      if (password.length < 6) {
        setError('La password deve avere almeno 6 caratteri.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Le due password non coincidono.');
        return;
      }
    }

    setBusy(true);
    try {
      if (mode === 'signup') {
        const user = await signUpCloud(email, password);
        onNotice(`Account creato: ${user.email} · sincronizzazione avviata`);
      } else {
        const user = await signInCloud(email, password);
        onNotice(`Accesso effettuato: ${user.email}`);
      }
      setPassword('');
      setConfirmPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Accesso non riuscito');
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    setError('');
    setInfo('');
    if (!email.trim()) {
      setError('Inserisci prima la tua email per ricevere il link di reset.');
      return;
    }
    setBusy(true);
    try {
      await resetCloudPassword(email);
      setInfo(`Email di reset password inviata a ${email.trim()}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossibile inviare il reset');
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    try {
      await signOutCloud();
      onNotice('Disconnesso dall’account Cloud (i dati locali restano sul dispositivo)');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Account Cloud FORMA" onClick={onClose}>
      <section
        className="card"
        style={{
          maxWidth: 480,
          width: '92vw',
          maxHeight: '90dvh',
          overflowY: 'auto',
          background: '#16171b',
          border: '1px solid #ffffff1c',
          borderRadius: 20,
          padding: 22,
        }}
        onClick={e => e.stopPropagation()}
      >
        <div className="between" style={{ marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            {cloudUser ? <Cloud size={20} color="#ddff3e" /> : <CloudOff size={20} color="#9ba1aa" />}
            <div>
              <h2 style={{ margin: 0, fontSize: 17 }}>Account Cloud FORMA</h2>
              <small style={{ color: '#9ba1aa', fontSize: 11 }}>
                Sync real-time Mac ↔ Android (4G / Wi-Fi / Mac spento)
              </small>
            </div>
          </div>
          <button className="round" aria-label="Chiudi" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {/* 1. Not configured yet -> paste firebaseConfig */}
        {!configured && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <p style={{ margin: 0, fontSize: 12, color: '#b4b9c2', lineHeight: 1.5 }}>
              Collega il tuo progetto Firebase gratuito per attivare <b>Email + Password</b> e sincronizzazione cloud ovunque:
            </p>
            <ol style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: '#cbd5e1', lineHeight: 1.55 }}>
              <li>Apri <code>console.firebase.google.com</code> → crea un progetto.</li>
              <li>Attiva <b>Authentication → Email/Password</b> e <b>Firestore Database</b> (Europa).</li>
              <li>In <b>Impostazioni progetto → App Web (&lt;/&gt;)</b> copia <code>firebaseConfig</code> e incollalo qui sotto.</li>
            </ol>
            <textarea
              rows={6}
              value={snippet}
              onChange={e => setSnippet(e.target.value)}
              placeholder={`const firebaseConfig = {\n  apiKey: "...",\n  authDomain: "...",\n  projectId: "...",\n  appId: "..."\n};`}
              style={{
                width: '100%',
                background: '#0c0d10',
                border: '1px solid #ffffff1f',
                borderRadius: 12,
                padding: 10,
                color: '#f3f4f6',
                fontSize: 11,
                fontFamily: 'ui-monospace, SFMono-Regular, monospace',
              }}
            />
            {error && (
              <p role="alert" style={{ margin: 0, fontSize: 12, color: '#ff8c7b' }}>
                {error}
              </p>
            )}
            <button className="primary" onClick={handleSaveConfig} style={{ borderRadius: 999, padding: '10px 16px' }}>
              <KeyRound size={15} /> Collega progetto Firebase
            </button>
          </div>
        )}

        {/* 2. Configured & signed in */}
        {configured && cloudUser && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div
              style={{
                background: '#101216',
                border: '1px solid #ddff3e33',
                borderRadius: 14,
                padding: 14,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div className="between">
                <span style={{ fontSize: 13, fontWeight: 500, color: '#fff' }}>{cloudUser.email}</span>
                <span
                  style={{
                    fontSize: 10,
                    padding: '2px 8px',
                    borderRadius: 999,
                    background: workspaceSync.state === 'error' ? '#ff8c7b26' : '#ddff3e1e',
                    color: workspaceSync.state === 'error' ? '#ff8c7b' : '#ddff3e',
                  }}
                >
                  {workspaceSync.state === 'synced'
                    ? `Cloud ✓ rev ${workspaceSync.revision}`
                    : workspaceSync.state === 'syncing'
                    ? 'Sincronizzo…'
                    : workspaceSync.state === 'error'
                    ? 'Errore sync'
                    : 'Connesso'}
                </span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 11, color: '#9ba1aa' }}>
                <span>Progetto: <b style={{ color: '#e2e5ea' }}>{activeCfg?.projectId}</b></span>
                <span>Transazioni: <b style={{ color: '#e2e5ea' }}>{db.transactions.length}</b></span>
                <span>Debiti: <b style={{ color: '#e2e5ea' }}>{db.debts.length}</b></span>
                <span>Categorie: <b style={{ color: '#e2e5ea' }}>{db.tags.length}</b></span>
              </div>
              {workspaceSync.state === 'error' && workspaceSync.message && (
                <p style={{ margin: 0, fontSize: 11, color: '#ff8c7b' }}>{workspaceSync.message}</p>
              )}
              {workspaceSync.at && (
                <small style={{ fontSize: 10, color: '#7d838e' }}>
                  Ultimo sync cloud: {new Date(workspaceSync.at).toLocaleString('it-IT')}
                </small>
              )}
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                className="primary"
                style={{ flex: 1, borderRadius: 999, padding: '9px 14px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
                disabled={workspaceSync.state === 'syncing'}
                onClick={async () => {
                  const res = await onSyncNow();
                  onNotice(res.message);
                }}
              >
                <RefreshCw size={14} className={workspaceSync.state === 'syncing' ? 'lp-spin' : ''} />
                Sincronizza ora
              </button>
              <button
                className="secondary"
                style={{ borderRadius: 999, padding: '9px 14px', display: 'inline-flex', alignItems: 'center', gap: 6 }}
                disabled={busy}
                onClick={handleSignOut}
              >
                <LogOut size={14} /> Esci
              </button>
            </div>
          </div>
        )}

        {/* 3. Configured & signed out -> Email/Password Login or Signup */}
        {configured && !cloudUser && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 4,
                background: '#0e0f13',
                border: '1px solid #ffffff14',
                borderRadius: 999,
                padding: 3,
              }}
            >
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                }}
                style={{
                  padding: '7px 12px',
                  borderRadius: 999,
                  fontSize: 12,
                  fontWeight: mode === 'login' ? 600 : 400,
                  background: mode === 'login' ? '#ddff3e' : 'transparent',
                  color: mode === 'login' ? '#141c08' : '#b4b9c2',
                }}
              >
                Accedi
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setError('');
                }}
                style={{
                  padding: '7px 12px',
                  borderRadius: 999,
                  fontSize: 12,
                  fontWeight: mode === 'signup' ? 600 : 400,
                  background: mode === 'signup' ? '#ddff3e' : 'transparent',
                  color: mode === 'signup' ? '#141c08' : '#b4b9c2',
                }}
              >
                Crea account
              </button>
            </div>

            <form onSubmit={handleAuthSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: '#aeb2b8' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Mail size={12} /> Email
                </span>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="nome@email.com"
                  style={{
                    background: '#0c0d10',
                    border: '1px solid #ffffff1d',
                    borderRadius: 10,
                    padding: '9px 11px',
                    color: '#fff',
                    fontSize: 13,
                  }}
                />
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: '#aeb2b8' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Lock size={12} /> Password
                </span>
                <input
                  type="password"
                  required
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Minimo 6 caratteri"
                  style={{
                    background: '#0c0d10',
                    border: '1px solid #ffffff1d',
                    borderRadius: 10,
                    padding: '9px 11px',
                    color: '#fff',
                    fontSize: 13,
                  }}
                />
              </label>

              {mode === 'signup' && (
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: '#aeb2b8' }}>
                  <span>Conferma password</span>
                  <input
                    type="password"
                    required
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={e => setConfirmPassword(e.target.value)}
                    placeholder="Ripeti password"
                    style={{
                      background: '#0c0d10',
                      border: '1px solid #ffffff1d',
                      borderRadius: 10,
                      padding: '9px 11px',
                      color: '#fff',
                      fontSize: 13,
                    }}
                  />
                </label>
              )}

              {error && (
                <p role="alert" style={{ margin: 0, fontSize: 12, color: '#ff8c7b' }}>
                  {error}
                </p>
              )}
              {info && (
                <p style={{ margin: 0, fontSize: 12, color: '#ddff3e' }}>
                  {info}
                </p>
              )}

              <button
                type="submit"
                className="primary"
                disabled={busy}
                style={{ borderRadius: 999, padding: '10px 16px', marginTop: 4 }}
              >
                {busy ? 'Attendere…' : mode === 'signup' ? 'Crea account e sincronizza' : 'Accedi e sincronizza'}
              </button>
            </form>

            <div className="between" style={{ fontSize: 11, color: '#8f949d' }}>
              {mode === 'login' ? (
                <button type="button" className="text-button" onClick={handleReset} style={{ fontSize: 11 }}>
                  Password dimenticata?
                </button>
              ) : (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <ShieldCheck size={12} /> I tuoi {db.transactions.length} movimenti locali verranno uniti al cloud.
                </span>
              )}
              {!envConfigured && (
                <button
                  type="button"
                  className="text-button"
                  style={{ fontSize: 11, color: '#9ba1aa' }}
                  onClick={async () => {
                    await clearRuntimeFirebaseConfig();
                    setConfigured(false);
                    onRefreshCloud();
                  }}
                >
                  Cambia Firebase
                </button>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
