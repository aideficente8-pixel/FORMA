import type {
  BankPing,
  BankStatement,
  BankTransfer,
  CategorizationRule,
  CustomWidget,
  Database,
  Debt,
  MonthCheck,
  PingStatus,
  SavingsEntry,
  ScheduledPayment,
  Tag,
  Transaction,
} from './types';

const TOMBSTONE_TTL_MS = 90 * 86_400_000; // 90 days

const PING_STATUS_RANK: Record<PingStatus, number> = {
  ignored: 4,
  auto_categorized: 3,
  duplicate: 2,
  pending_review: 1,
};

function collectIds(db: Database): Set<string> {
  const ids = new Set<string>();
  for (const t of db.transactions || []) ids.add(t.id);
  for (const d of db.debts || []) ids.add(d.id);
  for (const tag of db.tags || []) ids.add(tag.id);
  for (const p of db.bankPings || []) ids.add(p.id);
  for (const r of db.categorizationRules || []) ids.add(r.id);
  for (const s of db.savingsEntries || []) ids.add(s.id);
  for (const p of db.scheduledPayments || []) ids.add(p.id);
  for (const w of db.customWidgets || []) ids.add(w.id);
  for (const tr of db.bankTransfers || []) ids.add(tr.id);
  return ids;
}

export function pruneTombstones(
  deletedIds: Record<string, string> | undefined,
  nowMs = Date.now()
): Record<string, string> {
  if (!deletedIds) return {};
  const out: Record<string, string> = {};
  for (const [id, at] of Object.entries(deletedIds)) {
    const ts = Date.parse(at);
    if (Number.isFinite(ts) && nowMs - ts <= TOMBSTONE_TTL_MS) {
      out[id] = at;
    }
  }
  return out;
}

/**
 * Automatically tracks deleted entity IDs as tombstones whenever `setDb` mutates the database.
 */
export function recordTombstones(prev: Database, next: Database, nowIso = new Date().toISOString()): Database {
  const prevIds = collectIds(prev);
  const nextIds = collectIds(next);
  const merged = pruneTombstones({ ...(prev.deletedIds || {}), ...(next.deletedIds || {}) }, Date.parse(nowIso));

  for (const id of prevIds) {
    if (!nextIds.has(id)) {
      merged[id] = nowIso;
    }
  }
  for (const id of nextIds) {
    if (merged[id]) {
      delete merged[id];
    }
  }

  return {
    ...next,
    deletedIds: merged,
    syncMeta: {
      revision: next.syncMeta?.revision ?? prev.syncMeta?.revision ?? 0,
      updatedAt: nowIso,
      lastSyncedAt: next.syncMeta?.lastSyncedAt ?? prev.syncMeta?.lastSyncedAt,
      deviceId: next.syncMeta?.deviceId ?? prev.syncMeta?.deviceId,
    },
  };
}

/**
 * Strips device-local fields before uploading to the sync server.
 */
export function stripDeviceOnlyFields(db: Database): Database {
  const { pingSettings: _ps, geminiMessages: _gm, aiUndo: _au, ...rest } = db;
  return structuredClone(rest) as Database;
}

function mergeTombstones(
  a?: Record<string, string>,
  b?: Record<string, string>
): Record<string, string> {
  const merged: Record<string, string> = {};
  const allKeys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  for (const key of allKeys) {
    const va = a?.[key];
    const vb = b?.[key];
    if (va && vb) merged[key] = va >= vb ? va : vb;
    else if (va) merged[key] = va;
    else if (vb) merged[key] = vb;
  }
  return pruneTombstones(merged);
}

function mergeById<T extends { id: string }>(
  localList: T[] | undefined,
  remoteList: T[] | undefined,
  deletedIds: Record<string, string>,
  resolveConflict: (localItem: T, remoteItem: T) => T
): T[] {
  const map = new Map<string, T>();
  for (const item of remoteList || []) {
    if (!deletedIds[item.id]) map.set(item.id, item);
  }
  for (const item of localList || []) {
    if (deletedIds[item.id]) continue;
    const existing = map.get(item.id);
    if (!existing) {
      map.set(item.id, item);
    } else {
      map.set(item.id, resolveConflict(item, existing));
    }
  }
  return Array.from(map.values());
}

