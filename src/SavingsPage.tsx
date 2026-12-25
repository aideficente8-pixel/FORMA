import React, { useState, type FormEvent, useMemo } from 'react';
import { NativeModalDialog } from './NativeModalDialog';
import {
  PiggyBank,
  Plus,
  ArrowUpRight,
  ArrowDownLeft,
  Pencil,
  Trash2,
  RotateCcw,
  Wallet,
  CreditCard,
  Target,
  Sparkles,
  Shield,
  Check,
} from 'lucide-react';
import {
  savingsBalance,
  savingsLedger,
  planSavingsBalance,
  unassignedSavingsBalance,
  savingsOptions,
  inferSavingsAccount,
} from './savings';
import { bankProviders } from './bankImport';
import type { Database, FormaAction, SavingsEntry } from './types';

const money = (n: number) =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(n);

const months = [
  'Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno',
  'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre',
];
const shortMonths = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];

type DraftRow = { id: string; amount: string; planId: string; description: string };

export default function Savings({
  db,
  month,
  year,
  onActions,
  onUndo,
}: {
  db: Database;
  month: number;
  year: number;
  onActions: (a: FormaAction[]) => unknown;
  onUndo: () => void;
}) {
  const [show, setShow] = useState(false);
  const [type, setType] = useState<'Deposit' | 'Withdrawal'>('Deposit');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<SavingsEntry | null>(null);
  const [rows, setRows] = useState<DraftRow[]>([{ id: 'r0', amount: '', planId: '', description: '' }]);
  const [addingType, setAddingType] = useState(false);
  const [newTypeName, setNewTypeName] = useState('');
  const [extraTypes, setExtraTypes] = useState<string[]>([]);
  const [entryAccount, setEntryAccount] = useState('Barclays');

  const accountChoices = useMemo(() => {
    const configured = (db.bankStatements || []).map(s => s.account.trim()).filter(Boolean);
    const defaults = ['Barclays', 'Cash', ...bankProviders.map(p => p.name)];
    return Array.from(new Set([...defaults, ...configured]));
  }, [db.bankStatements]);

  // Filtering states
  const [typeFilter, setTypeFilter] = useState<'All' | 'Deposit' | 'Withdrawal'>('All');
  const [selectedPocket, setSelectedPocket] = useState<string | null>(null);

  const entries = savingsLedger(db);
  const key = `${year}-${String(month + 1).padStart(2, '0')}`;
  const currentMonthEntries = entries.filter(e => e.date.startsWith(key));

  const options = savingsOptions({ ...db, savingsTypes: [...(db.savingsTypes || []), ...extraTypes] });
  const totalAccumulated = savingsBalance(db);

  const sum = (t: string, list = currentMonthEntries) =>
    list.filter(e => e.type === t).reduce((s, e) => s + e.amount, 0);

  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  const defaultDate = today.startsWith(key) ? today : `${key}-15`;
  const [entryDate, setEntryDate] = useState(defaultDate);

  // Computed pockets (cassetti di risparmio)
  const pockets = useMemo(() => {
    const list: { id: string; title: string; balance: number; icon: string; isCash: boolean; isRevolut: boolean }[] = [];

    // Distinct planIds in entries
    const knownIds = new Set<string>();
    options.forEach(o => knownIds.add(o.id));
    entries.forEach(e => {
      if (e.planId) knownIds.add(e.planId);
    });

    knownIds.forEach(id => {
      const bal = planSavingsBalance(db, id);
      const opt = options.find(o => o.id.toLowerCase() === id.toLowerCase());
      const title = opt ? opt.title : id;
      const lower = id.toLowerCase();
      const isCash = lower.includes('cash') || lower.includes('contant');
      const isRevolut = lower.includes('revolut');

      let icon = '🐷';
      if (isCash) icon = '💵';
      else if (isRevolut || lower.includes('bank') || lower.includes('banca')) icon = '💳';
      else if (lower.includes('vacan')) icon = '🏖️';
      else if (lower.includes('emergen')) icon = '🛡️';
      else if (lower.includes('casa')) icon = '🏠';

      if (bal !== 0 || entries.some(e => (e.planId || '').toLowerCase() === lower)) {
        list.push({ id, title, balance: bal, icon, isCash, isRevolut });
      }
    });

    const unassigned = unassignedSavingsBalance(db);
    if (unassigned > 0 || entries.some(e => !e.planId)) {
      list.push({
        id: '',
        title: 'Non assegnati',
        balance: unassigned,
        icon: '🪙',
        isCash: false,
        isRevolut: false,
      });
    }

    return list.sort((a, b) => b.balance - a.balance);
  }, [db, entries, options]);

  // Monthly breakdown data for current year
  const monthlyData = useMemo(() => {
    return shortMonths.map((label, idx) => {
      const monthPrefix = `${year}-${String(idx + 1).padStart(2, '0')}`;
      const list = entries.filter(e => e.date.startsWith(monthPrefix));
      const dep = sum('Deposit', list);
      const wit = sum('Withdrawal', list);
      const net = dep - wit;
      return { idx, label, deposit: dep, withdrawal: wit, net };
    });
  }, [entries, year]);

  const maxMonthlyNet = useMemo(() => {
    const vals = monthlyData.map(m => Math.max(0, m.net));
    return Math.max(100, ...vals);
  }, [monthlyData]);

  const activeMonthsRanked = useMemo(() => {
    return monthlyData
      .filter(m => m.net > 0)
      .sort((a, b) => b.net - a.net);
  }, [monthlyData]);

  // Filtered transactions for the view
  const displayedEntries = useMemo(() => {
    let list = currentMonthEntries;
    if (typeFilter !== 'All') {
      list = list.filter(e => e.type === typeFilter);
    }
    if (selectedPocket !== null) {
      if (selectedPocket === '') {
        list = list.filter(e => !e.planId);
      } else {
        list = list.filter(e => (e.planId || '').toLowerCase() === selectedPocket.toLowerCase());
      }
    }
    return list.toSorted((a, b) => b.date.localeCompare(a.date));
  }, [currentMonthEntries, typeFilter, selectedPocket]);

  function openModal(nextType: 'Deposit' | 'Withdrawal') {
    setEditing(null);
    setType(nextType);
    setEntryDate(defaultDate);
    setRows([{ id: crypto.randomUUID(), amount: '', planId: selectedPocket || '', description: '' }]);
    setEntryAccount(inferSavingsAccount({ planId: selectedPocket || undefined, description: '' }));
    setAddingType(false);
    setNewTypeName('');
    setError('');
    setShow(true);
  }

  function openEdit(entry: SavingsEntry) {
    const linkedTx = db.transactions.find(tx => tx.id === entry.transactionId || tx.savingsId === entry.id);
    setEditing(entry);
    setType(entry.type);
    setEntryDate(entry.date);
    setEntryAccount(linkedTx?.account || inferSavingsAccount(entry));
    setRows([
      {
        id: entry.id,
        amount: String(entry.amount),
        planId: entry.planId || '',
        description: entry.description,
      },
    ]);
    setAddingType(false);
    setNewTypeName('');
    setError('');
    setShow(true);
  }

  function run(a: FormaAction[]) {
    try {
      onActions(a);
      setError('');
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Controlla i dati');
      return false;
    }
  }

  function addCustomType() {
    const clean = newTypeName.trim();
    if (!clean) return;
    if (!options.some(o => o.id.toLowerCase() === clean.toLowerCase())) {
      setExtraTypes(prev => [...prev, clean]);
    }
    const matched = options.find(o => o.id.toLowerCase() === clean.toLowerCase())?.id || clean;
    setRows(prev => prev.map((r, i) => (i === prev.length - 1 ? { ...r, planId: matched } : r)));
    setNewTypeName('');
    setAddingType(false);
  }

  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const date = String(f.get('date') || entryDate);
    const actions: FormaAction[] = rows.map((r, idx) => {
      const amt = idx === 0 && f.get('amount') !== null ? Number(f.get('amount')) : Number(r.amount);
      const planId = (idx === 0 && f.get('planId') !== null ? String(f.get('planId') || '') : r.planId) || null;
      const rawDesc = idx === 0 && f.get('description') !== null ? String(f.get('description') || '') : r.description;
      const optTitle = planId ? options.find(o => o.id === planId)?.title || planId : '';
      const description =
        rawDesc.trim() || (optTitle ? optTitle : type === 'Deposit' ? 'Accantonamento' : 'Prelievo');
      const fundingSource = type === 'Deposit' ? (String(f.get('fundingSource') || '') as any) || undefined : undefined;
      const account = String(f.get('account') || entryAccount || '').trim() || undefined;
      const isCustom = Boolean(planId && !savingsOptions(db).some(o => o.id === planId));
      if (editing && idx === 0) {
        return {
          operation: 'update',
          collection: 'savings',
          id: editing.id,
          data: { type, planId, customType: isCustom, fundingSource, account, amount: amt, date, description },
        };
      }
      return {
        operation: 'create',
        collection: 'savings',
        data: { type, planId, customType: isCustom, fundingSource, account, amount: amt, date, description },
      };
    });
    if (run(actions)) {
      setShow(false);
      setEditing(null);
    }
  }

  const depositMonth = sum('Deposit');
  const withdrawalMonth = sum('Withdrawal');
  const netMonth = depositMonth - withdrawalMonth;

  return (
    <div className="forma-savings-container">
      {/* 1. Header & Actions */}
      <div className="savings-page-topbar">
        <div className="savings-heading-block">
          <h2>
            Risparmi <span className="highlight-blue-amount">{money(totalAccumulated)}</span>
          </h2>
          <p>Gestione del capitale accumulato, salvadanai e andamento dei depositi.</p>
        </div>

        <div className="savings-topbar-actions">
          <button
            type="button"
            className="btn-action-primary"
            onClick={() => openModal('Deposit')}
          >
            <Plus size={15} />
            <span>Aggiungi risparmio</span>
          </button>
          <button
            type="button"
            className="btn-action-secondary"
            onClick={() => openModal('Withdrawal')}
          >
            <ArrowUpRight size={15} />
            <span>Registra prelievo</span>
          </button>
          <button
            type="button"
            className="btn-undo-ghost"
            disabled={!db.aiUndo?.length}
            onClick={onUndo}
            title="Annulla ultima modifica"
          >
            <RotateCcw size={14} />
          </button>
        </div>
      </div>

      {error && !show && <p role="alert" className="ledger-error">{error}</p>}

      {/* 2. Cockpit Metriche (Colori Coerenti Forma: Blu Zaffiro Hero + Smeraldo Inflow) */}
      <div className="savings-kpi-deck">
        <div className="savings-kpi-card hero-sapphire">
          <div className="kpi-label">
            <PiggyBank size={16} />
            <span>CAPITALE TOTALE ACCUMULATO</span>
          </div>
          <strong className="kpi-value">{money(totalAccumulated)}</strong>
          <div className="kpi-sub">
            <span>Disponibilità complessiva nei salvadanai · {year}</span>
          </div>
        </div>

        <div className="savings-kpi-card deposit-card">
          <div className="kpi-label">
            <ArrowDownLeft size={16} />
            <span>ACCANTONATO A {months[month].toUpperCase()}</span>
          </div>
          <strong className="kpi-value green">
            +{money(depositMonth)}
          </strong>
          <div className="kpi-sub">
            <span className="badge-pill green">
              {currentMonthEntries.filter(e => e.type === 'Deposit').length} versamenti
            </span>
            <span>nel mese selezionato</span>
          </div>
        </div>

        <div className="savings-kpi-card withdrawal-card">
          <div className="kpi-label">
            <ArrowUpRight size={16} />
            <span>PRELEVATO A {months[month].toUpperCase()}</span>
          </div>
          <strong className="kpi-value neutral">
            {withdrawalMonth > 0 ? `−${money(withdrawalMonth)}` : '£0.00'}
          </strong>
          <div className="kpi-sub">
            <span className="badge-pill neutral">
              {withdrawalMonth === 0 ? '100% conservato' : 'Prelievo parziale'}
            </span>
            <span>
              {withdrawalMonth === 0 ? 'Nessun prelievo nel mese' : `${currentMonthEntries.filter(e => e.type === 'Withdrawal').length} prelievi`}
            </span>
          </div>
        </div>
      </div>

      {/* 3. Cassetti & Salvadanai (Pockets breakdown) */}
      <div className="savings-pockets-deck">
        <div className="pockets-deck-header">
          <div className="pockets-deck-title">
            <Wallet size={15} />
            <span>Dove si trovano i tuoi risparmi</span>
            <span className="pockets-count-pill">
              {pockets.length} {pockets.length === 1 ? 'Salvadanaio' : 'Salvadanai attivi'}
            </span>
          </div>
          {selectedPocket !== null && (
            <button
              type="button"
              className="pockets-reset-btn"
              onClick={() => setSelectedPocket(null)}
            >
              Mostra tutti
            </button>
          )}
        </div>

        <div className="pockets-cards-grid">
          {pockets.map(pocket => {
            const isSelected = selectedPocket === pocket.id;
            const pct = totalAccumulated > 0 ? Math.min(100, Math.max(0, Math.round((pocket.balance / totalAccumulated) * 100))) : 0;
            return (
              <div
                key={pocket.id}
                className={`savings-pocket-card ${isSelected ? 'active' : ''}`}
                onClick={() => setSelectedPocket(isSelected ? null : pocket.id)}
                title={`Filtra movimenti per ${pocket.title}`}
              >
                <div className="pocket-top-row">
                  <div className="pocket-name-wrap">
                    <span className="pocket-icon">{pocket.icon}</span>
                    <strong className="pocket-title">{pocket.title}</strong>
                  </div>
                  <span className="pocket-pct-badge">{pct}%</span>
                </div>
                <div className="pocket-balance-row">
                  <strong className="pocket-balance-val">{money(pocket.balance)}</strong>
                </div>
                <div className="pocket-bar-track">
                  <div
                    className={`pocket-bar-fill ${pocket.isCash ? 'cash' : 'blue'}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}

          <button
            type="button"
            className="savings-pocket-card add-card"
            onClick={() => {
              setNewTypeName('');
              setAddingType(true);
              openModal('Deposit');
            }}
          >
            <Plus size={16} />
            <span>+ Nuovo cassetto o fondo</span>
          </button>
        </div>
      </div>

      {/* 4. Due Colonne Bilanciate: Storico (Sinistra) + Andamento Mensile (Destra) */}
      <div className="savings-main-split">
        {/* Colonna Sinistra: Storico Movimenti */}
        <section className="savings-panel savings-ledger-panel">
          <div className="savings-panel-header">
            <div>
              <h3>Storico Movimenti</h3>
              <p>
                {months[month]} {year} · {displayedEntries.length} {displayedEntries.length === 1 ? 'transazione' : 'transazioni'}
                {selectedPocket !== null ? ` (Filtro: ${options.find(o => o.id === selectedPocket)?.title || selectedPocket || 'Non assegnati'})` : ''}
              </p>
            </div>

            <div className="savings-filter-pills" role="group" aria-label="Filtra movimenti">
              {(['All', 'Deposit', 'Withdrawal'] as const).map(scope => (
                <button
                  key={scope}
                  type="button"
                  className={`filter-pill-btn ${typeFilter === scope ? 'active' : ''}`}
                  onClick={() => setTypeFilter(scope)}
                >
                  {scope === 'All' ? 'Tutti' : scope === 'Deposit' ? 'Versamenti (+)' : 'Prelievi (−)'}
                </button>
              ))}
            </div>
          </div>

          <div className="savings-feed-list">
            {displayedEntries.length > 0 ? (
              displayedEntries.map(e => {
                const isDeposit = e.type === 'Deposit';
                const lowerPlan = (e.planId || '').toLowerCase();
                const isCash = lowerPlan.includes('cash') || lowerPlan.includes('contant');
                const isRevolut = lowerPlan.includes('revolut');
                const pocketLabel = e.planId ? options.find(o => o.id === e.planId)?.title || e.planId : 'Generale';

                return (
                  <div key={e.id} className="savings-row-card">
                    <div className="savings-row-left">
                      <div className={`savings-row-avatar ${isDeposit ? (isCash ? 'cash' : 'deposit') : 'withdrawal'}`}>
                        {isCash ? '💵' : isRevolut ? '💳' : isDeposit ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}
                      </div>

                      <div className="savings-row-info">
                        <div className="savings-row-title-row">
                          <strong className="savings-row-desc">{e.description}</strong>
                          <span className={`pocket-tag-pill ${isCash ? 'cash' : isRevolut ? 'revolut' : ''}`}>
                            {pocketLabel}
                          </span>
                          <span className="savings-row-nature">
                            {isDeposit ? 'Accantonamento' : 'Prelievo'}
                          </span>
                        </div>
                        <span className="savings-row-date">
                          {new Date(`${e.date}T12:00:00`).toLocaleDateString('it-IT', {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                          })}
                        </span>
                      </div>
                    </div>

                    <div className="savings-row-right">
                      <strong className={`savings-row-amount ${isDeposit ? 'green' : 'coral'}`}>
                        {isDeposit ? '+' : '−'}{money(e.amount)}
                      </strong>

                      <div className="savings-row-actions">
                        <button
                          type="button"
                          className="btn-icon-subtle"
                          title="Modifica risparmio"
                          onClick={() => openEdit(e)}
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          className="btn-icon-subtle delete"
                          title="Elimina risparmio"
                          onClick={() =>
                            run([
                              {
                                operation: 'delete',
                                collection: 'savings',
                                id: e.id,
                                data: {},
                              },
                            ])
                          }
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="savings-empty-state">
                <PiggyBank size={32} />
                <p>Nessun movimento di risparmio trovato per questo periodo.</p>
                <button
                  type="button"
                  className="btn-action-primary"
                  style={{ marginTop: 12, padding: '7px 14px', fontSize: 12 }}
                  onClick={() => openModal('Deposit')}
                >
                  <Plus size={14} /> Aggiungi primo risparmio
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Colonna Destra: Andamento Mensile Visivo a Barre */}
        <section className="savings-panel savings-chart-panel">
          <div className="savings-panel-header">
            <div>
              <h3>Andamento Mese per Mese · {year}</h3>
              <p>Capitale netto accantonato nel corso dell'anno</p>
            </div>
          </div>

          <div className="savings-bars-wrapper">
            <div className="savings-bars-track">
              {monthlyData.map(m => {
                const isSelected = m.idx === month;
                const heightPct = m.net > 0 ? Math.max(8, Math.min(100, Math.round((m.net / maxMonthlyNet) * 100))) : 4;
                const hasSaving = m.net > 0;

                return (
                  <div key={m.label} className={`month-bar-col ${isSelected ? 'is-current' : ''}`}>
                    <div
                      className={`month-bar-fill ${hasSaving ? 'has-saving' : ''} ${isSelected ? 'is-current' : ''}`}
                      style={{ height: `${heightPct}%` }}
                    >
                      {hasSaving && (
                        <div className="month-hover-tooltip">
                          <strong>{m.label}</strong>: +{money(m.net)}
                        </div>
                      )}
                    </div>
                    <small className="month-label-text">{m.label}</small>
                  </div>
                );
              })}
            </div>

            {/* Classifica Mesi con Risparmio Attivo */}
            <div className="savings-ranked-list">
              <span className="ranked-list-caption">Mesi con risparmio attivo</span>
              {activeMonthsRanked.length > 0 ? (
                activeMonthsRanked.map(m => {
                  const isSelected = m.idx === month;
                  const pctOfMax = Math.round((m.net / maxMonthlyNet) * 100);
                  return (
                    <div key={m.label} className={`ranked-month-item ${isSelected ? 'current' : ''}`}>
                      <div className="ranked-item-left">
                        <span className="ranked-month-tag">{m.label.toUpperCase()}</span>
                        <div className="ranked-bar-track">
                          <div
                            className={`ranked-bar-fill ${isSelected ? 'current' : ''}`}
                            style={{ width: `${pctOfMax}%` }}
                          />
                        </div>
                      </div>
                      <strong className="ranked-amount">+{money(m.net)}</strong>
                    </div>
                  );
                })
              ) : (
                <p className="no-active-months">Nessun risparmio registrato nei mesi del {year}.</p>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* 5. Modal di Inserimento / Modifica Risparmio */}
      {show && (
        <NativeModalDialog
          className="modal-backdrop forma-native-dialog"
          ariaLabel={editing ? 'Modifica risparmio' : type === 'Deposit' ? 'Aggiungi risparmio' : 'Registra prelievo'}
          onClose={() => { setShow(false); setEditing(null); }}
        >
          <section className="modal card savings-modal-window">
            <div className="between">
              <h2>{editing ? 'Modifica risparmio' : type === 'Deposit' ? 'Aggiungi risparmio' : 'Registra prelievo'}</h2>
              <button type="button" aria-label="Chiudi risparmio" onClick={() => { setShow(false); setEditing(null); }}>
                ×
              </button>
            </div>
            <p className="modal-sub-avail">Disponibile complessivo: <strong>{money(totalAccumulated)}</strong></p>

            <form onSubmit={save}>
              {editing && (
                <label>
                  Tipo movimento
                  <select value={type} onChange={e => setType(e.target.value as 'Deposit' | 'Withdrawal')}>
                    <option value="Deposit">Accantonamento (+)</option>
                    <option value="Withdrawal">Prelievo (−)</option>
                  </select>
                </label>
              )}

              <label>
                Data
                <input
                  name="date"
                  type="date"
                  required
                  value={entryDate}
                  onChange={e => setEntryDate(e.target.value)}
                />
              </label>

              {type === 'Deposit' && (
                <label>
                  Fonte dell'entrata
                  <select
                    name="fundingSource"
                    defaultValue={editing?.fundingSource || ''}
                    onChange={e => {
                      if (!editing && e.target.value === 'Tips') setEntryAccount('Cash');
                    }}
                  >
                    <option value="">Da classificare</option>
                    <option value="Salary">Salary</option>
                    <option value="Universal">Universal</option>
                    <option value="Tips">Tips</option>
                  </select>
                </label>
              )}

              <label>
                {type === 'Deposit' ? 'Conto di origine (Transazioni)' : 'Conto di destinazione (Transazioni)'}
                <select
                  name="account"
                  value={entryAccount}
                  onChange={e => setEntryAccount(e.target.value)}
                >
                  {Array.from(new Set([entryAccount, ...accountChoices])).filter(Boolean).map(acc => (
                    <option key={acc} value={acc}>
                      {acc}
                    </option>
                  ))}
                </select>
              </label>

              {rows.map((row, idx) => (
                <div key={row.id} className="savings-row-inputs" style={rows.length > 1 ? { borderTop: '1px solid #ffffff14', paddingTop: 12, marginTop: 12 } : undefined}>
                  {rows.length > 1 && (
                    <div className="between" style={{ marginBottom: 6 }}>
                      <small>Voce #{idx + 1}</small>
                      <button
                        type="button"
                        aria-label={`Rimuovi voce ${idx + 1}`}
                        onClick={() => setRows(prev => prev.filter(r => r.id !== row.id))}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  )}

                  <label>
                    Importo (£)
                    <input
                      name={idx === 0 ? 'amount' : undefined}
                      type="number"
                      min="0.01"
                      step="0.01"
                      required
                      autoFocus={idx === 0}
                      value={row.amount}
                      onChange={e => setRows(prev => prev.map((r, i) => (i === idx ? { ...r, amount: e.target.value } : r)))}
                    />
                  </label>

                  <label>
                    Salvadanaio / Destinazione
                    <select
                      name={idx === 0 ? 'planId' : undefined}
                      value={row.planId}
                      onChange={e => setRows(prev => prev.map((r, i) => (i === idx ? { ...r, planId: e.target.value } : r)))}
                    >
                      <option value="">Risparmi generali / Non assegnati · {money(unassignedSavingsBalance(db))}</option>
                      {options.map(w => (
                        <option key={w.id} value={w.id}>
                          {w.title} · {money(planSavingsBalance(db, w.id))}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="allocation-presets" style={{ margin: '8px 0 12px' }}>
                    {options.map(w => (
                      <button
                        type="button"
                        key={w.id}
                        onClick={() => {
                          setRows(prev => prev.map((r, i) => (i === idx ? { ...r, planId: w.id } : r)));
                          if (!editing && (w.id.toLowerCase().includes('cash') || w.id.toLowerCase().includes('contant'))) {
                            setEntryAccount('Cash');
                          }
                        }}
                        style={row.planId === w.id ? { background: '#2563eb33', borderColor: '#3b82f6', color: '#60a5fa' } : undefined}
                      >
                        {w.title}
                      </button>
                    ))}
                    <button type="button" onClick={() => setAddingType(v => !v)}>
                      + Nuovo tipo
                    </button>
                  </div>

                  <label>
                    Nota / Descrizione
                    <input
                      name={idx === 0 ? 'description' : undefined}
                      maxLength={200}
                      value={row.description}
                      onChange={e => setRows(prev => prev.map((r, i) => (i === idx ? { ...r, description: e.target.value } : r)))}
                      placeholder={type === 'Deposit' ? 'Es. Risparmio CASH, Quota Revolut…' : 'Es. Prelievo per emergenza…'}
                    />
                  </label>
                </div>
              ))}

              {addingType && (
                <div className="inline-subcategory" style={{ marginBottom: 12 }}>
                  <input
                    aria-label="Nuovo tipo di risparmio"
                    value={newTypeName}
                    maxLength={60}
                    onChange={e => setNewTypeName(e.target.value)}
                    placeholder="Es. Fondo emergenza, Vacanze…"
                  />
                  <button type="button" onClick={addCustomType}>Aggiungi</button>
                  <button type="button" onClick={() => setAddingType(false)}>Annulla</button>
                </div>
              )}

              {error && <p role="alert" className="ledger-error">{error}</p>}

              <button className="primary submit" type="submit">
                <Check size={16} />
                <span>{editing ? 'Salva modifiche' : 'Salva risparmio'}</span>
              </button>
            </form>
          </section>
        </NativeModalDialog>
      )}
    </div>
  );
}
