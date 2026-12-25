import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Search, X, Pencil } from 'lucide-react';
import MerchantMark from './MerchantMark';
import { sourceSummary, unassignedExpense } from './incomeSources';
import { countsInNetBalance } from './accountUtils';
import type { Database, IncomeSource, Tag, Transaction } from './types';

const money = (value: number) =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 2 }).format(value);

const fmtCompact = (value: number) => {
  const abs = Math.abs(value);
  const sign = value < 0 ? '−' : '';
  if (abs >= 1000) return `${sign}£${(abs / 1000).toFixed(1)}k`;
  return `${sign}£${Math.round(abs)}`;
};

const SHORT_MONTHS = ['GEN', 'FEB', 'MAR', 'APR', 'MAG', 'GIU', 'LUG', 'AGO', 'SET', 'OTT', 'NOV', 'DIC'];
const ALLOC_COLORS = ['#ccff33', '#38e2ff', '#9e7bff', '#ffb443', '#ff6b7a', '#3fe8b8'];

function readableColor(hex: string): string {
  const clean = (hex || '').replace('#', '');
  if (clean.length !== 6) return '#38e2ff';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (lum >= 90) return hex;
  const lift = (v: number) => Math.min(255, Math.round(v + (255 - v) * 0.48));
  return `rgb(${lift(r)}, ${lift(g)}, ${lift(b)})`;
}

function formatDayHeader(dateStr: string, todayStr: string, yesterdayStr: string): string {
  const d = new Date(`${dateStr}T12:00:00`);
  const shortDate = d
    .toLocaleDateString('it-IT', { day: 'numeric', month: 'short' })
    .toUpperCase();
  if (dateStr === todayStr) return `OGGI · ${shortDate}`;
  if (dateStr === yesterdayStr) return `IERI · ${shortDate}`;
  return shortDate;
}

const SOURCE_META: Record<IncomeSource, { title: string; icon: string }> = {
  Salary: { title: 'Salary · Barclays', icon: '💼' },
  Tips: { title: 'Tips · Cash', icon: '💵' },
  Universal: { title: 'Universal · Barclays', icon: '🏛️' },
};

type Props = {
  db: Database;
  month: number;
  year: number;
  period: string;
  onSelectMonth: (m: number) => void;
  onAdd: (categoryId?: string, subcategoryId?: string, type?: Transaction['type']) => void;
  onEdit: (transaction: Transaction) => void;
  onCategory: (tag?: Tag) => void;
};