function mergeTags(
  localTags: Tag[],
  remoteTags: Tag[],
  deletedIds: Record<string, string>,
  preferRemote: boolean
): Tag[] {
  return mergeById(localTags, remoteTags, deletedIds, (loc, rem) => {
    const base = preferRemote ? rem : loc;
    const other = preferRemote ? loc : rem;
    const subMap = new Map<string, { id: string; name: string }>();
    for (const s of other.subcategories || []) subMap.set(s.id, s);
    for (const s of base.subcategories || []) subMap.set(s.id, s);
    return {
      ...other,
      ...base,
      image: base.image || other.image,
      subcategories: subMap.size ? Array.from(subMap.values()) : undefined,
    };
  });
}

function mergeTransactions(
  localTxs: Transaction[],
  remoteTxs: Transaction[],
  deletedIds: Record<string, string>,
  preferRemote: boolean
): Transaction[] {
  const byId = mergeById(localTxs, remoteTxs, deletedIds, (loc, rem) => {
    // Prefer categorized version if only one side categorized it
    if (loc.tags.length > 0 && rem.tags.length === 0) return loc;
    if (rem.tags.length > 0 && loc.tags.length === 0) return rem;
    return preferRemote ? rem : loc;
  });

  // Deduplicate transactions created independently on two devices from the same bank ping / bank import
  const seenSource = new Map<string, Transaction>();
  const result: Transaction[] = [];
  for (const tx of byId) {
    if (!tx.sourceId) {
      result.push(tx);
      continue;
    }
    const existing = seenSource.get(tx.sourceId);
    if (!existing) {
      seenSource.set(tx.sourceId, tx);
      result.push(tx);
    } else {
      const keepNew =
        (tx.tags.length > existing.tags.length) ||
        (tx.tags.length === existing.tags.length && preferRemote);
      if (keepNew) {
        const idx = result.indexOf(existing);
        if (idx >= 0) result[idx] = tx;
        seenSource.set(tx.sourceId, tx);
      }
    }
  }
  return result;
}

function mergeBankPings(
  localPings: BankPing[] | undefined,
  remotePings: BankPing[] | undefined,
  deletedIds: Record<string, string>,
  preferRemote: boolean
): BankPing[] {
  const byId = mergeById(localPings, remotePings, deletedIds, (loc, rem) => {
    const locRank = PING_STATUS_RANK[loc.status] || 0;
    const remRank = PING_STATUS_RANK[rem.status] || 0;
    if (locRank !== remRank) return locRank > remRank ? loc : rem;
    if (loc.categoryId && !rem.categoryId) return loc;
    if (rem.categoryId && !loc.categoryId) return rem;
    return preferRemote ? rem : loc;
  });

  // Also deduplicate by hash when Android & Mac both ingested the exact same notification
  const byHash = new Map<string, BankPing>();
  for (const ping of byId) {
    const existing = byHash.get(ping.hash);
    if (!existing) {
      byHash.set(ping.hash, ping);
    } else {
      const rankA = PING_STATUS_RANK[existing.status] || 0;
      const rankB = PING_STATUS_RANK[ping.status] || 0;
      if (rankB > rankA || (rankB === rankA && ping.categoryId && !existing.categoryId)) {
        byHash.set(ping.hash, ping);
      }
    }
  }

  return Array.from(byHash.values())
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
    .slice(0, 400);
}

function mergeBankStatements(
  localList: BankStatement[] | undefined,
  remoteList: BankStatement[] | undefined
): BankStatement[] {
  const map = new Map<string, BankStatement>();
  for (const s of [...(remoteList || []), ...(localList || [])]) {
    const existing = map.get(s.account);
    if (!existing || s.importedAt >= existing.importedAt) {
      map.set(s.account, s);
    }
  }
  return Array.from(map.values());
}

function mergeMonthChecks(
  localMap: Record<string, MonthCheck> | undefined,
  remoteMap: Record<string, MonthCheck> | undefined
): Record<string, MonthCheck> {
  const out: Record<string, MonthCheck> = { ...(remoteMap || {}) };
  for (const [key, val] of Object.entries(localMap || {})) {
    const prev = out[key];
    if (!prev || val.checkedAt >= prev.checkedAt) {
      out[key] = val;
    }
  }
  return out;
}

function mergeRecord<T>(
  localMap: Record<string, T> | undefined,
  remoteMap: Record<string, T> | undefined,
  preferRemote: boolean
): Record<string, T> {
  return preferRemote
    ? { ...(localMap || {}), ...(remoteMap || {}) }
    : { ...(remoteMap || {}), ...(localMap || {}) };
}

/**
 * Deterministically merges two FORMA databases (e.g. Mac + Android) without losing concurrent edits.
 */
