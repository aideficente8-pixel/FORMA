import React, { lazy, Suspense, useState, useEffect, useRef } from 'react';
import { NativeModalDialog } from './NativeModalDialog';
import { createRoot } from 'react-dom/client';
import {
  ArrowUpRight,
  ArrowDownLeft,
  Plus,
  Pencil,
  LayoutDashboard,
  LayoutGrid,
  Layers,
  Wallet,
  ChartNoAxesCombined,
  Download,
  Upload,
  X,
  ChevronRight,
  Search,
  Trash2,
  Check,
  Flower,
  Scale,
  CalendarDays,
  ShieldCheck,
  CreditCard,
  SunMoon,
  Cloud,
  Home,
  MoreHorizontal,
  PiggyBank,
  StickyNote,
  Zap,
} from 'lucide-react';

import useSyncedDatabase from './useSyncedDatabase';
import { bankDuplicate, bankTransactions, bankDate } from './bankImport';
import {
  ingestPingIntoDb,
  assignPingCategory,
  ignorePing,
  createRuleFromPing,
  DEFAULT_ALLOWED_PACKAGES,
  type RawPingInput,
} from './pingEngine';
import {
  isAndroidNative,
  getNativePlugin,
  pullMacPendingPings,
  ackMacPings,
} from './nativePingBridge';
import { validateFunding, incomeSources } from './incomeSources';
import { applyFormaActions, snapshot, undoForma } from './formaActions';
import { reconcileSavingsTransactions } from './savings';
import { reconcileCreditCardDebts } from './debtLedger';
import { countsInNetBalance } from './accountUtils';
import MonthBar from './MonthBar';
import LivingSkyline from './LivingSkyline';
import './style.css';
import './finflex.css';

if (
  typeof window !== 'undefined' &&
  (isAndroidNative() ||
    (window.location.hostname === 'localhost' &&
      new URLSearchParams(window.location.search).has('mobileGlassPreview')))
) {
  void import('./androidLiquidGlass');
}
import type { Database, Transaction, Debt, Tag, FormaAction, CategorizationRule, PingSettings, RuleMatchType } from './types';

// Lazy loaded views
const BankAccounts = lazy(() => import('./BankAccounts'));
const BackupPanel = lazy(() => import('./BackupPanel'));
const Budgetting = lazy(() => import('./Budgetting'));
const Savings = lazy(() => import('./SavingsPage'));
const Calendar = lazy(() => import('./Calendar'));
const IncomeAllocation = lazy(() => import('./IncomeAllocation'));
const DebtManager = lazy(() => import('./DebtManager'));
const Categories = lazy(() => import('./Categories'));
const TransactionEditor = lazy(() => import('./TransactionEditor'));
const AiWorkspace = lazy(() => import('./AiWorkspace'));
const GeneralOverview = lazy(() => import('./GeneralOverview'));
const Dashboard = lazy(() => import('./Dashboard'));
const YearOverview = lazy(() => import('./YearOverview'));
const LivePingView = lazy(() => import('./LivePingView'));
const AccountAuthModal = lazy(() => import('./AccountAuthModal'));
const MobileGlassOverview = lazy(() => import('./MobileGlassOverview'));
const NotesPage = lazy(() => import('./NotesPage'));
const MobileMovementsView = lazy(() => import('./MobileMovementsView'));

const months = [
  'Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno',
  'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre',
];

const money = (v: number) =>
  new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
    maximumFractionDigits: 2,
  }).format(Math.round(v * 100) / 100 || 0);

const uid = () => crypto.randomUUID();

const seed: Database = {
  version: 1,
  tags: [
    { id: 'home', name: 'Essenziali', color: '#b8a4ff' },
    { id: 'life', name: 'Lifestyle', color: '#d9ff00' },
    { id: 'work', name: 'Lavoro', color: '#6697ff' },
    { id: 'debt', name: 'Debiti', color: '#ff8c7b' },
    { id: 'health', name: 'Benessere', color: '#65d8b5' },
  ],
  debts: [],
  transactions: [],
};

