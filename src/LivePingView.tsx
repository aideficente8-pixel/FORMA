import { useEffect, useMemo, useState } from 'react';
import {
  Radio,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Copy,
  RefreshCw,
  Plus,
  Trash2,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
  Smartphone,
  Server,
  ShieldCheck,
  Zap,
  Filter,
  X,
  Check,
  EyeOff,
} from 'lucide-react';
import MerchantMark from './MerchantMark';
import {
  KNOWN_BANK_APPS,
  DEFAULT_ALLOWED_PACKAGES,
  computeEnvelopeStats,
  filterTransactionsByRange,
  parseBankNotification,
  findMatchingRule,
  type EnvelopeRange,
  type RawPingInput,
} from './pingEngine';
import {
  isAndroidNative,
  getNativePlugin,
  fetchMacIngestConfig,
  rotateMacIngestToken,
  sendPingToMacServer,
  testMacConnection,
  type MacIngestConfig,
} from './nativePingBridge';
import type { WorkspaceSyncStatus } from './useSyncedDatabase';
import type { CloudUser } from './firebaseCloud';
import type {
  BankPing,
  CategorizationRule,
  Database,
  PingSettings,
  PingStatus,
  RuleMatchType,
  Transaction,
} from './types';
import './live-ping.css';

const money = (v: number) =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 2 }).format(v);

const SAMPLE_PINGS: Array<{ label: string; payload: RawPingInput }> = [
  {
    label: 'Barclays · Pret £24.50',
    payload: {
      source: 'manual_test',
      packageName: 'com.barclays.android.barclaysmobilebanking',
      appLabel: 'Barclays',
      title: 'Pagamento carta',
      body: 'Hai speso £24.50 presso Pret A Manger',
    },
  },
  {
    label: 'Capital One · Tesco £12.99',
    payload: {
      source: 'manual_test',
      packageName: 'com.capitalone.uk.mobile',
      appLabel: 'Capital One',
      title: 'Card purchase',
      body: '£12.99 spent on your Capital One card at TESCO EXPRESS',
    },
  },
  {
    label: 'Uphold · Costa £4.85',
    payload: {
      source: 'manual_test',
      packageName: 'com.uphold.wallet',
      appLabel: 'Uphold',
      title: 'Uphold Card',
      body: 'You spent £4.85 at Costa Coffee',
    },
  },
  {
    label: 'Zable · Amazon £39.90',
    payload: {
      source: 'manual_test',
      packageName: 'com.zable.app',
      appLabel: 'Zable',
      title: 'Zable Card',
      body: 'Payment of £39.90 to Amazon UK',
    },
  },
  {
    label: 'Barclays · +£150 Rimborso',
    payload: {
      source: 'manual_test',
      packageName: 'com.barclays.android.barclaysmobilebanking',
      appLabel: 'Barclays',
      title: 'Barclays',
      body: 'You received £150.00 from Alex Smith',
    },
  },
];

type Props = {
  db: Database;
  month: number;
  year: number;
  onIngestPing: (raw: RawPingInput) => { ping: BankPing; transaction?: Transaction };
  onAssignCategory: (pingId: string, categoryId: string, account?: string) => void;
  onIgnorePing: (pingId: string) => void;
  onDeletePing: (pingId: string) => void;
  onCreateRuleFromPing: (
    pingId: string,
    opts: { categoryId: string; matchType: RuleMatchType; pattern: string; account?: string; applyRetroactively: boolean }
  ) => number;
  onSaveRule: (rule: CategorizationRule) => void;
  onToggleRule: (ruleId: string) => void;
  onDeleteRule: (ruleId: string) => void;
  onSetCategoryBudget: (tagId: string, amount: number) => void;
  onUpdatePingSettings: (settings: PingSettings) => void;
  workspaceSync: WorkspaceSyncStatus;
  cloudUser: CloudUser | null;
  onOpenAccount: () => void;
  onSyncWorkspace: () => Promise<{ ok: boolean; revision?: number; message: string }>;
  onSyncNow: () => Promise<number>;
  onNotice: (text: string) => void;
};

type SubTab = 'feed' | 'rules' | 'bridge';

