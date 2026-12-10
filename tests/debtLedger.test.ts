import { describe, it, expect } from 'vitest';
import { recordDebtPayment } from '../src/debtLedger';
import type { Database } from '../src/types';

describe('debtLedger', () => {
  const seedDb: Database = {
    version: 1,
    tags: [{ id: 'debt', name: 'Debiti', color: '#ff8c7b' }],
    debts: [
      {
        id: 'debt-1',
        title: 'Carta di Credito',
        total: 1000,
        remaining: 600,
        installment: 100,
        due: '2026-12-01',
        priority: 'Alta',
        status: 'In Rientro',
      },
    ],
    scheduledPayments: [
      {
        id: 'sched-1',
        debtId: 'debt-1',
        date: '2026-11-15',
        amount: 100,
        description: 'Rata novembre',
      },
      {
        id: 'sched-2',
        debtId: 'debt-1',
        date: '2026-12-15',
        amount: 100,
        description: 'Rata dicembre',
      },
    ],
    transactions: [],
  };

  it('records a debt payment, reduces remaining balance, and creates an expense', () => {
    const updated = recordDebtPayment(seedDb, 'debt-1', {
      amount: 100,
      date: '2026-11-15',
      scheduleId: 'sched-1',
    });

    const debt = updated.debts.find(d => d.id === 'debt-1');
    expect(debt?.remaining).toBe(500);
    expect(debt?.status).toBe('In Rientro');

    const tx = updated.transactions.find(t => t.scheduleId === 'sched-1');
    expect(tx).toBeDefined();
    expect(tx?.amount).toBe(100);
    expect(tx?.type).toBe('Expense');
    expect(tx?.debtId).toBe('debt-1');
  });

  it('marks debt as Estinto when remaining reaches 0', () => {
    const almostDoneDb: Database = {
      ...seedDb,
      debts: [{ ...seedDb.debts[0], remaining: 100 }],
    };

    const updated = recordDebtPayment(almostDoneDb, 'debt-1', {
      amount: 100,
      date: '2026-11-15',
      scheduleId: 'sched-1',
    });

    const debt = updated.debts.find(d => d.id === 'debt-1');
    expect(debt?.remaining).toBe(0);
    expect(debt?.status).toBe('Estinto');
  });

  it('prevents paying more than the remaining debt', () => {
    expect(() =>
      recordDebtPayment(seedDb, 'debt-1', {
        amount: 700,
        date: '2026-11-15',
      })
    ).toThrow();
  });

  it('prevents registering a payment on an already-paid schedule', () => {
    const withPaid = recordDebtPayment(seedDb, 'debt-1', {
      amount: 100,
      date: '2026-11-15',
      scheduleId: 'sched-1',
    });

    expect(() =>
      recordDebtPayment(withPaid, 'debt-1', {
        amount: 100,
        date: '2026-11-15',
        scheduleId: 'sched-1',
      })
    ).toThrow();
  });
});
