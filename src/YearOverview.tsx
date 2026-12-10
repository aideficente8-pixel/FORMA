import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Scale,
  Wallet,
  ChevronDown,
  ChevronUp,
  BarChart3,
  Grid3X3,
} from 'lucide-react';
import { inferIncomeSource } from './incomeSources';
import { savingsBalance } from './savings';
import type { Database, Transaction } from './types';

const money = (n: number) =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(n);

const fmtShort = (n: number) => {
  const abs = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  if (abs >= 1000) return `${sign}£${(abs / 1000).toFixed(1)}k`;
  return `${sign}£${Math.round(abs)}`;
};

const shortMonths = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];

function readableAccent(hex: string): string {
  // Ensure very dark tag colors (like #0008ff, #4400ff, #5e6e02) remain crisp as dots/bars on dark UI
  const clean = (hex || '').replace('#', '');
  if (clean.length !== 6) return '#60a5fa';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (lum >= 85) return hex;
  // Lighten dark hues so dots and sparklines pop cleanly on dark cards
  const lift = (v: number) => Math.min(255, Math.round(v + (255 - v) * 0.42));
  return `rgb(${lift(r)}, ${lift(g)}, ${lift(b)})`;
}

export default function YearOverview({
  db,
  year,
  onSelectMonth,
}: {
  db: Database;
  year: number;
  onSelectMonth?: (monthIndex: number) => void;
}) {
  const [detailView, setDetailView] = useState<'rank' | 'heat'>('rank');
  const [expandedCat, setExpandedCat] = useState<string | null>(null);

  const inYear = useMemo(
    () => db.transactions.filter(t => +t.date.slice(0, 4) === year),
    [db.transactions, year]
  );

  // 12-month series
  const monthly = useMemo(() => {
    return shortMonths.map((label, idx) => {
      const prefix = `${year}-${String(idx + 1).padStart(2, '0')}`;
      let inc = 0;
      let exp = 0;
      for (const t of inYear) {
        if (!t.date.startsWith(prefix)) continue;
        if (t.type === 'Income') inc += t.amount;
        else exp += t.amount;
      }
      inc = Math.round(inc * 100) / 100;
      exp = Math.round(exp * 100) / 100;
      return { idx, label, inc, exp, net: Math.round((inc - exp) * 100) / 100 };
    });
  }, [inYear, year]);

  const annualIn = useMemo(() => monthly.reduce((s, m) => s + m.inc, 0), [monthly]);
  const annualOut = useMemo(() => monthly.reduce((s, m) => s + m.exp, 0), [monthly]);
  const annualNet = Math.round((annualIn - annualOut) * 100) / 100;

  const activeMonths = Math.max(1, monthly.filter(m => m.inc > 0 || m.exp > 0).length);
  const avgMonthlyIn = annualIn / activeMonths;
  const avgMonthlyOut = annualOut / activeMonths;
  const dailyOut = activeMonths === 12 ? annualOut / 365 : annualOut / (activeMonths * 30.4);
  const netPct = annualIn > 0 ? (annualNet / annualIn) * 100 : 0;
  const expRatioPct = annualIn > 0 ? (annualOut / annualIn) * 100 : 0;

  const peakInMonth = useMemo(
    () => monthly.reduce((best, m) => (m.inc > best.inc ? m : best), monthly[0]),
    [monthly]
  );
  const peakExpMonth = useMemo(
    () => monthly.reduce((best, m) => (m.exp > best.exp ? m : best), monthly[0]),
    [monthly]
  );
  const bestNetMonth = useMemo(
    () => monthly.reduce((best, m) => (m.net > best.net ? m : best), monthly[0]),
    [monthly]
  );

  // Chart scale
  const chartMax = useMemo(() => {
    const raw = Math.max(100, ...monthly.flatMap(m => [m.inc, m.exp]));
    const step = 10 ** Math.floor(Math.log10(raw));
    return Math.ceil(raw / step) * step;
  }, [monthly]);

  // Debt & Savings stats
  const totalSavings = useMemo(() => savingsBalance(db), [db]);
  const debtStats = useMemo(() => {
    const total = db.debts.reduce((s, d) => s + d.total, 0);
    const remaining = db.debts.reduce((s, d) => s + d.remaining, 0);
    const paid = Math.max(0, total - remaining);
    const pct = total > 0 ? Math.round((paid / total) * 100) : 0;
    const activeCount = db.debts.filter(d => d.remaining > 0).length;
    return { total, remaining, paid, pct, activeCount };
  }, [db.debts]);

  // Income sources breakdown
  const incomeBreakdown = useMemo(() => {
    const map: Record<string, number> = { Salary: 0, Tips: 0, Universal: 0, Altro: 0 };
    for (const t of inYear) {
      if (t.type !== 'Income') continue;
      const src = inferIncomeSource(t, db.tags);
      if (src && src in map) map[src] += t.amount;
      else map.Altro += t.amount;
    }
    const meta: Record<string, { label: string; grad: string }> = {
      Salary: { label: '💼 Salary (Barclays)', grad: 'linear-gradient(90deg, #34d399, #10b981)' },
      Tips: { label: '💵 Tips (Cash)', grad: 'linear-gradient(90deg, #ddff3e, #a3e635)' },
      Universal: { label: '🏛️ Universal (Barclays)', grad: 'linear-gradient(90deg, #60a5fa, #3b82f6)' },
      Altro: { label: '✨ Altre entrate', grad: 'linear-gradient(90deg, #a78bfa, #818cf8)' },
    };
    return Object.entries(map)
      .filter(([k, v]) => v > 0 || k !== 'Altro')
      .map(([key, amount]) => ({
        key,
        label: meta[key].label,
        grad: meta[key].grad,
        amount: Math.round(amount * 100) / 100,
        pct: annualIn > 0 ? (amount / annualIn) * 100 : 0,
        avg: amount / activeMonths,
      }))
      .sort((a, b) => b.amount - a.amount);
  }, [inYear, db.tags, annualIn, activeMonths]);

  // Category expense matrix (ordered by total descending)
  const categoryBreakdown = useMemo(() => {
    const expenseTags = db.tags.filter(t => t.name.trim().toLowerCase() !== 'income');
    const items = expenseTags.map(tag => {
      const vals = Array(12).fill(0) as number[];
      for (const t of inYear) {
        if (t.type === 'Expense' && t.tags.includes(tag.id)) {
          const mIdx = parseInt(t.date.slice(5, 7), 10) - 1;
          if (mIdx >= 0 && mIdx < 12) vals[mIdx] += t.amount;
        }
      }
      const rounded = vals.map(v => Math.round(v * 100) / 100);
      const total = Math.round(rounded.reduce((s, v) => s + v, 0) * 100) / 100;
      const peak = Math.max(...rounded, 0);
      const peakIdx = peak > 0 ? rounded.indexOf(peak) : -1;
      return {
        id: tag.id,
        name: tag.name,
        color: readableAccent(tag.color),
        vals: rounded,
        total,
        avg: total / activeMonths,
        peak,
        peakMonth: peakIdx >= 0 ? shortMonths[peakIdx] : '—',
        pct: annualOut > 0 ? (total / annualOut) * 100 : 0,
      };
    });

    // Uncategorized expenses
    const uncatVals = Array(12).fill(0) as number[];
    for (const t of inYear) {
      if (t.type === 'Expense' && t.tags.length === 0) {
        const mIdx = parseInt(t.date.slice(5, 7), 10) - 1;
        if (mIdx >= 0 && mIdx < 12) uncatVals[mIdx] += t.amount;
      }
    }
    const uncatTotal = Math.round(uncatVals.reduce((s, v) => s + v, 0) * 100) / 100;
    if (uncatTotal > 0) {
      const rounded = uncatVals.map(v => Math.round(v * 100) / 100);
      const peak = Math.max(...rounded, 0);
      items.push({
        id: 'uncategorized',
        name: 'Senza categoria',
        color: '#94a3b8',
        vals: rounded,
        total: uncatTotal,
        avg: uncatTotal / activeMonths,
        peak,
        peakMonth: peak > 0 ? shortMonths[rounded.indexOf(peak)] : '—',
        pct: annualOut > 0 ? (uncatTotal / annualOut) * 100 : 0,
      });
    }

    return items.filter(c => c.total > 0).sort((a, b) => b.total - a.total);
  }, [db.tags, inYear, annualOut, activeMonths]);

  const topCat = categoryBreakdown[0];
  const debtCatTotal = useMemo(() => {
    const debtRow = categoryBreakdown.find(
      c => c.id === 'debt' || c.name.trim().toLowerCase() === 'debiti'
    );
    return debtRow ? debtRow.total : 0;
  }, [categoryBreakdown]);
  const nonDebtOut = Math.max(0, annualOut - debtCatTotal);

  const activeExpanded = expandedCat === null ? topCat?.id || '' : expandedCat;
  const hasMultiTag = useMemo(
    () => inYear.some(t => t.type === 'Expense' && t.tags.length > 1),
    [inYear]
  );

  return (
    <div className="yr-analytics-shell">
      {/* 1. 4 Rich KPI Cards */}
      <div className="yr-kpi-grid">
        <div className="yr-kpi inc">
          <div className="yr-kpi-top">
            <span>
              <ArrowDownLeft size={14} /> Entrate annuali
            </span>
            <span className="yr-kpi-pill">{activeMonths} mesi</span>
          </div>
          <strong className="yr-kpi-val">{money(annualIn)}</strong>
          <small className="yr-kpi-sub">
            Media <b>{fmtShort(avgMonthlyIn)}/mese</b>
            {peakInMonth.inc > 0 && ` · Picco ${peakInMonth.label} ${fmtShort(peakInMonth.inc)}`}
          </small>
        </div>

        <div className="yr-kpi exp">
          <div className="yr-kpi-top">
            <span>
              <ArrowUpRight size={14} /> Uscite annuali
            </span>
            <span className="yr-kpi-pill">{expRatioPct.toFixed(1)}%</span>
          </div>
          <strong className="yr-kpi-val">{money(annualOut)}</strong>
          <small className="yr-kpi-sub">
            Media <b>{fmtShort(avgMonthlyOut)}/mese</b> · {fmtShort(dailyOut)}/giorno
          </small>
        </div>

        <div className="yr-kpi net">
          <div className="yr-kpi-top">
            <span>
              <Scale size={14} /> Saldo netto + Risparmi
            </span>
            <span className="yr-kpi-pill">{netPct.toFixed(1)}% netto</span>
          </div>
          <strong className="yr-kpi-val">
            {annualNet > 0 ? '+' : ''}
            {money(annualNet)}
          </strong>
          <small className="yr-kpi-sub">
            Salvadanai accumulati: <b>{money(totalSavings)}</b>
          </small>
        </div>

        <div className="yr-kpi debt">
          <div className="yr-kpi-top">
            <span>
              <Wallet size={14} /> Debiti rimanenti
            </span>
            <span className="yr-kpi-pill green">{debtStats.pct}% estinto</span>
          </div>
          <strong className="yr-kpi-val">{money(debtStats.remaining)}</strong>
          <small className="yr-kpi-sub">
            {debtStats.activeCount} piani attivi · Rimborsati {fmtShort(debtStats.paid)}
          </small>
        </div>
      </div>

      {/* 2. Middle Split: 12-Month Chart + Income Sources & Annual Insights */}
      <div className="yr-mid-grid">
        <section className="card yr-panel">
          <div className="yr-panel-head">
            <div>
              <h3>Entrate vs Uscite · {year}</h3>
              <p>Passa il mouse su un mese per il dettaglio o clicca per aprirlo</p>
            </div>
            <div className="yr-legend">
              <span>
                <i style={{ background: '#34d399' }} /> Entrate
              </span>
              <span>
                <i style={{ background: '#fb7185' }} /> Uscite
              </span>
            </div>
          </div>

          <div className="yr-chart-shell">
            <div className="yr-y-axis">
              {[1, 0.75, 0.5, 0.25, 0].map(r => (
                <span key={r}>{fmtShort(chartMax * r)}</span>
              ))}
            </div>

            <div className="yr-bars-area">
              {monthly.map(m => {
                const isBest = m.net > 0 && m.idx === bestNetMonth.idx;
                return (
                  <button
                    type="button"
                    key={m.label}
                    className={`yr-m-col ${isBest ? 'is-best' : ''}`}
                    onClick={() => onSelectMonth?.(m.idx)}
                    title={`Apri ${m.label} ${year}`}
                  >
                    <div className="yr-m-tip">
                      <div className="yr-tip-title">
                        {m.label} {year}
                      </div>
                      <div className="yr-tip-inc">Entrate: {money(m.inc)}</div>
                      <div className="yr-tip-exp">Uscite: {money(m.exp)}</div>
                      <div className="yr-tip-net">
                        Netto: {m.net >= 0 ? '+' : '−'}
                        {money(Math.abs(m.net))}
                      </div>
                    </div>
                    <div className="yr-m-bars">
                      <i
                        className="inc"
                        style={{ height: m.inc > 0 ? `${Math.max(4, (m.inc / chartMax) * 100)}%` : '2%' }}
                      />
                      <i
                        className="exp"
                        style={{ height: m.exp > 0 ? `${Math.max(4, (m.exp / chartMax) * 100)}%` : '2%' }}
                      />
                    </div>
                    <small>{m.label}</small>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        <section className="card yr-panel yr-insights-panel">
          <div className="yr-panel-head">
            <div>
              <h3>Fonti di entrata · {year}</h3>
              <p>Ripartizione dei tuoi {money(annualIn)}</p>
            </div>
          </div>

          <div className="yr-sources-list">
            {incomeBreakdown.map(src => (
              <div className="yr-src-row" key={src.key}>
                <div className="yr-src-top">
                  <b>{src.label}</b>
                  <span>
                    <strong>{fmtShort(src.amount)}</strong> · {src.pct.toFixed(1)}% ·{' '}
                    {fmtShort(src.avg)}/mese
                  </span>
                </div>
                <div className="yr-src-track">
                  <i style={{ width: `${Math.min(100, src.pct)}%`, background: src.grad }} />
                </div>
              </div>
            ))}
          </div>

          <div className="yr-highlights-grid">
            <div className="yr-hl-box">
              <small>Categoria #1</small>
              <strong>
                {topCat ? `${topCat.name} · ${topCat.pct.toFixed(1)}%` : '—'}
              </strong>
              <span>
                {topCat ? `${money(topCat.total)} (${fmtShort(topCat.avg)}/mese)` : 'Nessuna spesa'}
              </span>
            </div>

            <div className="yr-hl-box">
              <small>Mese migliore</small>
              <strong className="text-green">
                {bestNetMonth.net > 0
                  ? `${bestNetMonth.label} · +${money(bestNetMonth.net)}`
                  : `${bestNetMonth.label} · ${money(bestNetMonth.net)}`}
              </strong>
              <span>
                {bestNetMonth.inc > 0
                  ? `${((bestNetMonth.net / bestNetMonth.inc) * 100).toFixed(1)}% risparmiato`
                  : 'Nessuna entrata'}
              </span>
            </div>

            <div className="yr-hl-box">
              <small>Spese non-debiti</small>
              <strong>{money(nonDebtOut)}</strong>
              <span>Media {fmtShort(nonDebtOut / activeMonths)}/mese</span>
            </div>

            <div className="yr-hl-box">
              <small>Picco spese</small>
              <strong className="text-coral">
                {peakExpMonth.exp > 0 ? `${peakExpMonth.label} · ${money(peakExpMonth.exp)}` : '—'}
              </strong>
              <span>Mese più caro del {year}</span>
            </div>
          </div>
        </section>
      </div>

      {/* 3. Bottom: Readable Annual Breakdown (Sparklines vs Heatmap) */}
      <section className="card yr-panel">
        <div className="yr-panel-head">
          <div>
            <h3>Dove sono andati i soldi nel {year}</h3>
            <p>
              Ordinati per impatto · Clicca una categoria per espandere i 12 mesi oppure passa alla Heatmap
            </p>
          </div>
          <div className="yr-view-switch" role="tablist" aria-label="Modalità vista dettaglio annuale">
            <button
              type="button"
              role="tab"
              aria-selected={detailView === 'rank'}
              className={`yr-vs-btn ${detailView === 'rank' ? 'active' : ''}`}
              onClick={() => setDetailView('rank')}
            >
              <BarChart3 size={13} />
              <span>Classifica + Sparkline</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={detailView === 'heat'}
              className={`yr-vs-btn ${detailView === 'heat' ? 'active' : ''}`}
              onClick={() => setDetailView('heat')}
            >
              <Grid3X3 size={13} />
              <span>Heatmap 12 mesi</span>
            </button>
          </div>
        </div>

        {categoryBreakdown.length === 0 ? (
          <p className="yr-empty">Nessuna spesa registrata nel {year}.</p>
        ) : detailView === 'rank' ? (
          <div className="yr-rank-list">
            {categoryBreakdown.map((c, idx) => {
              const isOpen = activeExpanded === c.id;
              return (
                <div className={`yr-rank-item ${isOpen ? 'open' : ''}`} key={c.id}>
                  <button
                    type="button"
                    className="yr-rank-main"
                    onClick={() => setExpandedCat(isOpen ? '' : c.id)}
                  >
                    <div className="yr-rk-name">
                      <span className="yr-rk-idx">#{idx + 1}</span>
                      <span className="yr-rk-dot" style={{ background: c.color }} />
                      <b title={c.name}>{c.name}</b>
                    </div>

                    <div className="yr-rk-metric">
                      <b>{money(c.total)}</b>
                      <small>{c.pct.toFixed(1)}% del totale</small>
                    </div>

                    <div className="yr-rk-metric">
                      <b>{money(c.avg)}</b>
                      <small>media / mese</small>
                    </div>

                    <div className="yr-rk-metric">
                      <b>{money(c.peak)}</b>
                      <small>picco a {c.peakMonth}</small>
                    </div>

                    <div className="yr-rk-spark" aria-hidden="true">
                      {c.vals.map((v, mIdx) => (
                        <i
                          key={mIdx}
                          title={`${shortMonths[mIdx]}: ${money(v)}`}
                          style={{
                            height: v > 0 && c.peak > 0 ? `${Math.max(15, Math.round((v / c.peak) * 100))}%` : '8%',
                            background: v > 0 ? c.color : 'rgba(255,255,255,0.07)',
                            opacity: v === c.peak && v > 0 ? 1 : v > 0 ? 0.68 : 0.45,
                          }}
                        />
                      ))}
                    </div>

                    <span className="yr-rk-chevron">
                      {isOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                    </span>
                  </button>

                  {isOpen && (
                    <div className="yr-rk-expand">
                      {c.vals.map((v, mIdx) => (
                        <div
                          key={mIdx}
                          className={`yr-rk-mcell ${v === 0 ? 'zero' : v === c.peak ? 'peak' : ''}`}
                          title={`${c.name} · ${shortMonths[mIdx]} ${year}: ${money(v)}`}
                        >
                          <small>{shortMonths[mIdx]}</small>
                          <b>{v === 0 ? '—' : fmtShort(v)}</b>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="yr-hm-wrap">
            <table className="yr-hm-table">
              <thead>
                <tr>
                  <th>Categoria</th>
                  {shortMonths.map(m => (
                    <th key={m}>{m}</th>
                  ))}
                  <th>Media</th>
                  <th>Totale</th>
                </tr>
              </thead>
              <tbody>
                {categoryBreakdown.map(c => (
                  <tr key={c.id}>
                    <td className="yr-hm-cat">
                      <span className="yr-rk-dot" style={{ background: c.color }} />
                      <span>{c.name}</span>
                    </td>
                    {c.vals.map((v, mIdx) => {
                      if (v === 0) {
                        return (
                          <td key={mIdx} className="yr-hm-zero">
                            ·
                          </td>
                        );
                      }
                      const alpha = (0.1 + (v / Math.max(1, c.peak)) * 0.34).toFixed(2);
                      return (
                        <td
                          key={mIdx}
                          title={`${c.name} · ${shortMonths[mIdx]}: ${money(v)}`}
                          style={{
                            background: `rgba(96, 165, 250, ${alpha})`,
                            fontWeight: v === c.peak ? 700 : 500,
                          }}
                        >
                          {fmtShort(v)}
                        </td>
                      );
                    })}
                    <td className="yr-hm-avg">{fmtShort(c.avg)}</td>
                    <td className="yr-hm-tot">{money(c.total)}</td>
                  </tr>
                ))}

                <tr className="yr-hm-summary inc">
                  <td className="yr-hm-cat">Totale Entrate</td>
                  {monthly.map(m => (
                    <td key={m.label}>{m.inc > 0 ? fmtShort(m.inc) : '·'}</td>
                  ))}
                  <td>{fmtShort(avgMonthlyIn)}</td>
                  <td className="yr-hm-tot">{money(annualIn)}</td>
                </tr>

                <tr className="yr-hm-summary exp">
                  <td className="yr-hm-cat">Totale Uscite</td>
                  {monthly.map(m => (
                    <td key={m.label}>{m.exp > 0 ? fmtShort(m.exp) : '·'}</td>
                  ))}
                  <td>{fmtShort(avgMonthlyOut)}</td>
                  <td className="yr-hm-tot">{money(annualOut)}</td>
                </tr>

                <tr className="yr-hm-summary net">
                  <td className="yr-hm-cat">Saldo Netto</td>
                  {monthly.map(m => (
                    <td key={m.label} className={m.net === 0 ? 'yr-hm-zero' : ''}>
                      {m.net === 0 ? '—' : `${m.net > 0 ? '+' : ''}${fmtShort(m.net)}`}
                    </td>
                  ))}
                  <td>
                    {annualNet >= 0 ? '+' : ''}
                    {fmtShort(annualNet / activeMonths)}
                  </td>
                  <td className="yr-hm-tot">
                    {annualNet >= 0 ? '+' : ''}
                    {money(annualNet)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        <p className="note" style={{ marginTop: 12 }}>
          Risparmio netto annuale: {netPct.toFixed(1)}%.
          {hasMultiTag ? ' I tag multipli possono sovrapporsi; i totali generali contano ogni movimento una volta.' : ''}
        </p>
      </section>
    </div>
  );
}
