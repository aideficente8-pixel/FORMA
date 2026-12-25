import type { Database, Transaction, BankStatement, BankProvider } from './types';
import { inferIncomeSource } from './incomeSources';

export const DEFAULT_START_DATE = '2026-11-01';

export interface AccountCardItem {
  id: string;
  name: string;
  provider?: BankProvider;
  isCredit: boolean;
}

export type CardTransactionRole = 'income' | 'expense' | 'repayment';

export interface AccountTransactionEntry {
  transaction: Transaction;
  role: CardTransactionRole;
  effectiveAmount: number;
}

export interface AccountBalanceInfo extends AccountCardItem {
  rawBalance: number;
  displayBalance: number;
  usedCredit?: number;
  availableCredit?: number;
  creditLimit?: number;
  utilizationPct?: number;
  income: number;
  expense: number;
  netFlow: number;
  transactionCount: number;
  latestDate?: string;
  statementBalance?: number;
  startDate?: string;
}

export const defaultAccounts: AccountCardItem[] = [
  { id: 'barclays', name: 'Barclays', provider: 'barclays', isCredit: false },
  { id: 'capital-one', name: 'Capital One', provider: 'capital-one', isCredit: true },
  { id: 'zable', name: 'Zable', provider: 'zable', isCredit: true },
  { id: 'uphold', name: 'Uphold', provider: 'uphold', isCredit: false },
  { id: 'cash', name: 'Cash', provider: undefined, isCredit: false },
];

const round2 = (v: number) => Math.round(v * 100) / 100;

