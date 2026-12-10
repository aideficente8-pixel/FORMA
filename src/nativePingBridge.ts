import type { Database, PingSettings } from './types';
import type { RawPingInput } from './pingEngine';
import { stripDeviceOnlyFields } from './syncEngine';

type CapacitorPluginListenerHandle = { remove: () => Promise<void> | void };

type NativeBankPingPlugin = {
  isNotificationAccessEnabled: () => Promise<{ enabled: boolean }>;
  openNotificationAccessSettings: () => Promise<void>;
  getPendingPings: () => Promise<{ pings: RawPingInput[] }>;
  clearPendingPings: (opts: { ids: string[] }) => Promise<{ remaining: number }>;
  getConfig: () => Promise<PingSettings>;
  setConfig: (opts: PingSettings) => Promise<{ ok: boolean }>;
  simulateNativePing: (opts: { packageName: string; title: string; body: string }) => Promise<{ ping: RawPingInput }>;
  addListener: (
    eventName: 'bankPingReceived',
    listener: (ping: RawPingInput) => void
  ) => CapacitorPluginListenerHandle | Promise<CapacitorPluginListenerHandle>;
};

type CapacitorGlobal = {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: {
    BankPing?: NativeBankPingPlugin;
  };
};

function getCapacitor(): CapacitorGlobal | undefined {
  return (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
}

export function isAndroidNative(): boolean {
  const cap = getCapacitor();
  return Boolean(cap?.isNativePlatform?.() && cap?.getPlatform?.() === 'android' && cap?.Plugins?.BankPing);
}

export function getNativePlugin(): NativeBankPingPlugin | null {
  if (!isAndroidNative()) return null;
  return getCapacitor()?.Plugins?.BankPing || null;
}

export type MacIngestConfig = {
  token: string;
  createdAt: string;
  port: number;
  urls: string[];
  geminiAvailable: boolean;
};

export async function fetchMacIngestConfig(): Promise<MacIngestConfig | null> {
  if (isAndroidNative()) return null;
  try {
    const res = await fetch('/api/ingest/config', { cache: 'no-store' });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function rotateMacIngestToken(): Promise<string | null> {
  try {
    const res = await fetch('/api/ingest/token/rotate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.token || null;
  } catch {
    return null;
  }
}

export async function pullMacPendingPings(): Promise<RawPingInput[]> {
  if (isAndroidNative()) return [];
  try {
    const res = await fetch('/api/ingest/pings', { cache: 'no-store' });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.pings) ? data.pings : [];
  } catch {
    return [];
  }
}

export async function ackMacPings(ids: string[]): Promise<void> {
  if (!ids.length || isAndroidNative()) return;
  try {
    await fetch('/api/ingest/pings/ack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
  } catch {}
}

export async function sendPingToMacServer(
  ping: RawPingInput,
  settings?: { macServerUrl?: string; bearerToken?: string }
): Promise<{ ok: boolean; error?: string; ping?: RawPingInput }> {
  const baseUrl = settings?.macServerUrl?.trim().replace(/\/+$/, '') || '';
  const url = baseUrl ? `${baseUrl}/api/ingest/ping` : '/api/ingest/ping';
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (settings?.bearerToken?.trim()) {
    headers.Authorization = `Bearer ${settings.bearerToken.trim()}`;
  }
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        id: ping.id,
        source: ping.source || (isAndroidNative() ? 'android_native' : 'manual_test'),
        packageName: ping.packageName || ping.app,
        appLabel: ping.appLabel,
        title: ping.title,
        body: ping.body ?? ping.text,
        timestamp: ping.timestamp || new Date().toISOString(),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data.error || `HTTP ${res.status}` };
    return { ok: true, ping: data.ping };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Connessione non riuscita' };
  }
}

export async function testMacConnection(macServerUrl: string, bearerToken: string): Promise<{ ok: boolean; message: string }> {
  const cleanUrl = macServerUrl.trim().replace(/\/+$/, '');
  if (!cleanUrl) return { ok: false, message: 'Inserisci URL del server Mac (es. http://100.x.y.z:5199)' };
  try {
    const res = await fetch(`${cleanUrl}/api/ingest/health`, {
      headers: bearerToken.trim() ? { Authorization: `Bearer ${bearerToken.trim()}` } : {},
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, message: data.error || `Errore HTTP ${res.status}` };
    return { ok: true, message: 'Connesso al server FORMA sul Mac ✓' };
  } catch {
    return { ok: false, message: 'Server Mac non raggiungibile. Verifica Tailscale/Wi-Fi e che Forma sia attivo.' };
  }
}

export type RemoteSyncStatus = {
  exists: boolean;
  revision: number;
  updatedAt: string | null;
  counts: {
    transactions: number;
    debts: number;
    tags: number;
    bankPings: number;
    rules: number;
    savings: number;
  } | null;
  serverTime?: string;
};

function resolveSyncTarget(settings?: PingSettings): { baseUrl: string; headers: Record<string, string> } | null {
  if (isAndroidNative()) {
    const baseUrl = settings?.macServerUrl?.trim().replace(/\/+$/, '') || '';
    const token = settings?.bearerToken?.trim() || '';
    if (!baseUrl || !token) return null;
    return {
      baseUrl,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    };
  }
  return {
    baseUrl: '',
    headers: { 'Content-Type': 'application/json' },
  };
}

export function isWorkspaceSyncConfigured(settings?: PingSettings): boolean {
  return resolveSyncTarget(settings) !== null;
}

export async function fetchWorkspaceSyncStatus(settings?: PingSettings): Promise<RemoteSyncStatus | null> {
  const target = resolveSyncTarget(settings);
  if (!target) return null;
  try {
    const res = await fetch(`${target.baseUrl}/api/sync/status`, {
      cache: 'no-store',
      headers: target.headers.Authorization ? { Authorization: target.headers.Authorization } : undefined,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function syncWorkspaceWithMac(
  db: Database,
  deviceId: string,
  settings?: PingSettings
): Promise<{
  ok: boolean;
  revision?: number;
  updatedAt?: string;
  changed?: boolean;
  data?: Database;
  error?: string;
}> {
  const target = resolveSyncTarget(settings);
  if (!target) {
    return { ok: false, error: 'Configura URL Mac e Bearer Token per sincronizzare' };
  }
  try {
    const res = await fetch(`${target.baseUrl}/api/sync/workspace`, {
      method: 'POST',
      headers: target.headers,
      body: JSON.stringify({
        deviceId,
        baseRevision: db.syncMeta?.revision || 0,
        data: stripDeviceOnlyFields(db),
      }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: payload.error || `HTTP ${res.status}` };
    }
    return {
      ok: true,
      revision: payload.revision,
      updatedAt: payload.updatedAt,
      changed: Boolean(payload.changed),
      data: payload.data as Database,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Server Mac non raggiungibile' };
  }
}
