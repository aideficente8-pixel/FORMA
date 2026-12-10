import { mkdir, readFile, writeFile, rename, readdir, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';
import { isLocalRequest } from './local-request.mjs';
import { getOrCreateIngestConfig } from './pings.mjs';

const syncDir = process.env.FORMA_SYNC_DIR || join(homedir(), 'Library', 'Application Support', 'Forma', 'Sync');
const historyDir = join(syncDir, 'history');
const workspaceFile = join(syncDir, 'workspace.json');

const TOMBSTONE_TTL_MS = 90 * 86_400_000;
const PING_STATUS_RANK = { ignored: 4, auto_categorized: 3, duplicate: 2, pending_review: 1 };

let syncQueue = Promise.resolve();

function corsHeaders(req) {
  const origin = req.headers.origin;
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  };
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
  }
  return headers;
}

function sendJson(req, res, status, data) {
  res.writeHead(status, corsHeaders(req));
  res.end(JSON.stringify(data));
}

function isLocalHost(host) {
  const port = Number(process.env.FORMA_PORT || 5199);
  return [`localhost:${port}`, `127.0.0.1:${port}`].includes(String(host || '').toLowerCase());
}

function validBearer(req, expectedToken) {
  const auth = String(req.headers.authorization || '');
  if (!auth.startsWith('Bearer ')) return false;
  const provided = auth.slice(7).trim();
  const a = Buffer.from(provided);
  const b = Buffer.from(expectedToken);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

async function readBody(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (Buffer.byteLength(text) > 16 * 1024 * 1024) {
      throw Object.assign(new Error('Workspace troppo grande'), { status: 413 });
    }
  }
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error('JSON non valido'), { status: 400 });
  }
}

function validDb(data) {
  return (
    data &&
    typeof data === 'object' &&
    data.version === 1 &&
    Array.isArray(data.transactions) &&
    Array.isArray(data.debts) &&
    Array.isArray(data.tags)
  );
}

function stripDeviceFields(db) {
  const copy = structuredClone(db);
  delete copy.pingSettings;
  delete copy.geminiMessages;
  delete copy.aiUndo;
  return copy;
}

function pruneTombstones(deletedIds) {
  if (!deletedIds || typeof deletedIds !== 'object') return {};
  const now = Date.now();
  const out = {};
  for (const [id, at] of Object.entries(deletedIds)) {
    const ts = Date.parse(String(at));
    if (Number.isFinite(ts) && now - ts <= TOMBSTONE_TTL_MS) {
      out[id] = String(at);
    }
  }
  return out;
}

function mergeTombstones(a, b) {
  const merged = {};
  for (const key of new Set([...Object.keys(a || {}), ...Object.keys(b || {})])) {
    const va = a?.[key];
    const vb = b?.[key];
    if (va && vb) merged[key] = va >= vb ? va : vb;
    else if (va) merged[key] = va;
    else if (vb) merged[key] = vb;
  }
  return pruneTombstones(merged);
}

function mergeById(existingList, incomingList, deletedIds, resolveConflict) {
  const map = new Map();
  for (const item of existingList || []) {
    if (item?.id && !deletedIds[item.id]) map.set(item.id, item);
  }
  for (const item of incomingList || []) {
    if (!item?.id || deletedIds[item.id]) continue;
    const prev = map.get(item.id);
    map.set(item.id, prev ? resolveConflict(prev, item) : item);
  }
  return Array.from(map.values());
}

