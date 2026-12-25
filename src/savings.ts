import type { Database, IncomeSource, SavingsEntry, Tag, Transaction } from './types';

export const defaultSavingsTypes = ['Salary', 'Universal', 'Tips'] as const;

const round2 = (n: number) => Math.round(n * 100) / 100;
const SAVINGS_TAG_NAMES = new Set(['risparmi', 'risparmio', 'savings', 'saving']);

export function isSavingsTag(tag: Pick<Tag, 'id' | 'name'>): boolean {
  return tag.id === 'savings' || SAVINGS_TAG_NAMES.has(tag.name.trim().toLowerCase());
}

export function findSavingsTag(tags?: Tag[]): Tag | undefined {
  return (tags || []).find(isSavingsTag);
}

export function ensureSavingsTag(db: Database): Tag {
  const existing = findSavingsTag(db.tags);
  if (existing) return existing;
  const created: Tag = { id: 'savings', name: 'RISPARMI', color: '#3b82f6', image: '🐷' };
  db.tags = [...db.tags, created];
  return created;
}

export function inferSavingsAccount(entry: Pick<SavingsEntry, 'planId' | 'fundingSource' | 'description'>): string {
  if (entry.fundingSource === 'Tips') return 'Cash';
  const plan = (entry.planId || '').trim().toLowerCase();
  const desc = (entry.description || '').trim().toLowerCase();
  if (plan.includes('cash') || plan.includes('contant') || desc.includes('cash') || desc.includes('contant')) {
    return 'Cash';
  }
  return 'Barclays';
}

export function extractSingleFundingSource(funding?: Partial<Record<IncomeSource, number>>): IncomeSource | undefined {
  if (!funding) return undefined;
  const positive = (Object.entries(funding) as [IncomeSource, number][]).filter(([, v]) => Number(v) > 0);
  if (!positive.length) return undefined;
  positive.sort((a, b) => b[1] - a[1]);
  return positive[0][0];
}

export function inferSavingsPlanId(
  tx: Pick<Transaction, 'account' | 'description' | 'subcategoryId' | 'tags'>,
  db: Pick<Database, 'tags' | 'savingsEntries' | 'customWidgets' | 'savingsTypes'>
): string | undefined {
  const opts = savingsOptions(db);
  const subName = tx.subcategoryId
    ? (db.tags || [])
        .flatMap(t => t.subcategories || [])
        .find(s => s.id === tx.subcategoryId)
        ?.name?.trim()
        .toLowerCase()
    : '';
  const acc = (tx.account || '').trim().toLowerCase();
  const desc = (tx.description || '').trim().toLowerCase();

  if (subName) {
    const bySub = opts.find(o => o.id.toLowerCase() === subName || o.title.toLowerCase() === subName);
    if (bySub) return bySub.id;
  }
  for (const candidate of [desc, acc]) {
    if (!candidate) continue;
    const exact = opts.find(o => o.id.toLowerCase() === candidate || o.title.toLowerCase() === candidate);
    if (exact) return exact.id;
  }
  if (acc === 'cash' || acc === 'contanti') {
    const cashOpt = opts.find(o => o.id.toLowerCase() === 'cash' || o.title.toLowerCase() === 'cash');
    if (cashOpt) return cashOpt.id;
  }
  return undefined;
}

export function savingsLedger(db: Pick<Database, 'savingsEntries' | 'customWidgets'>): SavingsEntry[] {
  return (
    db.savingsEntries?.map(e => (e.planId ? e : e.id.startsWith('opening-') ? { ...e, planId: e.id.slice(8) } : e)) ??
    (db.customWidgets || [])
      .filter(w => w.kind === 'savings_plan' && (w.saved || 0) > 0)
      .map(w => ({
        id: `opening-${w.id}`,
        type: 'Deposit' as const,
        amount: w.saved!,
        date: w.createdAt.slice(0, 10),
        description: `Saldo iniziale · ${w.title}`,
        planId: w.id,
      }))
  );
}

export const savingsBalance = (db: Pick<Database, 'savingsEntries' | 'customWidgets'>) =>
  round2(savingsLedger(db).reduce((s, e) => s + (e.type === 'Deposit' ? e.amount : -e.amount), 0));

export const planSavingsBalance = (db: Pick<Database, 'savingsEntries' | 'customWidgets'>, id: string) =>
  round2(
    savingsLedger(db)
      .filter(e => e.planId === id)
      .reduce((s, e) => s + (e.type === 'Deposit' ? e.amount : -e.amount), 0)
  );

