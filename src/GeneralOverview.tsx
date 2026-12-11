import { useState, useMemo } from 'react';
import { ArrowDownLeft, ArrowUpRight, ChevronRight, Plus, PiggyBank, Wallet } from 'lucide-react';
import AccountCards from './AccountCards';
import MerchantMark from './MerchantMark';
import { savingsBalance } from './savings';
import { getAllAccountsWithBalances } from './accountUtils';
import type { Database, Transaction, BankStatement } from './types';

const money = (value: number) =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(value);

const fmtShort = (n: number) => {
  const abs = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  if (abs >= 1000) return `${sign}£${(abs / 1000).toFixed(1)}k`;
  return `${sign}£${Math.round(abs)}`;
};

const months = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];

function readableColor(hex: string): string {
  const clean = (hex || '').replace('#', '');
  if (clean.length !== 6) return '#60a5fa';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (lum >= 85) return hex;
  const lift = (v: number) => Math.min(255, Math.round(v + (255 - v) * 0.42));
  return `rgb(${lift(r)}, ${lift(g)}, ${lift(b)})`;
}

type Props = {
  db: Database;
  month: number;
  year: number;
  period: string;
  onNavigate: (view: string) => void;
  onEdit: (transaction: Transaction) => void;
  onAdd?: (type?: Transaction['type']) => void;
};

