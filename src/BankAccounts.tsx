import React, { useState, useMemo } from 'react';
import {
  CreditCard,
  Banknote,
  RotateCcw,
  Plus,
  Pencil,
  Trash2,
  Search,
  Settings2,
  ArrowDownLeft,
  ArrowUpRight,
  Scale,
  X,
  Check,
} from 'lucide-react';
import { bankProviders } from './bankImport';
import { isAndroidNative } from './nativePingBridge';
import type { Database, Transaction, BankStatement, FormaAction } from './types';
import {
  getAllAccountsWithBalances,
  getAccountTransactions,
  getCreditCardNames,
  DEFAULT_START_DATE,
  type AccountTransactionEntry,
} from './accountUtils';

const money = (n: number) =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(n);

const cardMetadata: Record<string, { network: string; last4: string; gradient: string; badgeBg: string; letter: string; tint: string }> = {
  barclays: {
    network: 'VISA DEBIT',
    last4: '•••• 4821',
    gradient: 'linear-gradient(135deg, #002b49 0%, #005a87 60%, #001e33 100%)',
    badgeBg: '#1c75bc',
    letter: 'B',
    tint: 'radial-gradient(circle at 86% 18%, rgba(56, 226, 255, 0.24), transparent 56%)',
  },
  'capital-one': {
    network: 'MASTERCARD',
    last4: '•••• 9104',
    gradient: 'linear-gradient(135deg, #1c1d22 0%, #321319 50%, #871024 100%)',
    badgeBg: '#c43c4b',
    letter: 'C',
    tint: 'radial-gradient(circle at 86% 18%, rgba(255, 107, 122, 0.22), transparent 56%)',
  },
  zable: {
    network: 'VISA CREDIT',
    last4: '•••• 3319',
    gradient: 'linear-gradient(135deg, #180d2b 0%, #3b1366 55%, #601fa8 100%)',
    badgeBg: '#6c4bd9',
    letter: 'Z',
    tint: 'radial-gradient(circle at 86% 18%, rgba(158, 123, 255, 0.26), transparent 56%)',
  },
  uphold: {
    network: 'CRYPTO / GBP',
    last4: '•••• 7720',
    gradient: 'linear-gradient(135deg, #052e24 0%, #0b5c49 60%, #03211a 100%)',
    badgeBg: '#2f8f79',
    letter: 'U',
    tint: 'radial-gradient(circle at 86% 18%, rgba(63, 232, 184, 0.24), transparent 56%)',
  },
  cash: {
    network: 'LIVE BALANCE',
    last4: 'CONTANTI FISICI',
    gradient: 'linear-gradient(135deg, #18191f 0%, #282a36 60%, #15161b 100%)',
    badgeBg: '#475569',
    letter: '£',
    tint: 'radial-gradient(circle at 86% 18%, rgba(204, 255, 51, 0.16), transparent 56%)',
  },
};

type Props = {
  db: Database;
  month?: number;
  year?: number;
  period?: string;
  onUndo: () => void;
  onAction: (a: FormaAction[]) => unknown;
  onEdit: (t: Transaction) => void;
  onAdd: (account?: string, type?: Transaction['type']) => void;
  onRepayCard?: (cardName: string, suggestedAmount?: number) => void;
  onUpdateStatement: (statement: BankStatement) => void;
};