export default function MobileMovementsView({
  db,
  month,
  year,
  period,
  onSelectMonth,
  onAdd,
  onEdit,
  onCategory,
}: Props) {
  const [selectedCat, setSelectedCat] = useState<string>('all');
  const [selectedSub, setSelectedSub] = useState<string>('all');
  const [flowFilter, setFlowFilter] = useState<'Both' | 'Income' | 'Expense'>('Both');
  const [mode, setMode] = useState<'feed' | 'alloc'>('feed');
  const [search, setSearch] = useState('');
  const activeMonthRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    activeMonthRef.current?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [month, year]);

  // Reset subcategory filter when category changes
  useEffect(() => {
    setSelectedSub('all');
  }, [selectedCat]);

  const periodPrefix = period === 'Anno' ? String(year) : `${year}-${String(month + 1).padStart(2, '0')}`;

  const periodTxs = useMemo(
    () => db.transactions.filter(t => t.date.startsWith(periodPrefix)),
    [db.transactions, periodPrefix]
  );

  const periodSavings = useMemo(
    () => (db.savingsEntries || []).filter(e => e.date.startsWith(periodPrefix)),
    [db.savingsEntries, periodPrefix]
  );

  const totalIncome = useMemo(
    () =>
      periodTxs
        .filter(t => countsInNetBalance(t, db.bankStatements, db.tags) && t.type === 'Income')
        .reduce((s, t) => s + t.amount, 0),
    [periodTxs, db.bankStatements, db.tags]
  );
  const totalExpense = useMemo(
    () =>
      periodTxs
        .filter(t => countsInNetBalance(t, db.bankStatements, db.tags) && t.type === 'Expense')
        .reduce((s, t) => s + t.amount, 0),
    [periodTxs, db.bankStatements, db.tags]
  );

  // 12 months pill strip
  const allMonths = useMemo(() => {
    return Array.from({ length: 12 }, (_, mIdx) => {
      const prefix = `${year}-${String(mIdx + 1).padStart(2, '0')}`;
      let mIn = 0;
      let mOut = 0;
      for (const row of db.transactions) {
        if (!countsInNetBalance(row, db.bankStatements, db.tags) || !row.date.startsWith(prefix)) continue;
        if (row.type === 'Income') mIn += row.amount;
        else if (row.type === 'Expense') mOut += row.amount;
      }
      return { index: mIdx, label: SHORT_MONTHS[mIdx], net: mIn - mOut };
    });
  }, [db.transactions, db.bankStatements, db.tags, year]);

  // Category carousel deck sorted by period spend descending
  const categoryCards = useMemo(() => {
    const expenseTags = db.tags.filter(t => t.name.trim().toLowerCase() !== 'income');
    return expenseTags
      .map(tag => {
        const spent = periodTxs
          .filter(t => !t.isGift && t.type === 'Expense' && t.tags.includes(tag.id))
          .reduce((s, t) => s + t.amount, 0);
        const count = periodTxs.filter(t => t.tags.includes(tag.id)).length;
        const pct = totalExpense > 0 ? Math.round((spent / totalExpense) * 100) : 0;
        return {
          tag,
          spent,
          count,
          pct,
          color: readableColor(tag.color),
        };
      })
      .sort((a, b) => b.spent - a.spent || b.count - a.count);
  }, [db.tags, periodTxs, totalExpense]);

  const activeTagObj = useMemo(
    () => (selectedCat === 'all' ? undefined : db.tags.find(t => t.id === selectedCat)),
    [db.tags, selectedCat]
  );

  const filteredTxs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return periodTxs
      .filter(t => {
        if (flowFilter !== 'Both' && t.type !== flowFilter) return false;
        if (selectedCat !== 'all' && !t.tags.includes(selectedCat)) return false;
        if (selectedSub !== 'all' && t.subcategoryId !== selectedSub) return false;
        if (q) {
          const tagNames = t.tags
            .map(id => db.tags.find(x => x.id === id)?.name || '')
            .join(' ')
            .toLowerCase();
          return (
            t.description.toLowerCase().includes(q) ||
            t.account.toLowerCase().includes(q) ||
            tagNames.includes(q) ||
            String(t.amount).includes(q)
          );
        }
        return true;
      })
      .toSorted((a, b) => b.date.localeCompare(a.date));
  }, [periodTxs, flowFilter, selectedCat, selectedSub, search, db.tags]);

  const { todayStr, yesterdayStr } = useMemo(() => {
    const now = new Date();
    const fmt = (d: Date) =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/London',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(d);
    const y = new Date(now.getTime() - 86_400_000);
    return { todayStr: fmt(now), yesterdayStr: fmt(y) };
  }, []);

  const groupedByDay = useMemo(() => {
    const map = new Map<string, Transaction[]>();
    for (const t of filteredTxs) {
      const list = map.get(t.date) || [];
      list.push(t);
      map.set(t.date, list);
    }
    return [...map.entries()].map(([date, rows]) => {
      const dayNet = rows.reduce((s, r) => s + (r.type === 'Income' ? r.amount : -r.amount), 0);
      return {
        date,
        label: formatDayHeader(date, todayStr, yesterdayStr),
        dayNet,
        rows,
      };
    });
  }, [filteredTxs, todayStr, yesterdayStr]);

  // Real income allocation breakdown for "Dove vanno le entrate"
  const allocationCards = useMemo(() => {
    const summaries = sourceSummary(periodTxs, db.tags, periodSavings);
    return summaries
      .filter(s => s.received > 0 || s.spent > 0)
      .map(summary => {
        const breakdown = new Map<string, { label: string; amount: number; color: string }>();
        // Expenses funded by this source
        for (const t of periodTxs) {
          if (t.type !== 'Expense') continue;
          const funded = t.funding?.[summary.source] || 0;
          if (funded <= 0) continue;
          const tag = db.tags.find(x => t.tags.includes(x.id));
          const key = tag?.id || 'other';
          const prev = breakdown.get(key) || {
            label: tag?.name || 'Altre spese',
            amount: 0,
            color: readableColor(tag?.color || '#ffb443'),
          };
          prev.amount += funded;
          breakdown.set(key, prev);
        }
        // Savings funded by this source
        const saved = periodSavings
          .filter(e => e.type === 'Deposit' && e.fundingSource === summary.source)
          .reduce((s, e) => s + e.amount, 0);
        if (saved > 0) {
          breakdown.set('__savings', { label: 'Risparmi', amount: saved, color: '#38e2ff' });
        }
        const items = [...breakdown.values()].sort((a, b) => b.amount - a.amount);
        return { ...summary, items };
      });
  }, [periodTxs, db.tags, periodSavings]);

  const totalUnassigned = useMemo(
    () => periodTxs.filter(t => t.type === 'Expense').reduce((s, t) => s + unassignedExpense(t), 0),
    [periodTxs]
  );

  function getTxTitle(row: Transaction): string {
    if (row.description.trim()) return row.description.trim();
    const tag = db.tags.find(t => row.tags.includes(t.id));
    const sub = tag?.subcategories?.find(s => s.id === row.subcategoryId)?.name;
    if (tag && sub) return `${tag.name} · ${sub}`;
    if (tag) return tag.name;
    return row.account || (row.type === 'Income' ? 'Entrata' : 'Uscita');
  }

  return (
    <div className="mmv-shell">
      {/* 12-Month Scrollable Pill Strip */}
      <div className="mgh-months mmv-months" role="tablist" aria-label="Mesi">
        {allMonths.map(m => {
          const isActive = period !== 'Anno' && m.index === month;
          return (
            <button
              key={m.index}
              ref={isActive ? activeMonthRef : undefined}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`mgh-month-pill ${isActive ? 'active' : ''}`}
              onClick={() => onSelectMonth(m.index)}
            >
              <span>{m.label}</span>
              <strong>{fmtCompact(m.net)}</strong>
            </button>
          );
        })}
      </div>

      {/* Compact Backlit Entrate / Uscite Flow Filter Bar */}
      <div className="mmv-flow-bar">
        <button
          type="button"
          className={`mmv-flow-half ${flowFilter === 'Income' ? 'is-active lime' : ''}`}
          onClick={() => setFlowFilter(f => (f === 'Income' ? 'Both' : 'Income'))}
        >
          <small>Entrate</small>
          <strong style={{ color: '#ccff33' }}>+{money(totalIncome)}</strong>
        </button>
        <div className="mmv-flow-div" />
        <button
          type="button"
          className={`mmv-flow-half right ${flowFilter === 'Expense' ? 'is-active coral' : ''}`}
          onClick={() => setFlowFilter(f => (f === 'Expense' ? 'Both' : 'Expense'))}
        >
          <small>Uscite</small>
          <strong style={{ color: '#ff6b7a' }}>−{money(totalExpense)}</strong>
        </button>
      </div>

      {/* Horizontal Swipeable Liquid Glass Category Deck */}
      <div className="mmv-cat-head">
        <span>Categorie · tocca per filtrare</span>
        <div className="mmv-cat-head-actions">
          {selectedCat !== 'all' && (
            <button type="button" className="mmv-link-btn" onClick={() => setSelectedCat('all')}>
              Tutte
            </button>
          )}
          <button type="button" className="mmv-cat-add-pill" onClick={() => onCategory(undefined)}>
            <Plus size={11} /> Categoria
          </button>
        </div>
      </div>

      <div className="mmv-cat-deck">
        <button
          type="button"
          className={`mmv-cat-card ${selectedCat === 'all' ? 'active' : ''}`}
          onClick={() => setSelectedCat('all')}
        >
          <div className="mmv-cm-top">
            <span className="mmv-cm-ico">⚡</span>
            <span className="mmv-cm-pct">100%</span>
          </div>
          <div className="mmv-cm-name">Tutte</div>
          <div className="mmv-cm-val">{fmtCompact(totalExpense)}</div>
          <div className="mmv-cm-bar">
            <i style={{ width: '100%', background: 'linear-gradient(90deg, #ccff33, #38e2ff)' }} />
          </div>
        </button>

        {categoryCards.map(({ tag, spent, pct, color }) => {
          const isActive = selectedCat === tag.id;
          const isEmoji = tag.image && !tag.image.startsWith('data:');
          return (
            <div
              key={tag.id}
              role="button"
              tabIndex={0}
              className={`mmv-cat-card ${isActive ? 'active' : ''}`}
              onClick={() => setSelectedCat(isActive ? 'all' : tag.id)}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSelectedCat(isActive ? 'all' : tag.id);
                }
              }}
            >
              <div className="mmv-cm-top">
                {tag.image?.startsWith('data:') ? (
                  <img src={tag.image} alt="" className="mmv-cm-img" loading="lazy" decoding="async" />
                ) : (
                  <span className="mmv-cm-ico">{isEmoji ? tag.image : '●'}</span>
                )}
                <span className="mmv-cm-pct">{pct}%</span>
              </div>
              <div className="mmv-cm-name">{tag.name}</div>
              <div className="mmv-cm-val" style={{ color: isActive ? '#fff' : color }}>
                {fmtCompact(spent)}
              </div>
              <div className="mmv-cm-bar">
                <i style={{ width: `${Math.max(spent > 0 ? 12 : 0, pct)}%`, background: color }} />
              </div>
              {isActive && (
                <button
                  type="button"
                  className="mmv-cm-edit"
                  aria-label={`Modifica categoria ${tag.name}`}
                  onClick={e => {
                    e.stopPropagation();
                    onCategory(tag);
                  }}
                >
                  <Pencil size={10} />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Subcategories & Quick Add in Active Category */}
      {activeTagObj && (
        <div className="mmv-sub-bar">
          <div className="mmv-sub-chips">
            <button
              type="button"
              className={`mmv-sub-chip ${selectedSub === 'all' ? 'active' : ''}`}
              onClick={() => setSelectedSub('all')}
            >
              Tutte ({activeTagObj.name})
            </button>
            {(activeTagObj.subcategories || []).map(sub => (
              <button
                key={sub.id}
                type="button"
                className={`mmv-sub-chip ${selectedSub === sub.id ? 'active' : ''}`}
                onClick={() => setSelectedSub(selectedSub === sub.id ? 'all' : sub.id)}
              >
                {sub.name}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="mmv-quick-in-cat"
            onClick={() =>
              onAdd(activeTagObj.id, selectedSub === 'all' ? undefined : selectedSub, 'Expense')
            }
          >
            <Plus size={12} /> In {activeTagObj.name}
          </button>
        </div>
      )}

      {/* Mode Switch: Movimenti live <-> Dove vanno le entrate */}
      <div className="mmv-mode-switch" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'feed'}
          className={mode === 'feed' ? 'active' : ''}
          onClick={() => setMode('feed')}
        >
          Movimenti live ({filteredTxs.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'alloc'}
          className={mode === 'alloc' ? 'active' : ''}
          onClick={() => setMode('alloc')}
        >
          Dove vanno le entrate
        </button>
      </div>

      {mode === 'feed' ? (
        <>
          {/* Compact Liquid Glass Search */}
          <div className="mmv-search">
            <Search size={14} />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Cerca movimento, carta o categoria…"
            />
            {search && (
              <button type="button" className="mmv-search-clear" onClick={() => setSearch('')}>
                <X size={13} />
              </button>
            )}
          </div>

          {/* Day-Grouped Live Feed */}
          {groupedByDay.length ? (
            <div className="mmv-feed">
              {groupedByDay.map(group => (
                <div key={group.date} className="mmv-day-group">
                  <div className="mmv-day-hdr">
                    <span>{group.label}</span>
                    <strong className={group.dayNet >= 0 ? 'pos' : ''}>
                      {group.dayNet >= 0 ? '+' : '−'}
                      {money(Math.abs(group.dayNet))}
                    </strong>
                  </div>

                  {group.rows.map(row => {
                    const primaryTag = db.tags.find(t => row.tags.includes(t.id));
                    const tagColor = primaryTag ? readableColor(primaryTag.color) : '#94a3b8';
                    return (
                      <button
                        key={row.id}
                        type="button"
                        className="mmv-tx-card"
                        onClick={() => onEdit(row)}
                      >
                        <div className="mmv-tx-left">
                          <MerchantMark transaction={row} />
                          <div className="mmv-tx-info">
                            <b>
                              {getTxTitle(row)}
                              {row.isGift && <span className="tx-gift-badge">Regalo</span>}
                            </b>
                            <div className="mmv-tx-meta">
                              <span>{row.account}</span>
                              {primaryTag && (
                                <span className="mmv-tx-tag" style={{ color: tagColor }}>
                                  {primaryTag.name}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        <strong className={`mmv-tx-amt ${row.type === 'Income' ? 'inc' : ''}`}>
                          {row.type === 'Income' ? '+' : '−'}
                          {money(row.amount)}
                        </strong>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          ) : (
            <div className="mmv-empty-glass">
              <p>Nessun movimento trovato con questi filtri.</p>
              {(selectedCat !== 'all' || flowFilter !== 'Both' || search) && (
                <button
                  type="button"
                  className="mmv-reset-btn"
                  onClick={() => {
                    setSelectedCat('all');
                    setFlowFilter('Both');
                    setSearch('');
                  }}
                >
                  Mostra tutti i movimenti
                </button>
              )}
            </div>
          )}
        </>
      ) : (
        /* Dove vanno le entrate (Visual Liquid Glass Allocation Cards) */
        <div className="mmv-alloc-list">
          {allocationCards.length ? (
            allocationCards.map(card => {
              const meta = SOURCE_META[card.source];
              const base = Math.max(card.received, card.spent, 1);
              return (
                <section key={card.source} className="mmv-alloc-card">
                  <div className="mmv-alloc-head">
                    <strong>
                      {meta.icon} {meta.title}
                    </strong>
                    <span>+{money(card.received)}</span>
                  </div>

                  <div className="mmv-alloc-stack">
                    {card.items.map((item, idx) => (
                      <span
                        key={item.label}
                        style={{
                          width: `${Math.max(4, Math.round((item.amount / base) * 100))}%`,
                          background: item.color || ALLOC_COLORS[idx % ALLOC_COLORS.length],
                        }}
                      />
                    ))}
                    {card.remaining > 0 && (
                      <span
                        style={{
                          width: `${Math.max(4, Math.round((card.remaining / base) * 100))}%`,
                          background: 'rgba(255,255,255,0.14)',
                        }}
                      />
                    )}
                  </div>

                  {card.items.map(item => (
                    <div key={item.label} className="mmv-alloc-row">
                      <span>
                        <i style={{ background: item.color }} />
                        {item.label}
                      </span>
                      <strong>{money(item.amount)}</strong>
                    </div>
                  ))}

                  <div className="mmv-alloc-row remaining">
                    <span>
                      <i style={{ background: '#ccff33' }} />
                      Non ancora assegnato
                    </span>
                    <strong style={{ color: card.remaining >= 0 ? '#ccff33' : '#ff6b7a' }}>
                      {money(card.remaining)}
                    </strong>
                  </div>
                </section>
              );
            })
          ) : (
            <div className="mmv-empty-glass">
              <p>Nessuna entrata assegnata per questo periodo.</p>
            </div>
          )}

          {totalUnassigned > 0 && (
            <div className="mmv-alloc-note">
              Spese senza fonte assegnata nel periodo: <strong>{money(totalUnassigned)}</strong>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