function MonthlyBars({
  transactions,
  year,
  activeMonth,
}: {
  transactions: Transaction[];
  year: number;
  activeMonth: number;
}) {
  const series = months.map((label, index) => {
    const prefix = `${year}-${String(index + 1).padStart(2, '0')}`;
    const rows = transactions.filter(row => row.date.startsWith(prefix));
    const amount = (type: string) =>
      rows.filter(row => row.type === type).reduce((total, row) => total + row.amount, 0);
    const inc = amount('Income');
    const exp = amount('Expense');
    return { label, index, income: inc, expense: exp, net: inc - exp };
  });
  const rawMax = Math.max(100, ...series.flatMap(row => [row.income, row.expense]));
  const step = 10 ** Math.floor(Math.log10(rawMax));
  const maximum = Math.ceil(rawMax / step) * step;

  return (
    <div className="ov-bars">
      <div className="ov-chart-legend">
        <span>
          <i style={{ background: '#ccff33' }} /> Entrate
        </span>
        <span>
          <i style={{ background: '#38e2ff' }} /> Uscite
        </span>
      </div>
      <div className="ov-chart-shell">
        <div className="ov-chart-y">
          {[1, 0.75, 0.5, 0.25, 0].map(ratio => (
            <span key={ratio}>{fmtShort(maximum * ratio)}</span>
          ))}
        </div>
        <div className="ov-chart-columns">
          {series.map(row => (
            <div
              className={`ov-chart-month ${row.index === activeMonth ? 'is-current' : ''}`}
              key={row.label}
            >
              <div className="ov-bar-tip">
                <div className="ov-tip-head">
                  {row.label} {year}
                </div>
                <div className="ov-tip-inc">Entrate: {money(row.income)}</div>
                <div className="ov-tip-exp">Uscite: {money(row.expense)}</div>
              </div>
              <div className="ov-chart-pair">
                <span
                  className="inc"
                  style={{ height: row.income > 0 ? `${Math.max(4, (row.income / maximum) * 100)}%` : '2%' }}
                />
                <span
                  className="exp"
                  style={{ height: row.expense > 0 ? `${Math.max(4, (row.expense / maximum) * 100)}%` : '2%' }}
                />
              </div>
              <small>{row.label}</small>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function GeneralOverview({
  db,
  month,
  year,
  period,
  onNavigate,
  onEdit,
  onAdd,
}: Props) {
  const [filter, setFilter] = useState<'All' | 'Income' | 'Expense'>('All');
  const key = period === 'Anno' ? String(year) : `${year}-${String(month + 1).padStart(2, '0')}`;
  const current = db.transactions.filter(row => row.date.startsWith(key));
  const total = (type: Transaction['type']) =>
    current.filter(row => row.type === type).reduce((sum, row) => sum + row.amount, 0);
  const income = total('Income');
  const expense = total('Expense');
  const net = income - expense;

  const debtTotal = db.debts.reduce((sum, d) => sum + d.total, 0);
  const remaining = db.debts.reduce((sum, debt) => sum + debt.remaining, 0);
  const debtPaidPct = debtTotal > 0 ? Math.round(((debtTotal - remaining) / debtTotal) * 100) : 0;

  const groups = new Map<string, { name: string; color: string; amount: number }>();
  for (const row of current.filter(row => row.type === 'Expense')) {
    const tag = db.tags.find(tag => row.tags.includes(tag.id));
    const id = tag?.id || 'none';
    const group = groups.get(id) || {
      name: tag?.name || 'Senza categoria',
      color: readableColor(tag?.color || '#94a3b8'),
      amount: 0,
    };
    group.amount += row.amount;
    groups.set(id, group);
  }
  const categories = [...groups.values()].sort((a, b) => b.amount - a.amount);
  const recent = current
    .filter(row => filter === 'All' || row.type === filter)
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date));

  const monthlyNet = months.map((_, index) =>
    db.transactions
      .filter(row => row.date.startsWith(`${year}-${String(index + 1).padStart(2, '0')}`))
      .reduce((sum, row) => sum + (row.type === 'Income' ? row.amount : -row.amount), 0)
  );
  const sparkMax = Math.max(1, ...monthlyNet.map(Math.abs));
  const link = (view: string, label: string) => (
    <button type="button" className="fin-arrow" aria-label={label} onClick={() => onNavigate(view)}>
      <ArrowUpRight size={15} />
    </button>
  );

  const accountsWithBalances = useMemo(() => getAllAccountsWithBalances(db), [db]);
  const liquidTotal = useMemo(
    () =>
      accountsWithBalances
        .filter(a => !a.isCredit)
        .reduce((s, a) => s + a.displayBalance, 0),
    [accountsWithBalances]
  );

  const overviewAccounts: (BankStatement & { usedDebt?: number })[] = accountsWithBalances.map(acc => ({
    account: acc.name,
    provider: acc.provider,
    balance: acc.displayBalance,
    usedDebt: acc.usedCredit ?? acc.rawBalance,
    creditLimit: acc.creditLimit,
    balanceDate: acc.latestDate,
    importedAt: new Date().toISOString(),
  }));

  function getTxTitle(row: Transaction): string {
    if (row.description.trim()) return row.description.trim();
    const tag = db.tags.find(t => row.tags.includes(t.id));
    const sub = tag?.subcategories?.find(s => s.id === row.subcategoryId)?.name;
    if (tag && sub) return `${tag.name} · ${sub}`;
    if (tag) return tag.name;
    return row.account || (row.type === 'Income' ? 'Entrata' : 'Uscita');
  }

  const savingsTotal = useMemo(() => savingsBalance(db), [db]);
  const savingsBarPct = Math.max(12, Math.min(100, income > 0 ? Math.round((savingsTotal / Math.max(income, 1000)) * 100) : 55));

  const heroSegments = useMemo(() => {
    const circ = 326;
    const gap = 4;
    const palette = ['#ccff33', '#38e2ff', '#9e7bff', '#ffb443'];
    const vals = categories.length
      ? [
          ...categories.slice(0, 3).map(c => c.amount),
          ...(categories.length > 3 ? [categories.slice(3).reduce((s, c) => s + c.amount, 0)] : []),
        ]
      : [42, 24, 18, 16];
    const sumVals = vals.reduce((s, n) => s + n, 0) || 1;
    const usable = circ - vals.length * gap;
    let off = 0;
    return vals.map((v, i) => {
      const len = Math.max(10, Math.round((v / sumVals) * usable));
      const item = { color: palette[i % palette.length], dash: `${len} ${circ - len}`, off: -off };
      off += len + gap;
      return item;
    });
  }, [categories]);

  return (
    <div className="fin-overview ov-velvet lg-desktop-home">
      {/* Column 1: Saldo Netto Hero + Andamento Mensile + Risparmi/DEBs */}
      <div className="fin-column fin-main-column">
        <section className="fin-panel fin-hero ov-hero-velvet lg-desktop-hero">
          <div className="fin-panel-heading">
            <h2>SALDO NETTO · {period === 'Anno' ? year : `${months[month].toUpperCase()} ${year}`}</h2>
            <div className="ov-hero-head-right">
              <span className="ov-liq-badge">
                Liquidità reale: <b>{money(liquidTotal)}</b>
              </span>
              {link('Year Overview', 'Apri analisi del saldo')}
            </div>
          </div>

          <div className="lg-desktop-hero-body">
            <div className="lg-desktop-ring-wrap">
              <svg viewBox="0 0 130 130" className="lg-desktop-ring-svg" aria-hidden="true">
                <circle cx="65" cy="65" r="52" fill="none" stroke="rgba(255,255,255,0.09)" strokeWidth="11" />
                {heroSegments.map((s, idx) => (
                  <circle
                    key={idx}
                    cx="65"
                    cy="65"
                    r="52"
                    fill="none"
                    stroke={s.color}
                    strokeWidth="11"
                    strokeDasharray={s.dash}
                    strokeDashoffset={s.off}
                  />
                ))}
              </svg>
              <div className="lg-desktop-ring-core">
                <small>NETTO</small>
                <span>{fmtShort(net)}</span>
              </div>
            </div>

            <div className="lg-desktop-hero-nums">
              <strong className="fin-hero-value">
                {net > 0 ? '+' : ''}
                {money(net)}
              </strong>
              <div className="lg-desktop-hero-pills">
                <span className="lg-hp-in">Entrate +{money(income)}</span>
                <span className="lg-hp-out">Uscite −{money(expense)}</span>
              </div>
            </div>
          </div>

          <div className="fin-spark" aria-hidden="true">
            {monthlyNet.map((value, index) => (
              <i
                key={index}
                className={index === month ? 'is-cur' : ''}
                style={{
                  height: `${4 + (Math.abs(value) / sparkMax) * 28}px`,
                  opacity: value < 0 ? 0.35 : index === month ? 1 : 0.65,
                }}
              />
            ))}
          </div>
        </section>

        <section className="fin-panel fin-trends">
          <div className="fin-panel-heading">
            <h2>Andamento mensile · {year}</h2>
            {link('Year Overview', 'Apri analisi annuale')}
          </div>
          <MonthlyBars transactions={db.transactions} year={year} activeMonth={month} />
        </section>

        <div className="fin-bottom-pair">
          <button type="button" className="fin-panel fin-saving ov-saving-velvet lg-kpi-saving" onClick={() => onNavigate('Risparmi')}>
            <span>
              <PiggyBank size={14} /> RISPARMI
            </span>
            <strong>{money(savingsTotal)}</strong>
            <div className="lg-inline-bar">
              <i style={{ width: `${savingsBarPct}%`, background: 'linear-gradient(90deg, #38e2ff, #ccff33)' }} />
            </div>
            <small>
              Totale accumulato <ChevronRight size={12} />
            </small>
          </button>

          <button type="button" className="fin-panel fin-debt ov-debt-velvet lg-kpi-debt" onClick={() => onNavigate('DEBS Manager')}>
            <span className="ov-debt-top">
              <span>
                <Wallet size={14} /> DEBS · RESIDUO
              </span>
              <em className="ov-debt-pct">{debtPaidPct}%</em>
            </span>
            <strong>{money(remaining)}</strong>
            <div className="lg-inline-bar">
              <i style={{ width: `${Math.max(8, debtPaidPct)}%`, background: 'linear-gradient(90deg, #9e7bff, #ffb443)' }} />
            </div>
            <small>
              {db.debts.filter(debt => debt.remaining > 0).length} piani attivi <ChevronRight size={12} />
            </small>
          </button>
        </div>
      </div>

      {/* Column 2: Entrate/Uscite Velvet + Distribuzione (£ + %) */}
      <div className="fin-column fin-metrics-column">
        <div className="fin-flow-pair">
          {(['Income', 'Expense'] as const).map(type => (
            <button
              type="button"
              className={`fin-panel fin-flow fin-flow-${type.toLowerCase()} ov-flow-velvet`}
              key={type}
              onClick={() => onNavigate('Monthly IN/OUT')}
            >
              <span>
                {type === 'Income' ? <ArrowDownLeft size={14} /> : <ArrowUpRight size={14} />}{' '}
                {type === 'Income' ? 'ENTRATE' : 'USCITE'} <ArrowUpRight size={14} />
              </span>
              <strong>
                {type === 'Income' ? '+' : ''}
                {money(type === 'Income' ? income : expense)}
              </strong>
              <small>{current.filter(row => row.type === type).length} movimenti nel periodo</small>
            </button>
          ))}
        </div>

        <section className="fin-panel fin-distribution">
          <div className="fin-panel-heading">
            <h2>Distribuzione spese</h2>
            {link('Monthly IN/OUT', 'Apri categorie di spesa')}
          </div>
          <div className="fin-gauge">
            <svg viewBox="0 0 240 130" aria-hidden="true">
              <path
                d="M 20 115 A 100 100 0 0 1 220 115"
                fill="none"
                stroke="#ffffff14"
                strokeWidth="7"
                strokeLinecap="round"
              />
              {categories.map((group, index) => {
                const start =
                  (categories.slice(0, index).reduce((sum, item) => sum + item.amount, 0) /
                    (expense || 1)) *
                  100;
                const share = (group.amount / (expense || 1)) * 100;
                return (
                  <path
                    key={group.name}
                    d="M 20 115 A 100 100 0 0 1 220 115"
                    pathLength="100"
                    fill="none"
                    stroke={group.color}
                    strokeWidth="7"
                    strokeLinecap="round"
                    strokeDasharray={`${Math.max(0, share - 2)} ${102 - share}`}
                    strokeDashoffset={-start}
                  />
                );
              })}
            </svg>
            <strong>{money(expense)}</strong>
          </div>

          <div className="fin-category-list">
            {categories.length ? (
              categories.map(group => (
                <div className="fin-category" key={group.name}>
                  <div>
                    <span>
                      <i style={{ background: group.color }} />
                      {group.name}
                    </span>
                    <span className="ov-cat-values">
                      <b>{money(group.amount)}</b>
                      <em>{expense ? ((group.amount / expense) * 100).toFixed(1) : '0'}%</em>
                    </span>
                  </div>
                  <div className="fin-mini-track">
                    <i
                      style={{
                        width: `${expense ? (group.amount / expense) * 100 : 0}%`,
                        background: group.color,
                      }}
                    />
                  </div>
                </div>
              ))
            ) : (
              <p className="fin-empty">Nessuna spesa nel periodo.</p>
            )}
          </div>
          {current.some(row => row.type === 'Expense' && row.tags.length > 1) && (
            <small className="fin-footnote">Grafico per prima categoria assegnata.</small>
          )}
        </section>
      </div>

      {/* Column 3: Virtual Card + Quick Switcher + Clean Transactions */}
      <div className="fin-column fin-right-column">
        <section className="fin-panel fin-account">
          <AccountCards accounts={overviewAccounts} onOpen={() => onNavigate('Carte e conti')} />
        </section>

        <section className="fin-panel fin-recent">
          <div className="fin-panel-heading">
            <h2>Transazioni recenti</h2>
            <button type="button" className="fin-text-link" onClick={() => onNavigate('Monthly IN/OUT')}>
              Vedi tutte <ArrowUpRight size={12} />
            </button>
          </div>
          <div className="fin-feed-filters" role="group" aria-label="Filtra movimenti recenti">
            {(['All', 'Income', 'Expense'] as const).map(scope => (
              <button
                type="button"
                key={scope}
                aria-pressed={filter === scope}
                onClick={() => setFilter(scope)}
              >
                {scope === 'All' ? 'Tutte' : scope === 'Income' ? 'Entrate' : 'Uscite'}
              </button>
            ))}
            <button
              type="button"
              className="fin-add-movement"
              aria-label="Nuovo movimento"
              title="Nuovo movimento"
              onClick={() => (onAdd ? onAdd(filter === 'Income' ? 'Income' : 'Expense') : onNavigate('Monthly IN/OUT'))}
            >
              <Plus size={14} />
            </button>
          </div>

          <div className="fin-recent-list">
            {recent.length ? (
              recent.map(row => (
                <button
                  type="button"
                  key={row.id}
                  className="fin-recent-row"
                  onClick={() => onEdit(row)}
                  title={row.debtId ? 'Pagamento collegato · Apri DEBs Manager' : `Modifica ${getTxTitle(row)}`}
                >
                  <MerchantMark transaction={row} />
                  <span className="fin-recent-description">
                    <b>{getTxTitle(row)}</b>
                    <small>
                      {new Date(row.date + 'T12:00:00').toLocaleDateString('it-IT', {
                        day: 'numeric',
                        month: 'short',
                      })}{' '}
                      · {row.account}
                    </small>
                    <span className="transaction-tags">
                      {row.tags.map(id => {
                        const tag = db.tags.find(x => x.id === id);
                        const c = tag ? readableColor(tag.color) : '#94a3b8';
                        return (
                          tag && (
                            <span key={id} style={{ color: c, borderColor: c }}>
                              {tag.name}
                            </span>
                          )
                        );
                      })}
                      {Object.entries(row.funding || {})
                        .filter(([, value]) => Number(value) > 0)
                        .map(([source]) => (
                          <span className="funding-tag" key={source}>
                            {source}
                          </span>
                        ))}
                    </span>
                  </span>
                  <strong className={row.type === 'Income' ? 'green' : ''}>
                    {row.type === 'Income' ? '+' : '−'}
                    {money(row.amount)}
                  </strong>
                </button>
              ))
            ) : (
              <p className="fin-empty">Nessun movimento nel periodo.</p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
