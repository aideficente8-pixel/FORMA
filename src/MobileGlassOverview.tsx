import { useEffect, useMemo, useRef, useState } from 'react';
import { Cloud, Plus, SunMoon } from 'lucide-react';
import { savingsPeriod } from './savings';
import { debtPeriod } from './debtLedger';
import { countsInNetBalance, getAllAccountsWithBalances } from './accountUtils';
import type { Database, Transaction } from './types';

const round2 = (value: number) => Math.round(value * 100) / 100 || 0;

const money = (value: number) =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 2 }).format(round2(value));

const fmtCompact = (value: number) => {
  const abs = Math.abs(value);
  const sign = value < 0 ? '−' : '';
  if (abs >= 1000) return `${sign}£${(abs / 1000).toFixed(1)}k`;
  return `${sign}£${Math.round(abs)}`;
};

const SHORT_MONTHS = ['GEN', 'FEB', 'MAR', 'APR', 'MAG', 'GIU', 'LUG', 'AGO', 'SET', 'OTT', 'NOV', 'DIC'];
const SEGMENT_COLORS = ['#ccff33', '#38e2ff', '#9e7bff', '#ffb443'];

function getDayPhase(hour: number): string {
  if (hour >= 5.5 && hour < 9) return 'Alba';
  if (hour >= 9 && hour < 17) return 'Giorno';
  if (hour >= 17 && hour < 20) return 'Tramonto';
  return 'Notte';
}

type Props = {
  db: Database;
  month: number;
  year: number;
  period: string;
  cloudLabel: string;
  onSelectMonth: (monthIndex: number) => void;
  onNavigate: (view: string) => void;
  onEdit: (transaction: Transaction) => void;
  onAdd: (type?: Transaction['type']) => void;
  onOpenAccount: () => void;
  onOpenSkyline: () => void;
};

