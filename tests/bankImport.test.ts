import { describe, it, expect } from 'vitest';
import {
  csvRows,
  suggestMapping,
  bankDate,
  bankAmount,
  mappedRows,
  prepareBankRows,
  bankDuplicate,
  bankTransactions,
  possibleCardPayment,
} from '../src/bankImport';
import type { Database } from '../src/types';

describe('bankImport', () => {
  it('correctly parses CSV with commas, quotes, and newlines', () => {
    const csv = 'Date,Description,Amount\n01/11/2026,"Groceries, Tesco",-25.50\n02/11/2026,Salary,1200.00';
    const rows = csvRows(csv);
    expect(rows.length).toBe(3);
    expect(rows[1]).toEqual(['01/11/2026', 'Groceries, Tesco', '-25.50']);
    expect(rows[2]).toEqual(['02/11/2026', 'Salary', '1200.00']);
  });

  it('handles tab-separated and semicolon-separated CSV automatically', () => {
    const tsv = 'Date\tMemo\tAmount\n01/11/2026\tCoffee\t-3.50';
    expect(csvRows(tsv)[1]).toEqual(['01/11/2026', 'Coffee', '-3.50']);

    const scsv = 'Data;Descrizione;Importo\n01/11/2026;Pranzo;-12.00';
    expect(csvRows(scsv)[1]).toEqual(['01/11/2026', 'Pranzo', '-12.00']);
  });

  it('suggests appropriate column mappings based on headers', () => {
    const headers = ['Transaction Date', 'Description', 'Amount', 'Balance'];
    const mapping = suggestMapping(headers);
    expect(mapping.date).toBe(0);
    expect(mapping.description).toBe(1);
    expect(mapping.amount).toBe(2);
  });

  it('parses valid dates to ISO YYYY-MM-DD and rejects invalid dates', () => {
    expect(bankDate('25/11/2026')).toBe('2026-11-25');
    expect(bankDate('2026-11-25')).toBe('2026-11-25');
    expect(() => bankDate('31/02/2026')).toThrow();
    expect(() => bankDate('invalid')).toThrow();
  });

  it('parses amounts accurately in GBP', () => {
    expect(bankAmount('£1,250.50')).toBe(1250.5);
    expect(bankAmount('(45.00)')).toBe(-45);
    expect(bankAmount('-15.99')).toBe(-15.99);
    expect(bankAmount('0')).toBe(0);
    expect(() => bankAmount('abc')).toThrow();
  });

  it('maps rows and validates debit/credit splits', () => {
    const headers = ['Date', 'Description', 'Debit', 'Credit'];
    const mapping = suggestMapping(headers);
    const data = [
      ['01/11/2026', 'Coffee', '3.50', ''],
      ['02/11/2026', 'Gift', '', '50.00'],
    ];
    const { valid, errors } = mappedRows(data, mapping);
    expect(errors.length).toBe(0);
    expect(valid[0].amount).toBe(-3.5);
    expect(valid[1].amount).toBe(50);
  });

  it('detects duplicate transactions with signature and occurrences', async () => {
    const rows = [
      { date: '2026-11-01', description: 'Tesco', amount: -20 },
      { date: '2026-11-01', description: 'Tesco', amount: -20 },
    ];
    const prepared = await prepareBankRows(rows, 'Barclays Main', 'barclays');
    expect(prepared[0].sourceId).not.toBe(prepared[1].sourceId);

    const db: Database = {
      version: 1,
      tags: [],
      debts: [],
      transactions: bankTransactions([prepared[0]], 'Barclays Main', ''),
    };

    expect(bankDuplicate(db, prepared[0])).toBe('imported');
    expect(bankDuplicate(db, prepared[1])).toBe('possible');
  });

  it('identifies possible credit card payment keywords', () => {
    expect(possibleCardPayment('Direct Debit Payment - Capital One')).toBe(true);
    expect(possibleCardPayment('Card repayment thank you')).toBe(true);
    expect(possibleCardPayment('Coffee shop')).toBe(false);
  });
});
