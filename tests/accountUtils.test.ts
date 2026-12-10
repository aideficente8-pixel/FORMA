import { describe, it, expect } from 'vitest';
import {
  matchesAccount,
  computeAccountBalance,
  getAllAccountsWithBalances,
  defaultAccounts,
} from '../src/accountUtils';
import type { Database, Transaction, BankStatement } from '../src/types';

describe('accountUtils', () => {
  describe('matchesAccount', () => {
    it('matches Barclays variations', () => {
      const tx = (account: string, sourceId?: string): Transaction => ({
        id: '1',
        type: 'Income',
        description: 'Salary',
        amount: 1540,
        date: '2026-12-01',
        recurring: false,
        account,
        tags: [],
        sourceId,
      });

      expect(matchesAccount(tx('Barclays'), 'Barclays')).toBe(true);
      expect(matchesAccount(tx('barclays'), 'Barclays')).toBe(true);
      expect(matchesAccount(tx('Conto principale'), 'Barclays')).toBe(true);
      expect(matchesAccount(tx('Barclays (Debito/Banca)'), 'Barclays')).toBe(true);
      expect(matchesAccount(tx('Other', 'barclays:hash:1'), 'Barclays')).toBe(true);
      expect(matchesAccount(tx('Capital One'), 'Barclays')).toBe(false);
      expect(matchesAccount(tx('Cash'), 'Barclays')).toBe(false);
    });

    it('matches Capital One variations', () => {
      const tx = (account: string, sourceId?: string): Transaction => ({
        id: '1',
        type: 'Expense',
        description: 'Tesco',
        amount: 50,
        date: '2026-11-20',
        recurring: false,
        account,
        tags: [],
        sourceId,
      });

      expect(matchesAccount(tx('Capital One'), 'Capital One')).toBe(true);
      expect(matchesAccount(tx('capital-one'), 'Capital One')).toBe(true);
      expect(matchesAccount(tx('Capital One (Carta di credito)'), 'Capital One')).toBe(true);
      expect(matchesAccount(tx('Other', 'capital-one:hash:1'), 'Capital One')).toBe(true);
      expect(matchesAccount(tx('Barclays'), 'Capital One')).toBe(false);
    });

    it('matches Cash variations', () => {
      const tx = (account: string): Transaction => ({
        id: '1',
        type: 'Expense',
        description: 'Coffee',
        amount: 3.5,
        date: '2026-11-20',
        recurring: false,
        account,
        tags: [],
      });

      expect(matchesAccount(tx('Cash'), 'Cash')).toBe(true);
      expect(matchesAccount(tx('cash'), 'Cash')).toBe(true);
      expect(matchesAccount(tx('Contanti'), 'Cash')).toBe(true);
      expect(matchesAccount(tx('Barclays'), 'Cash')).toBe(false);
    });

    it('routes Tips income strictly to Cash and never to Barclays or other cards', () => {
      const tipsTx: Transaction = {
        id: 'tip-1',
        type: 'Income',
        description: 'Tips Tuesday',
        incomeSource: 'Tips',
        amount: 120,
        date: '2026-11-24',
        recurring: false,
        account: 'Barclays', // even if account was set to Barclays or Conto principale
        tags: [],
      };

      // Must NOT match Barclays or any other card
      expect(matchesAccount(tipsTx, 'Barclays')).toBe(false);
      expect(matchesAccount(tipsTx, 'Capital One')).toBe(false);
      expect(matchesAccount(tipsTx, 'Zable')).toBe(false);
      expect(matchesAccount(tipsTx, 'Uphold')).toBe(false);

      // Must match Cash
      expect(matchesAccount(tipsTx, 'Cash')).toBe(true);
    });
  });

  describe('computeAccountBalance', () => {
    it('computes live balance for debit account with income and expense', () => {
      const barclaysCard = defaultAccounts.find(a => a.id === 'barclays')!;
      const transactions: Transaction[] = [
        {
          id: '1',
          type: 'Income',
          description: 'Salary',
          amount: 1540,
          date: '2026-12-01',
          recurring: false,
          account: 'Barclays',
          tags: [],
        },
        {
          id: '2',
          type: 'Expense',
          description: 'Rent',
          amount: 800,
          date: '2026-12-02',
          recurring: false,
          account: 'Barclays',
          tags: [],
        },
      ];

      const stmt: BankStatement = {
        account: 'Barclays',
        balance: 100,
        balanceDate: '2026-11-01',
        importedAt: '2026-11-01T00:00:00Z',
      };

      const result = computeAccountBalance(barclaysCard, transactions, stmt);
      // base 100 + 1540 (income) - 800 (expense) = 840
      expect(result.displayBalance).toBe(840);
      expect(result.income).toBe(1540);
      expect(result.expense).toBe(800);
      expect(result.netFlow).toBe(740);
      expect(result.transactionCount).toBe(2);
      expect(result.latestDate).toBe('2026-12-02');
    });

    it('computes live credit card debt and available credit', () => {
      const capOneCard = defaultAccounts.find(a => a.id === 'capital-one')!;
      const transactions: Transaction[] = [
        {
          id: '1',
          type: 'Expense',
          description: 'Groceries',
          amount: 50,
          date: '2026-11-05',
          recurring: false,
          account: 'Capital One',
          tags: [],
        },
        {
          id: '2',
          type: 'Income',
          description: 'Card Repayment',
          amount: 100,
          date: '2026-11-10',
          recurring: false,
          account: 'Capital One',
          tags: [],
        },
      ];

      const stmt: BankStatement = {
        account: 'Capital One',
        balance: 800, // statement debt used
        creditLimit: 900,
        balanceDate: '2026-11-01',
        importedAt: '2026-11-01T00:00:00Z',
      };

      const result = computeAccountBalance(capOneCard, transactions, stmt);
      // baseUsed 800 + 50 (expense) - 100 (income repayment) = 750 used debt
      // displayBalance is the available credit: 900 - 750 = 150
      expect(result.displayBalance).toBe(150);
      expect(result.usedCredit).toBe(750);
      expect(result.availableCredit).toBe(150); // 900 - 750
      expect(result.creditLimit).toBe(900);
      expect(result.utilizationPct).toBe(83); // 750 / 900 = 83.33% -> 83%
    });

    it('handles debit account with 0 statement balance properly', () => {
      const barclaysCard = defaultAccounts.find(a => a.id === 'barclays')!;
      const transactions: Transaction[] = [
        {
          id: '1',
          type: 'Income',
          description: 'Salary',
          amount: 1540,
          date: '2026-12-01',
          recurring: false,
          account: 'Barclays (Debito/Banca)',
          tags: [],
        },
      ];

      const stmt: BankStatement = {
        account: 'Barclays',
        balance: 0,
        balanceDate: '2026-11-01',
        importedAt: '2026-11-01T00:00:00Z',
      };

      const result = computeAccountBalance(barclaysCard, transactions, stmt);
      expect(result.displayBalance).toBe(1540);
      expect(result.income).toBe(1540);
      expect(result.expense).toBe(0);
    });
  });

  describe('getAllAccountsWithBalances', () => {
    it('returns all default cards with their live balances, separating Salary and Tips', () => {
      const db: Database = {
        version: 1,
        transactions: [
          {
            id: '1',
            type: 'Income',
            description: 'Salary',
            amount: 1540,
            incomeSource: 'Salary',
            date: '2026-12-01',
            recurring: false,
            account: 'Barclays',
            tags: [],
          },
          {
            id: '2',
            type: 'Income',
            description: 'Tips Tuesday',
            amount: 250,
            incomeSource: 'Tips',
            date: '2026-12-02',
            recurring: false,
            account: 'Conto principale', // legacy account assignment
            tags: [],
          },
        ],
        debts: [],
        tags: [],
        bankStatements: [
          {
            account: 'Barclays',
            balance: 0,
            importedAt: '2026-11-01T00:00:00Z',
          },
        ],
      };

      const accounts = getAllAccountsWithBalances(db);
      expect(accounts.length).toBe(5);

      const barclays = accounts.find(a => a.id === 'barclays')!;
      // Barclays only gets the £1540 Salary, NOT the £250 Tips!
      expect(barclays.displayBalance).toBe(1540);
      expect(barclays.income).toBe(1540);

      const cash = accounts.find(a => a.id === 'cash')!;
      // Cash gets the £250 Tips!
      expect(cash.displayBalance).toBe(250);
      expect(cash.income).toBe(250);
    });
    it('excludes historical transactions before November 2026 from card balances', () => {
      const db: Database = {
        version: 1,
        transactions: [
          // January to October messy transactions:
          {
            id: 'old-1',
            type: 'Expense',
            description: 'Messy Old Expense',
            amount: 5000,
            date: '2026-05-15',
            recurring: false,
            account: 'Barclays',
            tags: [],
          },
          {
            id: 'old-tips',
            type: 'Income',
            description: 'Old Tips',
            incomeSource: 'Tips',
            amount: 3000,
            date: '2026-06-01',
            recurring: false,
            account: 'Conto principale',
            tags: [],
          },
          // November & December clean transactions:
          {
            id: 'nov-salary',
            type: 'Income',
            description: 'Salary November',
            amount: 1540,
            incomeSource: 'Salary',
            date: '2026-11-01',
            recurring: false,
            account: 'Barclays',
            tags: [],
          },
          {
            id: 'nov-rent',
            type: 'Expense',
            description: 'Rent November',
            amount: 600,
            date: '2026-11-02',
            recurring: false,
            account: 'Barclays',
            tags: [],
          },
          {
            id: 'nov-tips',
            type: 'Income',
            description: 'Tips November Week 1',
            amount: 180,
            incomeSource: 'Tips',
            date: '2026-11-03',
            recurring: false,
            account: 'Conto principale',
            tags: [],
          },
          {
            id: 'nov-cash-food',
            type: 'Expense',
            description: 'Groceries paid with Tips',
            amount: 45,
            date: '2026-11-05',
            recurring: false,
            account: 'Barclays', // was assigned to Barclays, but funded by Tips
            funding: { Tips: 45 },
            tags: [],
          },
        ],
        debts: [],
        tags: [],
        bankStatements: [
          {
            account: 'Barclays',
            balance: 0,
            balanceDate: '2026-11-01',
            importedAt: '2026-11-01T00:00:00Z',
          },
        ],
      };

      const accounts = getAllAccountsWithBalances(db);

      const barclays = accounts.find(a => a.id === 'barclays')!;
      // Barclays only counts: Nov Salary (1540) - Nov Rent (600) = 940 (the 5000 old expense and 45 tips-funded expense are excluded!)
      expect(barclays.income).toBe(1540);
      expect(barclays.expense).toBe(600);
      expect(barclays.displayBalance).toBe(940);

      const cash = accounts.find(a => a.id === 'cash')!;
      // Cash only counts: Nov Tips (180) - Nov cash food (45) = 135 (the 3000 old tips are excluded!)
      expect(cash.income).toBe(180);
      expect(cash.expense).toBe(45);
      expect(cash.displayBalance).toBe(135);
    });

    it('reduces Zable credit card debt when paid from Barclays via DEBITI -> ZABLE or targetAccount', () => {
      const db: Database = {
        version: 1,
        tags: [
          {
            id: 'debt',
            name: 'DEBITI',
            color: '#ff4444',
            subcategories: [{ id: 'sub-zable', name: 'ZABLE' }],
          },
        ],
        debts: [
          {
            id: 'debt-zable-old',
            title: 'ZABLE',
            total: 590,
            remaining: 0,
            installment: 0,
            due: '2026-10-21',
            priority: 'Media',
            status: 'Estinto',
          },
          {
            id: 'debt-capone',
            title: 'CAPITALone',
            total: 1490,
            remaining: 565,
            installment: 40,
            due: '2026-11-11',
            priority: 'Media',
            status: 'In Rientro',
          },
        ],
        bankStatements: [
          { account: 'Barclays', provider: 'barclays', balance: 0, balanceDate: '2026-11-01', importedAt: '2026-11-01T00:00:00Z' },
          { account: 'Zable', provider: 'zable', balance: 0, balanceDate: '2026-11-01', creditLimit: 900, importedAt: '2026-11-27T00:00:00Z' },
          { account: 'Capital One', provider: 'capital-one', balance: 800, balanceDate: '2026-11-01', creditLimit: 900, importedAt: '2026-11-09T00:00:00Z' },
        ],
        transactions: [
          // Nov 1 old Zable payoff when starting balance on Nov 1 was already 0: must clamp to 0 and NOT eat later charges
          {
            id: 'old-payoff',
            type: 'Expense',
            description: 'Rata · ZABLE',
            amount: 100,
            date: '2026-11-01',
            recurring: false,
            account: 'Conto principale',
            tags: ['debt'],
            debtId: 'debt-zable-old',
          },
          // Nov 7 Capital One repayment from Conto principale
          {
            id: 'capone-repay',
            type: 'Expense',
            description: 'CAPITALone · .',
            amount: 20,
            date: '2026-11-07',
            recurring: false,
            account: 'Conto principale',
            tags: ['debt'],
            debtId: 'debt-capone',
          },
          // Charges on Zable
          {
            id: 'z-1',
            type: 'Expense',
            description: '',
            amount: 70,
            date: '2026-11-16',
            recurring: false,
            account: 'Zable',
            tags: [],
          },
          {
            id: 'z-2',
            type: 'Expense',
            description: '',
            amount: 120,
            date: '2026-11-26',
            recurring: false,
            account: 'Zable',
            tags: [],
          },
          // Salary on Barclays
          {
            id: 'dec-sal',
            type: 'Income',
            description: 'Salary',
            amount: 1540,
            incomeSource: 'Salary',
            date: '2026-12-01',
            recurring: false,
            account: 'Barclays',
            tags: [],
          },
          // Repayment of £190 to Zable from Barclays via DEBITI -> ZABLE subcategory
          {
            id: 'dec-zable-pay',
            type: 'Expense',
            description: '',
            amount: 190,
            date: '2026-12-01',
            recurring: false,
            account: 'Barclays',
            funding: { Salary: 190 },
            tags: ['debt'],
            subcategoryId: 'sub-zable',
          },
        ],
      };

      // First verify BEFORE the Dec 1 repayment: Zable must show £190 used (£710 available), not £90!
      const beforeRepay = getAllAccountsWithBalances({
        ...db,
        transactions: db.transactions.filter(t => t.id !== 'dec-zable-pay'),
      });
      const zableBefore = beforeRepay.find(a => a.id === 'zable')!;
      expect(zableBefore.usedCredit).toBe(190);
      expect(zableBefore.availableCredit).toBe(710);
      expect(zableBefore.displayBalance).toBe(710);

      // Now verify WITH the Dec 1 £190 repayment from Barclays:
      const accounts = getAllAccountsWithBalances(db);
      const zable = accounts.find(a => a.id === 'zable')!;
      expect(zable.usedCredit).toBe(0);
      expect(zable.availableCredit).toBe(900);
      expect(zable.displayBalance).toBe(900);
      expect(zable.utilizationPct).toBe(0);

      // Barclays must still deduct the £190 repayment (1540 - 100 - 20 - 190 = 1230)
      const barclays = accounts.find(a => a.id === 'barclays')!;
      expect(barclays.displayBalance).toBe(1230);

      // Capital One must reflect the £20 repayment (800 - 20 = 780 used, 120 available)
      const capOne = accounts.find(a => a.id === 'capital-one')!;
      expect(capOne.usedCredit).toBe(780);
      expect(capOne.availableCredit).toBe(120);
      expect(capOne.displayBalance).toBe(120);
    });

    it('supports explicit targetAccount repayment and ignores ambiguous multi-card descriptions', () => {
      const db: Database = {
        version: 1,
        tags: [{ id: 'debt', name: 'DEBITI', color: '#ff4444' }],
        debts: [],
        bankStatements: [
          { account: 'Zable', provider: 'zable', balance: 200, balanceDate: '2026-11-01', creditLimit: 900, importedAt: '2026-11-01T00:00:00Z' },
          { account: 'Capital One', provider: 'capital-one', balance: 500, balanceDate: '2026-11-01', creditLimit: 900, importedAt: '2026-11-01T00:00:00Z' },
        ],
        transactions: [
          {
            id: 'explicit-repay',
            type: 'Expense',
            description: 'Saldo carta',
            amount: 150,
            date: '2026-11-15',
            recurring: false,
            account: 'Barclays',
            targetAccount: 'Zable',
            tags: [],
          },
          {
            id: 'ambiguous-desc',
            type: 'Expense',
            description: 'zable + capitalone',
            amount: 60,
            date: '2026-11-20',
            recurring: false,
            account: 'Barclays',
            tags: ['debt'],
          },
        ],
      };

      const accounts = getAllAccountsWithBalances(db);
      const zable = accounts.find(a => a.id === 'zable')!;
      const capOne = accounts.find(a => a.id === 'capital-one')!;

      // Only the explicit £150 reduces Zable (200 - 150 = 50); ambiguous £60 does not touch either card
      expect(zable.usedCredit).toBe(50);
      expect(zable.availableCredit).toBe(850);
      expect(capOne.usedCredit).toBe(500);
      expect(capOne.availableCredit).toBe(400);
    });
  });
});