function mergeServerDatabases(serverDb, incomingDb) {
  const s = stripDeviceFields(serverDb);
  const inc = stripDeviceFields(incomingDb);
  const sUpdated = s.syncMeta?.updatedAt || '';
  const incUpdated = inc.syncMeta?.updatedAt || '';
  const preferIncoming = incUpdated >= sUpdated;

  const deletedIds = mergeTombstones(s.deletedIds, inc.deletedIds);
  const pick = (a, b) => (preferIncoming ? b : a);

  const rawTxs = mergeById(s.transactions, inc.transactions, deletedIds, (a, b) => {
    const aTags = Array.isArray(a.tags) ? a.tags.length : 0;
    const bTags = Array.isArray(b.tags) ? b.tags.length : 0;
    if (aTags > 0 && bTags === 0) return a;
    if (bTags > 0 && aTags === 0) return b;
    return preferIncoming ? b : a;
  });

  // Dedupe transactions by sourceId
  const seenSource = new Map();
  const transactions = [];
  for (const tx of rawTxs) {
    if (!tx.sourceId) {
      transactions.push(tx);
      continue;
    }
    const prev = seenSource.get(tx.sourceId);
    if (!prev) {
      seenSource.set(tx.sourceId, tx);
      transactions.push(tx);
    } else {
      const keepNew =
        (tx.tags?.length || 0) > (prev.tags?.length || 0) ||
        ((tx.tags?.length || 0) === (prev.tags?.length || 0) && preferIncoming);
      if (keepNew) {
        const idx = transactions.indexOf(prev);
        if (idx >= 0) transactions[idx] = tx;
        seenSource.set(tx.sourceId, tx);
      }
    }
  }

  const tags = mergeById(s.tags, inc.tags, deletedIds, (a, b) => {
    const base = preferIncoming ? b : a;
    const other = preferIncoming ? a : b;
    const subMap = new Map();
    for (const sub of other.subcategories || []) subMap.set(sub.id, sub);
    for (const sub of base.subcategories || []) subMap.set(sub.id, sub);
    return {
      ...other,
      ...base,
      image: base.image || other.image,
      subcategories: subMap.size ? Array.from(subMap.values()) : undefined,
    };
  });

  const debts = mergeById(s.debts, inc.debts, deletedIds, pick);

  const rawPings = mergeById(s.bankPings, inc.bankPings, deletedIds, (a, b) => {
    const ra = PING_STATUS_RANK[a.status] || 0;
    const rb = PING_STATUS_RANK[b.status] || 0;
    if (ra !== rb) return ra > rb ? a : b;
    if (a.categoryId && !b.categoryId) return a;
    if (b.categoryId && !a.categoryId) return b;
    return preferIncoming ? b : a;
  });
  const byHash = new Map();
  for (const p of rawPings) {
    const prev = byHash.get(p.hash);
    if (!prev) {
      byHash.set(p.hash, p);
    } else {
      const ra = PING_STATUS_RANK[prev.status] || 0;
      const rb = PING_STATUS_RANK[p.status] || 0;
      if (rb > ra || (rb === ra && p.categoryId && !prev.categoryId)) {
        byHash.set(p.hash, p);
      }
    }
  }
  const bankPings = Array.from(byHash.values())
    .sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')))
    .slice(0, 400);

  const categorizationRules = mergeById(s.categorizationRules, inc.categorizationRules, deletedIds, (a, b) => ({
    ...(preferIncoming ? b : a),
    hits: Math.max(a.hits || 0, b.hits || 0),
  }));

  const savingsEntries = mergeById(s.savingsEntries, inc.savingsEntries, deletedIds, pick);
  const scheduledPayments = mergeById(s.scheduledPayments, inc.scheduledPayments, deletedIds, pick);
  const customWidgets = mergeById(s.customWidgets, inc.customWidgets, deletedIds, pick);
  const bankTransfers = mergeById(s.bankTransfers, inc.bankTransfers, deletedIds, pick);

  const stmtMap = new Map();
  for (const st of [...(s.bankStatements || []), ...(inc.bankStatements || [])]) {
    if (!st?.account) continue;
    const prev = stmtMap.get(st.account);
    if (!prev || String(st.importedAt || '') >= String(prev.importedAt || '')) {
      stmtMap.set(st.account, st);
    }
  }
  const bankStatements = Array.from(stmtMap.values());

  const monthChecks = { ...(s.monthChecks || {}) };
  for (const [k, v] of Object.entries(inc.monthChecks || {})) {
    if (!monthChecks[k] || String(v?.checkedAt || '') >= String(monthChecks[k]?.checkedAt || '')) {
      monthChecks[k] = v;
    }
  }

  const mergeRec = (a, b) => (preferIncoming ? { ...(a || {}), ...(b || {}) } : { ...(b || {}), ...(a || {}) });
  const latestUpdated = incUpdated >= sUpdated ? incUpdated : sUpdated;

  return {
    version: 1,
    transactions,
    tags,
    debts,
    bankPings,
    categorizationRules,
    savingsEntries,
    savingsTypes: Array.from(new Set([...(s.savingsTypes || []), ...(inc.savingsTypes || [])])),
    scheduledPayments,
    customWidgets,
    bankTransfers,
    bankStatements,
    monthChecks,
    budgets: mergeRec(s.budgets, inc.budgets),
    categoryBudgets: mergeRec(s.categoryBudgets, inc.categoryBudgets),
    budgetItems: mergeRec(s.budgetItems, inc.budgetItems),
    dashboardLayout: mergeRec(s.dashboardLayout, inc.dashboardLayout),
    dashboardOrder: preferIncoming
      ? (inc.dashboardOrder?.length ? inc.dashboardOrder : s.dashboardOrder)
      : (s.dashboardOrder?.length ? s.dashboardOrder : inc.dashboardOrder),
    summaryCardsVersion: inc.summaryCardsVersion || s.summaryCardsVersion,
    deletedIds,
    syncMeta: {
      revision: Math.max(s.syncMeta?.revision || 0, inc.syncMeta?.revision || 0),
      updatedAt: latestUpdated || new Date().toISOString(),
    },
  };
}

function contentHash(db) {
  const clean = stripDeviceFields(db);
  delete clean.syncMeta;
  return createHash('sha256').update(JSON.stringify(clean)).digest('hex');
}

