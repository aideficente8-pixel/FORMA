import { describe, it, expect } from 'vitest';
import { mergeDatabases, recordTombstones, stripDeviceOnlyFields, canonicalSyncFingerprint } from '../src/syncEngine';
import type { Database } from '../src/types';

function baseDb(overrides: Partial<Database> = {}): Database {
  return {
    version: 1,
    tags: [{ id: 'food', name: 'Food', color: '#ddff3e' }],
    debts: [],
    transactions: [],
    bankPings: [],
    categorizationRules: [],
    categoryBudgets: {},
    deletedIds: {},
    syncMeta: { revision: 1, updatedAt: '2026-12-10T10:00:00.000Z', deviceId: 'mac' },
    ...overrides,
  };
}

describe('syncEngine', () => {
  it('merges concurrent Mac and Android additions without losing either side', () => {
    const mac = baseDb({
      transactions: [
        { id: 'tx-mac', type: 'Expense', description: 'Rent', amount: 900, date: '2026-12-01', recurring: true, account: 'Barclays', tags: ['food'] },
      ],
      debts: [
        { id: 'debt-1', title: 'Capital One', total: 500, remaining: 300, installment: 50, due: '2026-12-20', priority: 'Alta', status: 'In Rientro' },
      ],
      categoryBudgets: { food: 250 },
      geminiMessages: [{ id: 'm1', role: 'user', text: 'ciao' }],
      syncMeta: { revision: 1, updatedAt: '2026-12-10T10:05:00.000Z', deviceId: 'mac' },
    });

    const android = baseDb({
      transactions: [
        { id: 'tx-android', type: 'Expense', description: 'Pret A Manger', amount: 6.5, date: '2026-12-10', recurring: false, account: 'Barclays', tags: ['food'], sourceId: 'ping:abc' },
      ],
      pingSettings: { macServerUrl: 'http://192.168.1.148:5199', bearerToken: 'forma_secret' },
      syncMeta: { revision: 1, updatedAt: '2026-12-10T10:06:00.000Z', deviceId: 'android' },
    });

    const mergedOnAndroid = mergeDatabases(android, mac);
    expect(mergedOnAndroid.transactions.map(t => t.id).sort()).toEqual(['tx-android', 'tx-mac']);
    expect(mergedOnAndroid.debts).toHaveLength(1);
    expect(mergedOnAndroid.categoryBudgets?.food).toBe(250);
    // Preserves Android's device-local pingSettings and never imports Mac's Gemini messages
    expect(mergedOnAndroid.pingSettings?.macServerUrl).toBe('http://192.168.1.148:5199');
    expect(mergedOnAndroid.geminiMessages).toBeUndefined();
  });

  it('propagates deletions via tombstones without resurrecting deleted items', () => {
    const initial = baseDb({
      transactions: [
        { id: 'tx-keep', type: 'Expense', description: 'Tesco', amount: 20, date: '2026-12-05', recurring: false, account: 'Barclays', tags: ['food'] },
        { id: 'tx-del', type: 'Expense', description: 'Mistake', amount: 99, date: '2026-12-05', recurring: false, account: 'Barclays', tags: ['food'] },
      ],
    });

    const macAfterDelete = recordTombstones(
      initial,
      { ...initial, transactions: initial.transactions.filter(t => t.id !== 'tx-del') },
      '2026-12-10T10:15:00.000Z'
    );
    expect(macAfterDelete.deletedIds?.['tx-del']).toBe('2026-12-10T10:15:00.000Z');

    // Android still had tx-del locally
    const mergedOnAndroid = mergeDatabases(initial, macAfterDelete);
    expect(mergedOnAndroid.transactions.map(t => t.id)).toEqual(['tx-keep']);
    expect(mergedOnAndroid.deletedIds?.['tx-del']).toBe('2026-12-10T10:15:00.000Z');
  });

  it('deduplicates same bank ping and transaction by hash/sourceId across devices and prefers categorized version', () => {
    const mac = baseDb({
      transactions: [
        { id: 'tx-mac-ping', type: 'Expense', description: 'Pret A Manger', amount: 12.5, date: '2026-12-10', recurring: false, account: 'Barclays', tags: ['food'], sourceId: 'ping:hash123' },
      ],
      bankPings: [
        {
          id: 'p-mac',
          source: 'android_native',
          packageName: 'com.barclays.android.barclaysmobilebanking',
          title: 'Barclays',
          body: 'You spent £12.50 at Pret A Manger',
          timestamp: '2026-12-10T09:00:00Z',
          receivedAt: '2026-12-10T09:00:01Z',
          hash: 'hash123',
          status: 'auto_categorized',
          parsedAmount: 12.5,
          categoryId: 'food',
        },
      ],
    });

    const android = baseDb({
      transactions: [
        { id: 'tx-and-ping', type: 'Expense', description: 'Pret A Manger', amount: 12.5, date: '2026-12-10', recurring: false, account: 'Barclays', tags: [], sourceId: 'ping:hash123' },
      ],
      bankPings: [
        {
          id: 'p-and',
          source: 'android_native',
          packageName: 'com.barclays.android.barclaysmobilebanking',
          title: 'Barclays',
          body: 'You spent £12.50 at Pret A Manger',
          timestamp: '2026-12-10T09:00:00Z',
          receivedAt: '2026-12-10T09:00:00Z',
          hash: 'hash123',
          status: 'pending_review',
          parsedAmount: 12.5,
        },
      ],
    });

    const merged = mergeDatabases(android, mac);
    expect(merged.transactions).toHaveLength(1);
    expect(merged.transactions[0].tags).toEqual(['food']);
    expect(merged.bankPings).toHaveLength(1);
    expect(merged.bankPings?.[0].status).toBe('auto_categorized');
  });

  it('strips device-only fields and produces stable fingerprints', () => {
    const db = baseDb({
      pingSettings: { macServerUrl: 'http://100.1.2.3:5199', bearerToken: 'secret' },
      geminiMessages: [{ id: '1', role: 'user', text: 'hi' }],
    });
    const stripped = stripDeviceOnlyFields(db);
    expect(stripped.pingSettings).toBeUndefined();
    expect(stripped.geminiMessages).toBeUndefined();
    expect(canonicalSyncFingerprint(db)).toBe(canonicalSyncFingerprint(stripped));
  });
});
