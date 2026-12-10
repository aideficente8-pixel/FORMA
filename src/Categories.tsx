import React, { useState, useMemo, useEffect, type FormEvent } from 'react';
import {
  Plus,
  Pencil,
  Trash2,
  ChevronDown,
  ChevronUp,
  Folder,
  Check,
  CalendarDays,
  Clock,
  X,
} from 'lucide-react';
import type { Database, Tag, Transaction, FormaAction } from './types';
import { debtPeriod } from './debtLedger';

const money = (n: number) =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(n);

const shortMonths = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];

function formatDatePill(d: string): string {
  const parts = d.split('-');
  if (parts.length < 3) return d;
  const idx = parseInt(parts[1], 10) - 1;
  return `${parts[2]} ${shortMonths[idx] || parts[1]}`;
}

export default function Categories({
  db,
  transactions,
  onAction,
  onAdd,
  onEdit,
  onCategory,
  mode = 'Both',
  debtSelection,
}: {
  db: Database;
  transactions: Transaction[];
  onAction: (a: FormaAction[]) => unknown;
  onAdd: (category?: string, subcategory?: string, type?: Transaction['type']) => void;
  onEdit: (t: Transaction) => void;
  onCategory: (t?: Tag) => void;
  mode?: 'Income' | 'Expense' | 'Both';
  debtSelection?: { year: number; month?: number };
}) {
  const [selectedId, setSelectedId] = useState<string>('');
  const [selectedSub, setSelectedSub] = useState<string>('');
  const [billFilter, setBillFilter] = useState<'all' | 'pending' | 'paid'>('all');
  const [showEmptyCats, setShowEmptyCats] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [addingSub, setAddingSub] = useState<boolean>(false);
  const [subName, setSubName] = useState<string>('');
  const [showAddBillForm, setShowAddBillForm] = useState<boolean>(false);

  const run = (a: FormaAction[]) => {
    try {
      onAction(a);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Controlla i dati');
    }
  };

  function addSub(t: Tag) {
    const name = subName.trim();
    if (!name) return;
    run([
      {
        operation: 'update',
        collection: 'tags',
        id: t.id,
        data: { subcategories: [...(t.subcategories || []), { id: crypto.randomUUID(), name }] },
      },
    ]);
    setSubName('');
    setAddingSub(false);
  }

  const installments =
    debtSelection && mode !== 'Income'
      ? debtPeriod(db, debtSelection.year, debtSelection.month)
      : undefined;

  const debtTag =
    installments &&
    (db.tags.find(t => t.id === 'debt') ||
      db.tags.find(t => t.name.trim().toLowerCase() === 'debiti'));

  const baseCategories =
    installments && !debtTag
      ? [...db.tags, { id: 'linked-debts', name: 'Debiti', color: '#6697ff' }]
      : db.tags;

  const debtCategoryId = installments ? debtTag?.id || 'linked-debts' : undefined;

  const matches = (x: Transaction, id: string) =>
    id === 'uncategorized'
      ? !x.tags.length && !(debtCategoryId && x.type === 'Expense' && x.debtId)
      : x.tags.includes(id) || (id === debtCategoryId && x.type === 'Expense' && !!x.debtId);

  // Build bills timeline items when debtCategoryId is active
  const billsData = useMemo(() => {
    if (!installments || !debtCategoryId || !debtSelection) return null;
    const allDebtTx = transactions.filter(x => matches(x, debtCategoryId));
    const rows = installments.scheduleRows.slice().sort((a, b) => a.date.localeCompare(b.date));
    const otherBills = allDebtTx.filter(
      x => x.type === 'Expense' && !rows.some(row => row.payment?.id === x.id)
    );

    const items = [
      ...rows.map(r => ({
        key: 'sched-' + r.id,
        kind: 'scheduled' as const,
        id: r.id,
        debtId: r.debtId,
        debtTitle: db.debts.find(d => d.id === r.debtId)?.title,
        description: r.description,
        amount: r.amount,
        date: r.date,
        isPaid: !!r.payment,
        paidDate: r.payment?.date,
        account: r.payment?.account,
        scheduledRow: r,
        expenseTx: undefined as Transaction | undefined,
      })),
      ...otherBills.map(b => {
        const sub = debtTag?.subcategories?.find(s => s.id === b.subcategoryId)?.name;
        const debtTitle = b.debtId ? db.debts.find(d => d.id === b.debtId)?.title : undefined;
        return {
          key: 'exp-' + b.id,
          kind: 'expense' as const,
          id: b.id,
          debtId: b.debtId,
          debtTitle,
          description: b.description || sub || debtTitle || 'Spesa fissa',
          amount: b.amount,
          date: b.date,
          isPaid: true,
          paidDate: b.date,
          account: b.account,
          scheduledRow: undefined,
          expenseTx: b,
        };
      }),
    ].sort((a, b) => a.date.localeCompare(b.date));

    const pendingCount = items.filter(i => !i.isPaid).length;
    const paidCount = items.length - pendingCount;
    const totalBills = items.reduce((s, i) => s + i.amount, 0);

    return {
      items,
      pendingCount,
      paidCount,
      totalBills,
      dueAmount: installments.due,
      activeDebts: db.debts.filter(d => d.remaining > 0),
    };
  }, [installments, debtCategoryId, debtSelection, transactions, db.debts, debtTag]);

  // Build regular categories list with computed totals
  const categoryItems = useMemo(() => {
    const rawList: Tag[] = [
      ...baseCategories,
      { id: 'uncategorized', name: 'Senza categoria', color: '#8c96aa' },
    ];

    return rawList
      .filter(t => t.id !== debtCategoryId)
      .filter(t => t.id !== 'uncategorized' || transactions.some(x => matches(x, t.id)))
      .filter(
        t =>
          mode === 'Both' ||
          t.id === 'uncategorized' ||
          !db.transactions.some(x => x.tags.includes(t.id)) ||
          db.transactions.some(x => x.tags.includes(t.id) && x.type === mode)
      )
      .map(t => {
        const all = transactions.filter(x => matches(x, t.id));
        const isIncomeCategory = t.name.trim().toLowerCase() === 'income';
        const total = all
          .filter(x => (isIncomeCategory ? x.type === 'Income' : x.type === 'Expense'))
          .reduce((s, x) => s + x.amount, 0);
        return { tag: t, all, isIncomeCategory, total };
      });
  }, [baseCategories, debtCategoryId, transactions, mode, db.transactions]);

  const activeCategories = useMemo(
    () =>
      categoryItems
        .filter(c => c.all.length > 0)
        .sort((a, b) => {
          if (a.isIncomeCategory && !b.isIncomeCategory) return -1;
          if (!a.isIncomeCategory && b.isIncomeCategory) return 1;
          return b.total - a.total;
        }),
    [categoryItems]
  );

  const emptyCategories = useMemo(
    () => categoryItems.filter(c => c.all.length === 0),
    [categoryItems]
  );

  // Pick a smart initial / fallback selection whenever the available list changes
  useEffect(() => {
    const validIds = new Set<string>();
    if (billsData && debtCategoryId) validIds.add(debtCategoryId);
    categoryItems.forEach(c => validIds.add(c.tag.id));

    if (selectedId && validIds.has(selectedId)) return;

    if (billsData && debtCategoryId && (billsData.pendingCount > 0 || activeCategories.length === 0)) {
      setSelectedId(debtCategoryId);
    } else if (activeCategories.length > 0) {
      setSelectedId(activeCategories[0].tag.id);
    } else if (billsData && debtCategoryId) {
      setSelectedId(debtCategoryId);
    } else if (emptyCategories.length > 0) {
      setSelectedId(emptyCategories[0].tag.id);
    }
  }, [selectedId, billsData, debtCategoryId, activeCategories, emptyCategories, categoryItems]);

  function handleSelectCategory(id: string) {
    setSelectedId(id);
    setSelectedSub('');
    setAddingSub(false);
    setShowAddBillForm(false);
  }

  function addBill(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    try {
      onAction([
        {
          operation: 'create',
          collection: 'scheduledPayments',
          data: {
            debtId: String(fields.get('debt')),
            description: String(fields.get('description')),
            amount: Number(fields.get('amount')),
            date: String(fields.get('date')),
          },
        },
      ]);
      setError('');
      form.reset();
      setShowAddBillForm(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Scadenza non salvata');
    }
  }

  function renderSymbol(t: Tag, size = 16) {
    if (t.image?.startsWith('data:') || t.image?.startsWith('http')) {
      return <img src={t.image} alt="" className="md-sym-img" />;
    }
    if (t.image) {
      return <span className="md-sym-emoji" aria-hidden="true">{t.image}</span>;
    }
    return <Folder size={size} />;
  }

  const isViewingBills = Boolean(billsData && debtCategoryId && selectedId === debtCategoryId);
  const selectedCategoryItem = !isViewingBills
    ? categoryItems.find(c => c.tag.id === selectedId) || activeCategories[0] || emptyCategories[0]
    : undefined;

  const filteredBills = useMemo(() => {
    if (!billsData) return [];
    if (billFilter === 'pending') return billsData.items.filter(i => !i.isPaid);
    if (billFilter === 'paid') return billsData.items.filter(i => i.isPaid);
    return billsData.items;
  }, [billsData, billFilter]);

  const filteredTx = useMemo(() => {
    if (!selectedCategoryItem) return [];
    const list = selectedSub
      ? selectedCategoryItem.all.filter(x => x.subcategoryId === selectedSub)
      : selectedCategoryItem.all;
    return list.slice().sort((a, b) => b.date.localeCompare(a.date));
  }, [selectedCategoryItem, selectedSub]);

  return (
    <div className="md-workspace-wrap">
      {error && (
        <p role="alert" className="ledger-error" style={{ marginBottom: 12 }}>
          {error}
        </p>
      )}

      <div className="md-workspace">
        {/* LEFT SIDEBAR: Categories Navigation */}
        <div className="card md-sidebar" role="navigation" aria-label="Elenco categorie">
          <div className="md-sidebar-head">
            <span>Categorie</span>
            <button
              type="button"
              className="md-sidebar-add-btn"
              onClick={() => onCategory(undefined)}
              title="Crea nuova categoria"
            >
              <Plus size={12} /> Nuova
            </button>
          </div>

          <div className="md-sidebar-list">
            {/* Fixed Bills & Scheduled Payments row */}
            {billsData && debtCategoryId && (
              <button
                type="button"
                className={`md-cat-row ${isViewingBills ? 'active' : ''}`}
                onClick={() => handleSelectCategory(debtCategoryId)}
              >
                <div className="md-cat-left">
                  <div className="md-cat-ico bills">
                    <CalendarDays size={15} />
                  </div>
                  <div className="md-cat-meta">
                    <b>Scadenze & Fisse</b>
                    <small className={billsData.pendingCount > 0 ? 'amber' : 'green'}>
                      {billsData.pendingCount > 0
                        ? `${billsData.pendingCount} in sospeso`
                        : `Tutte saldate (${billsData.paidCount})`}
                    </small>
                  </div>
                </div>
                <span className={`md-cat-amt ${billsData.pendingCount > 0 ? 'amber' : ''}`}>
                  {money(billsData.totalBills)}
                </span>
              </button>
            )}

            {/* Active categories with movements */}
            {activeCategories.map(item => {
              const t = item.tag;
              const isSelected = selectedId === t.id;
              return (
                <button
                  type="button"
                  key={t.id}
                  className={`md-cat-row ${isSelected ? 'active' : ''}`}
                  onClick={() => handleSelectCategory(t.id)}
                >
                  <div className="md-cat-left">
                    <div
                      className="md-cat-ico"
                      style={{ background: `${t.color}22`, color: t.color }}
                    >
                      {renderSymbol(t, 15)}
                    </div>
                    <div className="md-cat-meta">
                      <b>{t.name}</b>
                      <small>
                        {item.all.length} {item.all.length === 1 ? 'movimento' : 'movimenti'}
                      </small>
                    </div>
                  </div>
                  <span className={`md-cat-amt ${item.isIncomeCategory ? 'green' : ''}`}>
                    {item.isIncomeCategory ? '+' : ''}
                    {money(item.total)}
                  </span>
                </button>
              );
            })}

            {/* Empty categories collapsed toggle */}
            {emptyCategories.length > 0 && (
              <div className="md-empty-section">
                <button
                  type="button"
                  className="md-empty-toggle"
                  aria-expanded={showEmptyCats}
                  onClick={() => setShowEmptyCats(v => !v)}
                >
                  <span>
                    Altre {emptyCategories.length}{' '}
                    {emptyCategories.length === 1 ? 'categoria' : 'categorie'} a £0.00
                  </span>
                  {showEmptyCats ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>

                {showEmptyCats && (
                  <div className="md-empty-list">
                    {emptyCategories.map(item => {
                      const t = item.tag;
                      const isSelected = selectedId === t.id;
                      return (
                        <button
                          type="button"
                          key={t.id}
                          className={`md-cat-row is-empty ${isSelected ? 'active' : ''}`}
                          onClick={() => handleSelectCategory(t.id)}
                        >
                          <div className="md-cat-left">
                            <div
                              className="md-cat-ico"
                              style={{ background: `${t.color}18`, color: t.color }}
                            >
                              {renderSymbol(t, 14)}
                            </div>
                            <div className="md-cat-meta">
                              <b>{t.name}</b>
                              <small>0 movimenti</small>
                            </div>
                          </div>
                          <span className="md-cat-amt muted">£0.00</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT PANEL: Fixed Detail View */}
        <section className="card md-detail">
          {isViewingBills && billsData && debtSelection ? (
            <>
              <header className="md-detail-header">
                <div className="md-detail-title">
                  <div className="md-detail-ico bills">
                    <CalendarDays size={20} />
                  </div>
                  <div>
                    <h2>Scadenze & Spese Fisse</h2>
                    <p>
                      {billsData.items.length} voci nel periodo ·{' '}
                      {billsData.pendingCount > 0 ? (
                        <span className="text-amber">
                          {billsData.pendingCount} in sospeso ({money(billsData.dueAmount)})
                        </span>
                      ) : (
                        <span className="text-green">Tutte saldate ✓</span>
                      )}
                    </p>
                  </div>
                </div>

                <div className="md-detail-right">
                  <strong className="md-detail-total">{money(billsData.totalBills)}</strong>
                  <div className="md-detail-actions">
                    {billsData.activeDebts.length > 0 && (
                      <button
                        type="button"
                        className="secondary md-btn-sm"
                        onClick={() => setShowAddBillForm(v => !v)}
                      >
                        <Plus size={14} /> Rata
                      </button>
                    )}
                    {debtTag && (
                      <button
                        type="button"
                        className="primary md-btn-sm"
                        onClick={() => onAdd(debtTag.id, undefined, 'Expense')}
                      >
                        <Plus size={14} /> Spesa fissa
                      </button>
                    )}
                  </div>
                </div>
              </header>

              {/* Inline Add Scheduled Payment Form */}
              {showAddBillForm && billsData.activeDebts.length > 0 && (
                <form className="md-bill-form" onSubmit={addBill}>
                  <input
                    name="description"
                    aria-label="Descrizione rata"
                    placeholder="Descrizione rata (es. Rata Klarna)"
                    required
                    maxLength={200}
                  />
                  <input
                    name="amount"
                    aria-label="Importo rata in sterline"
                    placeholder="Importo (£)"
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                  />
                  <select name="debt" aria-label="Debito collegato" required>
                    <option value="">Scegli debito</option>
                    {billsData.activeDebts.map(debt => (
                      <option key={debt.id} value={debt.id}>
                        {debt.title}
                      </option>
                    ))}
                  </select>
                  <input
                    name="date"
                    aria-label="Scadenza"
                    type="date"
                    required
                    defaultValue={
                      debtSelection.month === undefined
                        ? ''
                        : `${debtSelection.year}-${String(debtSelection.month + 1).padStart(2, '0')}-15`
                    }
                  />
                  <button className="primary md-btn-sm" type="submit">
                    <Check size={14} /> Salva
                  </button>
                  <button
                    type="button"
                    className="secondary md-btn-sm"
                    onClick={() => setShowAddBillForm(false)}
                  >
                    Annulla
                  </button>
                </form>
              )}

              {/* Status Filter Pills */}
              <div className="md-sub-chips">
                <button
                  type="button"
                  className={`md-chip ${billFilter === 'all' ? 'active' : ''}`}
                  onClick={() => setBillFilter('all')}
                >
                  Tutte ({billsData.items.length})
                </button>
                <button
                  type="button"
                  className={`md-chip ${billFilter === 'pending' ? 'active' : ''}`}
                  onClick={() => setBillFilter('pending')}
                >
                  In sospeso ({billsData.pendingCount})
                </button>
                <button
                  type="button"
                  className={`md-chip ${billFilter === 'paid' ? 'active' : ''}`}
                  onClick={() => setBillFilter('paid')}
                >
                  Saldate ({billsData.paidCount})
                </button>
              </div>

              {/* Bills List */}
              <div className="md-rows">
                {filteredBills.length > 0 ? (
                  filteredBills.map(item => (
                    <div
                      key={item.key}
                      className={`md-tx-row ${item.isPaid ? '' : 'is-pending'}`}
                    >
                      <div className="md-tx-left">
                        <span className="md-date-pill">{formatDatePill(item.date)}</span>
                        <div className="md-tx-info">
                          <b>
                            {item.debtTitle && !item.description.toLowerCase().includes(item.debtTitle.toLowerCase())
                              ? `${item.debtTitle} · ${item.description}`
                              : item.description}
                          </b>
                          <small>
                            <span className={`md-status-pill ${item.isPaid ? 'paid' : 'due'}`}>
                              {item.isPaid ? '✓ Pagata' : '⏳ In scadenza'}
                            </span>
                            {item.account && <span>{item.account}</span>}
                            {item.isPaid && item.paidDate && item.paidDate !== item.date && (
                              <span>saldata il {formatDatePill(item.paidDate)}</span>
                            )}
                          </small>
                        </div>
                      </div>

                      <div className="md-tx-right">
                        <strong className="md-tx-amount">{money(item.amount)}</strong>

                        {item.kind === 'scheduled' ? (
                          <>
                            <button
                              type="button"
                              className={`md-pay-btn ${item.isPaid ? 'paid' : 'pending'}`}
                              onClick={() => {
                                if (item.isPaid) {
                                  if (confirm('Annullare il pagamento e riaprire la rata?')) {
                                    run([
                                      {
                                        operation: 'delete',
                                        collection: 'transactions',
                                        id: item.scheduledRow!.payment!.id,
                                        data: {},
                                      },
                                    ]);
                                  }
                                } else {
                                  const date = window.prompt(
                                    `Data del pagamento di ${money(item.amount)} (AAAA-MM-GG)`,
                                    item.date
                                  );
                                  if (date !== null) {
                                    run([
                                      {
                                        operation: 'pay_debt',
                                        id: item.debtId!,
                                        data: {
                                          scheduleId: item.id,
                                          amount: item.amount,
                                          date,
                                        },
                                      },
                                    ]);
                                  }
                                }
                              }}
                            >
                              {item.isPaid ? <Check size={12} /> : <Clock size={12} />}
                              <span>{item.isPaid ? 'Saldata' : 'Paga ora'}</span>
                            </button>
                            <button
                              type="button"
                              className="md-icon-btn delete"
                              disabled={item.isPaid}
                              title="Elimina scadenza"
                              aria-label="Elimina scadenza"
                              onClick={() => {
                                if (confirm('Eliminare questa scadenza?')) {
                                  run([
                                    {
                                      operation: 'delete',
                                      collection: 'scheduledPayments',
                                      id: item.id,
                                      data: {},
                                    },
                                  ]);
                                }
                              }}
                            >
                              <Trash2 size={13} />
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="md-icon-btn"
                              title="Modifica spesa"
                              aria-label={`Modifica spesa ${item.description}`}
                              onClick={() => onEdit(item.expenseTx!)}
                            >
                              <Pencil size={13} />
                            </button>
                            <button
                              type="button"
                              className="md-icon-btn delete"
                              title="Elimina spesa"
                              aria-label={`Elimina spesa ${item.description}`}
                              onClick={() => {
                                if (
                                  item.debtId &&
                                  db.debts.some(d => d.id === item.debtId)
                                ) {
                                  if (
                                    confirm(
                                      'Annullare il pagamento storico e riaprire la rata alla stessa data?'
                                    )
                                  ) {
                                    run([
                                      {
                                        operation: 'delete',
                                        collection: 'transactions',
                                        id: item.id,
                                        data: {},
                                      },
                                      {
                                        operation: 'create',
                                        collection: 'scheduledPayments',
                                        data: {
                                          debtId: item.debtId,
                                          date: item.date,
                                          amount: item.amount,
                                          description: item.description,
                                          sourceId: item.expenseTx?.sourceId,
                                        },
                                      },
                                    ]);
                                  }
                                } else if (confirm(`Eliminare il movimento ${item.description}?`)) {
                                  run([
                                    {
                                      operation: 'delete',
                                      collection: 'transactions',
                                      id: item.id,
                                      data: {},
                                    },
                                  ]);
                                }
                              }}
                            >
                              <Trash2 size={13} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="md-empty-panel">
                    <CalendarDays size={28} />
                    <p>Nessuna voce trovata con questo filtro.</p>
                  </div>
                )}
              </div>
            </>
          ) : selectedCategoryItem ? (
            (() => {
              const t = selectedCategoryItem.tag;
              const isEditableCat = t.id !== 'uncategorized' && t.id !== 'linked-debts';
              const isInc = selectedCategoryItem.isIncomeCategory;

              return (
                <>
                  <header className="md-detail-header">
                    <div className="md-detail-title">
                      <div
                        className="md-detail-ico"
                        style={{ background: `${t.color}24`, color: t.color }}
                      >
                        {renderSymbol(t, 20)}
                      </div>
                      <div>
                        <div className="md-title-row">
                          <h2>{t.name}</h2>
                          {isEditableCat && (
                            <div className="md-cat-manage-icons">
                              <button
                                type="button"
                                className="md-icon-btn"
                                title="Modifica categoria"
                                aria-label={`Modifica categoria ${t.name}`}
                                onClick={() => onCategory(t)}
                              >
                                <Pencil size={13} />
                              </button>
                              <button
                                type="button"
                                className="md-icon-btn delete"
                                title="Elimina categoria"
                                aria-label={`Elimina categoria ${t.name}`}
                                onClick={() => {
                                  if (
                                    confirm(
                                      `Eliminare la categoria ${t.name}? I movimenti e gli importi saranno conservati.`
                                    )
                                  ) {
                                    run([
                                      {
                                        operation: 'delete',
                                        collection: 'tags',
                                        id: t.id,
                                        data: {},
                                      },
                                    ]);
                                    setSelectedId('');
                                  }
                                }}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          )}
                        </div>
                        <p>
                          {selectedCategoryItem.all.length}{' '}
                          {selectedCategoryItem.all.length === 1 ? 'movimento' : 'movimenti'} nel periodo
                        </p>
                      </div>
                    </div>

                    <div className="md-detail-right">
                      <strong className={`md-detail-total ${isInc ? 'green' : ''}`}>
                        {isInc ? '+' : ''}
                        {money(selectedCategoryItem.total)}
                      </strong>
                      <div className="md-detail-actions">
                        {mode !== 'Expense' && isInc && (
                          <button
                            type="button"
                            className="primary md-btn-sm"
                            onClick={() =>
                              onAdd(
                                isEditableCat ? t.id : undefined,
                                selectedSub || undefined,
                                'Income'
                              )
                            }
                          >
                            <Plus size={14} /> Entrata
                          </button>
                        )}
                        {mode !== 'Income' && (!isInc || mode === 'Expense') && (
                          <button
                            type="button"
                            className="primary md-btn-sm"
                            onClick={() =>
                              onAdd(
                                isEditableCat ? t.id : undefined,
                                selectedSub || undefined,
                                'Expense'
                              )
                            }
                          >
                            <Plus size={14} /> Uscita
                          </button>
                        )}
                      </div>
                    </div>
                  </header>

                  {/* Interactive Subcategory Filter Chips */}
                  {isEditableCat && (
                    <div className="md-sub-chips">
                      <button
                        type="button"
                        className={`md-chip ${selectedSub === '' ? 'active' : ''}`}
                        onClick={() => setSelectedSub('')}
                      >
                        Tutte ({selectedCategoryItem.all.length})
                      </button>
                      {(t.subcategories || []).map(s => {
                        const subCount = selectedCategoryItem.all.filter(
                          x => x.subcategoryId === s.id
                        ).length;
                        const active = selectedSub === s.id;
                        return (
                          <span key={s.id} className={`md-chip-wrap ${active ? 'active' : ''}`}>
                            <button
                              type="button"
                              className="md-chip-label"
                              onClick={() => setSelectedSub(active ? '' : s.id)}
                            >
                              {s.name}
                              {subCount > 0 ? ` (${subCount})` : ''}
                            </button>
                            <button
                              type="button"
                              className="md-chip-del"
                              title={`Elimina sottocategoria ${s.name}`}
                              aria-label={`Elimina sottocategoria ${s.name}`}
                              onClick={() => {
                                if (
                                  confirm(
                                    `Eliminare ${s.name}? I movimenti e gli importi saranno conservati.`
                                  )
                                ) {
                                  run([
                                    {
                                      operation: 'update',
                                      collection: 'tags',
                                      id: t.id,
                                      data: {
                                        subcategories: t.subcategories!.filter(x => x.id !== s.id),
                                      },
                                    },
                                  ]);
                                  if (selectedSub === s.id) setSelectedSub('');
                                }
                              }}
                            >
                              <X size={11} />
                            </button>
                          </span>
                        );
                      })}
                      <button
                        type="button"
                        className="md-chip add"
                        onClick={() => {
                          setAddingSub(v => !v);
                          setSubName('');
                        }}
                      >
                        <Plus size={11} /> Sottocategoria
                      </button>
                    </div>
                  )}

                  {addingSub && isEditableCat && (
                    <form
                      className="md-inline-sub-form"
                      onSubmit={e => {
                        e.preventDefault();
                        addSub(t);
                      }}
                    >
                      <input
                        autoFocus
                        aria-label="Nome sottocategoria"
                        value={subName}
                        onChange={e => setSubName(e.target.value)}
                        required
                        maxLength={60}
                        placeholder="Es. Stipendio, Affitto, Spesa…"
                      />
                      <button type="submit" className="primary md-btn-sm">
                        Crea
                      </button>
                      <button
                        type="button"
                        className="secondary md-btn-sm"
                        onClick={() => setAddingSub(false)}
                      >
                        Annulla
                      </button>
                    </form>
                  )}

                  {/* Transactions List */}
                  <div className="md-rows">
                    {filteredTx.length > 0 ? (
                      filteredTx.map(x => {
                        const subLabel = t.subcategories?.find(s => s.id === x.subcategoryId)?.name;
                        const displayTitle = x.description.trim() || subLabel || t.name;
                        const fundingKeys = Object.entries(x.funding || {})
                          .filter(([, v]) => Number(v) > 0)
                          .map(([k]) => k);

                        return (
                          <div className="md-tx-row" key={x.id}>
                            <div className="md-tx-left">
                              <span className="md-date-pill">{formatDatePill(x.date)}</span>
                              <div className="md-tx-info">
                                <b>{displayTitle}</b>
                                <small>
                                  {subLabel && x.description.trim() && (
                                    <span className="md-tag-pill">{subLabel}</span>
                                  )}
                                  <span>{x.account}</span>
                                  {fundingKeys.map(fk => (
                                    <span key={fk} className="md-tag-pill funding">
                                      {fk}
                                    </span>
                                  ))}
                                </small>
                              </div>
                            </div>

                            <div className="md-tx-right">
                              <strong className={`md-tx-amount ${x.type === 'Income' ? 'green' : ''}`}>
                                {x.type === 'Income' ? '+' : '−'}
                                {money(x.amount)}
                              </strong>
                              <button
                                type="button"
                                className="md-icon-btn"
                                title="Modifica movimento"
                                aria-label={`Modifica movimento ${displayTitle}`}
                                onClick={() => onEdit(x)}
                              >
                                <Pencil size={13} />
                              </button>
                              <button
                                type="button"
                                className="md-icon-btn delete"
                                title="Elimina movimento"
                                aria-label={`Elimina movimento ${displayTitle}`}
                                onClick={() => {
                                  if (confirm(`Eliminare il movimento ${displayTitle}?`)) {
                                    run([
                                      {
                                        operation: 'delete',
                                        collection: 'transactions',
                                        id: x.id,
                                        data: {},
                                      },
                                    ]);
                                  }
                                }}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      <div className="md-empty-panel">
                        <div
                          className="md-detail-ico"
                          style={{ background: `${t.color}20`, color: t.color }}
                        >
                          {renderSymbol(t, 20)}
                        </div>
                        <p>
                          Nessun movimento in <strong>{t.name}</strong>
                          {selectedSub ? ' per questa sottocategoria' : ' in questo periodo'}.
                        </p>
                        <button
                          type="button"
                          className="primary md-btn-sm"
                          onClick={() =>
                            onAdd(
                              isEditableCat ? t.id : undefined,
                              selectedSub || undefined,
                              isInc ? 'Income' : 'Expense'
                            )
                          }
                        >
                          <Plus size={14} /> Registra il primo movimento
                        </button>
                      </div>
                    )}
                  </div>
                </>
              );
            })()
          ) : (
            <div className="md-empty-panel">
              <p>Seleziona una categoria a sinistra per visualizzarne i movimenti.</p>
            </div>
          )}
        </section>
      </div>

      <p className="note" style={{ marginTop: 10 }}>
        I movimenti già associati a più categorie restano visibili in ciascuna. I totali generali li contano una sola volta.
      </p>
    </div>
  );
}
