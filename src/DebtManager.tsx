import { useMemo, useState, type FormEvent } from 'react';
import { NativeModalDialog } from './NativeModalDialog';
import {
  Plus,
  Check,
  Pencil,
  Trash2,
  History,
  CalendarDays,
  Download,
  Wallet,
  ArrowDownLeft,
  ArrowUpRight,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  Repeat,
} from 'lucide-react';
import {
  addRecurrenceStep,
  debtPeriod,
  generateRecurringSchedule,
  importDebtLedger,
  ledgerRows,
  type RecurrenceFrequency,
} from './debtLedger';
import { isAndroidNative } from './nativePingBridge';
import { defaultAccounts } from './accountUtils';
import type { Database, Debt, FormaAction, ScheduledPayment, Transaction } from './types';

const money = (n: number) =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(n);
const fmt = (s: string) => new Date(`${s}T12:00:00`).toLocaleDateString('it-IT');

export default function DebtManager({
  db,
  month,
  year,
  wholeYear,
  onAdd,
  onEdit,
  onEditTransaction,
  onActions,
  onChange,
  onUndo,
}: {
  db: Database;
  month: number;
  year: number;
  wholeYear: boolean;
  onAdd: () => void;
  onEdit: (debt: Debt) => void;
  onEditTransaction?: (t: Transaction) => void;
  onActions: (a: FormaAction[]) => unknown;
  onChange: (db: Database, label: string) => void;
  onUndo: () => void;
}) {
  const [filter, setFilter] = useState('');
  const [status, setStatus] = useState('all');
  const [period, setPeriod] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState<{
    debt: Debt;
    scheduled?: ScheduledPayment;
    scheduleId?: string;
    plan?: boolean;
  } | null>(null);
  const [preview, setPreview] = useState<ReturnType<typeof importDebtLedger> | null>(null);
  const [editingScheduled, setEditingScheduled] = useState<{
    debt: Debt;
    scheduled: ScheduledPayment;
  } | null>(null);
  const [expandedDebtId, setExpandedDebtId] = useState<string | null>(null);
  const paymentAccounts = [...new Set([...defaultAccounts.map(a => a.name), ...(db.bankStatements || []).map(s => s.account.trim()).filter(Boolean)])];

  function saveEditedScheduled(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingScheduled) return;
    const fields = new FormData(event.currentTarget);
    run(() => {
      onActions([
        {
          operation: 'update',
          collection: 'scheduledPayments',
          id: editingScheduled.scheduled.id,
          data: {
            debtId: editingScheduled.scheduled.debtId,
            description: String(fields.get('description') || editingScheduled.scheduled.description),
            amount: Number(fields.get('amount')),
            date: String(fields.get('date')),
            sourceId: editingScheduled.scheduled.sourceId,
          },
        },
      ]);
      setEditingScheduled(null);
    });
  }
  const [showGlobalLedger, setShowGlobalLedger] = useState(false);
  const [debtStatusFilter, setDebtStatusFilter] = useState<'all' | 'active' | 'completed'>('all');
  const [debtCategoryFilter, setDebtCategoryFilter] = useState<'all' | 'fixed' | 'others'>('all');

  // Pianifica rata (single or recurring) state
  const [planAmount, setPlanAmount] = useState('');
  const [planDate, setPlanDate] = useState('');
  const [planDesc, setPlanDesc] = useState('Rata mensile');
  const [planRecurring, setPlanRecurring] = useState(false);
  const [planFrequency, setPlanFrequency] = useState<RecurrenceFrequency>('monthly');
  const [planEndDate, setPlanEndDate] = useState('');
  const [planCapRemaining, setPlanCapRemaining] = useState(true);

  function computeSmartEndDate(start: string, amt: number, remaining: number, freq: RecurrenceFrequency): string {
    const est = amt > 0 ? Math.max(1, Math.min(120, Math.ceil(remaining / amt))) : 12;
    return addRecurrenceStep(start, Math.max(0, est - 1), freq);
  }

  function openPlanModal(debt: Debt) {
    const start = `${year}-${String(month + 1).padStart(2, '0')}-15`;
    const defaultAmt = Math.min(debt.installment, debt.remaining) || 0;
    setError('');
    setPlanAmount(defaultAmt > 0 ? String(defaultAmt) : '');
    setPlanDate(start);
    setPlanDesc('Rata mensile');
    setPlanRecurring(false);
    setPlanFrequency('monthly');
    setPlanEndDate(computeSmartEndDate(start, defaultAmt, debt.remaining, 'monthly'));
    setPlanCapRemaining(true);
    setForm({ debt, plan: true });
  }

  const recurringPreview = useMemo(() => {
    if (!form?.plan || !planRecurring) return null;
    const amt = Number(planAmount);
    if (!Number.isFinite(amt) || amt <= 0 || !planDate || !planEndDate) return null;
    try {
      const items = generateRecurringSchedule({
        debtId: form.debt.id,
        amount: amt,
        startDate: planDate,
        endDate: planEndDate,
        frequency: planFrequency,
        description: planDesc || 'Rata mensile',
        maxTotal: planCapRemaining ? form.debt.remaining : undefined,
      });
      const total = Math.round(items.reduce((s, r) => s + r.amount, 0) * 100) / 100;
      return { ok: true as const, items, total };
    } catch (e) {
      return { ok: false as const, message: e instanceof Error ? e.message : 'Controlla le date' };
    }
  }, [form, planRecurring, planAmount, planDate, planEndDate, planFrequency, planDesc, planCapRemaining]);

  const installments = debtPeriod(db, year, wholeYear ? undefined : month);
  const rows = ledgerRows(db);
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  const visible = rows.filter(
    r =>
      (!filter || r.debtId === filter) &&
      (status === 'all' || r.paid === (status === 'paid')) &&
      (!period || r.date.startsWith(`${year}-${String(month + 1).padStart(2, '0')}`))
  );

  const run = (action: () => void) => {
    try {
      action();
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Operazione non riuscita');
    }
  };

  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!form) return;
    const f = new FormData(e.currentTarget);
    const amount = Number(f.get('amount'));
    const date = String(f.get('date'));
    const description = String(f.get('description') || 'Rata');
    const account = String(f.get('account') || '').trim();
    run(() => {
      if (!Number.isFinite(amount) || amount <= 0 || amount > form.debt.remaining)
        throw Error('Importo non valido o superiore al residuo');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error('Data non valida');
      if (form.plan) {
        if (planRecurring) {
          const items = generateRecurringSchedule({
            debtId: form.debt.id,
            amount,
            startDate: date,
            endDate: planEndDate,
            frequency: planFrequency,
            description,
            maxTotal: planCapRemaining ? form.debt.remaining : undefined,
          });
          onActions(
            items.map(item => ({
              operation: 'create' as const,
              collection: 'scheduledPayments' as const,
              data: { id: crypto.randomUUID(), ...item },
            }))
          );
        } else {
          const p = {
            id: crypto.randomUUID(),
            debtId: form.debt.id,
            date,
            amount,
            description,
          };
          onActions([{ operation: 'create', collection: 'scheduledPayments', data: p }]);
        }
      } else {
        if (!paymentAccounts.includes(account)) throw Error('Scegli il conto da cui hai pagato');
        onActions([
          {
            operation: 'pay_debt',
            id: form.debt.id,
            data: {
              amount,
              date,
              account,
              scheduleId:
                form.scheduled?.id || (form.scheduleId === 'none' ? null : form.scheduleId || undefined),
            },
          },
        ]);
      }
      setForm(null);
    });
  }

  function exportHistory() {
    const header = ['Debito', 'Data', 'Descrizione', 'Importo GBP', 'Stato'];
    const csv = [
      header,
      ...visible.map(r => [
        db.debts.find(d => d.id === r.debtId)?.title || 'Debito rimosso',
        r.date,
        r.description,
        r.amount,
        r.paid ? 'Pagato' : 'Da pagare',
      ]),
    ]
      .map(row => row.map(v => '"' + String(v).replaceAll('"', '""') + '"').join(','))
      .join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'forma-storico-debiti.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  const getInitials = (text: string) => {
    const clean = text.replace(/[^a-zA-Z0-9\s]/g, ' ').trim().split(/\s+/);
    if (clean.length >= 2 && clean[0] && clean[1]) {
      return (clean[0][0] + clean[1][0]).toUpperCase();
    }
    return text.slice(0, 2).toUpperCase();
  };

  const categoryDebts = db.debts.filter(d => debtCategoryFilter === 'all' || (d.category || 'others') === debtCategoryFilter);
  const displayedDebts = categoryDebts.filter(d => debtStatusFilter === 'all' || (debtStatusFilter === 'active' ? d.remaining > 0 : d.remaining <= 0));
  const displayedIds = new Set(displayedDebts.map(d => d.id));
  const displayedRows = rows.filter(r => displayedIds.has(r.debtId));
  const initialDebtTotal = displayedDebts.reduce((s, d) => s + d.total, 0);
  const paidDebtTotal = displayedRows.filter(r => r.paid).reduce((s, r) => s + r.amount, 0);
  const remainingDebtTotal = displayedDebts.reduce((s, d) => s + d.remaining, 0);
  const plannedDebtTotal = displayedRows.filter(r => !r.paid).reduce((s, r) => s + r.amount, 0);
  const paidRowsCount = displayedRows.filter(r => r.paid).length;
  const plannedRowsCount = displayedRows.filter(r => !r.paid).length;
  const paidPct = initialDebtTotal > 0 ? Math.round((paidDebtTotal / initialDebtTotal) * 100) : 0;
  const remainingPct = initialDebtTotal > 0 ? Math.round((remainingDebtTotal / initialDebtTotal) * 100) : 0;
  const activeDebtsCount = displayedDebts.filter(d => d.remaining > 0).length;

  return (
    <>
      {error && <p className="ledger-error" role="alert">{error}</p>}

      {/* 4 KPIs in stile Overview (Gradients & Micro-metrics da Immagine 2) */}
      <div className="summary-row debt-ledger-summary debt-kpis-colored">
        <div className="card debt-kpi debt-kpi-0">
          <div className="debt-kpi-label">
            <span className="debt-kpi-label-left">
              <Wallet size={15} strokeWidth={2} /> Debito iniziale
            </span>
            <span className="debt-kpi-arrow" aria-hidden="true">
              <ArrowUpRight size={13} />
            </span>
          </div>
          <strong className="debt-kpi-value">{money(initialDebtTotal)}</strong>
          <small className="debt-kpi-sub">{displayedDebts.length} contratti · {activeDebtsCount} attivi</small>
        </div>

        <div className="card debt-kpi debt-kpi-1">
          <div className="debt-kpi-label">
            <span className="debt-kpi-label-left">
              <ArrowDownLeft size={15} strokeWidth={2} /> Già rimborsato
            </span>
            <span className="debt-kpi-arrow" aria-hidden="true">
              <ArrowUpRight size={13} />
            </span>
          </div>
          <strong className="debt-kpi-value">{money(paidDebtTotal)}</strong>
          <small className="debt-kpi-sub">{paidPct}% estinto · {paidRowsCount} rate versate</small>
        </div>

        <div className="card debt-kpi debt-kpi-2">
          <div className="debt-kpi-label">
            <span className="debt-kpi-label-left">
              <ArrowUpRight size={15} strokeWidth={2} /> Residuo totale
            </span>
            <span className="debt-kpi-arrow" aria-hidden="true">
              <ArrowUpRight size={13} />
            </span>
          </div>
          <strong className="debt-kpi-value">{money(remainingDebtTotal)}</strong>
          <small className="debt-kpi-sub">{remainingPct}% residuo da saldare</small>
        </div>

        <div className="card debt-kpi debt-kpi-3">
          <div className="debt-kpi-label">
            <span className="debt-kpi-label-left">
              <CalendarClock size={15} strokeWidth={2} /> Rate pianificate
            </span>
            <span className="debt-kpi-arrow" aria-hidden="true">
              <ArrowUpRight size={13} />
            </span>
          </div>
          <strong className="debt-kpi-value">{money(plannedDebtTotal)}</strong>
          <small className="debt-kpi-sub">{plannedRowsCount} rate nel piano</small>
        </div>
      </div>

      {/* 10-LED Debt Payoff Meter (Android App Liquid Glass only) */}
      {(isAndroidNative() || (typeof location !== 'undefined' && location.hostname === 'localhost' && new URLSearchParams(location.search).has('mobileGlassPreview'))) && (
      <div className="lg-meter-card lime-rim lg-debs-led-banner">
        <div className="lg-meter-head">
          <span style={{ color: '#fff', fontWeight: 700 }}>Debt Payoff Meter · Rientro complessivo</span>
          <strong className="lime">{paidPct}% estinto</strong>
        </div>
        <div className="lg-led-meter" aria-label={`Debito estinto al ${paidPct}%`}>
          {Array.from({ length: 10 }, (_, i) => {
            const lit = Math.round((paidPct / 100) * 10);
            let cls = 'lg-led-seg';
            if (i < lit) cls += i < 2 ? ' on-cyan' : i < 5 ? ' on-teal' : ' on-lime';
            return <span key={i} className={cls} />;
          })}
        </div>
        <div className="lg-meter-sub">
          <span>Rimborsato: {money(paidDebtTotal)}</span>
          <span>Residuo: {money(remainingDebtTotal)}</span>
        </div>
      </div>
      )}

      {/* Layout a RIGHE ORIZZONTALI (ottimizzato 16:9) */}
      <div className="card debt-horizontal-ledger">
        <div className="debt-ledger-filter-bar">
          <div className="debt-status-tabs debt-category-tabs" role="group" aria-label="Filtra categoria debiti">
            {([
              ['all', 'Tutte', db.debts.length],
              ['fixed', 'Fixed', db.debts.filter(d => d.category === 'fixed').length],
              ['others', 'Others', db.debts.filter(d => (d.category || 'others') === 'others').length],
            ] as const).map(([key, label, count]) => (
              <button key={key} type="button" aria-pressed={debtCategoryFilter === key}
                className={`debt-status-tab ${debtCategoryFilter === key ? 'active' : ''}`}
                onClick={() => setDebtCategoryFilter(key)}>
                <span>{label}</span><span className="debt-status-count">{count}</span>
              </button>
            ))}
          </div>
          <div className="debt-status-tabs" role="group" aria-label="Filtra piani di debito">
            {(
              [
                ['all', 'Tutti', categoryDebts.length],
                ['active', 'In corso', categoryDebts.filter(d => d.remaining > 0).length],
                ['completed', 'Completati', categoryDebts.filter(d => d.remaining <= 0).length],
              ] as const
            ).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                aria-pressed={debtStatusFilter === key}
                className={`debt-status-tab ${debtStatusFilter === key ? 'active' : ''}`}
                onClick={() => setDebtStatusFilter(key)}
              >
                <span>{label}</span>
                <span className="debt-status-count">{count}</span>
              </button>
            ))}
          </div>
          <div className="debt-ledger-filter-right">
            <span className="debt-filter-summary">
              {`${displayedDebts.length} piani ${debtStatusFilter === 'active' ? 'in corso' : debtStatusFilter === 'completed' ? 'completati' : 'totali'}`}
            </span>
            <div className="debt-manager-actions">
              <button className="secondary" disabled={!db.aiUndo?.length} onClick={onUndo}>
                Annulla ultima modifica
              </button>
              <label className="secondary debt-import">
                Importa storico
                <input
                  aria-label="Importa storico debiti"
                  type="file"
                  accept=".json"
                  hidden
                  onChange={async e => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) {
                      try {
                        setPreview(importDebtLedger(db, JSON.parse(await file.text())));
                        setError('');
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'File non valido');
                      }
                    }
                  }}
                />
              </label>
              <button className="primary" onClick={onAdd}>
                <Plus size={16} /> Aggiungi debito
              </button>
            </div>
          </div>
        </div>

        <div className="debt-ledger-header-row">
          <span className="col-name">Debito & Priorità</span>
          <span className="col-remaining">Residuo</span>
          <span className="col-installment">Rata / Mese</span>
          <span className="col-progress">Progresso Rientro</span>
          <span className="col-next">Prossima Rata</span>
          <span className="col-actions">Azioni</span>
        </div>

        <div className="debt-ledger-rows">
          {(() => {
            const filteredDebts = displayedDebts;
            if (!filteredDebts.length) {
              return (
                <div className="debt-filter-empty">
                  {debtStatusFilter === 'active'
                    ? 'Nessun debito in corso: tutti i piani risultano completati!'
                    : debtStatusFilter === 'completed'
                    ? 'Nessun piano completato al momento.'
                    : 'Nessun debito in questa categoria.'}
                </div>
              );
            }
            return filteredDebts.map(d => {
            const paid = rows.filter(r => r.debtId === d.id && r.paid);
            const pending = rows
              .filter(r => r.debtId === d.id && !r.paid)
              .sort((a, b) => a.date.localeCompare(b.date));
            const cardCharges = db.transactions
              .filter(t => t.creditCardDebtId === d.id && !t.isGift)
              .sort((a, b) => b.date.localeCompare(a.date));
            const totalPaid = d.total - d.remaining;
            const pct = Math.min(100, Math.max(0, Math.round((1 - d.remaining / d.total) * 100)));
            const isExpanded = expandedDebtId === d.id;
            const isClosed = d.remaining <= 0;

            return (
              <div
                className={`debt-row-card ${isExpanded ? 'is-expanded' : ''} ${isClosed ? 'is-closed' : ''}`}
                key={d.id}
              >
                <div
                  className="debt-row-main"
                  onClick={() => setExpandedDebtId(isExpanded ? null : d.id)}
                >
                  <div className="col-name">
                    <span className="debt-avatar">{getInitials(d.title)}</span>
                    <div className="debt-name-info">
                      <strong className="debt-title">{d.title}</strong>
                      <span className={`debt-priority-pill ${d.priority.toLowerCase()}`}>
                        {isClosed ? 'Estinto' : d.priority}
                      </span>
                    </div>
                  </div>

                  <div className="col-remaining">
                    <strong className="debt-remaining-val">{money(d.remaining)}</strong>
                    <small className="debt-total-sub">su {money(d.total)}</small>
                  </div>

                  <div className="col-installment">
                    <span className="debt-installment-val">{d.installment ? money(d.installment) : '—'}</span>
                    <small className="debt-installment-sub">mensile</small>
                  </div>

                  <div className="col-progress">
                    <div className="debt-prog-meta">
                      <span>{pct}% rimborsato</span>
                      <span className="debt-paid-val">{money(totalPaid)}</span>
                    </div>
                    <div className="debt-progress-track">
                      <div className="debt-progress-bar" style={{ width: `${pct}%` }} />
                    </div>
                  </div>

                  <div className="col-next">
                    {pending[0] ? (
                      <>
                        <span className="debt-next-date">{fmt(pending[0].date)}</span>
                        <small className="debt-next-sub">{money(pending[0].amount)}</small>
                      </>
                    ) : isClosed ? (
                      <span className="debt-status-done">✓ Completato</span>
                    ) : (
                      <span className="debt-status-none">Nessuna rata</span>
                    )}
                  </div>

                  <div className="col-actions" onClick={e => e.stopPropagation()}>
                    <button
                      type="button"
                      className="debt-quick-pay-btn"
                      disabled={isClosed}
                      onClick={() => {
                        setError('');
                        setForm({ debt: d });
                      }}
                      title="Registra pagamento"
                    >
                      <Plus size={13} />
                      <span>Paga</span>
                    </button>
                    <button
                      type="button"
                      className="debt-expand-toggle"
                      onClick={() => setExpandedDebtId(isExpanded ? null : d.id)}
                      title={isExpanded ? 'Comprimi dettagli' : 'Espandi dettagli'}
                    >
                      {isExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="debt-row-accordion">
                    <div className="debt-accordion-header">
                      <div className="debt-accordion-meta">
                        <span>
                          Pagamenti registrati: <strong>{paid.length} ({money(totalPaid)})</strong>
                        </span>
                        <span>
                          Rate da pagare: <strong>{pending.length} ({money(pending.reduce((s, p) => s + p.amount, 0))})</strong>
                        </span>
                        {cardCharges.length > 0 && (
                          <span>
                            Spese carta: <strong>{cardCharges.length} ({money(cardCharges.reduce((s, c) => s + (c.type === 'Expense' ? c.amount : -c.amount), 0))})</strong>
                          </span>
                        )}
                      </div>
                      <div className="debt-accordion-actions">
                        <button
                          type="button"
                          className="secondary"
                          disabled={isClosed}
                          onClick={() => openPlanModal(d)}
                        >
                          <Plus size={13} /> Pianifica rata
                        </button>
                        <button type="button" className="secondary" onClick={() => onEdit(d)}>
                          <Pencil size={13} /> Modifica
                        </button>
                        <button
                          type="button"
                          className="secondary delete-btn"
                          onClick={() => {
                            if (
                              confirm(
                                `Eliminare ${d.title} e le sue scadenze? I pagamenti registrati restano nelle uscite.`
                              )
                            ) {
                              run(() => {
                                onActions([{ operation: 'delete', collection: 'debts', id: d.id, data: {} }]);
                                if (filter === d.id) setFilter('');
                                setExpandedDebtId(null);
                              });
                            }
                          }}
                        >
                          <Trash2 size={13} /> Elimina
                        </button>
                      </div>
                    </div>

                    <div className="debt-accordion-items">
                      {[
                        ...pending.map(p => ({ kind: 'pending' as const, id: p.id, date: p.date, description: p.description, amount: p.amount })),
                        ...paid.map(p => ({ kind: 'paid' as const, id: p.id, date: p.date, description: p.description, amount: p.amount, account: p.transaction?.account || 'Conto da verificare' })),
                        ...cardCharges.map(c => ({ kind: 'charge' as const, id: c.id, date: c.date, description: c.description || c.account, amount: c.amount, txType: c.type })),
                      ]
                        .sort((a, b) => b.date.localeCompare(a.date))
                        .map(item => (
                          <div className="debt-accordion-item" key={`${item.kind}-${item.id}`}>
                            <div className="item-left">
                              <span className={`item-dot ${item.kind === 'paid' ? 'paid' : 'pending'}`} />
                              <span className="item-desc">{item.description}</span>
                              <small className="item-date">{fmt(item.date)}</small>
                              {item.kind === 'paid' && <select
                                className="item-account-select"
                                aria-label={`Conto del pagamento ${item.description}`}
                                value={item.account}
                                onChange={e => run(() => onActions([{
                                  operation: 'update', collection: 'transactions', id: item.id,
                                  data: { account: e.target.value },
                                }]))}
                              >
                                {!paymentAccounts.includes(item.account) && <option value={item.account}>{item.account} · scegli conto</option>}
                                {paymentAccounts.map(account => <option key={account} value={account}>{account}</option>)}
                              </select>}
                            </div>
                            <div className="item-right">
                              <strong className="item-amount">
                                {item.kind === 'charge' ? (item.txType === 'Expense' ? '+' : '−') : ''}
                                {money(item.amount)}
                              </strong>
                              <span className={`item-status-pill ${item.kind === 'paid' ? 'paid' : 'pending'}`}>
                                {item.kind === 'paid'
                                  ? 'Pagata'
                                  : item.kind === 'charge'
                                  ? item.txType === 'Expense'
                                    ? 'Spesa carta'
                                    : 'Rimborso carta'
                                  : 'Da pagare'}
                              </span>
                              {item.kind === 'paid' || item.kind === 'charge' ? (
                                <>
                                  {onEditTransaction && (
                                    <button
                                      type="button"
                                      className="item-action-link"
                                      onClick={() => {
                                        const tx = db.transactions.find(t => t.id === item.id);
                                        if (tx) onEditTransaction(tx);
                                      }}
                                    >
                                      Modifica
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="item-action-link"
                                    onClick={() =>
                                      run(() =>
                                        onActions([
                                          { operation: 'delete', collection: 'transactions', id: item.id, data: {} },
                                        ])
                                      )
                                    }
                                  >
                                    {item.kind === 'charge' ? 'Elimina' : 'Annulla'}
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    className="item-action-link"
                                    onClick={() => {
                                      const scheduled = (db.scheduledPayments || []).find(p => p.id === item.id);
                                      if (scheduled) setEditingScheduled({ debt: d, scheduled });
                                    }}
                                  >
                                    Modifica
                                  </button>
                                  <button
                                    type="button"
                                    className="item-action-link pay"
                                    onClick={() => {
                                      const scheduled = (db.scheduledPayments || []).find(p => p.id === item.id);
                                      setForm({ debt: d, scheduled });
                                    }}
                                  >
                                    Segna pagato
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        ))}
                      {!pending.length && !paid.length && !cardCharges.length && (
                        <p className="debt-accordion-empty">
                          Nessun pagamento o scadenza registrata per questo debito.
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          });
          })()}
        </div>
      </div>

      {/* Registro Globale Storico (espandibile su richiesta) */}
      <div className="debt-global-ledger-section">
        <button
          type="button"
          className="debt-global-ledger-toggle"
          onClick={() => setShowGlobalLedger(prev => !prev)}
        >
          <div className="toggle-left">
            <History size={16} />
            <span>Registro storico globale ({visible.length} registrazioni)</span>
          </div>
          <div className="toggle-right">
            <span className="toggle-sub">
              Rate pagate {money(installments.paid)} · Da pagare {money(installments.due)}
            </span>
            {showGlobalLedger ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </div>
        </button>

        {showGlobalLedger && (
          <section className="card debt-ledger">
            <div className="between">
              <div>
                <h2>Tutti i pagamenti e scadenze</h2>
                <p>Le rate da pagare non entrano nelle uscite finché non registri il pagamento.</p>
              </div>
              <button className="secondary" onClick={exportHistory}>
                <Download size={14} /> Esporta CSV
              </button>
            </div>
            <div className="ledger-filters">
              <label>
                Debito
                <select
                  aria-label="Filtra debito"
                  value={filter}
                  onChange={e => setFilter(e.target.value)}
                >
                  <option value="">Tutti i debiti</option>
                  {db.debts.map(d => (
                    <option key={d.id} value={d.id}>
                      {d.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Stato
                <select
                  aria-label="Filtra pagamenti"
                  value={status}
                  onChange={e => setStatus(e.target.value)}
                >
                  <option value="all">Tutti</option>
                  <option value="paid">Pagati</option>
                  <option value="pending">Da pagare</option>
                </select>
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={period}
                  onChange={e => setPeriod(e.target.checked)}
                />{' '}
                Solo mese selezionato
              </label>
              <span>{visible.length} registrazioni</span>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Data</th>
                    <th>Debito</th>
                    <th>Descrizione</th>
                    <th>Importo</th>
                    <th>Stato</th>
                    <th>Azioni</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map(r => (
                    <tr key={r.id}>
                      <td>{fmt(r.date)}</td>
                      <td>{db.debts.find(d => d.id === r.debtId)?.title || 'Debito rimosso'}</td>
                      <td>{r.description}</td>
                      <td>{money(r.amount)}</td>
                      <td>
                        <span
                          className={`ledger-status ${
                            r.paid ? 'paid' : r.date < today ? 'overdue' : ''
                          }`}
                        >
                          {r.paid ? 'Pagato' : r.date < today ? 'Scaduto · da pagare' : 'Da pagare'}
                        </span>
                      </td>
                      <td>
                        {r.paid ? (
                          <>
                            {onEditTransaction && (
                              <button
                                className="text-button"
                                onClick={() => {
                                  const tx = db.transactions.find(t => t.id === r.id);
                                  if (tx) onEditTransaction(tx);
                                }}
                              >
                                <Pencil size={13} /> Modifica
                              </button>
                            )}
                            <button
                              className="text-button"
                              onClick={() =>
                                run(() => {
                                  onActions([{ operation: 'delete', collection: 'transactions', id: r.id, data: {} }]);
                                })
                              }
                            >
                              Annulla pagamento
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              className="text-button"
                              onClick={() => {
                                const debt = db.debts.find(d => d.id === r.debtId);
                                if (debt)
                                  setForm({
                                    debt,
                                    scheduled: (db.scheduledPayments || []).find(p => p.id === r.id),
                                  });
                              }}
                            >
                              <Check size={13} /> Segna pagato
                            </button>
                            <button
                              aria-label={`Modifica rata ${r.description}`}
                              onClick={() => {
                                const debt = db.debts.find(d => d.id === r.debtId);
                                const scheduled = (db.scheduledPayments || []).find(p => p.id === r.id);
                                if (debt && scheduled) setEditingScheduled({ debt, scheduled });
                              }}
                            >
                              <Pencil size={13} />
                            </button>
                            <button
                              aria-label={`Elimina rata ${r.description}`}
                              onClick={() =>
                                run(() => {
                                  onActions([
                                    { operation: 'delete', collection: 'scheduledPayments', id: r.id, data: {} },
                                  ]);
                                })
                              }
                            >
                              <Trash2 size={13} />
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!visible.length && (
                <p className="ledger-empty">
                  Nessun pagamento o scadenza per questo filtro. Registra un pagamento oppure pianifica una rata.
                </p>
              )}
            </div>
          </section>
        )}
      </div>

      {editingScheduled && (
        <NativeModalDialog
          className="modal-backdrop forma-native-dialog"
          ariaLabel="Modifica rata pianificata"
          onClose={() => setEditingScheduled(null)}
        >
          <section className="modal card">
            <div className="between">
              <h2>Modifica rata</h2>
              <button type="button" onClick={() => setEditingScheduled(null)} aria-label="Chiudi modifica rata">
                ×
              </button>
            </div>
            <p>
              {editingScheduled.debt.title} · Residuo {money(editingScheduled.debt.remaining)}
            </p>
            <form key={editingScheduled.scheduled.id} onSubmit={saveEditedScheduled}>
              <label>
                Descrizione
                <input
                  name="description"
                  type="text"
                  maxLength={200}
                  required
                  defaultValue={editingScheduled.scheduled.description}
                />
              </label>
              <label>
                Importo (£)
                <input
                  name="amount"
                  type="number"
                  min="0.01"
                  max={editingScheduled.debt.remaining}
                  step="0.01"
                  required
                  defaultValue={editingScheduled.scheduled.amount}
                />
              </label>
              <label>
                Scadenza
                <input
                  name="date"
                  type="date"
                  required
                  defaultValue={editingScheduled.scheduled.date}
                />
              </label>
              <button className="primary submit" type="submit">
                <Check size={15} /> Salva modifiche
              </button>
            </form>
          </section>
        </NativeModalDialog>
      )}

      {form && (
        <NativeModalDialog
          className="modal-backdrop forma-native-dialog"
          ariaLabel={form.plan ? 'Pianifica rata' : 'Registra pagamento'}
          onClose={() => setForm(null)}
        >
          <section className="modal card">
            <div className="between">
              <h2>{form.plan ? 'Pianifica rata' : 'Registra pagamento'}</h2>
              <button type="button" onClick={() => setForm(null)} aria-label="Chiudi pagamento">
                ×
              </button>
            </div>
            <p>
              {form.debt.title} · Residuo {money(form.debt.remaining)}
            </p>
            <form onSubmit={save}>
              {!form.plan && (
                <label>
                  Collega a una rata
                  <select
                    aria-label="Rata da pagare"
                    value={form.scheduled?.id || form.scheduleId || ''}
                    onChange={e =>
                      setForm({ ...form, scheduled: undefined, scheduleId: e.target.value })
                    }
                  >
                    <option value="">Automatica · stesso mese e importo</option>
                    <option value="none">Pagamento aggiuntivo · nessuna rata</option>
                    {(db.scheduledPayments || [])
                      .filter(
                        p =>
                          p.debtId === form.debt.id &&
                          !db.transactions.some(t => t.scheduleId === p.id)
                      )
                      .sort((a, b) => a.date.localeCompare(b.date))
                      .map(p => (
                        <option key={p.id} value={p.id}>
                          {fmt(p.date)} · {money(p.amount)} · {p.description}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              {!form.plan && <label>
                Pagata da · conto o carta
                <select name="account" required defaultValue="" aria-label="Conto usato per il pagamento">
                  <option value="" disabled>Seleziona conto o carta</option>
                  {paymentAccounts.map(account => <option key={account} value={account}>{account}</option>)}
                </select>
              </label>}
              <label>
                Importo (£)
                {form.plan ? (
                  <input
                    name="amount"
                    type="number"
                    min="0.01"
                    max={form.debt.remaining}
                    step="0.01"
                    required
                    value={planAmount}
                    onChange={e => setPlanAmount(e.target.value)}
                  />
                ) : (
                  <input
                    key={form.scheduled?.id || form.scheduleId || 'manual'}
                    name="amount"
                    type="number"
                    min="0.01"
                    max={form.debt.remaining}
                    step="0.01"
                    required
                    readOnly={
                      !!form.scheduled || (!!form.scheduleId && form.scheduleId !== 'none')
                    }
                    defaultValue={
                      form.scheduled?.amount ||
                      (db.scheduledPayments || []).find(p => p.id === form.scheduleId)?.amount ||
                      Math.min(form.debt.installment, form.debt.remaining) ||
                      undefined
                    }
                  />
                )}
              </label>
              <label>
                {form.plan ? (planRecurring ? 'Prima scadenza (data iniziale)' : 'Scadenza') : 'Data pagamento'}
                {form.plan ? (
                  <input
                    aria-label="Scadenza rata"
                    name="date"
                    type="date"
                    required
                    value={planDate}
                    onChange={e => {
                      const nextStart = e.target.value;
                      setPlanDate(nextStart);
                      if (nextStart && (!planEndDate || planEndDate < nextStart)) {
                        setPlanEndDate(
                          computeSmartEndDate(nextStart, Number(planAmount), form.debt.remaining, planFrequency)
                        );
                      }
                    }}
                  />
                ) : (
                  <input
                    aria-label="Data pagamento"
                    name="date"
                    type="date"
                    required
                    defaultValue={today}
                  />
                )}
              </label>
              {form.plan && (
                <>
                  <label>
                    Descrizione
                    <input
                      name="description"
                      required
                      value={planDesc}
                      onChange={e => setPlanDesc(e.target.value)}
                      maxLength={200}
                    />
                  </label>

                  <div className="debt-recurrence-box">
                    <button
                      type="button"
                      className={`debt-recurrence-toggle ${planRecurring ? 'active' : ''}`}
                      aria-pressed={planRecurring}
                      onClick={() => {
                        const next = !planRecurring;
                        setPlanRecurring(next);
                        if (next && (!planEndDate || planEndDate < planDate)) {
                          setPlanEndDate(
                            computeSmartEndDate(planDate, Number(planAmount), form.debt.remaining, planFrequency)
                          );
                        }
                      }}
                    >
                      <Repeat size={14} />
                      <span>Rata ricorrente</span>
                      <em className="debt-recurrence-state">{planRecurring ? 'Attiva' : 'Singola'}</em>
                    </button>

                    {planRecurring && (
                      <div className="debt-recurrence-fields">
                        <div className="debt-recurrence-grid">
                          <label>
                            Frequenza
                            <select
                              aria-label="Frequenza ricorrenza"
                              value={planFrequency}
                              onChange={e => {
                                const nextFreq = e.target.value as RecurrenceFrequency;
                                setPlanFrequency(nextFreq);
                                setPlanEndDate(
                                  computeSmartEndDate(planDate, Number(planAmount), form.debt.remaining, nextFreq)
                                );
                              }}
                            >
                              <option value="monthly">Mensile</option>
                              <option value="biweekly">Ogni 2 settimane</option>
                              <option value="weekly">Settimanale</option>
                              <option value="quarterly">Trimestrale</option>
                            </select>
                          </label>

                          <label>
                            Applicabile fino al
                            <input
                              aria-label="Data fine ricorrenza"
                              name="endDate"
                              type="date"
                              min={planDate}
                              required
                              value={planEndDate}
                              onChange={e => setPlanEndDate(e.target.value)}
                            />
                          </label>
                        </div>

                        <label className="debt-recurrence-check">
                          <input
                            type="checkbox"
                            checked={planCapRemaining}
                            onChange={e => setPlanCapRemaining(e.target.checked)}
                          />
                          <span>Ferma al residuo ({money(form.debt.remaining)}) adattando l’ultima rata</span>
                        </label>

                        {recurringPreview && (
                          <div
                            className={`debt-recurrence-preview ${recurringPreview.ok ? 'ok' : 'err'}`}
                            role="status"
                          >
                            {recurringPreview.ok ? (
                              <>
                                <strong>
                                  {recurringPreview.items.length}{' '}
                                  {recurringPreview.items.length === 1 ? 'rata' : 'rate'}
                                </strong>
                                <span>
                                  {' '}
                                  · dal {fmt(recurringPreview.items[0].date)} al{' '}
                                  {fmt(recurringPreview.items[recurringPreview.items.length - 1].date)} · Totale{' '}
                                  <b>{money(recurringPreview.total)}</b>
                                  {recurringPreview.items.length > 1 &&
                                    recurringPreview.items[recurringPreview.items.length - 1].amount !==
                                      recurringPreview.items[0].amount && (
                                      <>
                                        {' '}
                                        (ultima rata{' '}
                                        {money(recurringPreview.items[recurringPreview.items.length - 1].amount)})
                                      </>
                                    )}
                                </span>
                              </>
                            ) : (
                              <span>{recurringPreview.message}</span>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
              {error && <p role="alert">{error}</p>}
              <button className="primary submit">
                <CalendarDays size={16} />
                {form.plan
                  ? planRecurring && recurringPreview?.ok
                    ? `Salva ${recurringPreview.items.length} ${
                        recurringPreview.items.length === 1 ? 'scadenza' : 'scadenze'
                      }`
                    : 'Salva scadenza'
                  : 'Registra pagamento'}
              </button>
            </form>
          </section>
        </NativeModalDialog>
      )}

      {preview && (
        <NativeModalDialog
          className="modal-backdrop forma-native-dialog"
          ariaLabel="Importa storico debiti"
          lightDismiss={false}
          onClose={() => setPreview(null)}
        >
          <section className="modal card">
            <h2>Importa storico debiti</h2>
            <p>
              {preview.imported} registrazioni nuove · {preview.skipped} già presenti. I movimenti esistenti vengono conservati. Totali e residui saranno riconciliati con il foglio, includendo gli eventuali pagamenti aggiuntivi di Forma.
            </p>
            <div className="debt-info">
              {preview.db.debts.map(d => (
                <span key={d.id}>
                  {d.title}
                  <b>{money(d.remaining)} residui</b>
                </span>
              ))}
            </div>
            <button
              className="primary"
              onClick={() => {
                onChange(preview.db, `Importate ${preview.imported} registrazioni debiti`);
                setPreview(null);
              }}
            >
              Conferma importazione
            </button>
            <button className="secondary" onClick={() => setPreview(null)}>
              Annulla
            </button>
          </section>
        </NativeModalDialog>
      )}
    </>
  );
}

