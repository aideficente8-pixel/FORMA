import { describe, it, expect } from 'vitest';
import {
  savingsBalance,
  planSavingsBalance,
  unassignedSavingsBalance,
  validateSavings,
} from '../src/savings';
import type { Database, SavingsEntry } from '../src/types';

describe('savings', () => {
  const seedDb: Database = {
    version: 1,
    tags: [],
    debts: [],
    transactions: [],
    customWidgets: [
      {
        id: 'plan-vacation',
        kind: 'savings_plan',
        title: 'Vacanze',
        target: 1000,
        createdAt: '2026-10-01',
      },
    ],
    savingsEntries: [
      {
        id: 's-1',
        type: 'Deposit',
        amount: 200,
        date: '2026-10-05',
        description: 'Deposito iniziale',
        planId: 'plan-vacation',
      },
      {
        id: 's-2',
        type: 'Deposit',
        amount: 150,
        date: '2026-10-10',
        description: 'Risparmio generale',
      },
      {
        id: 's-3',
        type: 'Withdrawal',
        amount: 50,
        date: '2026-10-20',
        description: 'Prelievo parziale',
        planId: 'plan-vacation',
      },
    ],
  };

  it('calculates total savings balance correctly', () => {
    // 200 + 150 - 50 = 300
    expect(savingsBalance(seedDb)).toBe(300);
  });

  it('calculates plan-specific savings balance', () => {
    // 200 - 50 = 150
    expect(planSavingsBalance(seedDb, 'plan-vacation')).toBe(150);
  });

  it('calculates unassigned savings balance', () => {
    expect(unassignedSavingsBalance(seedDb)).toBe(150);
  });

  it('validates that withdrawals cannot exceed deposit balance', () => {
    const invalidEntries: SavingsEntry[] = [
      {
        id: 's-1',
        type: 'Deposit',
        amount: 100,
        date: '2026-10-05',
        description: 'Deposito',
      },
      {
        id: 's-2',
        type: 'Withdrawal',
        amount: 150,
        date: '2026-10-06',
        description: 'Troppo prelievo',
      },
    ];

    expect(() => validateSavings(invalidEntries)).toThrow();
  });
});
