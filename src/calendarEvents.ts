import { isCreditCardTransaction } from './accountUtils';
import { savingsLedger, savingsOptions } from './savings';
import type { Database, SavingsEntry, Transaction } from './types';

export type CalendarEventKind = 'income' | 'expense' | 'saving' | 'due' | 'reminder';

export interface CalendarEvent {
  id: string;
  date: string;
  title: string;
  subtitle?: string;
  account?: string;
  amount?: number;
  kind: CalendarEventKind;
  done: boolean;
  isGift?: boolean;
  isCreditCard?: boolean;
  transaction?: Transaction;
  savingEntry?: SavingsEntry;
  navigateTo?: 'DEBS Manager' | 'Overview' | 'Note' | 'Risparmi';
}

export interface CalendarMonthData {
  events: CalendarEvent[];
  counts: Record<CalendarEventKind, number>;
  incomeTotal: number;
  expenseTotal: number;
  incomeCount: number;
  expenseCount: number;
}

const KIND_ORDER: Record<CalendarEventKind, number> = {
  income: 0,
  due: 1,
  saving: 2,
  expense: 3,
  reminder: 4,
};

const round2 = (n: number) => Math.round(n * 100) / 100;

export function normalizeCalendarDate(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim().slice(0, 10);
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (!match) return trimmed;
  return `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
}

export function formatCalendarAccount(account?: string): string | undefined {
  const clean = (account || '').trim();
  if (!clean) return undefined;
  if (clean === 'Conto principale') return 'Barclays';
  return clean;
}

export function resolveTransactionLabel(
  t: Transaction,
  db: Pick<Database, 'tags'>
): { title: string; subtitle?: string } {
  const tagMap = new Map((db.tags || []).map(tag => [tag.id, tag]));
  const primaryTag = t.tags.map(id => tagMap.get(id)).find(Boolean);
  let subName: string | undefined;
  if (t.subcategoryId) {
    for (const tag of db.tags || []) {
      const found = tag.subcategories?.find(s => s.id === t.subcategoryId);
      if (found?.name?.trim()) {
        subName = found.name.trim();
        break;
      }
    }
  }
  const tagName = primaryTag?.name?.trim();
  const desc = (t.description || '').trim();

  const title =
    desc ||
    subName ||
    tagName ||
    t.incomeSource ||
    (t.type === 'Income' ? 'Entrata' : 'Uscita');

  const metaParts: string[] = [];
  if (tagName && tagName.toLowerCase() !== title.toLowerCase()) {
    metaParts.push(tagName);
  }
  if (subName && subName.toLowerCase() !== title.toLowerCase() && subName.toLowerCase() !== (tagName || '').toLowerCase()) {
    metaParts.push(subName);
  }
  if (t.targetAccount) {
    metaParts.push(`Rimborso ${t.targetAccount}`);
  }
  return {
    title,
    subtitle: metaParts.length ? metaParts.join(' · ') : undefined,
  };
}

function sameSavingAndTransaction(entry: SavingsEntry, tx: Transaction): boolean {
  return (
    normalizeCalendarDate(entry.date) === normalizeCalendarDate(tx.date) &&
    Math.round(entry.amount * 100) === Math.round(tx.amount * 100)
  );
}

export function sortCalendarEvents(list: CalendarEvent[]): CalendarEvent[] {
  return list.toSorted((a, b) => {
    const dateCmp = a.date.localeCompare(b.date);
    if (dateCmp !== 0) return dateCmp;
    const kindCmp = KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
    if (kindCmp !== 0) return kindCmp;
    const amtCmp = (b.amount ?? -1) - (a.amount ?? -1);
    if (amtCmp !== 0) return amtCmp;
    return a.title.localeCompare(b.title);
  });
}

export function buildCalendarMonthData(
  db: Database,
  year: number,
  month: number,
  activeFilters: string[] = []
): CalendarMonthData {
  const key = `${year}-${String(month + 1).padStart(2, '0')}`;
  const allSelected = activeFilters.length === 0;
  const includeSaving = allSelected || activeFilters.includes('saving');
  const includeIncome = allSelected || activeFilters.includes('income');
  const includeExpense = allSelected || activeFilters.includes('expense');
  const includeDue = allSelected || activeFilters.includes('due');
  const includeReminder = allSelected || activeFilters.includes('reminder');

  const savingsItems = savingsLedger(db);
  const txById = new Map((db.transactions || []).map(t => [t.id, t]));
  const savById = new Map(savingsItems.map(e => [e.id, e]));
  const savByTxId = new Map<string, SavingsEntry>();
  for (const e of savingsItems) {
    if (e.transactionId) savByTxId.set(e.transactionId, e);
  }

  // Monthly transactions (all Income & Expense in this month, never dropping legacy accounts)
  const monthTxs = (db.transactions || []).filter(t => normalizeCalendarDate(t.date).startsWith(key));
  const incomeTxs = monthTxs.filter(t => t.type === 'Income');
  const expenseTxs = monthTxs.filter(t => t.type === 'Expense');

  const monthSavings = savingsItems.filter(e => normalizeCalendarDate(e.date).startsWith(key));

  const paidScheduleIds = new Set(
    (db.transactions || []).map(t => t.scheduleId).filter(Boolean)
  );
  const monthDue = (db.scheduledPayments || []).filter(
    p => !paidScheduleIds.has(p.id) && normalizeCalendarDate(p.date).startsWith(key)
  );

  const monthWidgetReminders = (db.customWidgets || []).filter(
    w => w.kind === 'reminder' && w.dueDate && normalizeCalendarDate(w.dueDate).startsWith(key)
  );
  const monthNoteReminders = (db.notes || []).filter(
    n => n.dueDate && normalizeCalendarDate(n.dueDate).startsWith(key)
  );

  const counts: Record<CalendarEventKind, number> = {
    income: incomeTxs.length,
    expense: expenseTxs.length,
    saving: monthSavings.length,
    due: monthDue.length,
    reminder: monthWidgetReminders.length + monthNoteReminders.length,
  };

  const events: CalendarEvent[] = [];

  if (includeSaving) {
    const planTitles = new Map(savingsOptions(db).map(o => [o.id, o.title]));
    for (const e of monthSavings) {
      const linkedTx =
        (e.transactionId ? txById.get(e.transactionId) : undefined) ||
        (db.transactions || []).find(t => t.savingsId === e.id);
      const planTitle = e.planId ? planTitles.get(e.planId) || e.planId : undefined;
      const desc = (e.description || '').trim() || planTitle || 'Risparmio';
      events.push({
        id: `sav-${e.id}`,
        date: normalizeCalendarDate(e.date),
        title: e.type === 'Deposit' ? `Risparmio · ${desc}` : `Prelievo · ${desc}`,
        subtitle: planTitle ? `Salvadanaio · ${planTitle}` : 'Risparmi',
        account: formatCalendarAccount(linkedTx?.account),
        amount: e.amount,
        kind: 'saving',
        done: true,
        isGift: e.isGift || linkedTx?.isGift,
        transaction: linkedTx,
        savingEntry: e,
        navigateTo: 'Risparmi',
      });
    }
  }

  for (const t of monthTxs) {
    const kind: CalendarEventKind = t.type === 'Income' ? 'income' : 'expense';
    if (kind === 'income' && !includeIncome) continue;
    if (kind === 'expense' && !includeExpense) continue;

    // Deduplicate only when Savings are ALSO shown AND the linked SavingsEntry matches date & amount.
    // When filtering exclusively by Entrate or Uscite (without Risparmi), keep ALL transactions of that type.
    if (includeSaving) {
      const linkedSav = savByTxId.get(t.id) || (t.savingsId ? savById.get(t.savingsId) : undefined);
      if (linkedSav && sameSavingAndTransaction(linkedSav, t)) {
        continue;
      }
    }

    const { title, subtitle } = resolveTransactionLabel(t, db);
    events.push({
      id: t.id,
      date: normalizeCalendarDate(t.date),
      title,
      subtitle,
      account: formatCalendarAccount(t.account),
      amount: t.amount,
      kind,
      done: true,
      isGift: t.isGift,
      isCreditCard: isCreditCardTransaction(t, db.bankStatements, db.tags),
      transaction: t,
    });
  }

  if (includeDue) {
    for (const p of monthDue) {
      const debtTitle = (db.debts || []).find(d => d.id === p.debtId)?.title || 'Debito';
      events.push({
        id: `due-${p.id}`,
        date: normalizeCalendarDate(p.date),
        title: `${debtTitle} · ${p.description}`,
        subtitle: 'Rata pianificata',
        amount: p.amount,
        kind: 'due',
        done: false,
        navigateTo: 'DEBS Manager',
      });
    }
  }

  if (includeReminder) {
    for (const w of monthWidgetReminders) {
      events.push({
        id: `rem-w-${w.id}`,
        date: normalizeCalendarDate(w.dueDate),
        title: w.title,
        subtitle: 'Promemoria widget',
        amount: undefined,
        kind: 'reminder',
        done: !!w.completed,
        navigateTo: 'Overview',
      });
    }
    for (const n of monthNoteReminders) {
      events.push({
        id: `rem-n-${n.id}`,
        date: normalizeCalendarDate(n.dueDate),
        title: n.title.trim() || 'Nota',
        subtitle: n.kind === 'task' ? 'Attività · Note' : 'Scadenza · Note',
        amount: undefined,
        kind: 'reminder',
        done: !!n.completed,
        navigateTo: 'Note',
      });
    }
  }

  return {
    events: sortCalendarEvents(events),
    counts,
    incomeTotal: round2(incomeTxs.reduce((s, t) => s + t.amount, 0)),
    expenseTotal: round2(expenseTxs.reduce((s, t) => s + t.amount, 0)),
    incomeCount: incomeTxs.length,
    expenseCount: expenseTxs.length,
  };
}