export function mergeDatabases(
  local: Database,
  remote: Database,
  options?: { prefer?: 'local' | 'remote'; preserveLocalDeviceFields?: boolean }
): Database {
  const localUpdated = local.syncMeta?.updatedAt || '';
  const remoteUpdated = remote.syncMeta?.updatedAt || '';
  const preferRemote =
    options?.prefer === 'remote'
      ? true
      : options?.prefer === 'local'
      ? false
      : remoteUpdated > localUpdated;

  const deletedIds = mergeTombstones(local.deletedIds, remote.deletedIds);

  const pick = <T,>(loc: T, rem: T): T => (preferRemote ? rem : loc);

  const transactions = mergeTransactions(local.transactions || [], remote.transactions || [], deletedIds, preferRemote);
  const tags = mergeTags(local.tags || [], remote.tags || [], deletedIds, preferRemote);
  const debts = mergeById<Debt>(local.debts, remote.debts, deletedIds, pick);
  const bankPings = mergeBankPings(local.bankPings, remote.bankPings, deletedIds, preferRemote);
  const categorizationRules = mergeById<CategorizationRule>(
    local.categorizationRules,
    remote.categorizationRules,
    deletedIds,
    (loc, rem) => ({
      ...(preferRemote ? rem : loc),
      hits: Math.max(loc.hits || 0, rem.hits || 0),
    })
  );
  const savingsEntries = mergeById<SavingsEntry>(local.savingsEntries, remote.savingsEntries, deletedIds, pick);
  const scheduledPayments = mergeById<ScheduledPayment>(local.scheduledPayments, remote.scheduledPayments, deletedIds, pick);
  const customWidgets = mergeById<CustomWidget>(local.customWidgets, remote.customWidgets, deletedIds, pick);
  const bankTransfers = mergeById<BankTransfer>(local.bankTransfers, remote.bankTransfers, deletedIds, pick);
  const bankStatements = mergeBankStatements(local.bankStatements, remote.bankStatements);
  const monthChecks = mergeMonthChecks(local.monthChecks, remote.monthChecks);

  const budgets = mergeRecord(local.budgets, remote.budgets, preferRemote);
  const categoryBudgets = mergeRecord(local.categoryBudgets, remote.categoryBudgets, preferRemote);
  const budgetItems = mergeRecord(local.budgetItems, remote.budgetItems, preferRemote);
  const dashboardLayout = mergeRecord(local.dashboardLayout, remote.dashboardLayout, preferRemote);
  const savingsTypes = Array.from(new Set([...(remote.savingsTypes || []), ...(local.savingsTypes || [])]));

  const dashboardOrder = preferRemote
    ? (remote.dashboardOrder?.length ? remote.dashboardOrder : local.dashboardOrder)
    : (local.dashboardOrder?.length ? local.dashboardOrder : remote.dashboardOrder);

  const latestUpdated = localUpdated >= remoteUpdated ? localUpdated : remoteUpdated;

  const merged: Database = {
    version: 1,
    transactions,
    tags,
    debts,
    bankPings,
    categorizationRules,
    savingsEntries,
    savingsTypes,
    scheduledPayments,
    customWidgets,
    bankTransfers,
    bankStatements,
    monthChecks,
    budgets,
    categoryBudgets,
    budgetItems,
    dashboardLayout,
    dashboardOrder,
    summaryCardsVersion: local.summaryCardsVersion || remote.summaryCardsVersion,
    deletedIds,
    syncMeta: {
      revision: Math.max(local.syncMeta?.revision || 0, remote.syncMeta?.revision || 0),
      updatedAt: latestUpdated || new Date().toISOString(),
      lastSyncedAt: new Date().toISOString(),
      deviceId: local.syncMeta?.deviceId,
    },
  };

  if (options?.preserveLocalDeviceFields !== false) {
    if (local.pingSettings) merged.pingSettings = local.pingSettings;
    if (local.geminiMessages) merged.geminiMessages = local.geminiMessages;
    if (local.aiUndo) merged.aiUndo = local.aiUndo;
  }

  return merged;
}

/**
 * Stable fingerprint of synced workspace data (ignores syncMeta & device-local fields).
 */
export function canonicalSyncFingerprint(db: Database): string {
  const clean = stripDeviceOnlyFields(db);
  const { syncMeta: _sm, ...comparable } = clean;
  const raw = JSON.stringify(comparable);
  let h1 = 0xdeadbeef ^ raw.length;
  let h2 = 0x41c6ce57 ^ raw.length;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}