export default function MobileGlassOverview({
  db,
  month,
  year,
  period,
  cloudLabel,
  onSelectMonth,
  onNavigate,
  onEdit,
  onAdd,
  onOpenAccount,
  onOpenSkyline,
}: Props) {
  const [now, setNow] = useState(() => new Date());
  const [ringStyle, setRingStyle] = useState<'multi' | 'lime'>(() => {
    try {
      return localStorage.getItem('forma-home-ring-style') === 'lime' ? 'lime' : 'multi';
    } catch {
      return 'multi';
    }
  });

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const toggleRingStyle = () => {
    const next = ringStyle === 'multi' ? 'lime' : 'multi';
    setRingStyle(next);
    try {
      localStorage.setItem('forma-home-ring-style', next);
    } catch {}
  };

  const activeMonthRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    activeMonthRef.current?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [month, year]);

  const key = period === 'Anno' ? String(year) : `${year}-${String(month + 1).padStart(2, '0')}`;
  const current = useMemo(
    () => db.transactions.filter(row => row.date.startsWith(key)),
    [db.transactions, key]
  );

  const income = useMemo(
    () =>
      round2(
        current
          .filter(row => countsInNetBalance(row, db.bankStatements, db.tags) && row.type === 'Income')
          .reduce((sum, row) => sum + row.amount, 0)
      ),
    [current, db.bankStatements, db.tags]
  );
  const expense = useMemo(
    () =>
      round2(
        current
          .filter(row => countsInNetBalance(row, db.bankStatements, db.tags) && row.type === 'Expense')
          .reduce((sum, row) => sum + row.amount, 0)
      ),
    [current, db.bankStatements, db.tags]
  );
  const net = round2(income - expense);

  const periodMonth = period === 'Anno' ? undefined : month;
  const periodShort = period === 'Anno' ? String(year) : SHORT_MONTHS[month];
  const periodSavings = useMemo(() => savingsPeriod(db, year, periodMonth), [db, year, periodMonth]);
  const periodDebt = useMemo(() => debtPeriod(db, year, periodMonth), [db, year, periodMonth]);
  const debtPeriodTotal = Math.round((periodDebt.paid + periodDebt.due) * 100) / 100;
  const debtPaidPct = debtPeriodTotal > 0 ? Math.max(4, Math.min(100, Math.round((periodDebt.paid / debtPeriodTotal) * 100))) : 0;
  const savingsBarPct =
    periodSavings.net > 0
      ? Math.max(12, Math.min(100, income > 0 ? Math.round((periodSavings.net / Math.max(income, 1)) * 100) : 55))
      : 4;

  const liquid = useMemo(
    () =>
      getAllAccountsWithBalances(db)
        .filter(account => !account.isCredit)
        .reduce((sum, account) => sum + account.displayBalance, 0),
    [db]
  );

  // All 12 months of the selected year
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
      return {
        index: mIdx,
        label: SHORT_MONTHS[mIdx],
        income: mIn,
        expense: mOut,
        net: mIn - mOut,
      };
    });
  }, [db.transactions, year]);

  const chartMax = useMemo(
    () => Math.max(100, ...allMonths.flatMap(m => [m.income, m.expense])),
    [allMonths]
  );

  // Multi-segment ring breakdown from real spending categories (fallback balanced segments when empty)
  const ringSegments = useMemo(() => {
    const circumference = 427;
    const gap = 4;
    const byCat = new Map<string, number>();
    for (const row of current) {
      if (row.isGift || row.type !== 'Expense') continue;
      const tagId = row.tags[0] || 'other';
      byCat.set(tagId, (byCat.get(tagId) || 0) + row.amount);
    }
    const sorted = [...byCat.values()].sort((a, b) => b - a);
    const buckets: number[] = [];
    if (sorted.length === 0) {
      buckets.push(42, 24, 18, 16);
    } else {
      const top3 = sorted.slice(0, 3);
      const rest = sorted.slice(3).reduce((s, n) => s + n, 0);
      buckets.push(...top3);
      if (rest > 0) buckets.push(rest);
    }
    const totalVal = buckets.reduce((s, n) => s + n, 0) || 1;
    const usable = circumference - buckets.length * gap;
    let offset = 0;
    return buckets.map((val, i) => {
      const len = Math.max(12, Math.round((val / totalVal) * usable));
      const seg = {
        color: SEGMENT_COLORS[i % SEGMENT_COLORS.length],
        dashArray: `${len} ${circumference - len}`,
        dashOffset: -offset,
      };
      offset += len + gap;
      return seg;
    });
  }, [current]);

  const pureRingLen = useMemo(() => {
    const ratio = income > 0 ? Math.max(0.14, Math.min(0.95, (income - expense * 0.5) / Math.max(income, 1))) : 0.72;
    return Math.round(427 * ratio);
  }, [income, expense]);

  const recent = useMemo(
    () =>
      current
        .toSorted((a, b) => b.date.localeCompare(a.date))
        .slice(0, 5),
    [current]
  );

  const timeLabel = now.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  const phaseLabel = getDayPhase(now.getHours() + now.getMinutes() / 60);

  function getTxTitle(row: Transaction): string {
    if (row.description?.trim()) return row.description.trim();
    const tag = db.tags.find(t => row.tags.includes(t.id));
    const sub = tag?.subcategories?.find(s => s.id === row.subcategoryId)?.name;
    if (tag && sub) return `${tag.name} · ${sub}`;
    if (tag) return tag.name;
    return row.account || (row.type === 'Income' ? 'Entrata' : 'Uscita');
  }

  return (
    <div className="mgh-home">
      {/* Top Bar: FORMA wordmark + real-time clock + quick Liquid Glass pills */}
      <header className="mgh-topbar">
        <div className="mgh-brand-wrap">
          <div className="mgh-wordmark">
            FORM<span>A</span>
          </div>
          <div className="mgh-live-sub">
            Panoramica · {timeLabel} {phaseLabel}
          </div>
        </div>

        <div className="mgh-top-actions">
          <button
            type="button"
            className="mgh-cloud-pill"
            onClick={onOpenAccount}
            title="Account Cloud & Sync"
          >
            <Cloud size={12} />
            <span>{cloudLabel}</span>
          </button>
          <button
            type="button"
            className="mgh-circle-btn"
            aria-label="Apri schermo Skyline"
            title="Skyline 24h"
            onClick={onOpenSkyline}
          >
            <SunMoon size={15} />
          </button>
          <button
            type="button"
            className="mgh-circle-btn lime"
            aria-label="Nuovo movimento"
            title="Nuovo movimento"
            onClick={() => onAdd('Expense')}
          >
            <Plus size={16} />
          </button>
        </div>
      </header>

      {/* Borderless Floating Luminous Ring directly over the live FORMA city */}
      <div className="mgh-ring-zone">
        <button
          type="button"
          className="mgh-ring-btn"
          onClick={toggleRingStyle}
          aria-label={`Saldo netto ${money(net)}. Tocca per cambiare stile anello`}
          title="Tocca per alternare Anello Glow FORMA / Solo Lime"
        >
          <svg className="mgh-ring-svg" viewBox="0 0 180 180">
            <defs>
              <linearGradient id="formaPureLimeRing" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#ccff33" />
                <stop offset="100%" stopColor="#38e2ff" />
              </linearGradient>
            </defs>
            <circle cx="90" cy="90" r="68" fill="none" stroke="rgba(255,255,255,0.09)" strokeWidth="17" />
            {ringStyle === 'multi' ? (
              ringSegments.map((seg, idx) => (
                <circle
                  key={idx}
                  className="mgh-ring-seg"
                  cx="90"
                  cy="90"
                  r="68"
                  stroke={seg.color}
                  strokeDasharray={seg.dashArray}
                  strokeDashoffset={seg.dashOffset}
                />
              ))
            ) : (
              <circle
                className="mgh-ring-seg"
                cx="90"
                cy="90"
                r="68"
                stroke="url(#formaPureLimeRing)"
                strokeLinecap="round"
                strokeDasharray={`${pureRingLen} 427`}
                strokeDashoffset="0"
              />
            )}
          </svg>

          <div className="mgh-ring-center">
            <span className="mgh-ring-label">
              {period === 'Anno' ? `Saldo ${year}` : 'Saldo netto'}
            </span>
            <strong className="mgh-ring-amount">
              {net > 0 ? '+' : ''}
              {money(net)}
            </strong>
            <small className="mgh-ring-liquid">Liq. {money(liquid)}</small>
          </div>
        </button>
      </div>

      {/* ALL 12 MONTHS Scrollable Pill Strip */}
      <div className="mgh-months" role="tablist" aria-label="Selezione mese">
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

      {/* EXACT IMAGE 2: RISPARMI & DEBS · RESIDUO Liquid Glass Cards */}
      <div className="mgh-kpi-pair">
        <button
          type="button"
          className="mgh-glass-card mgh-kpi-btn"
          onClick={() => onNavigate('Risparmi')}
        >
          <span className="mgh-kpi-lbl">RISPARMI · {periodShort}</span>
          <strong className="mgh-kpi-val cyan">
            {periodSavings.net < 0 ? '−' : ''}
            {money(Math.abs(periodSavings.net))}
          </strong>
          <div className="mgh-bar">
            <i
              style={{
                width: `${savingsBarPct}%`,
                background: 'linear-gradient(90deg, #38e2ff, #ccff33)',
              }}
            />
          </div>
        </button>

        <button
          type="button"
          className="mgh-glass-card mgh-kpi-btn"
          onClick={() => onNavigate('DEBS Manager')}
        >
          <span className="mgh-kpi-lbl">DEBS · {periodShort}</span>
          <strong className="mgh-kpi-val">{money(debtPeriodTotal)}</strong>
          <div className="mgh-bar">
            <i
              style={{
                width: `${Math.max(8, debtPaidPct)}%`,
                background: 'linear-gradient(90deg, #9e7bff, #ffb443)',
              }}
            />
          </div>
        </button>
      </div>

      {/* Real FORMA Website Flow Strip: Entrate / Uscite only */}
      <button
        type="button"
        className="mgh-glass-card mgh-flow-strip"
        onClick={() => onNavigate('Monthly IN/OUT')}
      >
        <div className="mgh-flow-col">
          <small>Entrate</small>
          <strong style={{ color: '#ccff33' }}>+{money(income)}</strong>
        </div>
        <div className="mgh-flow-div" />
        <div className="mgh-flow-col" style={{ textAlign: 'right' }}>
          <small>Uscite</small>
          <strong style={{ color: '#ff6b7a' }}>−{money(expense)}</strong>
        </div>
      </button>

      {/* Real FORMA Website 12-Month Dual-Bar Andamento Chart */}
      <section className="mgh-glass-card mgh-chart-card">
        <div className="mgh-chart-head">
          <h3>Andamento · {year}</h3>
          <div className="mgh-chart-legend">
            <span>
              <i style={{ background: '#ccff33' }} />
              Entrate
            </span>
            <span>
              <i style={{ background: '#38e2ff' }} />
              Uscite
            </span>
          </div>
        </div>
        <div className="mgh-bars-row mgh-bars-12">
          {allMonths.map(m => {
            const inH = m.income > 0 ? Math.max(8, Math.round((m.income / chartMax) * 100)) : 4;
            const outH = m.expense > 0 ? Math.max(8, Math.round((m.expense / chartMax) * 100)) : 4;
            const isActive = period !== 'Anno' && m.index === month;
            return (
              <button
                key={m.index}
                type="button"
                className={`mgh-bar-col ${isActive ? 'active' : ''}`}
                onClick={() => onSelectMonth(m.index)}
              >
                <div className="mgh-bar-pair">
                  <span className="in" style={{ height: `${inH}%` }} />
                  <span className="out" style={{ height: `${outH}%` }} />
                </div>
                <small>{m.label.slice(0, 1)}</small>
              </button>
            );
          })}
        </div>
      </section>

      {/* Movimenti Recenti (NO static Bank Ping, NO Prossime scadenze!) */}
      <div className="mgh-sec-head">
        <h2>Movimenti recenti</h2>
        <button type="button" onClick={() => onNavigate('Monthly IN/OUT')}>
          Vedi tutti ›
        </button>
      </div>

      <div className="mgh-tx-list">
        {recent.length ? (
          recent.map(row => (
            <button
              key={row.id}
              type="button"
              className="mgh-tx-row"
              onClick={() => onEdit(row)}
            >
              <div className="mgh-tx-left">
                <b>
                  {getTxTitle(row)}
                  {row.isGift && <span className="tx-gift-badge">Regalo</span>}
                </b>
                <small>
                  {new Date(`${row.date}T12:00:00`).toLocaleDateString('it-IT', {
                    day: 'numeric',
                    month: 'short',
                  })}{' '}
                  · {row.account}
                </small>
              </div>
              <strong className={`mgh-tx-amt ${row.type === 'Income' ? 'positive' : ''}`}>
                {row.type === 'Income' ? '+' : '−'}
                {money(row.amount)}
              </strong>
            </button>
          ))
        ) : (
          <div className="mgh-glass-card" style={{ textAlign: 'center', fontSize: 12, color: 'rgba(226,234,246,0.68)' }}>
            Nessun movimento nel periodo selezionato.
          </div>
        )}
      </div>
    </div>
  );
}
