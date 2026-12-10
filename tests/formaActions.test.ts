import { describe, it, expect } from 'vitest';
import { applyFormaActions, undoForma } from '../src/formaActions';
import type { Database } from '../src/types';

describe('formaActions and undo', () => {
  const seedDb: Database = {
    version: 1,
    tags: [
      { id: 'tag-groceries', name: 'Spesa', color: '#65d8b5' },
    ],
    debts: [],
    transactions: [],
  };

  it('creates and deletes a transaction, supporting full undo', () => {
    const created = applyFormaActions(seedDb, [
      {
        operation: 'create',
        collection: 'transactions',
        data: {
          type: 'Expense',
          description: 'Supermercato',
          amount: 42.5,
          date: '2026-11-20',
          account: 'Conto principale',
          tags: ['tag-groceries'],
        },
      },
    ]).db;

    expect(created.transactions.length).toBe(1);
    expect(created.transactions[0].amount).toBe(42.5);
    expect(created.transactions[0].description).toBe('Supermercato');

    // Undo returns to seed
    const reverted = undoForma(created);
    expect(reverted.transactions.length).toBe(0);
  });

  it('sets and updates budgets', () => {
    const updated = applyFormaActions(seedDb, [
      {
        operation: 'set_budget',
        data: {
          year: 2026,
          month: 11,
          amount: 800,
        },
      },
    ]).db;

    expect(updated.budgets?.['2026-11']).toBe(800);
  });
});