export const unassignedSavingsBalance = (db: Pick<Database, 'savingsEntries' | 'customWidgets'>) =>
  round2(
    savingsLedger(db)
      .filter(e => !e.planId)
      .reduce((s, e) => s + (e.type === 'Deposit' ? e.amount : -e.amount), 0)
  );

export function savingsPeriod(db: Pick<Database, 'savingsEntries' | 'customWidgets'>, year: number, month?: number) {
  const prefix = month === undefined ? String(year) : `${year}-${String(month + 1).padStart(2, '0')}`;
  const list = savingsLedger(db).filter(e => e.date.startsWith(prefix));
  let deposits = 0;
  let withdrawals = 0;
  let depositCount = 0;
  let withdrawalCount = 0;
  for (const e of list) {
    if (e.type === 'Deposit') {
      deposits += e.amount;
      depositCount++;
    } else {
      withdrawals += e.amount;
      withdrawalCount++;
    }
  }
  deposits = round2(deposits);
  withdrawals = round2(withdrawals);
  return {
    deposits,
    withdrawals,
    net: round2(deposits - withdrawals),
    count: list.length,
    depositCount,
    withdrawalCount,
  };
}

export function savingsOptions(
  db: Pick<Database, 'savingsEntries' | 'customWidgets' | 'savingsTypes'>
): { id: string; title: string; kind: 'source' | 'custom' | 'plan' }[] {
  const plans = (db.customWidgets || []).filter(w => w.kind === 'savings_plan');
  const planIds = new Set(plans.map(w => w.id));
  const base = defaultSavingsTypes.map(s => ({ id: s, title: s, kind: 'source' as const }));
  const baseSet = new Set<string>(defaultSavingsTypes);
  const extraNames = [
    ...new Set([
      ...(db.savingsTypes || []),
      ...savingsLedger(db)
        .map(e => e.planId || '')
        .filter(id => id && !baseSet.has(id) && !planIds.has(id)),
    ]),
  ];
  return [
    ...base,
    ...extraNames.map(name => ({ id: name, title: name, kind: 'custom' as const })),
    ...plans.map(w => ({ id: w.id, title: w.title, kind: 'plan' as const })),
  ];
}

export function validateSavings(entries: SavingsEntry[]) {
  let balance = 0;
  const pools = new Map<string, number>();
  for (const e of entries.toSorted((a, b) => a.date.localeCompare(b.date) || (a.type === 'Deposit' ? -1 : 1))) {
    const delta = e.type === 'Deposit' ? e.amount : -e.amount;
    balance = round2(balance + delta);
    const pool = e.planId || '';
    const subtotal = round2((pools.get(pool) || 0) + delta);
    pools.set(pool, subtotal);
    if (balance < 0) throw Error('Il prelievo supera i risparmi disponibili alla data indicata');
    if (subtotal < 0)
      throw Error('Importo non disponibile per questo obiettivo. Seleziona il piano corretto o i risparmi non assegnati');
  }
  return entries;
}

function dayDiff(a: string, b: string): number {
  const ta = Date.parse(`${a}T12:00:00Z`);
  const tb = Date.parse(`${b}T12:00:00Z`);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return Number.POSITIVE_INFINITY;
  return Math.abs(ta - tb) / 86_400_000;
}

/**
 * Idempotently links existing RISPARMI transactions and SavingsEntry records 1:1
 * without duplicating near-date matches and respecting sync tombstones.
 */
