import { describe, it, expect } from 'vitest';
import {
  parseBankNotification,
  computePingHash,
  ingestPingIntoDb,
  createRuleFromPing,
  assignPingCategory,
  ignorePing,
  computeEnvelopeStats,
} from '../src/pingEngine';
import type { Database } from '../src/types';

function makeDb(): Database {
  return {
    version: 1,
    tags: [
      { id: 'food', name: 'Food & Coffee', color: '#ddff3e' },
      { id: 'groceries', name: 'Spesa', color: '#1bc6d3' },
      { id: 'transport', name: 'Trasporti', color: '#b8a4ff' },
    ],
    debts: [],
    transactions: [],
    bankPings: [],
    categorizationRules: [],
    categoryBudgets: { food: 120, groceries: 300 },
  };
}

describe('pingEngine', () => {
  it('parses UK and Italian bank notifications accurately', () => {
    const itPing = parseBankNotification({
      packageName: 'com.barclays.android.barclaysmobilebanking',
      title: 'Pagamento carta',
      body: 'Hai speso £24.50 presso Pret A Manger',
    });
    expect(itPing.ignored).toBe(false);
    expect(itPing.amount).toBe(24.5);
    expect(itPing.originalCurrency).toBe('GBP');
    expect(itPing.type).toBe('Expense');
    expect(itPing.merchant).toBe('Pret A Manger');
    expect(itPing.account).toBe('Barclays');

    const ukPing = parseBankNotification({
      packageName: 'com.capitalone.uk.mobile',
      title: 'Card purchase',
      body: '£12.99 spent on your Capital One card at TESCO EXPRESS ending in 4821',
    });
    expect(ukPing.ignored).toBe(false);
    expect(ukPing.amount).toBe(12.99);
    expect(ukPing.merchant).toBe('TESCO EXPRESS');
    expect(ukPing.account).toBe('Capital One');

    const incomePing = parseBankNotification({
      packageName: 'com.barclays.android.barclaysmobilebanking',
      title: 'Barclays',
      body: 'You received £1,250.00 from ACME LTD',
    });
    expect(incomePing.ignored).toBe(false);
    expect(incomePing.type).toBe('Income');
    expect(incomePing.amount).toBe(1250);
    expect(incomePing.merchant).toBe('ACME LTD');
  });

  it('ignores OTP codes and non-transactional alerts', () => {
    const otp = parseBankNotification({
      packageName: 'com.barclays.android.barclaysmobilebanking',
      title: 'Barclays Security',
      body: 'Your one-time passcode is 482910. Never share it.',
    });
    expect(otp.ignored).toBe(true);
  });

  it('deduplicates notifications within the 2-minute window', () => {
    let db = makeDb();
    const first = ingestPingIntoDb(db, {
      source: 'android_native',
      packageName: 'com.barclays.android.barclaysmobilebanking',
      title: 'Pagamento carta',
      body: 'Hai speso £24.50 presso Pret A Manger',
      timestamp: '2026-12-03T18:10:00Z',
    });
    db = first.db;
    expect(first.ping.status).toBe('pending_review');
    expect(db.transactions).toHaveLength(1);

    // Same purchase 45 seconds later (e.g. SMS + push)
    const second = ingestPingIntoDb(db, {
      source: 'android_bridge',
      packageName: 'com.google.android.apps.messaging',
      title: 'Barclays SMS',
      body: 'You spent £24.50 at Pret A Manger',
      timestamp: '2026-12-03T18:10:45Z',
    });
    expect(second.ping.status).toBe('duplicate');
    expect(second.transaction).toBeUndefined();
    expect(second.db.transactions).toHaveLength(1);
    expect(computePingHash({ timestamp: '2026-12-03T18:10:00Z', amount: 24.5, merchant: 'Pret A Manger', body: '' })).toBeTruthy();
  });

  it('auto-categorizes pings matching rules and supports 1-click rule creation with retroactive apply', () => {
    let db = makeDb();
    const p1 = ingestPingIntoDb(db, {
      source: 'android_native',
      packageName: 'com.barclays.android.barclaysmobilebanking',
      title: 'Barclays',
      body: 'You spent £5.40 at Pret A Manger',
      timestamp: '2026-12-03T09:00:00Z',
    });
    db = p1.db;
    const p2 = ingestPingIntoDb(db, {
      source: 'android_native',
      packageName: 'com.barclays.android.barclaysmobilebanking',
      title: 'Barclays',
      body: 'You spent £6.10 at Pret A Manger',
      timestamp: '2026-12-04T09:00:00Z',
    });
    db = p2.db;

    expect(db.bankPings?.every(p => p.status === 'pending_review')).toBe(true);

    const ruleRes = createRuleFromPing(db, p2.ping.id, {
      categoryId: 'food',
      matchType: 'contains',
      applyRetroactively: true,
    });
    db = ruleRes.db;
    expect(ruleRes.updatedCount).toBe(2);
    expect(db.bankPings?.every(p => p.status === 'auto_categorized' && p.categoryId === 'food')).toBe(true);
    expect(db.transactions.every(t => t.tags.includes('food'))).toBe(true);

    // Next Pret ping auto-categorizes immediately
    const p3 = ingestPingIntoDb(db, {
      source: 'android_native',
      packageName: 'com.barclays.android.barclaysmobilebanking',
      title: 'Barclays',
      body: 'You spent £4.90 at Pret A Manger',
      timestamp: '2026-12-05T09:00:00Z',
    });
    expect(p3.ping.status).toBe('auto_categorized');
    expect(p3.ping.categoryId).toBe('food');
    expect(p3.transaction?.tags).toEqual(['food']);
  });

  it('allows manual category assignment, ignoring pings, and computes envelope stats', () => {
    let db = makeDb();
    const p1 = ingestPingIntoDb(db, {
      source: 'manual_test',
      packageName: 'com.zable.app',
      title: 'Zable',
      body: 'You spent £140.00 at Pret A Manger',
      timestamp: '2026-12-03T12:00:00Z',
    });
    db = assignPingCategory(p1.db, p1.ping.id, 'food');
    expect(db.bankPings?.[0].status).toBe('auto_categorized');

    const stats = computeEnvelopeStats(db, db.transactions);
    expect(stats.totalSpent).toBe(140);
    const foodEnv = stats.envelopes.find(e => e.tagId === 'food')!;
    expect(foodEnv.spent).toBe(140);
    expect(foodEnv.budget).toBe(120);
    expect(foodEnv.remaining).toBe(-20);
    expect(foodEnv.overBudget).toBe(true);

    db = ignorePing(db, p1.ping.id);
    expect(db.transactions).toHaveLength(0);
    expect(db.bankPings?.[0].status).toBe('ignored');
  });
});