function App() {
  const mobileGlassPreview = location.hostname === 'localhost' && new URLSearchParams(location.search).has('mobileGlassPreview');
  const useMobileGlassHome = isAndroidNative() || mobileGlassPreview;
  useEffect(() => {
    document.body.classList.toggle('forma-app-ui', useMobileGlassHome);
    return () => document.body.classList.remove('forma-app-ui');
  }, [useMobileGlassHome]);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [pingEcho, setPingEcho] = useState<{ title: string; amount: string } | null>(null);
  const {
    db,
    setDb,
    backup,
    cloudUser,
    refreshCloudAuth,
    workspaceSync,
    syncWorkspaceNow,
    error: syncError,
    workspaceId,
  } = useSyncedDatabase(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('forma-budget-v1') || 'null');
      if (saved && !localStorage.getItem('forma-demo-cleared-gbp')) {
        saved.transactions = saved.transactions.filter(
          (t: Transaction) =>
            !(/^(i|f)\d+$|^e\d+-\d+$/.test(t.id) ||
              t.description === 'Verifica budget' ||
              ['d1', 'd2'].includes(t.debtId || ''))
        );
        saved.debts = saved.debts.filter((d: Debt) => !['d1', 'd2'].includes(d.id));
        localStorage.setItem('forma-budget-v1', JSON.stringify(saved));
        localStorage.setItem('forma-demo-cleared-gbp', 'true');
      }
      if (saved && !saved.summaryCardsVersion) {
        const defaults: Record<string, number> = {
          balance: 6,
          debts: 6,
          'income-summary': 6,
          'expense-summary': 6,
        };
        const layout = { ...saved.dashboardLayout };
        for (const [id, columns] of Object.entries(defaults)) {
          layout[id] = { columns: layout[id]?.columns || columns, height: 170 };
        }
        saved.dashboardLayout = layout;
        saved.summaryCardsVersion = 1;
      }
      return saved
        ? reconcileCreditCardDebts(
            reconcileSavingsTransactions({
              ...saved,
              transactions: saved.transactions.map((t: Transaction) => ({
                ...t,
                date: t.date
                  .split('-')
                  .map((p: string, i: number) => (i ? p.padStart(2, '0') : p))
                  .join('-'),
              })),
            })
          )
        : seed;
    } catch {
      return seed;
    }
  });

  const [view, setView] = useState('Overview');
  const [overviewMode, setOverviewMode] = useState<'general' | 'widgets'>(() => {
    try {
      return localStorage.getItem('forma-overview-mode') === 'widgets' ? 'widgets' : 'general';
    } catch {
      return 'general';
    }
  });

  const [month, setMonth] = useState(() =>
    Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', month: 'numeric' }).format(new Date())) - 1
  );
  const [year, setYear] = useState(() =>
    Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric' }).format(new Date()))
  );

  const [modalType, setModalType] = useState<Transaction['type']>('Expense');
  const [modal, setModal] = useState<'transaction' | 'debt' | 'tag' | null>(null);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | undefined>();
  const [transactionDate, setTransactionDate] = useState<string | undefined>();
  const [transactionCategory, setTransactionCategory] = useState<string | undefined>();
  const [transactionSubcategory, setTransactionSubcategory] = useState<string | undefined>();

  const [categoryView, setCategoryView] = useState(true);
  const [incomeAllocation, setIncomeAllocation] = useState(false);
  const [movementScope, setMovementScope] = useState<'Income' | 'Expense' | 'Both'>('Both');
  const [categoryError, setCategoryError] = useState('');
  const [tagImageData, setTagImageData] = useState<string>('');

  const [editDebt, setEditDebt] = useState<Debt | null>(null);
  const [editTag, setEditTag] = useState<Tag | null>(null);

  const [query, setQuery] = useState('');
  const [notice, setNotice] = useState('');
  const [backupsOpen, setBackupsOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [skylineOpen, setSkylineOpen] = useState(false);
  const [period, setPeriod] = useState('Mese');

  useEffect(() => {
    if (notice) {
      const t = setTimeout(() => setNotice(''), 4000);
      return () => clearTimeout(t);
    }
  }, [notice]);

  useEffect(() => {
    if (pingEcho) {
      const t = setTimeout(() => setPingEcho(null), 3200);
      return () => clearTimeout(t);
    }
  }, [pingEcho]);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [view]);

  const inYear = db.transactions.filter(t => +t.date.slice(0, 4) === year);
  const monthly = (m: number) => inYear.filter(t => +t.date.slice(5, 7) === m + 1);
  const sum = (ts: Transaction[], type: string) =>
    ts
      .filter(t => countsInNetBalance(t, db.bankStatements, db.tags) && t.type === type)
      .reduce((s, t) => s + t.amount, 0);

  const current = period === 'Anno' ? inYear : monthly(month);
  const income = sum(current, 'Income');
  const expense = sum(current, 'Expense');
  const net = income - expense;
  const annualIn = sum(inYear, 'Income');
  const annualOut = sum(inYear, 'Expense');
  const outstanding = db.debts.reduce((s, d) => s + d.remaining, 0);

  const tagAmount = (id: string, ts = current) =>
    sum(ts.filter(t => t.tags.includes(id)), 'Expense');

  const monthlyViews = ['Monthly IN/OUT', 'DEBS Manager', 'Risparmi', 'Budgetting'];
  const inMonthly = monthlyViews.includes(view);

  const nav = [
    ['Overview', LayoutDashboard],
    ['Monthly IN/OUT', Wallet],
    ['Carte e conti', CreditCard],
    ['Calendario', CalendarDays],
    ['Year Overview', ChartNoAxesCombined],
    ['Note', StickyNote],
  ] as const;

  const dbRef = useRef(db);
  dbRef.current = db;
  const pendingPingCount = (db.bankPings || []).filter(p => p.status === 'pending_review').length;

  function ingestRawPing(raw: RawPingInput) {
    const result = ingestPingIntoDb(dbRef.current, raw);
    dbRef.current = result.db;
    setDb(result.db);
    return { ping: result.ping, transaction: result.transaction };
  }

  async function syncPendingPings(): Promise<number> {
    let added = 0;
    const plugin = getNativePlugin();
    if (plugin) {
      try {
        const res = await plugin.getPendingPings();
        const incoming = Array.isArray(res?.pings) ? res.pings : [];
        if (incoming.length) {
          const ackIds: string[] = [];
          let nextDb = dbRef.current;
          for (const raw of incoming) {
            const out = ingestPingIntoDb(nextDb, { ...raw, source: 'android_native' });
            nextDb = out.db;
            if (raw.id) ackIds.push(raw.id);
            if (out.ping.status === 'auto_categorized' || out.ping.status === 'pending_review') added++;
          }
          dbRef.current = nextDb;
          setDb(nextDb);
          if (ackIds.length) await plugin.clearPendingPings({ ids: ackIds }).catch(() => {});
        }
      } catch {}
    } else {
      const incoming = await pullMacPendingPings();
      if (incoming.length) {
        const ackIds: string[] = [];
        let nextDb = dbRef.current;
        for (const raw of incoming) {
          const out = ingestPingIntoDb(nextDb, raw);
          nextDb = out.db;
          if (raw.id) ackIds.push(raw.id);
          if (out.ping.status === 'auto_categorized' || out.ping.status === 'pending_review') added++;
        }
        dbRef.current = nextDb;
        setDb(nextDb);
        if (ackIds.length) await ackMacPings(ackIds);
      }
    }
    if (added > 0) {
      setNotice(`Ricevuti ${added} nuovi Bank Ping`);
    }
    return added;
  }

  useEffect(() => {
    let alive = true;
    const plugin = getNativePlugin();
    let listenerRemove: (() => void) | undefined;

    if (plugin) {
      try {
        const currentSettings = dbRef.current.pingSettings || {};
        Promise.resolve(
          plugin.setConfig({
            ...currentSettings,
            allowedPackages: currentSettings.allowedPackages?.length
              ? currentSettings.allowedPackages
              : DEFAULT_ALLOWED_PACKAGES,
            enabled: currentSettings.enabled !== false,
          })
        ).catch(() => {});
        void syncPendingPings();
        const maybeHandle = plugin.addListener('bankPingReceived', raw => {
          if (!alive) return;
          const out = ingestRawPing({ ...raw, source: 'android_native' });
          if (raw.id) {
            try {
              Promise.resolve(plugin.clearPendingPings({ ids: [raw.id] })).catch(() => {});
            } catch {}
          }
          if (out.ping.status === 'auto_categorized' || out.ping.status === 'pending_review') {
            const bank = out.ping.account || out.ping.appLabel;
            const label = `${out.ping.merchant || out.ping.title}${bank ? ` · ${bank}` : ''}`;
            const amt = `${out.ping.type === 'Income' ? '+' : '−'}${money(out.ping.parsedAmount || 0)}`;
            setPingEcho({ title: label, amount: amt });
            setNotice(`Bank Ping: ${out.ping.merchant || out.ping.title} (${money(out.ping.parsedAmount || 0)})`);
          }
        });
        Promise.resolve(maybeHandle)
          .then(handle => {
            listenerRemove = () => {
              try {
                void handle?.remove?.();
              } catch {}
            };
          })
          .catch(() => {});
      } catch {}
    } else if (!isAndroidNative()) {
      void syncPendingPings();
      const interval = window.setInterval(() => {
        if (alive && document.visibilityState === 'visible') {
          void syncPendingPings();
        }
      }, 8000);
      const onFocus = () => {
        if (alive) void syncPendingPings();
      };
      window.addEventListener('focus', onFocus);
      return () => {
        alive = false;
        window.clearInterval(interval);
        window.removeEventListener('focus', onFocus);
      };
    }

    return () => {
      alive = false;
      listenerRemove?.();
    };
  }, []);

  function runActions(actions: FormaAction[]) {
    const result = applyFormaActions(dbRef.current, actions);
    const nextDb = reconcileCreditCardDebts(result.db);
    dbRef.current = nextDb;
    setDb(nextDb);
    if (result.effects.month !== undefined) setMonth(result.effects.month);
    if (result.effects.year !== undefined) setYear(result.effects.year);
    if (result.effects.period) setPeriod(result.effects.period);
    if (result.effects.view) setView(result.effects.view);
    if (result.effects.exportBackup) {
      const url = URL.createObjectURL(new Blob([JSON.stringify(result.db, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `forma-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    }
    setNotice(result.labels.join(' · '));
    return result.labels;
  }

  function undoLast() {
    try {
      const next = undoForma(dbRef.current);
      dbRef.current = next;
      setDb(next);
      setNotice('Ultima modifica annullata');
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Impossibile annullare');
    }
  }

  function navigateView(next: string) {
    if (next !== 'AI Gemini') {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/London',
        month: 'numeric',
      }).formatToParts(new Date());
      setMonth(Number(parts.find(p => p.type === 'month')!.value) - 1);
      setPeriod('Mese');
    }
    setView(next);
  }

  function openTransaction(
    type: Transaction['type'] = 'Expense',
    category?: string,
    subcategory?: string,
    initial?: Transaction,
    date?: string,
    account?: string,
    draftOverrides?: Partial<Transaction>
  ) {
    setTransactionDate(date);
    const initialWithAccount = initial
      ? initial
      : account || draftOverrides
      ? ({
          id: '',
          type,
          description: '',
          amount: 0,
          date: date || '',
          recurring: false,
          account: account || 'Barclays',
          tags: category ? [category] : [],
          subcategoryId: subcategory,
          ...draftOverrides,
        } as Transaction)
      : undefined;
    setEditingTransaction(initialWithAccount);
    setTransactionCategory(category);
    setTransactionSubcategory(subcategory);
    setModalType(type);
    setModal('transaction');
  }

  function exportData() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `forma-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setNotice('Backup esportato');
  }

  async function importData(file?: File) {
    if (!file) return;
    try {
      const v = JSON.parse(await file.text());
      if (
        v.version !== 1 ||
        !Array.isArray(v.transactions) ||
        !Array.isArray(v.tags) ||
        !Array.isArray(v.debts) ||
        !v.transactions.every(
          (t: Transaction) =>
            typeof t.id === 'string' &&
            ['Income', 'Expense'].includes(t.type) &&
            Number.isFinite(t.amount) &&
            t.amount > 0 &&
            /^\d{4}-\d{2}-\d{2}$/.test(t.date) &&
            Array.isArray(t.tags)
        ) ||
        !v.tags.every(
          (t: Tag) =>
            typeof t.id === 'string' &&
            typeof t.name === 'string' &&
            /^#[a-fA-F0-9]{6}$/.test(t.color) &&
            (t.subcategories === undefined ||
              (Array.isArray(t.subcategories) &&
                t.subcategories.every(s => typeof s.id === 'string' && typeof s.name === 'string')))
        ) ||
        !v.debts.every(
          (d: Debt) =>
            typeof d.title === 'string' &&
            Number.isFinite(d.total) &&
            Number.isFinite(d.remaining) &&
            d.remaining >= 0 &&
            d.remaining <= d.total &&
            d.installment >= 0
        )
      ) {
        throw Error();
      }
      for (const t of v.transactions) {
        if (t.funding !== undefined) validateFunding(t.funding, t.amount);
        if (t.incomeSource !== undefined && !incomeSources.includes(t.incomeSource)) throw Error();
      }
      if (confirm('Il ripristino sostituirà i dati attuali. Hai esportato il backup?')) {
        setDb(reconcileCreditCardDebts(reconcileSavingsTransactions(v)));
        setNotice('Backup ripristinato');
      }
    } catch {
      setNotice('File non valido: importa un backup Forma');
    }
  }

  return (
    <>
      <LivingSkyline
        open={skylineOpen}
        onClose={() => setSkylineOpen(false)}
        forceRealtime={(useMobileGlassHome || isAndroidNative()) && !skylineOpen}
        summary={{
          periodLabel: period === 'Anno' ? `Saldo ${year}` : `Saldo ${months[month]}`,
          netLabel: money(net),
          positive: net >= 0,
        }}
      />
      {pingEcho && (
        <button
          type="button"
          className="forma-ping-echo-toast"
          onClick={() => {
            setPingEcho(null);
            navigateView('Live Ping');
          }}
        >
          <span className="forma-ping-echo-left">
            <span className="forma-ping-echo-ico">
              <Zap size={14} />
            </span>
            <span className="forma-ping-echo-text">
              <strong>{pingEcho.title}</strong>
              <small>Letto da FORMA · tocca per aprire Ping</small>
            </span>
          </span>
          <strong className="forma-ping-echo-amt">{pingEcho.amount}</strong>
        </button>
      )}
      <div className={`app ${skylineOpen ? 'skyline-open' : ''} ${view === 'Overview' && overviewMode === 'general' && !useMobileGlassHome ? 'ov-general-fit' : ''} ${useMobileGlassHome && view === 'Overview' && overviewMode === 'general' ? 'forma-live-mobile-home' : ''} ${useMobileGlassHome && view === 'Monthly IN/OUT' ? 'forma-live-mobile-movements' : ''}`}>
      <aside>
        <button
          className={`brand ${view === 'AI Gemini' ? 'ai-active' : ''}`}
          aria-label="Apri AI Gemini"
          title="AI Gemini"
          onClick={() => setView('AI Gemini')}
        >
          <Flower size={33} />
        </button>
        <button
          type="button"
          className="sidebar-add-btn"
          title="Nuovo movimento"
          aria-label="Nuovo movimento"
          onClick={() =>
            openTransaction(
              view === 'Monthly IN/OUT' && movementScope === 'Income' ? 'Income' : 'Expense'
            )
          }
        >
          <Plus size={22} strokeWidth={2.6} />
        </button>
        <div className="dock">
          <button
            className={`mobile-ai-link ${view === 'AI Gemini' ? 'active' : ''}`}
            aria-label="Apri AI Gemini su mobile"
            onClick={() => setView('AI Gemini')}
          >
            <Flower size={21} />
          </button>
          {nav.map(([name, Icon]) => {
            if (name === 'Overview') {
              const isOverview = view === 'Overview';
              return (
                <div
                  key={name}
                  className={`sidebar-overview-group ${isOverview ? 'is-active' : ''}`}
                >
                  <button
                    title="Overview"
                    aria-label="Overview"
                    className={isOverview ? 'active' : ''}
                    onClick={() => navigateView('Overview')}
                  >
                    <Icon size={21} />
                  </button>
                  <div
                    className="sidebar-overview-sub"
                    role="group"
                    aria-label="Vista Overview"
                  >
                    <button
                      type="button"
                      title="Overview · Generale"
                      aria-label="Overview Generale"
                      aria-pressed={isOverview && overviewMode === 'general'}
                      className={`sidebar-sub-btn ${isOverview && overviewMode === 'general' ? 'sub-active' : ''}`}
                      onClick={() => {
                        setOverviewMode('general');
                        try {
                          localStorage.setItem('forma-overview-mode', 'general');
                        } catch {}
                        if (!isOverview) navigateView('Overview');
                      }}
                    >
                      <Layers size={13} />
                      <span>Gen</span>
                    </button>
                    <button
                      type="button"
                      title="Overview · Widget"
                      aria-label="Overview Widget"
                      aria-pressed={isOverview && overviewMode === 'widgets'}
                      className={`sidebar-sub-btn ${isOverview && overviewMode === 'widgets' ? 'sub-active' : ''}`}
                      onClick={() => {
                        setOverviewMode('widgets');
                        try {
                          localStorage.setItem('forma-overview-mode', 'widgets');
                        } catch {}
                        if (!isOverview) navigateView('Overview');
                      }}
                    >
                      <LayoutGrid size={13} />
                      <span>Wid</span>
                    </button>
                  </div>
                </div>
              );
            }
            return (
              <button
                key={name}
                title={name}
                aria-label={name}
                className={(name === 'Monthly IN/OUT' ? inMonthly : view === name) ? 'active' : ''}
                onClick={() => navigateView(name)}
              >
                <Icon size={21} />
              </button>
            );
          })}
        </div>
        <div className="dock bottom">
          <button
            className={skylineOpen ? 'active' : ''}
            title="Schermo Skyline · Giorno/Notte"
            aria-label="Apri schermo Skyline"
            onClick={() => setSkylineOpen(true)}
          >
            <SunMoon size={20} />
          </button>
          <button title="Backup automatici" aria-label="Backup automatici" onClick={() => setBackupsOpen(true)}>
            <ShieldCheck size={20} />
          </button>
          <button title="Esporta backup" onClick={exportData}>
            <Download size={20} />
          </button>
          <label title="Importa backup">
            <Upload size={20} />
            <input
              hidden
              type="file"
              accept=".json"
              onChange={e => {
                importData(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
          <button
            className={`avatar ${view === 'Live Ping' ? 'active' : ''}`}
            title={cloudUser ? `Live Ping & Account (${cloudUser.email})` : 'Live Ping & Account Cloud'}
            aria-label="Live Ping"
            onClick={() => navigateView('Live Ping')}
            style={
              view === 'Live Ping'
                ? { border: '1.5px solid #ddff3e', color: '#0b0e08', background: '#ddff3e' }
                : cloudUser
                ? { border: '1.5px solid #ddff3e', color: '#ddff3e', background: '#1d2410' }
                : undefined
            }
          >
            {cloudUser ? cloudUser.email[0].toUpperCase() : <Cloud size={17} />}
          </button>
        </div>
      </aside>

      <main>
        {/* Unified Mobile Liquid Glass Header for all non-Home screens */}
        {useMobileGlassHome && !(view === 'Overview' && overviewMode === 'general') && (
          <header className="forma-mobile-header">
            <div className="forma-mh-left">
              <button
                type="button"
                className="forma-mh-logo"
                onClick={() => navigateView('Overview')}
                aria-label="Torna a Home"
              >
                FORM<span>A</span>
              </button>
              <span className="forma-mh-sep">·</span>
              <strong className="forma-mh-title">
                {view === 'Monthly IN/OUT'
                  ? 'Movimenti'
                  : view === 'Carte e conti'
                  ? 'Carte'
                  : view === 'Year Overview'
                  ? 'Analisi'
                  : view === 'DEBS Manager'
                  ? 'DEBs'
                  : view}
              </strong>
            </div>

            <div className="forma-mh-actions">
              <select
                className="forma-mh-year"
                aria-label="Anno"
                value={year}
                onChange={e => setYear(+e.target.value)}
              >
                {Array.from({ length: 12 }, (_, i) => (
                  <option key={i} value={2024 + i}>
                    {2024 + i}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="forma-mh-btn"
                aria-label="Skyline 24h"
                onClick={() => setSkylineOpen(true)}
              >
                <SunMoon size={15} />
              </button>
              {view !== 'AI Gemini' && (
                <button
                  type="button"
                  className="forma-mh-btn lime"
                  aria-label="Nuovo movimento"
                  onClick={() =>
                    openTransaction(
                      view === 'Monthly IN/OUT' && movementScope === 'Income' ? 'Income' : 'Expense'
                    )
                  }
                >
                  <Plus size={16} />
                </button>
              )}
            </div>
          </header>
        )}

        <MonthBar
          month={month}
          annual={period === 'Anno'}
          year={year}
          onYear={setYear}
          onMonth={m => {
            setMonth(m);
            setPeriod('Mese');
          }}
          onAnnual={() => setPeriod('Anno')}
        />

        {inMonthly && (
          <header className="fin-topbar">
            {inMonthly && (
            <div className="fin-monthly-top-controls">
              <nav className="category-view-tabs monthly-workspace-tabs" aria-label="Sezioni Monthly IN/OUT">
                {monthlyViews.map(section => (
                  <button
                    key={section}
                    className={view === section ? 'active' : ''}
                    aria-pressed={view === section}
                    onClick={() => setView(section)}
                  >
                    {section === 'Monthly IN/OUT' ? 'Transazioni' : section}
                  </button>
                ))}
              </nav>

              {view === 'Monthly IN/OUT' && useMobileGlassHome && (
          <MobileMovementsView
            db={db}
            month={month}
            year={year}
            period={period}
            onSelectMonth={mIdx => {
              setMonth(mIdx);
              setPeriod('Mese');
            }}
            onAdd={(c, s, type) => openTransaction(type || 'Expense', c, s)}
            onEdit={t => openTransaction(t.type, undefined, undefined, t)}
            onCategory={t => {
              setEditTag(t || null);
              setTagImageData(t?.image?.startsWith('data:') ? t.image : '');
              setModal('tag');
            }}
          />
        )}

        {view === 'Monthly IN/OUT' && !useMobileGlassHome && (
                <div className="movement-view-controls">
                  <div className="category-view-tabs">
                    <button
                      className={categoryView && !incomeAllocation ? 'active' : ''}
                      onClick={() => {
                        setCategoryView(true);
                        setIncomeAllocation(false);
                      }}
                    >
                      Categorie
                    </button>
                    <button
                      className={!categoryView && !incomeAllocation ? 'active' : ''}
                      onClick={() => {
                        setCategoryView(false);
                        setIncomeAllocation(false);
                      }}
                    >
                      Tutti i movimenti
                    </button>
                    <button
                      className={incomeAllocation ? 'active' : ''}
                      onClick={() => setIncomeAllocation(!incomeAllocation)}
                    >
                      Dove vanno le entrate
                    </button>
                  </div>

                  <div className="movement-scope" role="group" aria-label="Tipo di movimenti">
                    {(['Income', 'Expense', 'Both'] as const).map(scope => (
                      <button
                        key={scope}
                        aria-pressed={movementScope === scope}
                        className={movementScope === scope ? 'active' : ''}
                        onClick={() => setMovementScope(scope)}
                      >
                        {scope === 'Both' ? 'BOTH' : scope === 'Income' ? 'INCOME' : 'EXPENSES'}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

            {inMonthly && (
              <button
                className="primary fin-new fin-new-category"
                onClick={() => {
                  setEditTag(null);
                  setTagImageData('');
                  setModal('tag');
                }}
              >
                <Plus size={15} />
                <span>Nuova categoria</span>
              </button>
            )}
          </header>
        )}

        <h1 className="fin-page-title">
          {view === 'Overview' ? 'Overview' : inMonthly ? 'Monthly IN/OUT' : view}
        </h1>

        {view === 'Overview' && overviewMode === 'general' && useMobileGlassHome && (
          <MobileGlassOverview
            db={db}
            month={month}
            year={year}
            period={period}
            cloudLabel={
              cloudUser
                ? workspaceSync.state === 'synced'
                  ? 'Cloud ✓'
                  : workspaceSync.state === 'syncing'
                  ? 'Sync…'
                  : 'Cloud'
                : 'Accedi'
            }
            onSelectMonth={mIdx => {
              setMonth(mIdx);
              setPeriod('Mese');
            }}
            onNavigate={navigateView}
            onEdit={transaction => openTransaction(transaction.type, undefined, undefined, transaction)}
            onAdd={type => openTransaction(type || 'Expense')}
            onOpenAccount={() => setAccountOpen(true)}
            onOpenSkyline={() => setSkylineOpen(true)}
          />
        )}

        {view === 'Overview' && overviewMode === 'general' && !useMobileGlassHome && (
          <GeneralOverview
            db={db}
            month={month}
            year={year}
            period={period}
            onSaveNotes={(nextNotes, nextTags, label) => {
              setDb(latest => ({
                ...latest,
                notes: nextNotes,
                noteTags: nextTags,
                aiUndo: [
                  ...(latest.aiUndo || []).slice(-19),
                  {
                    id: uid(),
                    at: new Date().toISOString(),
                    labels: [label],
                    snapshot: snapshot(latest),
                  },
                ],
              }));
              setNotice(label);
            }}
            onNavigate={navigateView}
            onEdit={transaction => openTransaction(transaction.type, undefined, undefined, transaction)}
            onAdd={type => openTransaction(type || 'Expense')}
          />
        )}

        {view === 'Overview' && overviewMode === 'widgets' && (
          <Dashboard
            db={db}
            month={month}
            year={year}
            period={period}
            setMonth={setMonth}
            onNavigate={navigateView}
            onAdd={type => openTransaction(type)}
            onEdit={t => openTransaction(t.type, undefined, undefined, t)}
            onLayout={dashboardLayout => {
              setDb(s => ({ ...s, dashboardLayout }));
              setNotice(
                Object.keys(dashboardLayout).length
                  ? 'Dimensioni dei widget salvate'
                  : 'Layout originale ripristinato'
              );
            }}
            onOrder={dashboardOrder => {
              setDb(s => ({ ...s, dashboardOrder }));
              setNotice(
                dashboardOrder.length
                  ? 'Disposizione dei widget salvata'
                  : 'Layout originale ripristinato'
              );
            }}
            onAction={runActions}
          />
        )}

        {view === 'AI Gemini' && (
          <AiWorkspace
            db={db}
            month={month}
            year={year}
            period={period}
            onMessages={geminiMessages => setDb(s => ({ ...s, geminiMessages }))}
            onActions={runActions}
            onUndo={undoLast}
            onNavigate={navigateView}
          />
        )}

        {view === 'Monthly IN/OUT' && useMobileGlassHome && (
          <MobileMovementsView
            db={db}
            month={month}
            year={year}
            period={period}
            onSelectMonth={mIdx => {
              setMonth(mIdx);
              setPeriod('Mese');
            }}
            onAdd={(c, s, type) => openTransaction(type || 'Expense', c, s)}
            onEdit={t => openTransaction(t.type, undefined, undefined, t)}
            onCategory={t => {
              setEditTag(t || null);
              setTagImageData(t?.image?.startsWith('data:') ? t.image : '');
              setModal('tag');
            }}
          />
        )}

        {view === 'Monthly IN/OUT' && !useMobileGlassHome && (
          <>
            {incomeAllocation ? (
              <IncomeAllocation
                db={{
                  ...db,
                  savingsEntries: (db.savingsEntries || []).filter(e =>
                    period === 'Anno'
                      ? e.date.startsWith(String(year))
                      : e.date.startsWith(`${year}-${String(month + 1).padStart(2, '0')}`)
                  ),
                }}
                transactions={current}
                onAction={runActions}
                onEdit={t => openTransaction(t.type, undefined, undefined, t)}
              />
            ) : categoryView ? (
              <Categories
                db={db}
                debtSelection={{ year, month: period === 'Anno' ? undefined : month }}
                mode={movementScope}
                transactions={current.filter(t => movementScope === 'Both' || t.type === movementScope)}
                onAction={runActions}
                onAdd={(c, s, type) => openTransaction(type || 'Expense', c, s)}
                onEdit={t => openTransaction(t.type, undefined, undefined, t)}
                onCategory={t => {
                  setEditTag(t || null);
                  setTagImageData(t?.image?.startsWith('data:') ? t.image : '');
                  setModal('tag');
                }}
              />
            ) : (
              <>
                <div className="summary-row debt-ledger-summary movement-summary">
                  {(movementScope === 'Income'
                    ? [['Entrate', income]]
                    : movementScope === 'Expense'
                    ? [['Uscite', expense]]
                    : [
                        ['Entrate', income],
                        ['Uscite', expense],
                        ['Saldo netto', net],
                      ]
                  ).map(([l, n]) => {
                    const Icon = l === 'Entrate' ? ArrowDownLeft : l === 'Uscite' ? ArrowUpRight : Scale;
                    return (
                      <section
                        className={`card debt-kpi movement-kpi ${
                          l === 'Entrate' ? 'debt-kpi-1' : l === 'Uscite' ? 'debt-kpi-2' : 'debt-kpi-3'
                        }`}
                        key={l}
                      >
                        <h3 className="debt-kpi-label">
                          <Icon size={19} strokeWidth={1.6} />
                          {l}
                        </h3>
                        <div className="debt-kpi-value">{money(+n)}</div>
                      </section>
                    );
                  })}
                </div>

                <div className="search">
                  <Search size={18} />
                  <input
                    placeholder="Cerca un movimento…"
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                  />
                </div>

                <div
                  className={`columns monthly-movement-lists ${
                    movementScope !== 'Both' ? 'single-movement-column' : ''
                  }`}
                >
                  {(movementScope === 'Both' ? ['Income', 'Expense'] : [movementScope]).map(type => (
                    <section className="card" key={type}>
                      <div className="between">
                        <h3>{type === 'Income' ? 'Entrate' : 'Uscite'}</h3>
                        <button
                          className="round"
                          onClick={() => openTransaction(type as Transaction['type'])}
                        >
                          <Plus size={16} />
                        </button>
                      </div>

                      {current
                        .filter(t => t.type === type && t.description.toLowerCase().includes(query.toLowerCase()))
                        .map(t => (
                          <div className="transaction" key={t.id}>
                            <div className="tx-details">
                              <b>{t.description}</b>
                              <small>
                                {t.date} · {t.account}
                                {t.recurring ? ' · Ricorrente' : ''}
                              </small>
                              <div>
                                {t.tags.map(id => {
                                  const tag = db.tags.find(x => x.id === id);
                                  return (
                                    tag && (
                                      <span key={id} className="tag" style={{ color: tag.color }}>
                                        {tag.name}
                                      </span>
                                    )
                                  );
                                })}
                              </div>
                            </div>
                            <strong>{money(t.amount)}</strong>
                            <button
                              className="icon-delete"
                              title="Modifica movimento"
                              aria-label={`Modifica movimento ${t.description}`}
                              onClick={() => openTransaction(t.type, undefined, undefined, t)}
                            >
                              <Pencil size={14} />
                            </button>
                            <button
                              className="icon-delete"
                              title="Elimina movimento"
                              aria-label={`Elimina movimento ${t.description}`}
                              onClick={() => {
                                try {
                                  runActions([
                                    {
                                      operation: 'delete',
                                      collection: 'transactions',
                                      id: t.id,
                                      data: {},
                                    },
                                  ]);
                                } catch (err) {
                                  setNotice(err instanceof Error ? err.message : 'Impossibile eliminare il movimento');
                                }
                              }}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        ))}
                      <p className="total">
                        Totale <b>{money(sum(current, type))}</b>
                      </p>
                    </section>
                  ))}
                </div>
                <p className="note">
                  “Ricorrente” identifica i movimenti periodici; non genera addebiti automatici. Le rate si
                  registrano dal pannello Debiti.
                </p>
              </>
            )}
          </>
        )}

        {view === 'DEBS Manager' && (
          <DebtManager
            db={db}
            wholeYear={period === 'Anno'}
            month={month}
            year={year}
            onUndo={undoLast}
            onAdd={() => {
              setEditDebt(null);
              setCategoryError('');
              setModal('debt');
            }}
            onEdit={debt => {
              setEditDebt(debt);
              setCategoryError('');
              setModal('debt');
            }}
            onEditTransaction={t => openTransaction(t.type, undefined, undefined, t)}
            onActions={runActions}
            onChange={(next, label) => {
              next.aiUndo = [
                ...(dbRef.current.aiUndo || []).slice(-19),
                {
                  id: uid(),
                  at: new Date().toISOString(),
                  labels: [label],
                  snapshot: snapshot(dbRef.current),
                },
              ];
              dbRef.current = next;
              setDb(next);
              setNotice(label);
            }}
          />
        )}

        {view === 'Year Overview' && (
          <YearOverview
            db={db}
            year={year}
            onSelectMonth={m => {
              setMonth(m);
              setPeriod('Mese');
              setView('Monthly IN/OUT');
            }}
          />
        )}

        {view === 'Tag Analytics' && (
          <Categories
            db={db}
            transactions={current}
            onAction={runActions}
            onAdd={(c, s, type) => openTransaction(type || 'Expense', c, s)}
            onEdit={t => openTransaction(t.type, undefined, undefined, t)}
            onCategory={t => {
              setEditTag(t || null);
              setTagImageData(t?.image?.startsWith('data:') ? t.image : '');
              setModal('tag');
            }}
          />
        )}

        {view === 'Live Ping' && (
          <LivePingView
            db={db}
            month={month}
            year={year}
            onIngestPing={ingestRawPing}
            onAssignCategory={(pingId, categoryId, account) => {
              const next = assignPingCategory(dbRef.current, pingId, categoryId, account);
              dbRef.current = next;
              setDb(next);
              setNotice('Categoria ping aggiornata');
            }}
            onIgnorePing={pingId => {
              const next = ignorePing(dbRef.current, pingId);
              dbRef.current = next;
              setDb(next);
            }}
            onDeletePing={pingId => {
              setDb(s => ({ ...s, bankPings: (s.bankPings || []).filter(p => p.id !== pingId) }));
              setNotice('Ping rimosso dallo storico');
            }}
            onCreateRuleFromPing={(
              pingId,
              opts: {
                categoryId: string;
                matchType: RuleMatchType;
                pattern: string;
                account?: string;
                applyRetroactively: boolean;
              }
            ) => {
              const res = createRuleFromPing(dbRef.current, pingId, opts);
              dbRef.current = res.db;
              setDb(res.db);
              return res.updatedCount;
            }}
            onSaveRule={(rule: CategorizationRule) => {
              setDb(s => ({ ...s, categorizationRules: [rule, ...(s.categorizationRules || [])] }));
            }}
            onToggleRule={ruleId => {
              setDb(s => ({
                ...s,
                categorizationRules: (s.categorizationRules || []).map(r =>
                  r.id === ruleId ? { ...r, enabled: !r.enabled } : r
                ),
              }));
            }}
            onDeleteRule={ruleId => {
              setDb(s => ({
                ...s,
                categorizationRules: (s.categorizationRules || []).filter(r => r.id !== ruleId),
              }));
              setNotice('Regola eliminata');
            }}
            onSetCategoryBudget={(tagId, amount) => {
              setDb(s => ({
                ...s,
                categoryBudgets: { ...(s.categoryBudgets || {}), [tagId]: amount },
              }));
              setNotice(amount > 0 ? `Busta aggiornata a ${money(amount)}` : 'Busta rimossa');
            }}
            onUpdatePingSettings={(pingSettings: PingSettings) => {
              setDb(s => ({ ...s, pingSettings }));
            }}
            workspaceSync={workspaceSync}
            cloudUser={cloudUser}
            onOpenAccount={() => setAccountOpen(true)}
            onSyncWorkspace={async () => {
              const res = await syncWorkspaceNow({ force: true });
              setNotice(res.message);
              return res;
            }}
            onSyncNow={syncPendingPings}
            onNotice={setNotice}
          />
        )}

        {view === 'Carte e conti' && (
          <BankAccounts
            db={db}
            month={month}
            year={year}
            period={period}
            onUndo={undoLast}
            onAction={runActions}
            onEdit={t => openTransaction(t.type, undefined, undefined, t)}
            onAdd={(account, type) =>
              openTransaction(type || 'Expense', undefined, undefined, undefined, undefined, account)
            }
            onRepayCard={(cardName, suggestedAmount) => {
              const debtTag = db.tags.find(t => t.id === 'debt' || t.name.toLowerCase().includes('debit'));
              const normCard = cardName.toLowerCase().replace(/[^a-z0-9]/g, '');
              const matchingSub = debtTag?.subcategories?.find(
                s => s.name.toLowerCase().replace(/[^a-z0-9]/g, '') === normCard
              );
              const todayLondon = new Intl.DateTimeFormat('en-CA', {
                timeZone: 'Europe/London',
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
              }).format(new Date());
              const due = suggestedAmount && suggestedAmount > 0 ? suggestedAmount : 0;
              openTransaction(
                'Expense',
                debtTag?.id,
                matchingSub?.id,
                undefined,
                todayLondon,
                'Barclays',
                {
                  targetAccount: cardName,
                  amount: due,
                  description: `Rimborso ${cardName}`,
                  funding: due > 0 ? { Salary: due } : {},
                }
              );
            }}
            onUpdateStatement={statement => {
              setDb(latest => {
                const existing = latest.bankStatements || [];
                const filtered = existing.filter(s => s.account !== statement.account);
                return reconcileCreditCardDebts({
                  ...latest,
                  bankStatements: [...filtered, statement],
                  aiUndo: [
                    ...(latest.aiUndo || []).slice(-19),
                    {
                      id: uid(),
                      at: new Date().toISOString(),
                      labels: ['Aggiornati valori ' + statement.account],
                      snapshot: snapshot(latest),
                    },
                  ],
                });
              });
              setNotice(`Valori aggiornati per ${statement.account}`);
            }}
          />
        )}

        {view === 'Budgetting' &&
          (() => {
            const key = `${year}-${String(month + 1).padStart(2, '0')}`;
            return (
              <Budgetting
                key={key}
                items={db.budgetItems?.[key] || []}
                tags={db.tags}
                periodLabel={`${months[month]} ${year}`}
                onSave={item =>
                  setDb(state => {
                    const rows = state.budgetItems?.[key] || [];
                    return {
                      ...state,
                      budgetItems: {
                        ...state.budgetItems,
                        [key]: rows.some(row => row.id === item.id)
                          ? rows.map(row => (row.id === item.id ? item : row))
                          : [...rows, item],
                      },
                    };
                  })
                }
                onDelete={id =>
                  setDb(state => ({
                    ...state,
                    budgetItems: {
                      ...state.budgetItems,
                      [key]: (state.budgetItems?.[key] || []).filter(row => row.id !== id),
                    },
                  }))
                }
              />
            );
          })()}

        {view === 'Risparmi' && (
          <Savings db={db} month={month} year={year} onActions={runActions} onUndo={undoLast} />
        )}

        {view === 'Calendario' && (
          <Calendar
            db={db}
            month={month}
            year={year}
            onPeriod={(m, y) => {
              setMonth(m);
              setYear(y);
              setPeriod('Mese');
            }}
            onAdd={(type, date) => {
              const incomeTag =
                type === 'Income'
                  ? db.tags.find(t => t.name.trim().toLowerCase() === 'income')
                  : undefined;
              openTransaction(type, incomeTag?.id, undefined, undefined, date);
            }}
            onEdit={t => openTransaction(t.type, undefined, undefined, t)}
            onNavigate={navigateView}
          />
        )}

        {view === 'Note' && (
          <NotesPage
            notes={db.notes || []}
            noteTags={db.noteTags || []}
            onSave={(nextNotes, nextTags, label) => {
              setDb(latest => ({
                ...latest,
                notes: nextNotes,
                noteTags: nextTags,
                aiUndo: [
                  ...(latest.aiUndo || []).slice(-19),
                  {
                    id: uid(),
                    at: new Date().toISOString(),
                    labels: [label],
                    snapshot: snapshot(latest),
                  },
                ],
              }));
              setNotice(label);
            }}
          />
        )}

        <footer className="fin-footer">
          <span>FORMA / {year}</span>
          <span>GBP · Salvato sul dispositivo</span>
        </footer>
      </main>

      {syncError && (
        <div className="sync-error" role="alert">
          {syncError}
        </div>
      )}
      {notice && <div className="toast">{notice}</div>}

      {backupsOpen && (
        <BackupPanel
          workspaceId={workspaceId}
          onClose={() => setBackupsOpen(false)}
          onRestore={data => {
            setDb(reconcileCreditCardDebts(reconcileSavingsTransactions(data)));
            setNotice('Backup ripristinato');
          }}
        />
      )}

      {accountOpen && (
        <AccountAuthModal
          db={db}
          cloudUser={cloudUser}
          workspaceSync={workspaceSync}
          onClose={() => setAccountOpen(false)}
          onRefreshCloud={refreshCloudAuth}
          onSyncNow={() => syncWorkspaceNow({ force: true })}
          onNotice={setNotice}
        />
      )}

      {modal === 'transaction' && (
        <TransactionEditor
          db={db}
          initial={editingTransaction}
          type={modalType}
          category={transactionCategory}
          subcategory={transactionSubcategory}
          month={month}
          year={year}
          date={transactionDate}
          onClose={() => setModal(null)}
          onAction={runActions}
        />
      )}

      {modal && modal !== 'transaction' && (
        <NativeModalDialog
          className="modal-backdrop forma-native-dialog"
          ariaLabel={
            modal === 'debt'
              ? editDebt
                ? 'Modifica piano di rientro'
                : 'Nuovo piano di rientro'
              : editTag
              ? 'Modifica categoria'
              : 'Nuova categoria'
          }
          onClose={() => setModal(null)}
        >
          <section className="modal card">
            <div className="between">
              <h2>
                {modal === 'debt'
                  ? editDebt
                    ? 'Modifica piano di rientro'
                    : 'Nuovo piano di rientro'
                  : editTag
                  ? 'Modifica categoria'
                  : 'Nuova categoria'}
              </h2>
              <button type="button" className="round" onClick={() => setModal(null)} aria-label="Chiudi">
                <X size={18} />
              </button>
            </div>

            <form
              onSubmit={e => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                if (modal === 'debt') {
                  try {
                    const total = Number(f.get('total'));
                    const remaining = editDebt ? Number(f.get('remaining')) : total;
                    runActions([
                      {
                        operation: editDebt ? 'update' : 'create',
                        collection: 'debts',
                        id: editDebt?.id,
                        data: {
                          title: String(f.get('title')).trim(),
                          total,
                          remaining,
                          installment: Number(f.get('installment')),
                          due: String(f.get('due')),
                          priority: f.get('priority'),
                          category: f.get('category'),
                          status: remaining < total ? 'In Rientro' : 'Aperto',
                        },
                      },
                    ]);
                    setCategoryError('');
                  } catch (error) {
                    setCategoryError(error instanceof Error ? error.message : 'Controlla i dati');
                    return;
                  }
                } else {
                  try {
                    runActions([
                      {
                        operation: editTag ? 'update' : 'create',
                        collection: 'tags',
                        id: editTag?.id,
                        data: {
                          name: String(f.get('name')).trim(),
                          color: String(f.get('color')),
                          image: String(tagImageData || f.get('imageEmoji') || '').trim(),
                        },
                      },
                    ]);
                    setCategoryError('');
                  } catch (error) {
                    setCategoryError(error instanceof Error ? error.message : 'Controlla i dati');
                    return;
                  }
                }
                setModal(null);
                setNotice('Salvato. Tutte le viste sono aggiornate.');
              }}
            >
              {modal === 'debt' ? (
                <>
                  <label>
                    Titolo / creditore
                    <input name="title" defaultValue={editDebt?.title} required />
                  </label>
                  <label>
                    Importo totale (£)
                    <input
                      name="total"
                      defaultValue={editDebt?.total}
                      type="number"
                      min="0.01"
                      step="0.01"
                      required
                    />
                  </label>
                  <label>
                    Rata mensile (£)
                    <input
                      name="installment"
                      defaultValue={editDebt?.installment}
                      type="number"
                      min="0"
                      step="0.01"
                      required
                    />
                  </label>
                  {editDebt && (
                    <label>
                      Residuo (£)
                      <input
                        name="remaining"
                        type="number"
                        min="0"
                        step="0.01"
                        defaultValue={editDebt.remaining}
                        required
                      />
                    </label>
                  )}
                  <label>
                    Scadenza
                    <input type="date" name="due" defaultValue={editDebt?.due} />
                  </label>
                  <label>
                    Priorità
                    <select name="priority" defaultValue={editDebt?.priority}>
                      <option>Media</option>
                      <option>Alta</option>
                      <option>Critica</option>
                    </select>
                  </label>
                  <label>
                    Categoria debito
                    <select name="category" defaultValue={editDebt?.category || 'others'}>
                      <option value="fixed">Fixed</option>
                      <option value="others">Others</option>
                    </select>
                  </label>
                </>
              ) : (
                <>
                  <label>
                    Nome
                    <input name="name" defaultValue={editTag?.name} required maxLength={30} />
                  </label>
                  <label>
                    Colore
                    <input name="color" type="color" defaultValue={editTag?.color || '#d9ff00'} />
                  </label>
                  <label>
                    Emoji della categoria
                    <select
                      name="imageEmoji"
                      defaultValue={editTag?.image && !editTag.image.startsWith('data:') ? editTag.image : '📁'}
                      onChange={() => setTagImageData('')}
                    >
                      <option>📁</option>
                      <option>💰</option>
                      <option>🍔</option>
                      <option>✈️</option>
                      <option>🏠</option>
                      <option>🚗</option>
                      <option>💡</option>
                      <option>🎮</option>
                      <option>🛒</option>
                      <option>🎵</option>
                      <option>🐷</option>
                      <option>⭐</option>
                    </select>
                  </label>
                  <label>
                    Carica immagine
                    <input
                      type="file"
                      accept="image/*"
                      onChange={e => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const reader = new FileReader();
                        reader.onload = () => {
                          setTagImageData(String(reader.result || ''));
                        };
                        reader.readAsDataURL(file);
                      }}
                    />
                  </label>
                  {tagImageData && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '8px 0' }}>
                      <img
                        src={tagImageData}
                        alt="Anteprima"
                        style={{ width: 32, height: 32, objectFit: 'cover', borderRadius: 8 }}
                      />
                      <small style={{ color: '#aaaeb2' }}>Immagine caricata</small>
                      <button
                        type="button"
                        className="round"
                        style={{ width: 24, height: 24 }}
                        onClick={() => setTagImageData('')}
                        title="Rimuovi immagine"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  )}
                </>
              )}
              {categoryError && <p role="alert">{categoryError}</p>}
              <button className="primary submit" type="submit">
                <Check size={17} /> Salva
              </button>
            </form>
          </section>
        </NativeModalDialog>
      )}

      {/* Unified Mobile Floating Liquid Glass Bottom Dock (Android App only) */}
      {useMobileGlassHome && !skylineOpen && (
        <nav className="forma-mobile-dock" aria-label="Navigazione mobile">
          <button
            type="button"
            className={view === 'Overview' ? 'active' : ''}
            onClick={() => {
              setMobileMoreOpen(false);
              navigateView('Overview');
            }}
          >
            <Home size={19} />
            <span>Home</span>
          </button>
          <button
            type="button"
            className={inMonthly ? 'active' : ''}
            onClick={() => {
              setMobileMoreOpen(false);
              navigateView('Monthly IN/OUT');
            }}
          >
            <Wallet size={19} />
            <span>Movimenti</span>
          </button>
          <button
            type="button"
            className={view === 'Live Ping' ? 'active' : ''}
            onClick={() => {
              setMobileMoreOpen(false);
              navigateView('Live Ping');
            }}
          >
            <Zap size={19} />
            <span>Ping</span>
            {pendingPingCount > 0 && <i className="forma-dock-badge">{pendingPingCount}</i>}
          </button>
          <button
            type="button"
            className={view === 'Carte e conti' ? 'active' : ''}
            onClick={() => {
              setMobileMoreOpen(false);
              navigateView('Carte e conti');
            }}
          >
            <CreditCard size={19} />
            <span>Carte</span>
          </button>
          <button
            type="button"
            className={mobileMoreOpen || ['Year Overview', 'Calendario', 'AI Gemini'].includes(view) ? 'active' : ''}
            onClick={() => setMobileMoreOpen(v => !v)}
          >
            <MoreHorizontal size={19} />
            <span>Altro</span>
          </button>
        </nav>
      )}

      {useMobileGlassHome && mobileMoreOpen && (
        <div className="forma-mobile-more-sheet" onClick={() => setMobileMoreOpen(false)}>
          <div className="forma-more-panel" onClick={e => e.stopPropagation()}>
            <div className="forma-more-head">
              <strong>FORMA · Tutte le sezioni</strong>
              <button type="button" className="icon-delete" onClick={() => setMobileMoreOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="forma-more-grid">
              <button
                type="button"
                className="forma-more-btn"
                onClick={() => {
                  setMobileMoreOpen(false);
                  navigateView('Year Overview');
                }}
              >
                <ChartNoAxesCombined size={16} />
                <span>Analisi Anno</span>
              </button>
              <button
                type="button"
                className="forma-more-btn"
                onClick={() => {
                  setMobileMoreOpen(false);
                  navigateView('Risparmi');
                }}
              >
                <PiggyBank size={16} />
                <span>Risparmi</span>
              </button>
              <button
                type="button"
                className="forma-more-btn"
                onClick={() => {
                  setMobileMoreOpen(false);
                  navigateView('DEBS Manager');
                }}
              >
                <Scale size={16} />
                <span>DEBs Manager</span>
              </button>
              <button
                type="button"
                className="forma-more-btn"
                onClick={() => {
                  setMobileMoreOpen(false);
                  navigateView('Calendario');
                }}
              >
                <CalendarDays size={16} />
                <span>Calendario</span>
              </button>
              <button
                type="button"
                className="forma-more-btn"
                onClick={() => {
                  setMobileMoreOpen(false);
                  navigateView('Note');
                }}
              >
                <StickyNote size={16} />
                <span>Note</span>
              </button>
              <button
                type="button"
                className="forma-more-btn"
                onClick={() => {
                  setMobileMoreOpen(false);
                  navigateView('AI Gemini');
                }}
              >
                <Flower size={16} />
                <span>AI Gemini</span>
              </button>
              <button
                type="button"
                className="forma-more-btn"
                onClick={() => {
                  setMobileMoreOpen(false);
                  setSkylineOpen(true);
                }}
              >
                <SunMoon size={16} />
                <span>Skyline 24h</span>
              </button>
              <button
                type="button"
                className="forma-more-btn"
                onClick={() => {
                  setMobileMoreOpen(false);
                  setAccountOpen(true);
                }}
              >
                <Cloud size={16} />
                <span>Account Cloud</span>
              </button>
              <button
                type="button"
                className="forma-more-btn"
                onClick={() => {
                  setMobileMoreOpen(false);
                  setBackupsOpen(true);
                }}
              >
                <ShieldCheck size={16} />
                <span>Backup</span>
              </button>
            </div>
          </div>
        </div>
      )}
      </div>
    </>
  );
}

class FormaErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            minHeight: '100dvh',
            background: '#0d0e13',
            color: '#f5f5f5',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
            fontFamily: 'system-ui, sans-serif',
          }}
        >
          <div
            style={{
              maxWidth: 420,
              width: '100%',
              background: '#1e1e1e',
              border: '1px solid #ffffff1a',
              borderRadius: 18,
              padding: 20,
            }}
          >
            <h2 style={{ margin: '0 0 8px', fontSize: 18, color: '#ddff3e' }}>
              Si è verificato un errore in FORMA
            </h2>
            <p style={{ margin: '0 0 14px', fontSize: 13, color: '#cbd5e1', wordBreak: 'break-word' }}>
              {this.state.error.message || String(this.state.error)}
            </p>
            <button
              style={{
                background: '#ddff3e',
                color: '#141c08',
                border: 0,
                borderRadius: 999,
                padding: '9px 16px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
              onClick={() => window.location.reload()}
            >
              Ricarica app
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <FormaErrorBoundary>
    <Suspense
      fallback={
        <div className="app">
          <main>
            <div className="card" style={{ margin: 'auto', maxWidth: 420 }}>
              Caricamento Forma…
            </div>
          </main>
        </div>
      }
    >
      <App />
    </Suspense>
  </FormaErrorBoundary>
);