export default function BankAccounts({
  db,
  onUndo,
  onAction,
  onEdit,
  onAdd,
  onRepayCard,
  onUpdateStatement,
}: Props) {
  // Precompute live balances, transactions and metrics for all cards
  const accountsInfo = useMemo(() => {
    return getAllAccountsWithBalances(db);
  }, [db]);

  const [selectedId, setSelectedId] = useState<string>('barclays');
  const [query, setQuery] = useState<string>('');
  const [scope, setScope] = useState<'All' | 'Expense' | 'Income'>('All');

  // Modal to edit manual base balance / credit limits
  const [editModalCard, setEditModalCard] = useState<{
    account: string;
    isCredit: boolean;
    provider?: string;
    balance: string;
    creditLimit: string;
    balanceDate: string;
  } | null>(null);

  const activeCard = accountsInfo.find(c => c.id === selectedId) || accountsInfo[0];

  // Find statement for a card
  const getStatement = (cardName: string) => {
    return (db.bankStatements || []).find(
      s => s.account.toLowerCase() === cardName.toLowerCase()
    );
  };

  const activeStatement = getStatement(activeCard.name);
  const cardStartDate = activeStatement?.balanceDate || DEFAULT_START_DATE;
  const creditCardNames = useMemo(() => getCreditCardNames(db.bankStatements), [db.bankStatements]);

  // Active card transactions (calcolati dalla data di inizio saldo, inclusi rimborsi da altri conti)
  const activeEntries = useMemo<AccountTransactionEntry[]>(() => {
    return getAccountTransactions(
      activeCard,
      db.transactions,
      db.tags,
      db.debts,
      cardStartDate,
      creditCardNames
    );
  }, [activeCard, db.transactions, db.tags, db.debts, cardStartDate, creditCardNames]);

  const filteredEntries = useMemo(() => {
    return activeEntries.filter(entry => {
      const t = entry.transaction;
      if (scope === 'Income' && entry.role === 'expense') return false;
      if (scope === 'Expense' && entry.role !== 'expense') return false;
      if (query.trim()) {
        const q = query.toLowerCase();
        return (
          t.description.toLowerCase().includes(q) ||
          t.account.toLowerCase().includes(q) ||
          entry.effectiveAmount.toString().includes(q) ||
          t.date.includes(q)
        );
      }
      return true;
    });
  }, [activeEntries, scope, query]);

  const creditCount = useMemo(
    () => activeEntries.filter(e => e.role === 'income' || e.role === 'repayment').length,
    [activeEntries]
  );
  const expenseCount = useMemo(
    () => activeEntries.filter(e => e.role === 'expense').length,
    [activeEntries]
  );

  function getDisplayTitle(entry: AccountTransactionEntry): string {
    const t = entry.transaction;
    if (t.description.trim()) return t.description.trim();
    if (entry.role === 'repayment') return `Rimborso ${activeCard.name}`;
    const primaryTag = db.tags.find(tag => t.tags.includes(tag.id));
    const sub = primaryTag?.subcategories?.find(s => s.id === t.subcategoryId);
    if (primaryTag && sub) return `${primaryTag.name} · ${sub.name}`;
    if (primaryTag) return primaryTag.name;
    return `Movimento su ${activeCard.name}`;
  }

  function openEditModal(card: { name: string; isCredit: boolean; provider?: string }) {
    const stmt = getStatement(card.name);
    setEditModalCard({
      account: card.name,
      isCredit: card.isCredit,
      provider: card.provider,
      balance: stmt?.balance !== undefined ? String(stmt.balance) : '',
      creditLimit: stmt?.creditLimit !== undefined ? String(stmt.creditLimit) : '',
      balanceDate: stmt?.balanceDate || new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date()),
    });
  }

  function handleSaveStatement(e: React.FormEvent) {
    e.preventDefault();
    if (!editModalCard) return;

    const bal = editModalCard.balance.trim() ? Number(editModalCard.balance) : undefined;
    const limit = editModalCard.creditLimit.trim() ? Number(editModalCard.creditLimit) : undefined;

    const statement: BankStatement = {
      account: editModalCard.account,
      provider: (editModalCard.provider as any) || undefined,
      balance: bal,
      balanceDate: editModalCard.balanceDate || new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date()),
      creditLimit: limit,
      importedAt: new Date().toISOString(),
    };

    onUpdateStatement(statement);
    setEditModalCard(null);
  }

  const totalCreditLimit = useMemo(
    () => accountsInfo.filter(c => c.isCredit).reduce((s, c) => s + (c.creditLimit || 0), 0),
    [accountsInfo]
  );
  const totalCreditUsed = useMemo(
    () => accountsInfo.filter(c => c.isCredit).reduce((s, c) => s + Math.max(0, c.usedCredit ?? c.rawBalance), 0),
    [accountsInfo]
  );
  const overallUtilPct = totalCreditLimit > 0 ? Math.min(100, Math.round((totalCreditUsed / totalCreditLimit) * 100)) : 0;
  const totalCreditAvail = Math.max(0, totalCreditLimit - totalCreditUsed);

  const debtTotal = useMemo(() => db.debts.reduce((s, d) => s + d.total, 0), [db.debts]);
  const debtRemaining = useMemo(() => db.debts.reduce((s, d) => s + d.remaining, 0), [db.debts]);
  const debtPaidPct = debtTotal > 0 ? Math.max(0, Math.min(100, Math.round(((debtTotal - debtRemaining) / debtTotal) * 100))) : 0;
  const litLeds = Math.round((debtPaidPct / 100) * 10);

  const isAndroidApp =
    isAndroidNative() ||
    (typeof location !== 'undefined' &&
      location.hostname === 'localhost' &&
      new URLSearchParams(location.search).has('mobileGlassPreview'));

  return (
    <div className={`bank-page ${isAndroidApp ? 'lg-wallet-section' : ''}`}>
      {/* Top Header */}
      <section className="card bank-intro">
        <div className="between">
          <h2>
            <CreditCard /> {isAndroidApp ? 'Wallets · Le tue carte GBP' : 'Carte e conti'}
          </h2>
          <button
            className="secondary"
            disabled={!db.aiUndo?.length}
            onClick={onUndo}
            title="Annulla l'ultima modifica ai dati"
          >
            <RotateCcw size={15} /> Annulla ultima modifica
          </button>
        </div>
        <p>
          {isAndroidApp
            ? 'Tocca o seleziona una carta dal deck Liquid Glass per aprire movimenti, rimborsi e fido.'
            : 'Visualizza e gestisci le tue carte di credito, debito e la disponibilità contanti. Seleziona una carta per visualizzarne lo storico dei movimenti, aggiungere spese o aggiornare il saldo.'}
        </p>

        {isAndroidApp ? (
          <>
            {/* Animated Liquid Glass Stacked Wallet Deck (Android App) */}
            <div
              className="lg-wallet-deck"
              style={{ ['--deck-height' as any]: `${Math.max(210, (accountsInfo.length - 1) * 68 + 132)}px` }}
            >
              {accountsInfo.map((c, idx) => {
                const isSelected = selectedId === c.id;
                const isCash = c.id === 'cash';
                const meta = cardMetadata[c.id] || {
                  network: c.isCredit ? 'CREDIT' : 'DEBIT',
                  last4: '•••• ' + (c.id.slice(-4) || '0000'),
                  gradient: 'linear-gradient(135deg, #1e2430 0%, #13171f 100%)',
                  badgeBg: '#334155',
                  letter: c.name.slice(0, 1).toUpperCase(),
                  tint: 'radial-gradient(circle at 86% 18%, rgba(56, 226, 255, 0.18), transparent 56%)',
                };

                const mainValue = money(c.displayBalance);
                const label = isCash
                  ? 'Disponibilità reale'
                  : c.isCredit
                  ? 'Credito disponibile'
                  : 'Saldo disponibile';

                return (
                  <div
                    key={c.id}
                    data-idx={idx}
                    className={`lg-wallet-card ${isSelected ? 'is-active' : ''}`}
                    style={{
                      ['--card-idx' as any]: idx,
                      ['--card-tint' as any]: meta.tint,
                    }}
                    onClick={() => setSelectedId(c.id)}
                  >
                    <div className="lg-w-top">
                      <div className="lg-w-bank">
                        <span className="lg-w-ico" style={{ background: meta.badgeBg }}>
                          {meta.letter}
                        </span>
                        <span>{c.name}</span>
                      </div>
                      <div className="lg-w-right">
                        {!isCash && <div className="lg-w-chip" />}
                        <button
                          type="button"
                          className="lg-w-edit"
                          title={`Modifica valori di ${c.name}`}
                          onClick={e => {
                            e.stopPropagation();
                            openEditModal(c);
                          }}
                        >
                          <Pencil size={11} />
                        </button>
                      </div>
                    </div>

                    <div className="lg-w-mid">
                      <span className="lg-w-sub">{label}</span>
                      <strong className="lg-w-bal">{mainValue}</strong>
                    </div>

                    <div className="lg-w-bot">
                      <span>{meta.last4}</span>
                      <span className="lg-w-type-pill">
                        {isSelected ? 'ATTIVA' : isCash ? 'CONTANTI' : c.isCredit ? 'CREDIT' : 'DEBIT'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* GBP Credit Utilization & 10-LED Debt Payoff Meter (Android App) */}
            <div className="lg-meters-grid">
              <div className="lg-meter-card">
                <div className="lg-meter-head">
                  <span>GBP Credit Utilization</span>
                  <strong className="cyan">{overallUtilPct}% used</strong>
                </div>
                <div className="lg-util-track">
                  <div className="lg-util-fill" style={{ width: `${overallUtilPct}%` }} />
                </div>
                <div className="lg-meter-sub">
                  <span>Usato: {money(totalCreditUsed)}</span>
                  <span>Disponibile: {money(totalCreditAvail)}</span>
                </div>
              </div>

              <div className="lg-meter-card lime-rim">
                <div className="lg-meter-head">
                  <span style={{ color: '#fff' }}>Debt Payoff Meter</span>
                  <strong className="lime">{debtPaidPct}% estinto</strong>
                </div>
                <div className="lg-led-meter" aria-label={`Debito estinto al ${debtPaidPct}%`}>
                  {Array.from({ length: 10 }, (_, i) => {
                    let cls = 'lg-led-seg';
                    if (i < litLeds) {
                      cls += i < 2 ? ' on-cyan' : i < 5 ? ' on-teal' : ' on-lime';
                    }
                    return <span key={i} className={cls} />;
                  })}
                </div>
                <div className="lg-meter-sub">
                  <span>Residuo: {money(debtRemaining)}</span>
                  <span>{db.debts.length} debiti collegati</span>
                </div>
              </div>
            </div>
          </>
        ) : (
          /* Original Mac Website Virtual Luxury Cards Deck */
          <div className="luxury-cards-deck">
            {accountsInfo.map(c => {
              const isSelected = selectedId === c.id;
              const isCash = c.id === 'cash';
              const meta = cardMetadata[c.id] || {
                network: c.isCredit ? 'CREDIT' : 'DEBIT',
                last4: '•••• ' + (c.id.slice(-4) || '0000'),
                gradient: 'linear-gradient(135deg, #1e2430 0%, #13171f 100%)',
                badgeBg: '#334155',
                letter: c.name.slice(0, 1).toUpperCase(),
                tint: '',
              };

              const mainValue = money(c.displayBalance);
              const label = isCash
                ? 'Disponibilità reale'
                : c.isCredit
                ? 'Credito disponibile'
                : 'Saldo disponibile';

              const limit = c.creditLimit;
              const usedDebt = c.usedCredit ?? c.rawBalance;
              const utilizationPct = c.utilizationPct ?? 0;

              return (
                <div
                  key={c.id}
                  className={`virtual-bank-card ${isSelected ? 'is-active' : ''}`}
                  style={{ background: meta.gradient }}
                  onClick={() => setSelectedId(c.id)}
                >
                  {isSelected && <span className="card-active-pill">ATTIVA</span>}

                  <div className="card-top-row">
                    <div className="card-chip-wrap">
                      {isCash ? (
                        <span className="card-cash-icon">💵</span>
                      ) : (
                        <>
                          <div className="card-emv-chip" />
                          <span className="card-contactless">)))</span>
                        </>
                      )}
                    </div>

                    <div className="card-top-actions">
                      <span className={`card-badge-pill ${c.isCredit ? 'credit' : isCash ? 'cash' : 'debit'}`}>
                        {isCash ? 'FISICO' : c.isCredit ? 'CREDIT' : 'DEBIT'}
                      </span>
                      <button
                        type="button"
                        className="card-quick-edit-btn"
                        title={`Modifica valori di ${c.name}`}
                        onClick={e => {
                          e.stopPropagation();
                          openEditModal(c);
                        }}
                      >
                        <Pencil size={11} />
                      </button>
                    </div>
                  </div>

                  <div className="card-center-row">
                    <span className="card-account-title">
                      {c.name} · {label}
                    </span>
                    <strong className="card-balance-val">{mainValue}</strong>

                    {c.isCredit && (
                      <div className="card-limit-wrap">
                        <div className="card-limit-track">
                          <div
                            className="card-limit-bar"
                            style={{
                              width: `${utilizationPct}%`,
                              background:
                                utilizationPct > 80
                                  ? 'linear-gradient(90deg, #f59e0b, #ef4444)'
                                  : 'linear-gradient(90deg, #34d399, #ddff3e)',
                            }}
                          />
                        </div>
                        <div className="card-limit-caption">
                          <span>Fido: {limit !== undefined ? money(limit) : '—'}</span>
                          <span className="card-available-val" style={{ color: '#ff9800' }}>
                            Usato: {money(usedDebt)}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="card-bottom-row">
                    <span className="card-digits">{meta.last4}</span>
                    <span className="card-network-label">{meta.network}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Selected Card Transaction History Section (Like Income / Expense) */}
      <section className="card active-card-cockpit" style={{ marginTop: '20px' }}>
        <div className="active-card-cockpit-header">
          <div className="active-card-info">
            <div className={`active-card-avatar ${activeCard.isCredit ? 'credit' : activeCard.id === 'cash' ? 'cash' : 'debit'}`}>
              {activeCard.id === 'cash' ? '💵' : activeCard.name.slice(0, 2).toUpperCase()}
            </div>
            <div>
              <div className="active-card-title-line">
                <h2>{activeCard.name} · Movimenti e Fido</h2>
                <span className="active-card-count-badge">
                  {filteredEntries.length} transazioni
                </span>
                <span className="active-card-count-badge" style={{ background: '#d9ff0018', color: '#d9ff00', border: '1px solid #d9ff0044' }}>
                  Dal {cardStartDate.split('-').reverse().join('/')}
                </span>
              </div>
              <p className="active-card-subtitle">
                {activeCard.isCredit
                  ? 'Spese effettuate con carta di credito e rimborsi pagati da altri conti.'
                  : activeCard.id === 'cash'
                  ? 'Entrate e spese gestite fisicamente in contanti.'
                  : 'Transazioni registrate o addebitate su questo conto.'}
              </p>
            </div>
          </div>

          <div className="active-card-actions">
            {activeCard.isCredit && onRepayCard && (
              <button
                className="secondary"
                style={{
                  borderColor: 'rgba(52, 211, 153, 0.4)',
                  color: '#34d399',
                  background: 'rgba(16, 185, 129, 0.1)',
                }}
                onClick={() => onRepayCard(activeCard.name, activeCard.usedCredit || 0)}
                title={`Registra un pagamento da Barclays/altro conto per ridurre il debito su ${activeCard.name}`}
              >
                <ArrowDownLeft size={14} /> Paga / Rimborsa carta
              </button>
            )}
            <button
              className="secondary"
              onClick={() => openEditModal(activeCard)}
            >
              <Settings2 size={14} /> Modifica fido & saldo
            </button>
            <button
              className="primary"
              onClick={() => onAdd(activeCard.name)}
            >
              <Plus size={15} /> Nuovo movimento
            </button>
          </div>
        </div>

        {/* 3 KPIs Summary row in FinTech Gradient Style */}
        <div className="active-card-kpis">
          <div className="card active-kpi-card active-kpi-income">
            <div className="active-kpi-label">
              <span>
                <ArrowDownLeft size={15} strokeWidth={2} />{' '}
                {activeCard.isCredit ? 'Rimborsi / Accrediti' : 'Entrate / Accrediti'}
              </span>
              <span className="active-kpi-arrow"><ArrowUpRight size={13} /></span>
            </div>
            <strong className="active-kpi-value">+{money(activeCard.income)}</strong>
            <small className="active-kpi-sub">
              {creditCount} {activeCard.isCredit ? 'rimborsi / accrediti' : 'movimenti in accredito'}
            </small>
          </div>

          <div className="card active-kpi-card active-kpi-expense">
            <div className="active-kpi-label">
              <span><ArrowUpRight size={15} strokeWidth={2} /> Uscite / Spese</span>
              <span className="active-kpi-arrow"><ArrowUpRight size={13} /></span>
            </div>
            <strong className="active-kpi-value">-{money(activeCard.expense)}</strong>
            <small className="active-kpi-sub">
              {expenseCount} spese addebitate
            </small>
          </div>

          <div className="card active-kpi-card active-kpi-net">
            <div className="active-kpi-label">
              <span>
                <Scale size={15} strokeWidth={2} /> {activeCard.isCredit ? 'Credito Residuo Disponibile' : 'Saldo Reale Disponibile'}
              </span>
              <span className="active-kpi-arrow"><CreditCard size={13} /></span>
            </div>
            <strong className="active-kpi-value">
              {activeCard.isCredit
                ? money(activeCard.availableCredit ?? 0)
                : money(activeCard.displayBalance)}
            </strong>
            <small className="active-kpi-sub">
              {activeCard.isCredit
                ? `Fido residuo su ${money(activeCard.creditLimit || 0)} (usato: ${money(activeCard.usedCredit ?? activeCard.rawBalance)})`
                : activeCard.statementBalance !== undefined && activeCard.statementBalance !== 0
                ? `Saldo base ${money(activeCard.statementBalance)} + movimenti dal ${cardStartDate.split('-').reverse().join('/')}`
                : `Movimenti dal ${cardStartDate.split('-').reverse().join('/')}`}
            </small>
          </div>
        </div>

        {/* Filters and search */}
        <div className="active-card-toolbar">
          <div className="movement-scope" role="group" aria-label="Tipo di movimenti">
            {(['All', 'Expense', 'Income'] as const).map(s => (
              <button
                key={s}
                aria-pressed={scope === s}
                className={scope === s ? 'active' : ''}
                onClick={() => setScope(s)}
              >
                {s === 'All'
                  ? 'TUTTI'
                  : s === 'Income'
                  ? activeCard.isCredit
                    ? 'RIMBORSI'
                    : 'ENTRATE'
                  : 'USCITE'}
              </button>
            ))}
          </div>

          <div className="search" style={{ flex: 1, minWidth: '220px', margin: 0 }}>
            <Search size={16} />
            <input
              placeholder={`Cerca tra i movimenti di ${activeCard.name}…`}
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
          </div>
        </div>

        {/* Transactions list */}
        <div className="card" style={{ background: '#12141a', border: '1px solid #ffffff0a', padding: '10px 16px' }}>
          {filteredEntries.length ? (
            filteredEntries.map(entry => {
              const t = entry.transaction;
              const isCreditEntry = entry.role === 'income' || entry.role === 'repayment';
              return (
                <div className="transaction" key={`${t.id}-${entry.role}`}>
                  <div className="tx-details">
                    <b>{getDisplayTitle(entry)}</b>
                    <small>
                      {t.date.split('-').reverse().join('/')} ·{' '}
                      {entry.role === 'repayment'
                        ? `Rimborso da ${t.account}`
                        : t.account}
                      {t.recurring ? ' · Ricorrente' : ''}
                    </small>
                    <div>
                      {entry.role === 'repayment' && (
                        <span
                          className="tag"
                          style={{
                            color: '#34d399',
                            borderColor: 'rgba(52, 211, 153, 0.5)',
                            background: 'rgba(16, 185, 129, 0.12)',
                          }}
                        >
                          Rimborso carta
                        </span>
                      )}
                      {t.tags.map(id => {
                        const tag = db.tags.find(x => x.id === id);
                        return (
                          tag && (
                            <span key={id} className="tag" style={{ color: tag.color, borderColor: tag.color }}>
                              {tag.name}
                            </span>
                          )
                        );
                      })}
                    </div>
                  </div>

                  <strong className={isCreditEntry ? 'green' : ''}>
                    {isCreditEntry ? '+' : '−'}
                    {money(entry.effectiveAmount)}
                  </strong>

                  <button
                    className="icon-delete"
                    title="Modifica movimento"
                    aria-label={`Modifica movimento ${getDisplayTitle(entry)}`}
                    onClick={() => onEdit(t)}
                  >
                    <Pencil size={14} />
                  </button>

                  <button
                    className="icon-delete"
                    title="Elimina movimento"
                    aria-label={`Elimina movimento ${getDisplayTitle(entry)}`}
                    onClick={() => {
                      if (confirm(`Eliminare il movimento ${getDisplayTitle(entry)}?`)) {
                        onAction([{ operation: 'delete', collection: 'transactions', id: t.id, data: {} }]);
                      }
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              );
            })
          ) : (
            <div style={{ textAlign: 'center', padding: '36px 12px', color: '#8892a4' }}>
              <p style={{ margin: 0, fontSize: '13px' }}>
                Nessun movimento registrato per <b>{activeCard.name}</b>
                {query ? ' corrispondente alla ricerca.' : '.'}
              </p>
              <button
                className="secondary"
                style={{ marginTop: '14px', fontSize: '12px' }}
                onClick={() => onAdd(activeCard.name)}
              >
                <Plus size={14} /> Aggiungi primo movimento su {activeCard.name}
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Modal to edit card statement values */}
      {editModalCard && (
        <div className="modal-backdrop" onClick={() => setEditModalCard(null)}>
          <section className="modal card" onClick={e => e.stopPropagation()} style={{ maxWidth: '440px' }}>
            <div className="between">
              <h2>Modifica valori · {editModalCard.account}</h2>
              <button
                className="round"
                aria-label="Chiudi"
                onClick={() => setEditModalCard(null)}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveStatement} style={{ marginTop: '16px' }}>
              <p style={{ fontSize: '12px', color: '#9ba4b3', margin: '0 0 16px' }}>
                {editModalCard.isCredit
                  ? 'Imposta il debito base e il fido contrattuale. Il debito effettivo si aggiorna automaticamente con spese e rimborsi registrati.'
                  : 'Imposta il saldo iniziale o base del conto. Il saldo disponibile si aggiorna automaticamente sommando entrate e sottraendo uscite.'}
              </p>

              <label>
                {editModalCard.isCredit ? 'Debito iniziale / estratto conto (£)' : 'Saldo iniziale / base (£)'}
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  value={editModalCard.balance}
                  onChange={e => setEditModalCard({ ...editModalCard, balance: e.target.value })}
                />
              </label>

              {editModalCard.isCredit && (
                <label>
                  Limite di credito (£)
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="Es. 900.00"
                    value={editModalCard.creditLimit}
                    onChange={e => setEditModalCard({ ...editModalCard, creditLimit: e.target.value })}
                  />
                </label>
              )}

              {editModalCard.isCredit &&
                editModalCard.creditLimit &&
                editModalCard.balance && (
                  <div
                    style={{
                      background: '#191b22',
                      border: '1px solid #ffffff12',
                      padding: '10px 14px',
                      borderRadius: '10px',
                      margin: '12px 0',
                      fontSize: '12px',
                      color: '#d9ff00',
                    }}
                  >
                    Credito disponibile calcolato:{' '}
                    <b>
                      {money(Number(editModalCard.creditLimit) - Number(editModalCard.balance))}
                    </b>
                  </div>
                )}

              <label>
                Data di riferimento
                <input
                  type="date"
                  value={editModalCard.balanceDate}
                  onChange={e => setEditModalCard({ ...editModalCard, balanceDate: e.target.value })}
                />
              </label>

              <button className="primary submit" type="submit" style={{ marginTop: '18px' }}>
                <Check size={16} /> Salva valori carta
              </button>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
