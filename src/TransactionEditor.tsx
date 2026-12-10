import React, { useState, useMemo, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Plus,
  Check,
  Trash2,
  ArrowUpRight,
  ArrowDownLeft,
  CreditCard,
  Banknote,
  Repeat,
  Split,
} from 'lucide-react';
import { incomeSources, inferIncomeSource, validateFunding } from './incomeSources';
import { bankProviders } from './bankImport';
import {
  getAllAccountsWithBalances,
  detectCreditCardRepaymentTarget,
  getCreditCardNames,
  normalizeCardName,
} from './accountUtils';
import type { Database, FormaAction, IncomeSource, Transaction } from './types';

type EditorMode = 'expense' | 'income' | 'repay';

function getTodayLondon(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export default function TransactionEditor({
  db,
  initial,
  type,
  category,
  subcategory,
  month,
  year,
  date,
  onClose,
  onAction,
}: {
  db: Database;
  initial?: Transaction;
  type: Transaction['type'];
  category?: string;
  subcategory?: string;
  month: number;
  year: number;
  date?: string;
  onClose: () => void;
  onAction: (a: FormaAction[]) => unknown;
}) {
  const isEditing = Boolean(initial?.id);

  // Known accounts & credit cards
  const configuredCards = (db.bankStatements || []).map(s => s.account.trim()).filter(Boolean);
  const defaultBankCards = bankProviders.map(p => p.name);
  const cardsList = Array.from(new Set([...configuredCards, ...defaultBankCards]));
  const creditCardNames = useMemo(() => getCreditCardNames(db.bankStatements), [db.bankStatements]);
  const creditCardsWithBalances = useMemo(
    () => getAllAccountsWithBalances(db).filter(c => c.isCredit),
    [db]
  );

  const isCreditCard = (accName: string) => {
    const norm = normalizeCardName(accName);
    if (creditCardNames.some(c => normalizeCardName(c) === norm)) return true;
    const stmt = db.bankStatements?.find(s => normalizeCardName(s.account) === norm);
    return stmt?.creditLimit !== undefined;
  };

  const debitCardsList = cardsList.filter(c => !isCreditCard(c));
  const previousAccounts = Array.from(
    new Set(
      db.transactions
        .map(t => t.account?.trim())
        .filter(Boolean)
        .filter(
          a =>
            a !== 'Cash' &&
            a !== 'Conto principale' &&
            a !== 'Importato da Google Sheets' &&
            !cardsList.includes(a)
        )
    )
  );

  // Detect if initial transaction is a credit card repayment
  const detectedInitialTarget = useMemo(() => {
    if (initial?.targetAccount) return initial.targetAccount;
    if (initial && initial.id) {
      return detectCreditCardRepaymentTarget(initial, db.tags, db.debts, creditCardNames) || '';
    }
    return '';
  }, [initial, db.tags, db.debts, creditCardNames]);

  const initialMode: EditorMode =
    (initial?.type || type) === 'Income'
      ? 'income'
      : detectedInitialTarget
      ? 'repay'
      : 'expense';

  const [mode, setMode] = useState<EditorMode>(initialMode);
  const txType: Transaction['type'] = mode === 'income' ? 'Income' : 'Expense';

  const [selected, setSelected] = useState(initial?.tags[0] || category || '');
  const [sub, setSub] = useState(initial?.subcategoryId || subcategory || '');
  const [description, setDescription] = useState(initial?.description || '');
  const [amountStr, setAmountStr] = useState<string>(
    initial?.amount && initial.amount > 0 ? String(initial.amount) : ''
  );

  // Smart default date: today if viewing current month/year, otherwise 1st of viewed month
  const defaultDate = useMemo(() => {
    if (initial?.date) return initial.date;
    if (date) return date;
    const today = getTodayLondon();
    const viewedPrefix = `${year}-${String(month + 1).padStart(2, '0')}`;
    return today.startsWith(viewedPrefix) ? today : `${viewedPrefix}-01`;
  }, [initial?.date, date, year, month]);

  const [txDate, setTxDate] = useState(defaultDate);
  const [recurring, setRecurring] = useState(Boolean(initial?.recurring));
  const [error, setError] = useState('');
  const [addingSub, setAddingSub] = useState(false);
  const [subName, setSubName] = useState('');

  // Account selection
  const initialSource = initial ? inferIncomeSource(initial, db.tags) || '' : '';
  const rawInitialAccount = initial?.account || (initialSource === 'Tips' ? 'Cash' : 'Barclays');
  const normalizedInitialAccount =
    rawInitialAccount === 'Conto principale' ? 'Barclays' : rawInitialAccount;

  const quickAccounts = useMemo(() => {
    const ordered = ['Barclays', 'Cash', ...cardsList.filter(c => c !== 'Barclays'), ...previousAccounts];
    return Array.from(new Set(ordered));
  }, [cardsList, previousAccounts]);

  const repaySourceAccounts = useMemo(() => {
    const ordered = ['Barclays', 'Cash', ...debitCardsList.filter(c => c !== 'Barclays'), ...previousAccounts];
    return Array.from(new Set(ordered));
  }, [debitCardsList, previousAccounts]);

  const isInitialCustom = !quickAccounts.includes(normalizedInitialAccount);
  const [account, setAccount] = useState(
    isInitialCustom ? 'Barclays' : normalizedInitialAccount
  );
  const [isCustom, setIsCustom] = useState(isInitialCustom);
  const [customName, setCustomName] = useState(isInitialCustom ? normalizedInitialAccount : '');

  // Credit card target (for 'repay' mode)
  const [targetAccount, setTargetAccount] = useState<string>(
    detectedInitialTarget || creditCardsWithBalances[0]?.name || ''
  );

  // Income source (for 'income' mode)
  const [source, setSource] = useState<string>(initialSource);

  // Expense funding (single-chip or split mode)
  const initialFundingEntries = Object.entries(initial?.funding || {}).filter(
    ([, v]) => Number(v) > 0
  ) as [IncomeSource, number][];

  const [splitFunding, setSplitFunding] = useState<boolean>(initialFundingEntries.length > 1);
  const [singleSource, setSingleSource] = useState<IncomeSource | ''>(() => {
    if (initialFundingEntries.length === 1) return initialFundingEntries[0][0];
    if (initialFundingEntries.length > 1) return '';
    if (isEditing) return '';
    // Smart defaults for new expenses
    if (isCreditCard(normalizedInitialAccount)) return '';
    if (normalizedInitialAccount.toLowerCase() === 'cash') return 'Tips';
    return 'Salary';
  });
  const [fundingSplit, setFundingSplit] = useState<Partial<Record<IncomeSource, number>>>(
    initial?.funding || {}
  );

  const amountNum = Number(amountStr) || 0;
  const effectiveAccount = isCustom ? customName.trim() : account;
  const currentIsCredit = isCreditCard(effectiveAccount);
  const tag = db.tags.find(t => t.id === selected);

  const selectedCreditCardInfo = creditCardsWithBalances.find(
    c => normalizeCardName(c.name) === normalizeCardName(targetAccount)
  );

  function switchMode(nextMode: EditorMode) {
    setMode(nextMode);
    setError('');

    if (nextMode === 'repay') {
      // Ensure source account is a debit/cash account
      if (isCreditCard(account)) {
        setIsCustom(false);
        setAccount('Barclays');
        if (!splitFunding && !singleSource) setSingleSource('Salary');
      }
      // Ensure a credit card target is selected
      const chosenCard =
        targetAccount ||
        creditCardsWithBalances.find(c => (c.usedCredit || 0) > 0)?.name ||
        creditCardsWithBalances[0]?.name ||
        '';
      setTargetAccount(chosenCard);

      // Auto-select DEBITI category & matching subcategory if none chosen yet
      if (!selected) {
        const debtTag = db.tags.find(
          t => t.id === 'debt' || t.name.toLowerCase().includes('debit')
        );
        if (debtTag) {
          setSelected(debtTag.id);
          const matchSub = debtTag.subcategories?.find(
            s => normalizeCardName(s.name) === normalizeCardName(chosenCard)
          );
          if (matchSub) setSub(matchSub.id);
        }
      }
    } else if (nextMode === 'income') {
      if (isCreditCard(account)) {
        setIsCustom(false);
        setAccount('Barclays');
      }
    }
  }

  function handleSelectAccount(accName: string) {
    setIsCustom(false);
    setAccount(accName);

    if (mode === 'expense' && !splitFunding && !isEditing) {
      if (isCreditCard(accName)) {
        setSingleSource('');
      } else if (accName.toLowerCase() === 'cash') {
        setSingleSource('Tips');
      } else if (!singleSource) {
        setSingleSource('Salary');
      }
    }
  }

  function handleSelectRepayCard(cardName: string) {
    setTargetAccount(cardName);
    const debtTag = db.tags.find(
      t => t.id === 'debt' || t.name.toLowerCase().includes('debit')
    );
    if (debtTag && (!selected || selected === debtTag.id)) {
      setSelected(debtTag.id);
      const matchSub = debtTag.subcategories?.find(
        s => normalizeCardName(s.name) === normalizeCardName(cardName)
      );
      if (matchSub) setSub(matchSub.id);
    }
  }

  function addSub() {
    const name = subName.trim();
    if (!name || !tag) return;
    try {
      const id = crypto.randomUUID();
      onAction([
        {
          operation: 'update',
          collection: 'tags',
          id: tag.id,
          data: { subcategories: [...(tag.subcategories || []), { id, name }] },
        },
      ]);
      setSub(id);
      setError('');
      setAddingSub(false);
      setSubName('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Errore');
    }
  }

  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const finalAccount = isCustom ? customName.trim() || 'Barclays' : account;
    const numericAmount = Number(amountStr);

    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setError('Inserisci un importo valido maggiore di 0');
      return;
    }

    if (mode === 'repay' && !targetAccount) {
      setError('Seleziona la carta di credito da rimborsare');
      return;
    }

    const computedFunding =
      txType === 'Expense'
        ? splitFunding
          ? fundingSplit
          : singleSource
          ? { [singleSource]: numericAmount }
          : {}
        : {};

    const finalDescription =
      description.trim() || (mode === 'repay' && targetAccount ? `Rimborso ${targetAccount}` : '');

    try {
      onAction([
        {
          operation: isEditing ? 'update' : 'create',
          collection: 'transactions',
          id: isEditing ? initial?.id : undefined,
          data: {
            incomeSource: txType === 'Income' ? source || null : null,
            funding: txType === 'Expense' ? validateFunding(computedFunding, numericAmount) : {},
            type: txType,
            description: finalDescription,
            amount: numericAmount,
            date: txDate,
            account: finalAccount,
            targetAccount: mode === 'repay' ? targetAccount : null,
            recurring,
            tags: selected
              ? [selected, ...(initial?.tags.filter(id => id !== initial.tags[0] && id !== selected) || [])]
              : [],
            subcategoryId: sub || null,
          },
        },
      ]);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Controlla i dati');
    }
  }

  const ctaLabel = isEditing
    ? 'Salva modifiche'
    : mode === 'income'
    ? 'Salva entrata'
    : mode === 'repay'
    ? `Salva rimborso ${targetAccount || ''}`.trim()
    : 'Salva uscita';

  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <section
        className="modal card tx-modal"
        role="dialog"
        aria-modal="true"
        aria-label={isEditing ? 'Modifica movimento' : 'Nuovo movimento'}
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="tx-modal-header">
          <h2>{isEditing ? 'Modifica movimento' : 'Nuovo movimento'}</h2>
          <button type="button" className="round tx-close-btn" aria-label="Chiudi movimento" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <form onSubmit={save} className="tx-modal-form">
          {/* 1. Segmented 3-Mode Selector */}
          <div className="tx-mode-tabs" role="tablist" aria-label="Tipo movimento">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'expense'}
              className={`tx-mode-tab expense ${mode === 'expense' ? 'active' : ''}`}
              onClick={() => switchMode('expense')}
            >
              <ArrowUpRight size={14} />
              <span>Uscita</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'income'}
              className={`tx-mode-tab income ${mode === 'income' ? 'active' : ''}`}
              onClick={() => switchMode('income')}
            >
              <ArrowDownLeft size={14} />
              <span>Entrata</span>
            </button>
            {creditCardsWithBalances.length > 0 && (
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'repay'}
                className={`tx-mode-tab repay ${mode === 'repay' ? 'active' : ''}`}
                onClick={() => switchMode('repay')}
              >
                <CreditCard size={14} />
                <span>Paga carta</span>
              </button>
            )}
          </div>

          {/* 2. Hero Amount + Date Row */}
          <div className="tx-hero-row">
            <div className={`tx-amount-box ${mode}`}>
              <span className="tx-currency-prefix">£</span>
              <input
                name="amount"
                type="number"
                min="0.01"
                step="0.01"
                inputMode="decimal"
                placeholder="0.00"
                required
                autoFocus
                value={amountStr}
                onChange={e => setAmountStr(e.target.value)}
              />
            </div>

            <div className="tx-date-box">
              <span className="tx-field-caption">Data</span>
              <input
                name="date"
                type="date"
                required
                value={txDate}
                onChange={e => setTxDate(e.target.value)}
              />
            </div>
          </div>

          {/* 3. Account / Card Selection */}
          {mode === 'repay' ? (
            <div className="tx-repay-flow">
              <div className="tx-section-block">
                <span className="tx-field-caption">Da conto</span>
                <div className="tx-chip-row">
                  {repaySourceAccounts.map(accName => {
                    const active = !isCustom && account === accName;
                    return (
                      <button
                        type="button"
                        key={accName}
                        className={`tx-chip ${active ? 'active' : ''}`}
                        onClick={() => handleSelectAccount(accName)}
                      >
                        {accName === 'Cash' ? <Banknote size={12} /> : <CreditCard size={12} />}
                        <span>{accName}</span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    className={`tx-chip subtle ${isCustom ? 'active' : ''}`}
                    onClick={() => setIsCustom(true)}
                  >
                    + Altro
                  </button>
                </div>
              </div>

              <div className="tx-section-block">
                <div className="tx-label-between">
                  <span className="tx-field-caption">A carta di credito</span>
                  {selectedCreditCardInfo && (selectedCreditCardInfo.usedCredit || 0) > 0 && (
                    <button
                      type="button"
                      className="tx-quick-fill-link"
                      onClick={() => setAmountStr(String(selectedCreditCardInfo.usedCredit))}
                    >
                      Salda tutto (£{selectedCreditCardInfo.usedCredit!.toFixed(2)})
                    </button>
                  )}
                </div>
                <div className="tx-repay-cards-grid">
                  {creditCardsWithBalances.map(card => {
                    const active = normalizeCardName(targetAccount) === normalizeCardName(card.name);
                    const due = card.usedCredit || 0;
                    return (
                      <button
                        type="button"
                        key={card.id}
                        className={`tx-repay-card-btn ${active ? 'active' : ''}`}
                        onClick={() => handleSelectRepayCard(card.name)}
                      >
                        <div className="tx-repay-card-top">
                          <CreditCard size={13} />
                          <strong>{card.name}</strong>
                        </div>
                        <small className={due > 0 ? 'due' : 'paid'}>
                          {due > 0 ? `Debito £${due.toFixed(2)}` : 'Saldata (£0.00)'}
                        </small>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="tx-section-block">
              <div className="tx-label-between">
                <span className="tx-field-caption">
                  {mode === 'income' ? 'Accreditato su' : 'Pagato con'}
                </span>
                {currentIsCredit && mode === 'expense' && (
                  <span className="tx-inline-hint amber">Spesa a credito sulla carta</span>
                )}
              </div>
              <div className="tx-chip-row">
                {quickAccounts
                  .filter(a => mode !== 'income' || !isCreditCard(a) || a === account)
                  .map(accName => {
                    const active = !isCustom && account === accName;
                    const credit = isCreditCard(accName);
                    return (
                      <button
                        type="button"
                        key={accName}
                        className={`tx-chip ${active ? 'active' : ''} ${credit ? 'credit' : ''}`}
                        onClick={() => handleSelectAccount(accName)}
                      >
                        {accName === 'Cash' ? <Banknote size={12} /> : <CreditCard size={12} />}
                        <span>{accName}</span>
                        {credit && <em className="tx-mini-tag">CR</em>}
                      </button>
                    );
                  })}
                <button
                  type="button"
                  className={`tx-chip subtle ${isCustom ? 'active' : ''}`}
                  onClick={() => setIsCustom(true)}
                >
                  + Altro
                </button>
              </div>
            </div>
          )}

          {isCustom && (
            <input
              className="tx-slim-input"
              value={customName}
              placeholder="Nome conto personalizzato (es. Revolut, Monzo…)"
              maxLength={100}
              required
              onChange={e => setCustomName(e.target.value)}
            />
          )}

          {/* 4. Categoria & Sottocategoria (2 Columns) */}
          <div className="tx-two-col">
            <div className="tx-field-col">
              <span className="tx-field-caption">Categoria</span>
              <select
                value={selected}
                onChange={e => {
                  setSelected(e.target.value);
                  setSub('');
                }}
              >
                <option value="">Senza categoria</option>
                {db.tags.map(t => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="tx-field-col">
              <div className="tx-label-between">
                <span className="tx-field-caption">Sottocategoria</span>
                {tag && (
                  <div className="tx-sub-mini-actions">
                    <button
                      type="button"
                      title="Nuova sottocategoria"
                      aria-label="Crea sottocategoria"
                      onClick={() => setAddingSub(v => !v)}
                    >
                      <Plus size={12} />
                    </button>
                    {sub && (
                      <button
                        type="button"
                        title="Elimina sottocategoria"
                        aria-label="Elimina sottocategoria"
                        onClick={() => {
                          if (confirm('Eliminare questa sottocategoria? I movimenti saranno conservati.')) {
                            onAction([
                              {
                                operation: 'update',
                                collection: 'tags',
                                id: tag.id,
                                data: { subcategories: tag.subcategories?.filter(s => s.id !== sub) || [] },
                              },
                            ]);
                            setSub('');
                          }
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                )}
              </div>
              <select
                value={sub}
                disabled={!tag}
                onChange={e => {
                  const subId = e.target.value;
                  setSub(subId);
                  const subObj = tag?.subcategories?.find(s => s.id === subId);
                  const subNameLower = subObj?.name?.toLowerCase() || '';
                  if (subNameLower.includes('tip') || subNameLower.includes('mance') || subNameLower.includes('mancia')) {
                    setSource('Tips');
                    if (!isCustom) setAccount('Cash');
                  } else if (subNameLower.includes('salar') || subNameLower.includes('stipend')) {
                    setSource('Salary');
                    if (!isCustom && account === 'Cash') setAccount('Barclays');
                  }
                  if (mode === 'expense' && subObj?.name && !currentIsCredit) {
                    const matchedCard = creditCardNames.find(
                      name => normalizeCardName(subObj.name) === normalizeCardName(name)
                    );
                    if (matchedCard) {
                      setMode('repay');
                      setTargetAccount(matchedCard);
                    }
                  }
                }}
              >
                <option value="">Senza sottocategoria</option>
                {tag?.subcategories?.map(s => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {addingSub && (
            <div className="tx-inline-add-sub">
              <input
                aria-label="Nome sottocategoria"
                value={subName}
                maxLength={60}
                onChange={e => setSubName(e.target.value)}
                placeholder="Nuova sottocategoria…"
              />
              <button type="button" className="tx-inline-ok" onClick={addSub}>
                Crea
              </button>
              <button type="button" onClick={() => setAddingSub(false)}>
                Annulla
              </button>
            </div>
          )}

          {/* 5. Description */}
          <div className="tx-section-block">
            <span className="tx-field-caption">Descrizione</span>
            <input
              name="description"
              className="tx-slim-input"
              maxLength={100}
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder={
                mode === 'income'
                  ? 'Es. Stipendio, Mance settimana 1…'
                  : mode === 'repay'
                  ? `Es. Rimborso ${targetAccount || 'carta'}…`
                  : 'Es. Affitto, Spesa, Cena…'
              }
            />
          </div>

          {/* 6. Compact Funding / Income Source Row */}
          {mode === 'income' ? (
            <div className="tx-section-block">
              <span className="tx-field-caption">Fonte dell’entrata</span>
              <div className="tx-chip-row">
                {incomeSources.map(s => (
                  <button
                    type="button"
                    key={s}
                    className={`tx-chip ${source === s ? 'active' : ''}`}
                    onClick={() => {
                      setSource(s);
                      if (s === 'Tips' && !isCustom) {
                        setAccount('Cash');
                      } else if ((s === 'Salary' || s === 'Universal') && !isCustom && account === 'Cash') {
                        setAccount('Barclays');
                      }
                    }}
                  >
                    {s}
                  </button>
                ))}
                <button
                  type="button"
                  className={`tx-chip subtle ${source === '' ? 'active' : ''}`}
                  onClick={() => setSource('')}
                >
                  Altra
                </button>
              </div>
            </div>
          ) : (
            <div className="tx-section-block">
              <div className="tx-label-between">
                <span className="tx-field-caption">Coperta da entrata</span>
                <button
                  type="button"
                  className={`tx-split-toggle ${splitFunding ? 'active' : ''}`}
                  onClick={() => {
                    if (!splitFunding && singleSource && amountNum > 0) {
                      setFundingSplit({ [singleSource]: amountNum });
                    }
                    setSplitFunding(v => !v);
                  }}
                >
                  <Split size={11} />
                  <span>{splitFunding ? 'Usa fonte unica' : 'Dividi su più fonti'}</span>
                </button>
              </div>

              {!splitFunding ? (
                <div className="tx-chip-row">
                  {incomeSources.map(s => (
                    <button
                      type="button"
                      key={s}
                      className={`tx-chip ${singleSource === s ? 'active' : ''}`}
                      onClick={() => setSingleSource(s)}
                    >
                      {s}
                    </button>
                  ))}
                  <button
                    type="button"
                    className={`tx-chip subtle ${singleSource === '' ? 'active' : ''}`}
                    onClick={() => setSingleSource('')}
                  >
                    {currentIsCredit ? 'Nessuna (a credito)' : 'Nessuna'}
                  </button>
                </div>
              ) : (
                <div className="tx-split-inputs">
                  {incomeSources.map(s => (
                    <label key={s} className="tx-split-cell">
                      <span>{s} (£)</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="0"
                        value={fundingSplit[s] ?? ''}
                        onChange={e =>
                          setFundingSplit({ ...fundingSplit, [s]: Number(e.target.value) })
                        }
                      />
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}

          {error && (
            <p role="alert" className="tx-error-banner">
              {error}
            </p>
          )}

          {/* 7. Compact Footer: Recurring + Save CTA */}
          <div className="tx-modal-footer">
            <button
              type="button"
              className={`tx-recurring-toggle ${recurring ? 'active' : ''}`}
              aria-pressed={recurring}
              onClick={() => setRecurring(r => !r)}
            >
              <Repeat size={13} />
              <span>Ricorrente</span>
            </button>

            <button className={`primary tx-save-btn ${mode}`} type="submit">
              <Check size={16} />
              <span>{ctaLabel}</span>
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body
  );
}
