import { describe, it, expect } from 'vitest';
import { parseFirebaseConfigSnippet, compactWorkspaceForCloud } from '../src/firebaseCloud';
import type { Database } from '../src/types';

describe('firebaseCloud helpers', () => {
  it('parses raw JavaScript firebaseConfig pasted from Firebase Console', () => {
    const snippet = `
      const firebaseConfig = {
        apiKey: "AIzaSyTestKey123456",
        authDomain: "forma-budget.firebaseapp.com",
        projectId: "forma-budget",
        storageBucket: "forma-budget.firebasestorage.app",
        messagingSenderId: "1234567890",
        appId: "1:1234567890:web:abcdef123456"
      };
    `;
    const cfg = parseFirebaseConfigSnippet(snippet);
    expect(cfg.apiKey).toBe('AIzaSyTestKey123456');
    expect(cfg.projectId).toBe('forma-budget');
    expect(cfg.authDomain).toBe('forma-budget.firebaseapp.com');
    expect(cfg.appId).toBe('1:1234567890:web:abcdef123456');
  });

  it('compacts workspace for Firestore by stripping device-only fields and huge base64 tag images', () => {
    const db: Database = {
      version: 1,
      tags: [
        { id: 'small', name: 'Small', color: '#ddff3e', image: 'data:image/png;base64,abc' },
        { id: 'huge', name: 'Huge', color: '#1bc6d3', image: 'data:image/png;base64,' + 'x'.repeat(70_000) },
      ],
      debts: [],
      transactions: [
        { id: 't1', type: 'Expense', description: 'Pret', amount: 5.5, date: '2026-12-10', recurring: false, account: 'Barclays', tags: ['small'] },
      ],
      pingSettings: { macServerUrl: 'http://192.168.1.148:5199', bearerToken: 'forma_secret' },
      geminiMessages: [{ id: 'm1', role: 'user', text: 'hello' }],
    };

    const compacted = compactWorkspaceForCloud(db);
    expect(compacted.pingSettings).toBeUndefined();
    expect(compacted.geminiMessages).toBeUndefined();
    expect(compacted.tags.find(t => t.id === 'small')?.image).toBe('data:image/png;base64,abc');
    expect(compacted.tags.find(t => t.id === 'huge')?.image).toBeUndefined();
    expect(compacted.transactions).toHaveLength(1);
  });
});
