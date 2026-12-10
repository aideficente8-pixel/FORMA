import { describe, it, expect } from 'vitest';
import {
  sourceSummary,
  validateFunding,
  tipTuesday,
  inferIncomeSource,
} from '../src/incomeSources';
import { applyFormaActions, undoForma } from '../src/formaActions';
import type { Database, Transaction } from '../src/types';

const tx = (
  id: string,
  type: Transaction['type'],
  amount: number,
  extra: Partial<Transaction> = {}
): Transaction => ({
  id,
  type,
  amount,
  date: '2026-10-27',
  description: id,
  recurring: false,
  account: 'Main',
  tags: [],
  ...extra,
});

const db: Database = {
  version: 1,
  tags: [
    {
      id: 'income',
      name: 'Income',
      color: '#d9ff00',
      subcategories: [{ id: 'salary', name: 'SALARY' }],
    },
  ],
  debts: [],
  transactions: [
    tx('salary', 'Income', 100, { tags: ['income'], subcategoryId: 'salary' }),
    tx('tips', 'Income', 40, { incomeSource: 'Tips' }),
    tx('food', 'Expense', 30),
  ],
};

describe('incomeSources', () => {
  it('classifies existing income subgroup without rewriting data', () => {
    expect(inferIncomeSource(db.transactions[0], db.tags)).toBe('Salary');
  });

  it('split funding counts each pound once and preserves global totals', () => {
    const result = applyFormaActions(db, [
      {
        operation: 'update',
        collection: 'transactions',
        id: 'food',
        data: { funding: { Salary: 20, Tips: 10 } },
      },
    ]).db;

    const totals = sourceSummary(result.transactions, result.tags);
    expect(totals[0].remaining).toBe(80);
    expect(totals[2].remaining).toBe(30);
    expect(totals.reduce((sum, s) => sum + s.spent, 0)).toBe(30);
    expect(result.transactions.length).toBe(3);
    expect(undoForma(result).transactions[2].funding).toBeUndefined();
    expect(result.transactions[2].funding).toEqual({ Salary: 20, Tips: 10 });
  });

  it('rejects over-allocation atomically and validates fractional currency in pence', () => {
    expect(() =>
      applyFormaActions(db, [
        {
          operation: 'update',
          collection: 'transactions',
          id: 'food',
          data: { funding: { Salary: 31 } },
        },
      ])
    ).toThrow();

    expect(db.transactions[2].funding).toBeUndefined();
    expect(validateFunding({ Salary: 0.1, Tips: 0.2 }, 0.3)).toEqual({
      Salary: 0.1,
      Tips: 0.2,
    });
    expect(() => validateFunding({ Other: 1 } as any, 2)).toThrow();
    expect(() => validateFunding({ Salary: -1 }, 2)).toThrow();
  });

  it('calculates weekly tips using Tuesday to Monday boundaries', () => {
    expect(tipTuesday('2026-10-27')).toBe('2026-10-27');
    expect(tipTuesday('2026-11-02')).toBe('2026-10-27');
    expect(tipTuesday('2026-11-03')).toBe('2026-11-03');
  });

  it('updates debt funding without altering debt balance or identity', () => {
    const data = {
      ...db,
      transactions: [tx('payment', 'Expense', 20, { debtId: 'debt' })],
    };
    const result = applyFormaActions(data, [
      {
        operation: 'update',
        collection: 'transactions',
        id: 'payment',
        data: { funding: { Tips: 20 } },
      },
    ]).db;

    expect(result.transactions[0].debtId).toBe('debt');
    expect(result.transactions[0].amount).toBe(20);
    expect(result.transactions[0].funding?.Tips).toBe(20);
  });
});