export default function LivePingView({
  db,
  month,
  year,
  onIngestPing,
  onAssignCategory,
  onIgnorePing,
  onDeletePing,
  onCreateRuleFromPing,
  onSaveRule,
  onToggleRule,
  onDeleteRule,
  onSetCategoryBudget,
  onUpdatePingSettings,
  workspaceSync,
  cloudUser,
  onOpenAccount,
  onSyncWorkspace,
  onSyncNow,
  onNotice,
}: Props) {
  const [subTab, setSubTab] = useState<SubTab>('feed');
  const [range, setRange] = useState<EnvelopeRange>('1M');
  const [selectedTagId, setSelectedTagId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | PingStatus>('all');
  const [expandedPingId, setExpandedPingId] = useState<string | null>(null);
  const [ruleDraftPingId, setRuleDraftPingId] = useState<string | null>(null);
  const [ruleDraftPattern, setRuleDraftPattern] = useState('');
  const [ruleDraftCategory, setRuleDraftCategory] = useState('');
  const [ruleDraftMatchType, setRuleDraftMatchType] = useState<RuleMatchType>('contains');
  const [ruleDraftRetro, setRuleDraftRetro] = useState(true);

  // Envelope inline editor
  const [editingBudgets, setEditingBudgets] = useState(false);
  const [budgetDrafts, setBudgetDrafts] = useState<Record<string, string>>({});

  // Simulator custom drawer
  const [customSimOpen, setCustomSimOpen] = useState(false);
  const [simApp, setSimApp] = useState('com.barclays.android.barclaysmobilebanking');
  const [simTitle, setSimTitle] = useState('Pagamento carta');
  const [simBody, setSimBody] = useState('Hai speso £18.50 presso Gail’s Bakery');

  // New rule form
  const [newRulePattern, setNewRulePattern] = useState('');
  const [newRuleMatchType, setNewRuleMatchType] = useState<RuleMatchType>('contains');
  const [newRuleCategory, setNewRuleCategory] = useState(db.tags[0]?.id || '');
  const [newRuleAccount, setNewRuleAccount] = useState('');
  const [newRulePriority, setNewRulePriority] = useState('100');
  const [testerText, setTesterText] = useState('Hai speso £24.50 presso Pret A Manger');

  // Bridge & Android native state
  const nativeAndroid = isAndroidNative();
  const [nativeAccessEnabled, setNativeAccessEnabled] = useState<boolean | null>(null);
  const [macConfig, setMacConfig] = useState<MacIngestConfig | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [customPkgInput, setCustomPkgInput] = useState('');
  const [connStatus, setConnStatus] = useState<{ ok: boolean; message: string } | null>(null);

  const settings: PingSettings = db.pingSettings || {};
  const allowedPackages = settings.allowedPackages?.length ? settings.allowedPackages : DEFAULT_ALLOWED_PACKAGES;

  useEffect(() => {
    let active = true;
    if (nativeAndroid) {
      getNativePlugin()
        ?.isNotificationAccessEnabled()
        .then(res => {
          if (active) setNativeAccessEnabled(Boolean(res?.enabled));
        })
        .catch(() => {});
    } else {
      fetchMacIngestConfig().then(cfg => {
        if (active) setMacConfig(cfg);
      });
    }
    return () => {
      active = false;
    };
  }, [nativeAndroid]);

  const pings = db.bankPings || [];
  const rules = db.categorizationRules || [];

  const rangedTxs = useMemo(
    () => filterTransactionsByRange(db.transactions, range, year, month),
    [db.transactions, range, year, month]
  );

  const envelopeStats = useMemo(() => computeEnvelopeStats(db, rangedTxs), [db, rangedTxs]);

  const donutSegments = useMemo(() => {
    const items = envelopeStats.envelopes
      .filter(e => e.spent > 0)
      .map(e => ({ id: e.tagId, name: e.name, color: e.color, amount: e.spent, pct: e.pctOfSpend }));
    if (envelopeStats.uncategorized > 0) {
      items.push({
        id: '__uncat__',
        name: 'Da categorizzare',
        color: '#636874',
        amount: envelopeStats.uncategorized,
        pct: envelopeStats.totalSpent > 0 ? Math.round((envelopeStats.uncategorized / envelopeStats.totalSpent) * 10000) / 100 : 0,
      });
    }
    return items;
  }, [envelopeStats]);

  const selectedSegment = selectedTagId
    ? donutSegments.find(s => s.id === selectedTagId) ||
      (() => {
        const env = envelopeStats.envelopes.find(e => e.tagId === selectedTagId);
        return env ? { id: env.tagId, name: env.name, color: env.color, amount: env.spent, pct: env.pctOfSpend } : null;
      })()
    : null;

  const pendingCount = pings.filter(p => p.status === 'pending_review').length;
  const autoCount = pings.filter(p => p.status === 'auto_categorized').length;
  const actionableCount = pendingCount + autoCount;
  const autoRate = actionableCount > 0 ? Math.round((autoCount / actionableCount) * 100) : 0;

  const filteredPings = useMemo(() => {
    return pings.filter(p => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (selectedTagId) {
        if (selectedTagId === '__uncat__') return !p.categoryId;
        return p.categoryId === selectedTagId;
      }
      return true;
    });
  }, [pings, statusFilter, selectedTagId]);

  const testerPreview = useMemo(() => {
    const parsed = parseBankNotification({ title: 'Notifica bancaria', body: testerText });
    const matched = findMatchingRule(rules, {
      merchant: parsed.merchant,
      title: 'Notifica bancaria',
      body: testerText,
      packageName: 'com.barclays.android.barclaysmobilebanking',
    });
    const matchedTag = matched ? db.tags.find(t => t.id === matched.categoryId) : undefined;
    return { parsed, matched, matchedTag };
  }, [testerText, rules, db.tags]);

  const handleSimulate = async (payload: RawPingInput) => {
    const ts = new Date().toISOString();
    const withTs: RawPingInput = { ...payload, timestamp: ts };
    if (nativeAndroid) {
      const plugin = getNativePlugin();
      if (plugin) {
        try {
          const res = await plugin.simulateNativePing({
            packageName: withTs.packageName || 'com.barclays.android.barclaysmobilebanking',
            title: withTs.title || 'Notifica',
            body: withTs.body || '',
          });
          if (res?.ping) {
            const outcome = onIngestPing(res.ping);
            onNotice(
              outcome.ping.status === 'duplicate'
                ? 'Ping duplicato rilevato e bloccato'
                : `Ping catturato: ${outcome.ping.merchant || outcome.ping.title} (${money(outcome.ping.parsedAmount || 0)})`
            );
            return;
          }
        } catch {}
      }
    }
    const outcome = onIngestPing(withTs);
    if (outcome.ping.status === 'duplicate') {
      onNotice('Duplicato rilevato nella finestra di 2 minuti — nessuna doppia spesa creata');
    } else if (outcome.ping.status === 'ignored') {
      onNotice('Notifica ignorata (nessun importo o codice OTP)');
    } else {
      onNotice(
        `Bank Ping registrato: ${outcome.ping.merchant || outcome.ping.title} · ${money(outcome.ping.parsedAmount || 0)} (${
          outcome.ping.status === 'auto_categorized' ? 'Auto' : 'Da rivedere'
        })`
      );
    }
  };

  const openRuleBuilder = (ping: BankPing) => {
    setRuleDraftPingId(ping.id);
    setRuleDraftPattern(ping.merchant || ping.title || '');
    setRuleDraftCategory(ping.categoryId || db.tags[0]?.id || '');
    setRuleDraftMatchType('contains');
    setRuleDraftRetro(true);
  };

  const submitQuickRule = (ping: BankPing) => {
    if (!ruleDraftCategory || !ruleDraftPattern.trim()) return;
    const count = onCreateRuleFromPing(ping.id, {
      categoryId: ruleDraftCategory,
      matchType: ruleDraftMatchType,
      pattern: ruleDraftPattern.trim(),
      account: ping.account,
      applyRetroactively: ruleDraftRetro,
    });
    setRuleDraftPingId(null);
    onNotice(`Regola "${ruleDraftPattern.trim()}" creata · ${count} ping aggiornati`);
  };

  const handleSaveManualRule = () => {
    if (!newRulePattern.trim() || !newRuleCategory) return;
    const rule: CategorizationRule = {
      id: `rule_${crypto.randomUUID()}`,
      name: newRulePattern.trim(),
      pattern: newRulePattern.trim(),
      matchType: newRuleMatchType,
      priority: Number(newRulePriority) || 100,
      categoryId: newRuleCategory,
      account: newRuleAccount.trim() || undefined,
      enabled: true,
      createdAt: new Date().toISOString(),
      hits: 0,
    };
    onSaveRule(rule);
    setNewRulePattern('');
    setNewRuleAccount('');
    onNotice(`Regola "${rule.name}" salvata`);
  };

  const togglePackage = async (pkg: string) => {
    const set = new Set(allowedPackages);
    if (set.has(pkg)) set.delete(pkg);
    else set.add(pkg);
    const nextPackages = Array.from(set);
    const nextSettings: PingSettings = { ...settings, allowedPackages: nextPackages, enabled: true };
    onUpdatePingSettings(nextSettings);
    if (nativeAndroid) {
      await getNativePlugin()?.setConfig(nextSettings).catch(() => {});
    }
  };

  const addCustomPackage = async () => {
    const pkg = customPkgInput.trim();
    if (!pkg || !pkg.includes('.')) return;
    const nextPackages = Array.from(new Set([...allowedPackages, pkg]));
    const nextSettings: PingSettings = { ...settings, allowedPackages: nextPackages, enabled: true };
    onUpdatePingSettings(nextSettings);
    if (nativeAndroid) {
      await getNativePlugin()?.setConfig(nextSettings).catch(() => {});
    }
    setCustomPkgInput('');
    onNotice(`App ${pkg} aggiunta alla lista di ascolto`);
  };

  const saveAndroidSyncSettings = async (patch: Partial<PingSettings>) => {
    const nextSettings: PingSettings = { ...settings, ...patch };
    onUpdatePingSettings(nextSettings);
    if (nativeAndroid) {
      await getNativePlugin()?.setConfig(nextSettings).catch(() => {});
    }
  };

  const handleManualSync = async () => {
    setSyncing(true);
    try {
      const count = await onSyncNow();
      onNotice(count > 0 ? `Sincronizzati ${count} nuovi bank ping` : 'Nessun nuovo bank ping in coda');
    } finally {
      setSyncing(false);
    }
  };

  const copyText = (text: string, label: string) => {
    navigator.clipboard?.writeText(text).then(
      () => onNotice(`${label} copiato negli appunti`),
      () => onNotice('Copia manuale richiesta dal browser')
    );
  };

  const primaryLanUrl =
    macConfig?.urls.find(u => u.includes('100.')) ||
    macConfig?.urls.find(u => !u.includes('localhost')) ||
    macConfig?.urls[0] ||
    'http://localhost:5199';

  const curlExample = `curl -X POST "${primaryLanUrl}/api/ingest/ping" \\
  -H "Authorization: Bearer ${macConfig?.token || '<TOKEN>'}" \\
  -H "Content-Type: application/json" \\
  -d '{"source":"android_bridge","packageName":"com.barclays.android.barclaysmobilebanking","title":"Pagamento carta","body":"Hai speso £14.50 presso Pret A Manger"}'`;

  // SVG Donut geometry
  const radius = 78;
  const circumference = 2 * Math.PI * radius;
  let runningOffset = 0;

  return (
    <div className="lp-shell">
      {/* Top Action Header */}
      <div className="lp-head">
        <div className="lp-head-title">
          <div className="lp-pulse-badge">
            <Radio size={14} />
            <span>{nativeAndroid ? 'Android Listener Nativo' : 'Mac Bridge Ingest'}</span>
            {pendingCount > 0 && <strong className="lp-pending-pill">{pendingCount} da rivedere</strong>}
          </div>
          <h2>Your bank pings. FORMA tracks it.</h2>
        </div>

        <div className="lp-head-actions">
          <div className="lp-range-switch" role="group" aria-label="Periodo spese">
            {(['1W', '1M', '3M', '1Y'] as EnvelopeRange[]).map(r => (
              <button
                key={r}
                className={range === r ? 'active' : ''}
                onClick={() => setRange(r)}
              >
                {r}
              </button>
            ))}
          </div>
          <button className="lp-sync-btn" onClick={handleManualSync} disabled={syncing}>
            <RefreshCw size={14} className={syncing ? 'lp-spin' : ''} />
            <span>{syncing ? 'Sincronizzo…' : 'Controlla ping'}</span>
          </button>
        </div>
      </div>

      {/* Hero Bento: Spending Donut + Category Envelopes */}
      <div className="lp-hero-grid">
        <section className="fin-panel lp-donut-card">
          <div className="fin-panel-heading">
            <h2>Spending Donut · {range}</h2>
            {selectedTagId && (
              <button className="lp-clear-filter" onClick={() => setSelectedTagId(null)}>
                <X size={12} /> Mostra tutte
              </button>
            )}
          </div>

          <div className="lp-donut-layout">
            <div className="lp-donut-wrap">
              <svg viewBox="0 0 200 200" className="lp-donut-svg" role="img" aria-label="Distribuzione spese per categoria">
                <circle
                  cx="100"
                  cy="100"
                  r={radius}
                  fill="none"
                  stroke="#ffffff0f"
                  strokeWidth="20"
                />
                {donutSegments.map(seg => {
                  const fraction = envelopeStats.totalSpent > 0 ? seg.amount / envelopeStats.totalSpent : 0;
                  const dash = Math.max(0, fraction * circumference - 3);
                  const offset = -runningOffset;
                  runningOffset += fraction * circumference;
                  const active = selectedTagId === seg.id;
                  const dimmed = Boolean(selectedTagId && !active);
                  return (
                    <circle
                      key={seg.id}
                      cx="100"
                      cy="100"
                      r={radius}
                      fill="none"
                      stroke={seg.color}
                      strokeWidth={active ? 24 : 20}
                      strokeDasharray={`${dash} ${circumference}`}
                      strokeDashoffset={offset}
                      strokeLinecap="butt"
                      opacity={dimmed ? 0.25 : 1}
                      className="lp-donut-slice"
                      onClick={() => setSelectedTagId(prev => (prev === seg.id ? null : seg.id))}
                    >
                      <title>
                        {seg.name}: {money(seg.amount)} ({seg.pct}%)
                      </title>
                    </circle>
                  );
                })}
              </svg>

              <div className="lp-donut-center">
                <small>{selectedSegment ? selectedSegment.name : `Speso (${range})`}</small>
                <strong>{money(selectedSegment ? selectedSegment.amount : envelopeStats.totalSpent)}</strong>
                <span>
                  {selectedSegment
                    ? `${selectedSegment.pct}% del totale`
                    : `${rangedTxs.length} movimenti`}
                </span>
              </div>
            </div>

            <div className="lp-donut-kpis">
              <div className="lp-kpi-tile">
                <span>Ping catturati</span>
                <b>{pings.filter(p => p.status !== 'ignored').length}</b>
                <small>{pings.filter(p => p.status === 'duplicate').length} duplicati bloccati</small>
              </div>
              <div className="lp-kpi-tile">
                <span>Auto-categorizzati</span>
                <b className="lp-lime">{autoRate}%</b>
                <small>{rules.filter(r => r.enabled).length} regole attive</small>
              </div>
              <div className="lp-kpi-tile">
                <span>Da rivedere</span>
                <b className={pendingCount > 0 ? 'lp-amber' : ''}>{pendingCount}</b>
                <small>
                  {envelopeStats.uncategorized > 0
                    ? `${money(envelopeStats.uncategorized)} senza categoria`
                    : 'Tutto categorizzato'}
                </small>
              </div>
            </div>
          </div>
        </section>

        {/* Category Envelope Pills */}
        <section className="fin-panel lp-envelopes-card">
          <div className="fin-panel-heading">
            <h2>Buste categorie (GBP)</h2>
            <button
              className={`lp-ghost-btn ${editingBudgets ? 'active' : ''}`}
              onClick={() => {
                if (!editingBudgets) {
                  const next: Record<string, string> = {};
                  for (const tag of db.tags) {
                    next[tag.id] = db.categoryBudgets?.[tag.id] ? String(db.categoryBudgets[tag.id]) : '';
                  }
                  setBudgetDrafts(next);
                }
                setEditingBudgets(!editingBudgets);
              }}
            >
              <SlidersHorizontal size={12} />
              <span>{editingBudgets ? 'Fine' : 'Imposta buste'}</span>
            </button>
          </div>

          <div className="lp-envelope-grid">
            {envelopeStats.envelopes.map(env => {
              const isSelected = selectedTagId === env.tagId;
              const pct = env.budget > 0 ? Math.min(100, env.pctOfBudget) : Math.min(100, env.pctOfSpend);
              return (
                <div
                  key={env.tagId}
                  className={`lp-env-pill ${isSelected ? 'selected' : ''} ${env.overBudget ? 'over' : ''}`}
                  onClick={() => !editingBudgets && setSelectedTagId(prev => (prev === env.tagId ? null : env.tagId))}
                >
                  <div className="lp-env-top">
                    <span className="lp-env-name">
                      <i style={{ background: env.color }} />
                      {env.name}
                    </span>
                    <strong>{money(env.spent)}</strong>
                  </div>

                  {editingBudgets ? (
                    <div className="lp-env-edit" onClick={e => e.stopPropagation()}>
                      <label>Busta £</label>
                      <input
                        type="number"
                        min="0"
                        step="10"
                        placeholder="0"
                        value={budgetDrafts[env.tagId] ?? ''}
                        onChange={e => setBudgetDrafts(d => ({ ...d, [env.tagId]: e.target.value }))}
                        onBlur={() => onSetCategoryBudget(env.tagId, Math.max(0, Number(budgetDrafts[env.tagId]) || 0))}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            if (e.nativeEvent.isComposing) return;
                            onSetCategoryBudget(env.tagId, Math.max(0, Number(budgetDrafts[env.tagId]) || 0));
                          }
                        }}
                      />
                    </div>
                  ) : (
                    <>
                      <div className="lp-env-track">
                        <span
                          style={{
                            width: `${pct}%`,
                            background: env.overBudget ? '#ff8c7b' : env.color,
                          }}
                        />
                      </div>
                      <div className="lp-env-meta">
                        {env.budget > 0 ? (
                          <span className={env.overBudget ? 'lp-coral' : ''}>
                            {env.overBudget
                              ? `Oltre di ${money(Math.abs(env.remaining))}`
                              : `${money(env.remaining)} rimasti`}
                          </span>
                        ) : (
                          <span>{env.pctOfSpend}% delle spese</span>
                        )}
                        <small>{env.budget > 0 ? `/ ${money(env.budget)}` : `${env.count} mov.`}</small>
                      </div>
                    </>
                  )}
                </div>
              );
            })}

            {envelopeStats.uncategorized > 0 && (
              <div
                className={`lp-env-pill lp-env-uncat ${selectedTagId === '__uncat__' ? 'selected' : ''}`}
                onClick={() => setSelectedTagId(prev => (prev === '__uncat__' ? null : '__uncat__'))}
              >
                <div className="lp-env-top">
                  <span className="lp-env-name">
                    <i style={{ background: '#636874' }} />
                    Da categorizzare
                  </span>
                  <strong>{money(envelopeStats.uncategorized)}</strong>
                </div>
                <div className="lp-env-meta">
                  <span>{envelopeStats.uncategorizedCount} movimenti in attesa</span>
                  <small>Tocca per filtrare</small>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Workspace Sub-Navigation */}
      <div className="lp-tabs" role="tablist">
        <button role="tab" aria-selected={subTab === 'feed'} className={subTab === 'feed' ? 'active' : ''} onClick={() => setSubTab('feed')}>
          <Radio size={14} />
          <span>Live Ping Feed</span>
          {pendingCount > 0 && <em className="lp-tab-badge">{pendingCount}</em>}
        </button>
        <button role="tab" aria-selected={subTab === 'rules'} className={subTab === 'rules' ? 'active' : ''} onClick={() => setSubTab('rules')}>
          <Sparkles size={14} />
          <span>Motore Regole ({rules.length})</span>
        </button>
        <button role="tab" aria-selected={subTab === 'bridge'} className={subTab === 'bridge' ? 'active' : ''} onClick={() => setSubTab('bridge')}>
          <Smartphone size={14} />
          <span>Android & Bridge Mac</span>
        </button>
      </div>

      {/* TAB 1: LIVE PING FEED */}
      {subTab === 'feed' && (
        <section className="fin-panel lp-feed-panel">
          <div className="lp-feed-toolbar">
            <div className="lp-status-chips">
              {(
                [
                  ['all', `Tutti (${pings.length})`],
                  ['pending_review', `Da rivedere (${pendingCount})`],
                  ['auto_categorized', `Auto (${autoCount})`],
                  ['duplicate', `Duplicati (${pings.filter(p => p.status === 'duplicate').length})`],
                  ['ignored', `Ignorati (${pings.filter(p => p.status === 'ignored').length})`],
                ] as const
              ).map(([st, label]) => (
                <button
                  key={st}
                  className={statusFilter === st ? 'active' : ''}
                  onClick={() => setStatusFilter(st)}
                >
                  {label}
                </button>
              ))}
            </div>

            <button className="lp-ghost-btn" onClick={() => setCustomSimOpen(v => !v)}>
              <Zap size={13} />
              <span>Simula notifica</span>
            </button>
          </div>

          {/* Quick simulator bar */}
          <div className="lp-sim-strip">
            <span className="lp-sim-label">Test rapido:</span>
            {SAMPLE_PINGS.map(sample => (
              <button key={sample.label} className="lp-sim-chip" onClick={() => handleSimulate(sample.payload)}>
                + {sample.label}
              </button>
            ))}
          </div>

          {customSimOpen && (
            <div className="lp-custom-sim">
              <div className="lp-form-grid">
                <label>
                  <span>App bancaria</span>
                  <select value={simApp} onChange={e => setSimApp(e.target.value)}>
                    {KNOWN_BANK_APPS.map(app => (
                      <option key={app.packageName} value={app.packageName}>
                        {app.label} ({app.packageName})
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Titolo notifica</span>
                  <input value={simTitle} onChange={e => setSimTitle(e.target.value)} placeholder="Es. Pagamento carta" />
                </label>
                <label className="lp-span-2">
                  <span>Testo notifica (body)</span>
                  <input value={simBody} onChange={e => setSimBody(e.target.value)} placeholder="Es. You spent £14.20 at Sainsbury's" />
                </label>
              </div>
              <div className="lp-sim-actions">
                <button
                  className="primary lp-btn-sm"
                  onClick={() =>
                    handleSimulate({
                      source: 'manual_test',
                      packageName: simApp,
                      title: simTitle,
                      body: simBody,
                    })
                  }
                >
                  <Zap size={13} /> Invia a FORMA
                </button>
                {!nativeAndroid && (
                  <button
                    className="secondary lp-btn-sm"
                    onClick={async () => {
                      const res = await sendPingToMacServer({
                        source: 'manual_test',
                        packageName: simApp,
                        title: simTitle,
                        body: simBody,
                      });
                      if (res.ok) {
                        const synced = await onSyncNow();
                        onNotice(`Inviato via POST /api/ingest/ping · ${synced} ping acquisiti`);
                      } else {
                        onNotice(`Server Mac non attivo (${res.error}) — usa "Invia a FORMA" per il test locale`);
                      }
                    }}
                  >
                    <Server size={13} /> Testa via API /api/ingest/ping
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Ping rows */}
          <div className="lp-feed-list">
            {filteredPings.length === 0 ? (
              <div className="lp-empty">
                <Radio size={26} />
                <h3>Nessun bank ping in questa vista</h3>
                <p>
                  Usa uno dei pulsanti <b>Test rapido</b> qui sopra per provare subito il flusso, oppure attiva il listener Android / Bridge Mac nella scheda <b>Android & Bridge Mac</b>.
                </p>
              </div>
            ) : (
              filteredPings.map(ping => {
                const tag = ping.categoryId ? db.tags.find(t => t.id === ping.categoryId) : undefined;
                const expanded = expandedPingId === ping.id;
                const buildingRule = ruleDraftPingId === ping.id;
                const isIncome = ping.type === 'Income';

                return (
                  <article key={ping.id} className={`lp-ping-row status-${ping.status}`}>
                    <div className="lp-ping-main">
                      <div className="lp-ping-icon">
                        <MerchantMark
                          transaction={
                            (ping.transactionId && db.transactions.find(t => t.id === ping.transactionId)) || {
                              id: ping.id,
                              type: ping.type || 'Expense',
                              description: ping.merchant || ping.title || 'Bank',
                              amount: ping.parsedAmount || 0,
                              date: ping.timestamp.slice(0, 10),
                              recurring: false,
                              account: ping.account || 'Barclays',
                              tags: ping.categoryId ? [ping.categoryId] : [],
                            }
                          }
                        />
                      </div>

                      <div className="lp-ping-info">
                        <div className="lp-ping-title-line">
                          <strong>{ping.merchant || ping.title || 'Notifica bancaria'}</strong>
                          <span className={`lp-status-pill st-${ping.status}`}>
                            {ping.status === 'auto_categorized' && <CheckCircle2 size={11} />}
                            {ping.status === 'pending_review' && <AlertCircle size={11} />}
                            {ping.status === 'auto_categorized'
                              ? 'Auto'
                              : ping.status === 'pending_review'
                              ? 'Da rivedere'
                              : ping.status === 'duplicate'
                              ? 'Duplicato'
                              : 'Ignorato'}
                          </span>
                          {ping.parseMethod === 'gemini' && (
                            <span className="lp-ai-pill">
                              <Sparkles size={10} /> Gemini
                            </span>
                          )}
                          {ping.originalCurrency && ping.originalCurrency !== 'GBP' && (
                            <span className="lp-fx-pill">
                              {ping.originalCurrency} {ping.originalAmount}
                            </span>
                          )}
                        </div>

                        <div className="lp-ping-meta">
                          <span>{ping.account || 'Conto'}</span>
                          <span>·</span>
                          <span>
                            {new Date(ping.timestamp).toLocaleString('it-IT', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                          <span>·</span>
                          <span className="lp-source-tag">read by FORMA</span>
                        </div>
                      </div>

                      <div className="lp-ping-amount">
                        {ping.parsedAmount !== undefined ? (
                          <strong className={isIncome ? 'lp-green' : ''}>
                            {isIncome ? '+' : '−'}
                            {money(ping.parsedAmount)}
                          </strong>
                        ) : (
                          <span className="lp-muted">—</span>
                        )}
                      </div>
                    </div>

                    {/* Controls bar */}
                    <div className="lp-ping-controls">
                      {ping.status !== 'duplicate' && ping.status !== 'ignored' && (
                        <select
                          aria-label={`Categoria per ${ping.merchant || ping.title}`}
                          className="lp-cat-select"
                          style={tag ? { borderColor: tag.color, color: tag.color } : undefined}
                          value={ping.categoryId || ''}
                          onChange={e => onAssignCategory(ping.id, e.target.value, ping.account)}
                        >
                          <option value="">Scegli categoria…</option>
                          {db.tags.map(t => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      )}

                      {ping.status !== 'duplicate' && ping.status !== 'ignored' && (
                        <button
                          className={`lp-rule-trigger ${buildingRule ? 'active' : ''}`}
                          onClick={() => (buildingRule ? setRuleDraftPingId(null) : openRuleBuilder(ping))}
                        >
                          <Sparkles size={12} />
                          <span>Crea regola</span>
                        </button>
                      )}

                      <button
                        className="lp-icon-btn"
                        title="Mostra notifica originale"
                        onClick={() => setExpandedPingId(expanded ? null : ping.id)}
                      >
                        {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                      </button>

                      {ping.status !== 'ignored' && ping.status !== 'duplicate' && (
                        <button
                          className="lp-icon-btn"
                          title="Ignora ping e rimuovi transazione"
                          onClick={() => {
                            onIgnorePing(ping.id);
                            onNotice('Ping ignorato e transazione collegata rimossa');
                          }}
                        >
                          <EyeOff size={14} />
                        </button>
                      )}

                      <button
                        className="lp-icon-btn danger"
                        title="Elimina ping dallo storico"
                        onClick={() => onDeletePing(ping.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>

                    {/* Inline Quick Rule Builder */}
                    {buildingRule && (
                      <div className="lp-quick-rule">
                        <div className="lp-quick-rule-row">
                          <select
                            value={ruleDraftMatchType}
                            onChange={e => setRuleDraftMatchType(e.target.value as RuleMatchType)}
                          >
                            <option value="contains">Contiene</option>
                            <option value="exact_merchant">Esercente esatto</option>
                            <option value="regex">Regex</option>
                          </select>
                          <input
                            value={ruleDraftPattern}
                            onChange={e => setRuleDraftPattern(e.target.value)}
                            placeholder="Parola chiave o esercente"
                          />
                          <select
                            value={ruleDraftCategory}
                            onChange={e => setRuleDraftCategory(e.target.value)}
                          >
                            {db.tags.map(t => (
                              <option key={t.id} value={t.id}>
                                {t.name}
                              </option>
                            ))}
                          </select>
                          <button className="primary lp-btn-sm" onClick={() => submitQuickRule(ping)}>
                            <Check size={13} /> Salva regola
                          </button>
                        </div>
                        <label className="lp-checkbox-line">
                          <input
                            type="checkbox"
                            checked={ruleDraftRetro}
                            onChange={e => setRuleDraftRetro(e.target.checked)}
                          />
                          <span>Applica subito anche agli altri ping in attesa che corrispondono</span>
                        </label>
                      </div>
                    )}

                    {/* Raw Notification Payload */}
                    {expanded && (
                      <div className="lp-raw-box">
                        <div>
                          <small>App / Package</small>
                          <code>{ping.packageName}</code>
                        </div>
                        <div>
                          <small>Titolo</small>
                          <span>{ping.title || '—'}</span>
                        </div>
                        <div>
                          <small>Testo grezzo</small>
                          <span>{ping.body || '—'}</span>
                        </div>
                        <div>
                          <small>Hash deduplica · Origine</small>
                          <code>
                            {ping.hash} · {ping.source}
                          </code>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>
        </section>
      )}

      {/* TAB 2: RULES ENGINE */}
      {subTab === 'rules' && (
        <div className="lp-rules-grid">
          <section className="fin-panel">
            <div className="fin-panel-heading">
              <h2>Nuova regola automatica</h2>
            </div>
            <div className="lp-form-grid">
              <label className="lp-span-2">
                <span>Pattern (esercente, parola chiave o regex)</span>
                <input
                  value={newRulePattern}
                  onChange={e => setNewRulePattern(e.target.value)}
                  placeholder="Es. Pret A Manger, TESCO, TFL|UBER"
                />
              </label>
              <label>
                <span>Tipo match</span>
                <select
                  value={newRuleMatchType}
                  onChange={e => setNewRuleMatchType(e.target.value as RuleMatchType)}
                >
                  <option value="contains">Contiene (case-insensitive)</option>
                  <option value="exact_merchant">Esercente esatto</option>
                  <option value="regex">Espressione regolare (Regex)</option>
                </select>
              </label>
              <label>
                <span>Categoria FORMA</span>
                <select value={newRuleCategory} onChange={e => setNewRuleCategory(e.target.value)}>
                  {db.tags.map(t => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Conto (opzionale)</span>
                <input
                  value={newRuleAccount}
                  onChange={e => setNewRuleAccount(e.target.value)}
                  placeholder="Es. Barclays, Capital One"
                />
              </label>
              <label>
                <span>Priorità (più alto = prima)</span>
                <input
                  type="number"
                  value={newRulePriority}
                  onChange={e => setNewRulePriority(e.target.value)}
                />
              </label>
            </div>
            <div style={{ marginTop: 12 }}>
              <button className="primary lp-btn-sm" onClick={handleSaveManualRule} disabled={!newRulePattern.trim()}>
                <Plus size={14} /> Aggiungi regola
              </button>
            </div>

            {/* Live Rule Tester */}
            <div className="lp-tester-box">
              <div className="lp-tester-head">
                <Filter size={13} />
                <strong>Tester parser + regole in tempo reale</strong>
              </div>
              <input
                value={testerText}
                onChange={e => setTesterText(e.target.value)}
                placeholder="Incolla il testo di una notifica bancaria…"
              />
              <div className="lp-tester-result">
                {testerPreview.parsed.ignored ? (
                  <span className="lp-muted">Notifica ignorata (OTP o nessun importo)</span>
                ) : (
                  <>
                    <span>
                      Importo: <b>{money(testerPreview.parsed.amount || 0)}</b> ({testerPreview.parsed.originalCurrency})
                    </span>
                    <span>
                      Esercente: <b>{testerPreview.parsed.merchant}</b>
                    </span>
                    <span>
                      Regola:{' '}
                      {testerPreview.matched ? (
                        <b className="lp-lime">
                          {testerPreview.matched.name} → {testerPreview.matchedTag?.name}
                        </b>
                      ) : (
                        <b className="lp-amber">Nessun match (Da rivedere)</b>
                      )}
                    </span>
                  </>
                )}
              </div>
            </div>
          </section>

          <section className="fin-panel">
            <div className="fin-panel-heading">
              <h2>Regole attive ({rules.length})</h2>
            </div>
            {rules.length === 0 ? (
              <div className="lp-empty">
                <Sparkles size={24} />
                <h3>Nessuna regola configurata</h3>
                <p>Creane una dal modulo accanto oppure con un clic su "Crea regola" direttamente da un ping.</p>
              </div>
            ) : (
              <div className="lp-rule-list">
                {rules
                  .toSorted((a, b) => b.priority - a.priority)
                  .map(rule => {
                    const tag = db.tags.find(t => t.id === rule.categoryId);
                    return (
                      <div key={rule.id} className={`lp-rule-item ${rule.enabled ? '' : 'disabled'}`}>
                        <div className="lp-rule-body">
                          <div className="lp-rule-top">
                            <strong>{rule.pattern}</strong>
                            <span className="lp-match-badge">{rule.matchType}</span>
                            {tag && (
                              <span className="lp-cat-badge" style={{ color: tag.color, borderColor: tag.color }}>
                                {tag.name}
                              </span>
                            )}
                          </div>
                          <small>
                            Priorità {rule.priority}
                            {rule.account ? ` · Conto: ${rule.account}` : ''}
                            {` · ${rule.hits || 0} utilizzi`}
                          </small>
                        </div>
                        <div className="lp-rule-actions">
                          <button className="lp-ghost-btn" onClick={() => onToggleRule(rule.id)}>
                            {rule.enabled ? 'Attiva' : 'Disattiva'}
                          </button>
                          <button className="lp-icon-btn danger" onClick={() => onDeleteRule(rule.id)} title="Elimina regola">
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: ANDROID NATIVE & MAC BRIDGE */}
      {subTab === 'bridge' && (
        <div className="lp-bridge-grid">
          {/* Android Native Panel */}
          <section className="fin-panel">
            <div className="fin-panel-heading">
              <h2>
                <Smartphone size={14} style={{ display: 'inline', marginRight: 6 }} />
                Cattura Nativa Android (stile arc)
              </h2>
              <span className={`lp-status-pill ${nativeAccessEnabled ? 'st-auto_categorized' : 'st-pending_review'}`}>
                {nativeAndroid
                  ? nativeAccessEnabled
                    ? 'Permesso attivo'
                    : 'Permesso da attivare'
                  : 'Pronto in APK Android'}
              </span>
            </div>

            <p className="lp-help-text">
              Il servizio nativo <code>FormaNotificationListener</code> dentro <code>mobile/android</code> legge le notifiche delle tue app bancarie senza Tasker né credenziali bancarie, anche a schermo spento.
            </p>

            {nativeAndroid && (
              <div className="lp-native-cta">
                <button
                  className="primary lp-btn-sm"
                  onClick={async () => {
                    await getNativePlugin()?.openNotificationAccessSettings();
                  }}
                >
                  <ShieldCheck size={14} /> Apri Accesso Notifiche Android
                </button>
                <button
                  className="secondary lp-btn-sm"
                  onClick={async () => {
                    const res = await getNativePlugin()?.isNotificationAccessEnabled();
                    setNativeAccessEnabled(Boolean(res?.enabled));
                    onNotice(res?.enabled ? 'Accesso notifiche Android attivo ✓' : 'Attiva "Forma" nelle impostazioni notifiche');
                  }}
                >
                  <RefreshCw size={13} /> Verifica permesso
                </button>
              </div>
            )}

            <h3 className="lp-subhead">App bancarie monitorate</h3>
            <div className="lp-pkg-grid">
              {KNOWN_BANK_APPS.map(app => {
                const enabled = allowedPackages.includes(app.packageName);
                return (
                  <button
                    key={app.packageName}
                    className={`lp-pkg-chip ${enabled ? 'active' : ''}`}
                    onClick={() => togglePackage(app.packageName)}
                  >
                    <span>{app.label}</span>
                    {enabled && <Check size={12} />}
                  </button>
                );
              })}
            </div>

            <div className="lp-custom-pkg-row">
              <input
                value={customPkgInput}
                onChange={e => setCustomPkgInput(e.target.value)}
                placeholder="Altro package Android (es. com.hsbc.uk)"
              />
              <button className="secondary lp-btn-sm" onClick={addCustomPackage}>
                <Plus size={13} /> Aggiungi
              </button>
            </div>

            <h3 className="lp-subhead">Account Cloud FORMA (Consigliato · Email + Password)</h3>
            <div className="lp-endpoint-box" style={{ marginBottom: 14, borderColor: cloudUser ? '#ddff3e44' : '#ffffff18' }}>
              <div className="between">
                <small>{cloudUser ? `Connesso come ${cloudUser.email}` : 'Sync ovunque in 4G/Wi-Fi, anche a Mac spento'}</small>
                <span className={`lp-status-pill ${cloudUser ? 'st-auto_categorized' : 'st-pending_review'}`}>
                  {cloudUser ? `Cloud ✓ rev ${workspaceSync.revision}` : 'Non connesso'}
                </span>
              </div>
              <div className="lp-sim-actions" style={{ marginTop: 8 }}>
                <button className="primary lp-btn-sm" onClick={onOpenAccount}>
                  <ShieldCheck size={13} />
                  <span>{cloudUser ? 'Gestisci Account Cloud' : 'Accedi / Crea Account Email'}</span>
                </button>
                {cloudUser && (
                  <button
                    className="secondary lp-btn-sm"
                    disabled={workspaceSync.state === 'syncing'}
                    onClick={() => void onSyncWorkspace()}
                  >
                    <RefreshCw size={13} className={workspaceSync.state === 'syncing' ? 'lp-spin' : ''} />
                    <span>Sincronizza ora</span>
                  </button>
                )}
              </div>
            </div>

            <h3 className="lp-subhead">Alternativa locale: Sync Mac ↔ Android (LAN / Tailscale)</h3>
            <p className="lp-help-text">
              Sincronizza in modo bidirezionale <b>transazioni, debiti, risparmi, buste, categorie, regole e bank ping</b> con merge automatico (senza sovrascrivere le modifiche fatte sull&apos;altro dispositivo).
            </p>
            <div className="lp-endpoint-box" style={{ marginBottom: 12 }}>
              <div className="between">
                <small>Stato Sync Bidirezionale</small>
                <span
                  className={`lp-status-pill ${
                    workspaceSync.state === 'synced'
                      ? 'st-auto_categorized'
                      : workspaceSync.state === 'offline' || workspaceSync.state === 'error'
                      ? 'st-pending_review'
                      : 'st-duplicate'
                  }`}
                >
                  {workspaceSync.state === 'synced'
                    ? `Sincronizzato · rev ${workspaceSync.revision}`
                    : workspaceSync.state === 'syncing'
                    ? 'Sincronizzazione…'
                    : workspaceSync.state === 'offline'
                    ? 'Offline'
                    : workspaceSync.state === 'unconfigured'
                    ? 'Inserisci URL + Token'
                    : 'Pronto'}
                </span>
              </div>
              <div className="lp-tester-result" style={{ marginTop: 6 }}>
                <span>Transazioni: <b>{db.transactions.length}</b></span>
                <span>Debiti: <b>{db.debts.length}</b></span>
                <span>Risparmi: <b>{(db.savingsEntries || []).length}</b></span>
                <span>Regole: <b>{(db.categorizationRules || []).length}</b></span>
                {workspaceSync.at && (
                  <span>
                    Ultimo sync:{' '}
                    <b>
                      {new Date(workspaceSync.at).toLocaleTimeString('it-IT', {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </b>
                  </span>
                )}
              </div>
            </div>
            <div className="lp-form-grid">
              <label className="lp-span-2">
                <span>URL Server FORMA sul Mac</span>
                <input
                  value={settings.macServerUrl || ''}
                  onChange={e => saveAndroidSyncSettings({ macServerUrl: e.target.value })}
                  placeholder="http://192.168.1.148:5199 oppure http://100.x.y.z:5199"
                />
              </label>
              <label className="lp-span-2">
                <span>Bearer Token del Mac</span>
                <input
                  type="password"
                  value={settings.bearerToken || ''}
                  onChange={e => saveAndroidSyncSettings({ bearerToken: e.target.value })}
                  placeholder="forma_..."
                />
              </label>
            </div>
            <label className="lp-checkbox-line" style={{ marginTop: 10 }}>
              <input
                type="checkbox"
                checked={settings.autoSyncWorkspace !== false}
                onChange={e => saveAndroidSyncSettings({ autoSyncWorkspace: e.target.checked })}
              />
              <span>Sync automatico bidirezionale del workspace (Mac ↔ Android)</span>
            </label>
            <label className="lp-checkbox-line" style={{ marginTop: 6 }}>
              <input
                type="checkbox"
                checked={Boolean(settings.autoSyncToMac)}
                onChange={e => saveAndroidSyncSettings({ autoSyncToMac: e.target.checked })}
              />
              <span>Inoltra al Mac in background ogni notifica bancaria catturata</span>
            </label>
            <div className="lp-sim-actions" style={{ marginTop: 10 }}>
              <button
                className="primary lp-btn-sm"
                disabled={workspaceSync.state === 'syncing'}
                onClick={() => void onSyncWorkspace()}
              >
                <RefreshCw size={13} className={workspaceSync.state === 'syncing' ? 'lp-spin' : ''} />
                <span>Sincronizza ora Mac ↔ Android</span>
              </button>
              <button
                className="secondary lp-btn-sm"
                onClick={async () => {
                  const res = await testMacConnection(settings.macServerUrl || '', settings.bearerToken || '');
                  setConnStatus(res);
                  onNotice(res.message);
                }}
              >
                Testa connessione al Mac
              </button>
              {connStatus && (
                <span className={connStatus.ok ? 'lp-lime' : 'lp-coral'} style={{ fontSize: 12 }}>
                  {connStatus.message}
                </span>
              )}
            </div>
          </section>

          {/* Mac Server Bridge Panel */}
          <section className="fin-panel">
            <div className="fin-panel-heading">
              <h2>
                <Server size={14} style={{ display: 'inline', marginRight: 6 }} />
                Endpoint Ingest sul Mac (Tasker / Automate / Sync)
              </h2>
              {macConfig && (
                <span className="lp-status-pill st-auto_categorized">
                  {macConfig.geminiAvailable ? 'Regex + Gemini attivo' : 'Regex attivo'}
                </span>
              )}
            </div>

            {macConfig ? (
              <>
                <div className="lp-endpoint-box">
                  <small>Endpoint HTTP POST (Bank Ping + Sync Bidirezionale Workspace)</small>
                  {macConfig.urls.map(url => (
                    <div key={url} className="lp-copy-row">
                      <code>{url}</code>
                      <button className="lp-icon-btn" onClick={() => copyText(url, 'URL Server Mac')}>
                        <Copy size={13} />
                      </button>
                    </div>
                  ))}
                  <small style={{ marginTop: 6 }}>
                    Stesso URL + Bearer Token per <code>/api/ingest/ping</code> e <code>/api/sync/workspace</code>.
                  </small>
                </div>

                <div className="lp-endpoint-box">
                  <small>Authorization Bearer Token</small>
                  <div className="lp-copy-row">
                    <code>{macConfig.token}</code>
                    <button className="lp-icon-btn" onClick={() => copyText(macConfig.token, 'Token')}>
                      <Copy size={13} />
                    </button>
                    <button
                      className="lp-icon-btn"
                      title="Rigenera token"
                      onClick={async () => {
                        const next = await rotateMacIngestToken();
                        if (next) {
                          setMacConfig(c => (c ? { ...c, token: next } : c));
                          onNotice('Nuovo Bearer Token generato');
                        }
                      }}
                    >
                      <RefreshCw size={13} />
                    </button>
                  </div>
                </div>

                <div className="lp-endpoint-box">
                  <div className="between">
                    <small>Test immediato da terminale (curl)</small>
                    <button className="lp-ghost-btn" onClick={() => copyText(curlExample, 'Comando curl')}>
                      <Copy size={12} /> Copia curl
                    </button>
                  </div>
                  <pre className="lp-code-block">{curlExample}</pre>
                </div>

                <div className="lp-endpoint-box">
                  <small>Payload Tasker / Automate / iOS Comandi Rapidi</small>
                  <pre className="lp-code-block">{`POST ${primaryLanUrl}/api/ingest/ping
Authorization: Bearer ${macConfig.token}
Content-Type: application/json

{
  "source": "android_bridge",
  "packageName": "%evtprm1",
  "title": "%evtprm2",
  "body": "%evtprm3"
}`}</pre>
                </div>
              </>
            ) : (
              <div className="lp-empty">
                <Server size={24} />
                <h3>Server locale Mac non connesso</h3>
                <p>
                  Avvia FORMA dal Mac con <code>npm run build && npm run serve</code> (porta <code>5199</code>) per ottenere il Bearer Token e ricevere ping da Android, Tasker o Automate.
                </p>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