export function reconcileSavingsTransactions(source: Database): Database {
  const rawEntries = source.savingsEntries || [];
  const existingTag = findSavingsTag(source.tags);
  const hasSavingsTxs = Boolean(
    existingTag && (source.transactions || []).some(t => t.tags.includes(existingTag.id) || Boolean(t.savingsId))
  );
  if (!rawEntries.length && !hasSavingsTxs) return source;

  const db = structuredClone(source);
  db.savingsEntries = db.savingsEntries || [];
  const deleted = db.deletedIds || {};
  let changed = false;

  const txById = new Map(db.transactions.map(t => [t.id, t]));
  const savById = new Map(db.savingsEntries.map(e => [e.id, e]));

  // 1. Repair one-sided links or clean dangling links
  for (const tx of db.transactions) {
    if (!tx.savingsId) continue;
    const entry = savById.get(tx.savingsId);
    if (entry) {
      if (entry.transactionId !== tx.id) {
        entry.transactionId = tx.id;
        changed = true;
      }
    } else if (!deleted[tx.savingsId]) {
      tx.savingsId = undefined;
      changed = true;
    }
  }
  for (const entry of db.savingsEntries) {
    if (!entry.transactionId) continue;
    const tx = txById.get(entry.transactionId);
    if (tx) {
      if (tx.savingsId !== entry.id) {
        tx.savingsId = entry.id;
        changed = true;
      }
    } else if (!deleted[entry.transactionId]) {
      entry.transactionId = undefined;
      changed = true;
    }
  }

  let savingsTag = findSavingsTag(db.tags);

  // 2. Match unlinked RISPARMI transactions with unlinked SavingsEntry items in same month (±7 days, exact amount)
  if (savingsTag) {
    const unlinkedTxs = db.transactions.filter(t => !t.savingsId && t.tags.includes(savingsTag!.id));
    const unlinkedEntries = db.savingsEntries.filter(e => !e.transactionId);
    const usedEntries = new Set<string>();

    for (const tx of unlinkedTxs) {
      const expectedType = tx.type === 'Expense' ? 'Deposit' : 'Withdrawal';
      const txPence = Math.round(tx.amount * 100);
      const txMonth = tx.date.slice(0, 7);

      let best: SavingsEntry | undefined;
      let bestDays = Number.POSITIVE_INFINITY;

      for (const entry of unlinkedEntries) {
        if (usedEntries.has(entry.id)) continue;
        if (entry.type !== expectedType) continue;
        if (Math.round(entry.amount * 100) !== txPence) continue;
        if (entry.date.slice(0, 7) !== txMonth) continue;
        const diff = dayDiff(tx.date, entry.date);
        if (diff <= 7 && diff < bestDays) {
          best = entry;
          bestDays = diff;
        }
      }

      if (best) {
        usedEntries.add(best.id);
        tx.savingsId = best.id;
        best.transactionId = tx.id;
        if (best.type === 'Deposit') {
          const txFundingSource = extractSingleFundingSource(tx.funding);
          if (!best.fundingSource && txFundingSource) {
            best.fundingSource = txFundingSource;
          } else if ((!tx.funding || !Object.keys(tx.funding).length) && best.fundingSource) {
            tx.funding = { [best.fundingSource]: tx.amount };
          }
        }
        changed = true;
      }
    }
  }

  // 3. Create missing linked Transactions for remaining unlinked SavingsEntries
  for (const entry of db.savingsEntries) {
    if (entry.transactionId) continue;
    const txId = `tx-sav-${entry.id}`;
    if (deleted[txId]) continue;
    if (txById.has(txId)) {
      const existingTx = txById.get(txId)!;
      existingTx.savingsId = entry.id;
      entry.transactionId = txId;
      changed = true;
      continue;
    }
    savingsTag = ensureSavingsTag(db);
    const createdTx: Transaction = {
      id: txId,
      savingsId: entry.id,
      type: entry.type === 'Deposit' ? 'Expense' : 'Income',
      description: entry.description || (entry.planId ? String(entry.planId) : 'Risparmio'),
      amount: entry.amount,
      date: entry.date,
      recurring: false,
      isGift: entry.isGift,
      account: inferSavingsAccount(entry),
      tags: [savingsTag.id],
      funding: entry.type === 'Deposit' && entry.fundingSource ? { [entry.fundingSource]: entry.amount } : undefined,
    };
    db.transactions.push(createdTx);
    txById.set(txId, createdTx);
    entry.transactionId = txId;
    changed = true;
  }

  // 4. Create missing linked SavingsEntries for remaining unlinked RISPARMI Transactions
  savingsTag = findSavingsTag(db.tags);
  if (savingsTag) {
    for (const tx of db.transactions) {
      if (tx.savingsId || !tx.tags.includes(savingsTag.id)) continue;
      const savId = `sav-tx-${tx.id}`;
      if (deleted[savId]) continue;
      if (savById.has(savId)) {
        const existingSav = savById.get(savId)!;
        existingSav.transactionId = tx.id;
        tx.savingsId = savId;
        changed = true;
        continue;
      }
      const fundingSource = tx.type === 'Expense' ? extractSingleFundingSource(tx.funding) : undefined;
      const planId = inferSavingsPlanId(tx, db);
      const candidate: SavingsEntry = {
        id: savId,
        transactionId: tx.id,
        type: tx.type === 'Expense' ? 'Deposit' : 'Withdrawal',
        amount: tx.amount,
        date: tx.date,
        description: tx.description.trim() || savingsTag.name,
        planId,
        fundingSource: tx.isGift ? undefined : fundingSource,
        isGift: tx.isGift,
      };
      try {
        validateSavings([...db.savingsEntries, candidate]);
        db.savingsEntries.push(candidate);
        savById.set(savId, candidate);
        tx.savingsId = savId;
        changed = true;
      } catch {
        // Leave historical invalid withdrawal unlinked rather than failing app initialization
      }
    }
  }

  return changed ? db : source;
}