export function normalizeCardName(name: string): string {
  return (name || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

function cardNameMatchesText(text: string, cardName: string): boolean {
  const candidate = normalizeCardName(text);
  const target = normalizeCardName(cardName);
  if (!candidate || !target) return false;
  if (candidate === target) return true;
  if (target.length >= 4 && candidate.includes(target)) return true;
  return false;
}

export function getCreditCardNames(statements?: BankStatement[]): string[] {
  const names = new Set<string>(
    defaultAccounts.filter(a => a.isCredit).map(a => a.name)
  );
  for (const s of statements || []) {
    if (s.creditLimit !== undefined && s.account.trim()) {
      names.add(s.account.trim());
    }
  }
  return Array.from(names);
}

/**
 * Checks whether a transaction is charged directly on a credit card (e.g. Zable, Capital One)
 * rather than paid from a debit/cash account.
 * Repayments paid FROM a debit/cash account TO a credit card return false.
 */
export function isCreditCardTransaction(
  t: Transaction,
  statements?: BankStatement[],
  tags?: Database['tags']
): boolean {
  const creditCards = getCreditCardNames(statements);
  return creditCards.some(name => matchesAccount(t, name, tags));
}

/**
 * Returns true if a transaction affects cashflow / Saldo Netto.
 * Excludes gifts (isGift) and direct credit card charges (only repayments from debit/cash count).
 */
export function countsInNetBalance(
  t: Transaction,
  statements?: BankStatement[],
  tags?: Database['tags']
): boolean {
  if (t.isGift) return false;
  if (isCreditCardTransaction(t, statements, tags)) return false;
  return true;
}

/**
 * Checks if an income transaction is "Tips" (Mance).
 * Rule: Tips are always physical cash in hand, never deposited directly to bank cards.
 */
export function isTipsIncome(t: Transaction, tags?: Database['tags']): boolean {
  if (t.type !== 'Income') return false;
  if (t.incomeSource === 'Tips') return true;
  if (tags && inferIncomeSource(t, tags) === 'Tips') return true;
  const desc = (t.description || '').trim().toLowerCase();
  if (
    desc === 'tips' ||
    desc === 'tip' ||
    desc === 'mance' ||
    desc === 'mancia' ||
    desc.startsWith('tips ') ||
    desc.startsWith('tip ')
  ) {
    return true;
  }
  if (tags && t.subcategoryId) {
    const sub = tags
      .flatMap(tag => tag.subcategories || [])
      .find(s => s.id === t.subcategoryId)
      ?.name?.toLowerCase();
    if (sub && (sub === 'tips' || sub === 'tip' || sub === 'mance' || sub === 'mancia')) {
      return true;
    }
  }
  return false;
}

/**
 * Checks if a transaction directly belongs to a given account/card (by its primary account).
 * If startDate is provided, transactions before that date are excluded.
 */
export function matchesAccount(
  t: Transaction,
  accountName: string,
  tags?: Database['tags'],
  startDate?: string
): boolean {
  if (startDate && t.date < startDate) {
    return false;
  }

  const target = accountName.trim().toLowerCase();
  const acc = (t.account || '').trim().toLowerCase();

  // Rule: All "Tips" income are 100% CASH. They NEVER go onto any bank card or credit card.
  if (t.type === 'Income' && isTipsIncome(t, tags)) {
    return target === 'cash' || target === 'contanti';
  }

  // Cash variations
  if (target === 'cash' || target === 'contanti') {
    if (t.debtId && t.type === 'Expense') return acc === 'cash' || acc === 'contanti';
    if (acc === 'cash' || acc === 'contanti' || acc.includes('cash') || acc.includes('contant')) {
      return true;
    }
    // Any expense funded by Tips is paid with Cash!
    if (t.type === 'Expense' && (t.funding?.Tips || 0) > 0) {
      return true;
    }
    return false;
  }

  // Barclays & Primary account variations
  if (target === 'barclays' || target === 'conto principale') {
    // If it's an expense completely funded by Tips (Cash), it's not a Barclays expense
    if (!t.debtId && t.type === 'Expense' && (t.funding?.Tips || 0) >= t.amount) {
      return false;
    }
    if (acc === 'cash' || acc === 'contanti') {
      return false;
    }
    if (t.sourceId?.startsWith('barclays:')) return true;
    if (acc === 'barclays' || acc === 'conto principale') return true;
    if (acc.includes('barclays')) return true;
    return false;
  }

  // Capital One
  if (target === 'capital-one' || target === 'capital one') {
    if (t.sourceId?.startsWith('capital-one:')) return true;
    if (acc === 'capital-one' || acc === 'capital one') return true;
    if (acc.includes('capital one') || acc.includes('capital-one')) return true;
    return false;
  }

  // Zable
  if (target === 'zable') {
    if (t.sourceId?.startsWith('zable:')) return true;
    if (acc === 'zable' || acc.includes('zable')) return true;
    return false;
  }

  // Uphold
  if (target === 'uphold') {
    if (t.sourceId?.startsWith('uphold:')) return true;
    if (acc === 'uphold' || acc.includes('uphold')) return true;
    return false;
  }

  // Exact or substring match for custom accounts
  return acc === target || acc.includes(target) || target.includes(acc);
}

/**
 * Detects whether an Expense transaction made from another account (e.g. Barclays, Cash)
 * is actually a repayment toward a credit card (e.g. Zable, Capital One).
 * Returns the canonical credit card name if detected, otherwise undefined.
 */
export function detectCreditCardRepaymentTarget(
  t: Transaction,
  tags?: Database['tags'],
  debts?: Database['debts'],
  creditCardNames?: string[]
): string | undefined {
  if (t.type !== 'Expense') return undefined;

  const knownCreditCards =
    creditCardNames && creditCardNames.length > 0
      ? creditCardNames
      : defaultAccounts.filter(a => a.isCredit).map(a => a.name);

  // 1. Explicit targetAccount always takes precedence
  if (t.targetAccount && t.targetAccount.trim()) {
    const matched = knownCreditCards.find(
      name =>
        cardNameMatchesText(t.targetAccount!, name) &&
        !matchesAccount(t, name, tags)
    );
    return matched;
  }

  // Do not auto-infer a repayment when the expense was charged directly on a credit card
  if (knownCreditCards.some(name => matchesAccount(t, name, tags))) {
    return undefined;
  }

  // 2. Subcategory name matches a credit card (e.g. DEBITI -> ZABLE)
  if (tags && t.subcategoryId) {
    const subName = tags
      .flatMap(tag => tag.subcategories || [])
      .find(s => s.id === t.subcategoryId)?.name;
    if (subName) {
      const subMatches = knownCreditCards.filter(name => cardNameMatchesText(subName, name));
      if (subMatches.length === 1) {
        return subMatches[0];
      }
    }
  }

  // 3. Linked debt title matches a credit card (e.g. debtId -> "CAPITALone" / "ZABLE")
  if (debts && t.debtId) {
    const linkedDebt = debts.find(d => d.id === t.debtId);
    if (linkedDebt?.title) {
      const debtMatches = knownCreditCards.filter(name => cardNameMatchesText(linkedDebt.title, name));
      if (debtMatches.length === 1) {
        return debtMatches[0];
      }
    }
  }

  // 4. Description mentions a single credit card in a debt / repayment context
  const desc = (t.description || '').trim();
  if (desc) {
    const hasDebtTag = Boolean(
      t.debtId ||
        t.tags.some(id => {
          if (id === 'debt') return true;
          const tag = tags?.find(x => x.id === id);
          return Boolean(tag && tag.name.toLowerCase().includes('debit'));
        })
    );
    const hasRepaymentKeyword = /\b(rimborso|pagamento|rata|saldo|pay|repay|credit\s*card|carta)\b/i.test(desc);

    if (hasDebtTag || hasRepaymentKeyword) {
      const descMatches = knownCreditCards.filter(name => cardNameMatchesText(desc, name));
      if (descMatches.length === 1) {
        return descMatches[0];
      }
    }
  }

  return undefined;
}

/**
 * Checks if a transaction is a repayment targeting a specific credit card.
 */
export function isCreditCardRepaymentFor(
  t: Transaction,
  cardName: string,
  tags?: Database['tags'],
  debts?: Database['debts'],
  creditCardNames?: string[]
): boolean {
  const target = detectCreditCardRepaymentTarget(t, tags, debts, creditCardNames);
  if (!target) return false;
  return normalizeCardName(target) === normalizeCardName(cardName);
}

/**
 * Computes effective expense amount for a card (accounting for cash Tips funding).
 */
export function getCardExpenseAmount(t: Transaction, cardId: string): number {
  if (t.type !== 'Expense') return 0;
  if (t.debtId) return t.amount;
  const acc = (t.account || '').trim().toLowerCase();
  const tipsFunded = t.funding?.Tips || 0;

  if (cardId === 'cash') {
    if (acc === 'cash' || acc === 'contanti' || acc.includes('cash') || acc.includes('contant')) {
      return t.amount;
    }
    return tipsFunded;
  }

  if (cardId === 'barclays') {
    if (acc === 'cash' || acc === 'contanti') return 0;
    return Math.max(0, t.amount - tipsFunded);
  }

  return t.amount;
}

/**
 * Returns all transactions affecting a given account/card from startDate onwards,
 * together with their role ('income' | 'expense' | 'repayment') and effective amount.
 */
export function getAccountTransactions(
  card: AccountCardItem,
  transactions: Transaction[],
  tags?: Database['tags'],
  debts?: Database['debts'],
  startDate?: string,
  creditCardNames?: string[]
): AccountTransactionEntry[] {
  const entries: AccountTransactionEntry[] = [];

  for (const t of transactions) {
    if (t.isGift) continue;
    if (startDate && t.date < startDate) continue;

    if (card.isCredit && isCreditCardRepaymentFor(t, card.name, tags, debts, creditCardNames)) {
      entries.push({
        transaction: t,
        role: 'repayment',
        effectiveAmount: t.amount,
      });
      continue;
    }

    if (matchesAccount(t, card.name, tags, startDate)) {
      if (t.type === 'Income') {
        entries.push({
          transaction: t,
          role: 'income',
          effectiveAmount: t.amount,
        });
      } else {
        const amt = getCardExpenseAmount(t, card.id);
        if (amt > 0) {
          entries.push({
            transaction: t,
            role: 'expense',
            effectiveAmount: amt,
          });
        }
      }
    }
  }

  return entries.sort((a, b) => b.transaction.date.localeCompare(a.transaction.date));
}

/**
 * Computes live balance, transactions and credit utilization for a single account.
 * Starts calculation from November (01/11/2026) or the card's statement balanceDate.
 */
export function computeAccountBalance(
  card: AccountCardItem,
  transactions: Transaction[],
  stmt?: BankStatement,
  tags?: Database['tags'],
  debts?: Database['debts'],
  creditCardNames?: string[]
): AccountBalanceInfo {
  // Calibration date: start calculating movements from November 1st, 2026 (or statement date)
  const startDate = stmt?.balanceDate || DEFAULT_START_DATE;

  const entries = getAccountTransactions(card, transactions, tags, debts, startDate, creditCardNames);

  const income = entries
    .filter(e => e.role === 'income' || e.role === 'repayment')
    .reduce((s, e) => s + e.effectiveAmount, 0);

  const expense = entries
    .filter(e => e.role === 'expense')
    .reduce((s, e) => s + e.effectiveAmount, 0);

  const netFlow = round2(income - expense);
  const baseBalance = stmt?.balance !== undefined ? stmt.balance : 0;

  let displayBalance: number;
  let rawBalance: number;
  let availableCredit: number | undefined;
  let creditLimit = stmt?.creditLimit;
  let utilizationPct: number | undefined;

  if (card.isCredit) {
    // For credit cards:
    // Apply charges and repayments chronologically so that an earlier repayment
    // when balance is already £0 (e.g. paying off a prior period on startDate)
    // does not create fake negative debt that offsets later purchases.
    // On the same date, process charges before repayments so same-day payoffs cancel out.
    const chronological = entries.toSorted((a, b) => {
      const dateCmp = a.transaction.date.localeCompare(b.transaction.date);
      if (dateCmp !== 0) return dateCmp;
      const orderA = a.role === 'expense' ? 0 : 1;
      const orderB = b.role === 'expense' ? 0 : 1;
      return orderA - orderB;
    });

    let liveUsed = Math.max(0, round2(baseBalance));
    for (const entry of chronological) {
      if (entry.role === 'expense') {
        liveUsed = round2(liveUsed + entry.effectiveAmount);
      } else {
        liveUsed = Math.max(0, round2(liveUsed - entry.effectiveAmount));
      }
    }

    rawBalance = liveUsed;

    // Default credit limits for known cards if not configured in statement
    if (creditLimit === undefined) {
      if (card.id === 'capital-one') creditLimit = 900;
      else if (card.id === 'zable') creditLimit = 500;
    }

    if (creditLimit !== undefined) {
      availableCredit = Math.max(0, round2(creditLimit - liveUsed));
      utilizationPct =
        creditLimit > 0
          ? Math.min(100, Math.max(0, Math.round((liveUsed / creditLimit) * 100)))
          : 0;
    }

    // For credit cards, the big primary number is the AVAILABLE credit to spend!
    displayBalance = availableCredit !== undefined ? availableCredit : 0;
  } else {
    // For debit & cash accounts:
    // Base balance is initial statement balance at startDate (or 0).
    // Incomes add to balance.
    // Expenses subtract from balance.
    const liveBalance = round2(baseBalance + income - expense);
    displayBalance = liveBalance;
    rawBalance = liveBalance;
  }

  const latestDate =
    entries.length > 0
      ? entries[0].transaction.date
      : startDate;

  return {
    ...card,
    rawBalance,
    displayBalance,
    usedCredit: card.isCredit ? rawBalance : undefined,
    availableCredit,
    creditLimit,
    utilizationPct,
    income: round2(income),
    expense: round2(expense),
    netFlow,
    transactionCount: entries.length,
    latestDate,
    statementBalance: stmt?.balance,
    startDate,
  };
}

/**
 * Returns all cards (standard 5 + any custom ones) with live computed balances and credit data.
 */
export function getAllAccountsWithBalances(db: Database): AccountBalanceInfo[] {
  const statements = db.bankStatements || [];
  const tags = db.tags || [];
  const debts = db.debts || [];

  // Extra statements not in default list
  const extraStatements = statements.filter(
    s => !defaultAccounts.some(d => d.name.toLowerCase() === s.account.toLowerCase())
  );

  const customCards: AccountCardItem[] = extraStatements.map(s => ({
    id: s.account.toLowerCase().replace(/\s+/g, '-'),
    name: s.account,
    provider: s.provider,
    isCredit: s.creditLimit !== undefined,
  }));

  const allCardItems = [...defaultAccounts, ...customCards];
  const creditCardNames = allCardItems.filter(c => c.isCredit).map(c => c.name);

  return allCardItems.map(card => {
    const stmt = statements.find(
      s => s.account.toLowerCase() === card.name.toLowerCase()
    );
    return computeAccountBalance(card, db.transactions || [], stmt, tags, debts, creditCardNames);
  });
}