function summarize(record) {
  if (!record?.data) {
    return { exists: false, revision: 0, updatedAt: null, counts: null };
  }
  const d = record.data;
  return {
    exists: true,
    revision: record.revision || 0,
    updatedAt: record.updatedAt || null,
    counts: {
      transactions: d.transactions?.length || 0,
      debts: d.debts?.length || 0,
      tags: d.tags?.length || 0,
      bankPings: d.bankPings?.length || 0,
      rules: d.categorizationRules?.length || 0,
      savings: d.savingsEntries?.length || 0,
    },
  };
}

async function readStoredWorkspace() {
  try {
    const raw = JSON.parse(await readFile(workspaceFile, 'utf8'));
    if (raw && validDb(raw.data)) return raw;
  } catch {}
  return null;
}

async function writeStoredWorkspace(record, previous) {
  await mkdir(historyDir, { recursive: true, mode: 0o700 });
  if (previous) {
    const histName = `rev-${String(previous.revision || 0).padStart(6, '0')}-${Date.now()}.json`;
    await writeFile(join(historyDir, histName), JSON.stringify(previous), { mode: 0o600 }).catch(() => {});
    const files = (await readdir(historyDir).catch(() => [])).filter(f => f.endsWith('.json')).sort().reverse();
    for (const stale of files.slice(15)) {
      await unlink(join(historyDir, stale)).catch(() => {});
    }
  }
  const tmp = `${workspaceFile}.${Date.now()}.tmp`;
  await writeFile(tmp, JSON.stringify(record), { mode: 0o600 });
  await rename(tmp, workspaceFile);
}

function serialized(fn) {
  const next = syncQueue.catch(() => {}).then(fn);
  syncQueue = next;
  return next;
}

export async function handleSync(req, res, pathname) {
  if (!pathname.startsWith('/api/sync')) return false;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders(req));
    res.end();
    return true;
  }

  try {
    const cfg = await getOrCreateIngestConfig();
    const host = req.headers.host;
    const origin = req.headers.origin;
    const sameOriginLocal = isLocalRequest(req) && isLocalHost(host) && (!origin || origin === `http://${host}`);
    const hasBearer = validBearer(req, cfg.token);

    if (!sameOriginLocal && !hasBearer) {
      sendJson(req, res, 401, { error: 'Token Bearer mancante o non valido' });
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/sync/status') {
      const stored = await readStoredWorkspace();
      sendJson(req, res, 200, { ...summarize(stored), serverTime: new Date().toISOString() });
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/sync/workspace') {
      const stored = await readStoredWorkspace();
      if (!stored) {
        sendJson(req, res, 200, { exists: false, revision: 0, updatedAt: null, data: null });
        return true;
      }
      sendJson(req, res, 200, {
        exists: true,
        revision: stored.revision,
        updatedAt: stored.updatedAt,
        data: stored.data,
      });
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/sync/workspace') {
      const input = await readBody(req);
      if (!validDb(input?.data)) {
        sendJson(req, res, 400, { error: 'Workspace FORMA non valido' });
        return true;
      }
      const incoming = stripDeviceFields(input.data);
      const deviceId = typeof input.deviceId === 'string' ? input.deviceId.slice(0, 80) : 'unknown';

      const result = await serialized(async () => {
        const stored = await readStoredWorkspace();
        const nowIso = new Date().toISOString();

        if (!stored) {
          const initial = {
            ...incoming,
            syncMeta: {
              revision: 1,
              updatedAt: incoming.syncMeta?.updatedAt || nowIso,
            },
          };
          const record = {
            revision: 1,
            updatedAt: nowIso,
            lastDeviceId: deviceId,
            hash: contentHash(initial),
            data: initial,
          };
          await writeStoredWorkspace(record, null);
          return { revision: 1, updatedAt: nowIso, changed: true, data: initial };
        }

        const merged = mergeServerDatabases(stored.data, incoming);
        const nextHash = contentHash(merged);

        if (nextHash === stored.hash) {
          return {
            revision: stored.revision,
            updatedAt: stored.updatedAt,
            changed: false,
            data: stored.data,
          };
        }

        const nextRevision = (stored.revision || 0) + 1;
        const finalized = {
          ...merged,
          syncMeta: {
            revision: nextRevision,
            updatedAt: merged.syncMeta?.updatedAt || nowIso,
          },
        };
        const record = {
          revision: nextRevision,
          updatedAt: nowIso,
          lastDeviceId: deviceId,
          hash: nextHash,
          data: finalized,
        };
        await writeStoredWorkspace(record, stored);
        return { revision: nextRevision, updatedAt: nowIso, changed: true, data: finalized };
      });

      sendJson(req, res, 200, {
        ok: true,
        revision: result.revision,
        updatedAt: result.updatedAt,
        changed: result.changed,
        data: result.data,
      });
      return true;
    }

    sendJson(req, res, 404, { error: 'Endpoint sync non trovato' });
    return true;
  } catch (error) {
    sendJson(req, res, error?.status || 500, { error: error?.message || 'Errore sync workspace' });
    return true;
  }
}
