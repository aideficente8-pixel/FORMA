import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { BankStatement } from './types';

const money = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });

const cardMetadata: Record<string, { network: string; last4: string; gradient: string; isCredit?: boolean }> = {
  barclays: {
    network: 'VISA DEBIT',
    last4: '•••• 4821',
    gradient: 'linear-gradient(135deg, #002b49 0%, #005a87 60%, #001e33 100%)',
    isCredit: false,
  },
  'capital-one': {
    network: 'MASTERCARD',
    last4: '•••• 9104',
    gradient: 'linear-gradient(135deg, #1c1d22 0%, #321319 50%, #871024 100%)',
    isCredit: true,
  },
  zable: {
    network: 'VISA CREDIT',
    last4: '•••• 3319',
    gradient: 'linear-gradient(135deg, #180d2b 0%, #3b1366 55%, #601fa8 100%)',
    isCredit: true,
  },
  uphold: {
    network: 'CRYPTO / GBP',
    last4: '•••• 7720',
    gradient: 'linear-gradient(135deg, #052e24 0%, #0b5c49 60%, #03211a 100%)',
    isCredit: false,
  },
  cash: {
    network: 'LIVE BALANCE',
    last4: 'CONTANTI FISICI',
    gradient: 'linear-gradient(135deg, #18191f 0%, #282a36 60%, #15161b 100%)',
    isCredit: false,
  },
};

export default function AccountCards({
  accounts,
  onOpen,
}: {
  accounts: BankStatement[];
  onOpen: () => void;
}) {
  const [index, setIndex] = useState(0);
  const active = accounts.length ? index % accounts.length : 0;
  const account = accounts[active];

  if (!account) {
    return (
      <div className="overview-virtual-card empty-card" onClick={onOpen}>
        <div className="between">
          <h3>Carte e conti</h3>
          <button type="button" className="round fin-arrow" onClick={onOpen}>
            <ArrowUpRight size={15} />
          </button>
        </div>
        <p style={{ margin: 'auto 0', fontSize: '13px', color: '#9ba4b3' }}>
          Nessuna carta o conto registrato.
        </p>
        <button type="button" className="secondary" onClick={onOpen}>
          Aggiungi carta o conto
        </button>
      </div>
    );
  }

  const name = account.account || 'Carta';
  const key = name.toLowerCase().replace(/\s+/g, '-');
  const isCash = key === 'cash' || key === 'contanti';
  const meta = cardMetadata[key] || {
    network: account.creditLimit !== undefined ? 'CREDIT' : 'DEBIT',
    last4: '•••• ' + (key.slice(-4) || '0000'),
    gradient: 'linear-gradient(135deg, #002b49 0%, #005a87 60%, #001e33 100%)',
    isCredit: account.creditLimit !== undefined,
  };

  const isCredit = account.creditLimit !== undefined || Boolean(meta.isCredit);
  const limit = account.creditLimit;
  const used =
    (account as any).usedDebt !== undefined
      ? (account as any).usedDebt
      : limit !== undefined && account.balance !== undefined
      ? Math.max(0, limit - account.balance)
      : account.balance ?? 0;
  const utilizationPct =
    limit && limit > 0 ? Math.min(100, Math.max(0, Math.round((used / limit) * 100))) : 0;

  const label = isCash
    ? 'Disponibilità reale'
    : isCredit
    ? 'Credito disponibile'
    : 'Saldo disponibile';

  const shortCardName = (raw: string) => {
    if (raw.toLowerCase() === 'capital one') return 'Cap One';
    return raw;
  };

  return (
    <div className="account-card-stack">
      <div
        className="overview-virtual-card"
        style={{ background: meta.gradient }}
        onClick={onOpen}
        title="Clicca per aprire Carte e conti"
      >
        <div className="account-card-header-row">
          <div className="account-card-header-left">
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
            <span className={`card-badge-pill ${isCredit ? 'credit' : isCash ? 'cash' : 'debit'}`}>
              {isCash ? 'FISICO' : isCredit ? 'CREDIT' : 'DEBIT'}
            </span>
          </div>

          <div className="account-card-header-right">
            <button
              type="button"
              className="round fin-arrow"
              aria-label="Apri Carte e conti"
              onClick={e => {
                e.stopPropagation();
                onOpen();
              }}
            >
              <ArrowUpRight size={15} />
            </button>
          </div>
        </div>

        <div className="account-card-center">
          <span className="card-account-title">
            {name} · {label}
          </span>
          <strong className="card-balance-val">
            {account.balance === undefined ? '—' : money.format(account.balance)}
          </strong>

          {isCredit ? (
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
                <span>Fido: {limit !== undefined ? money.format(limit) : '—'}</span>
                <span className="card-available-val" style={{ color: '#fbbf24' }}>
                  Usato: {money.format(used)}
                </span>
              </div>
            </div>
          ) : (
            <small className="card-date-sub">
              {isCash
                ? 'Calcolato dai movimenti'
                : account.balanceDate
                ? 'Aggiornato al ' + account.balanceDate.split('-').reverse().join('/')
                : 'Saldo registrato'}
            </small>
          )}
        </div>

        <div className="account-card-bottom-row">
          <div className="account-card-bottom-meta">
            <span className="card-digits">{meta.last4}</span>
            <span className="card-network-label">{meta.network}</span>
          </div>
        </div>
      </div>

      {accounts.length > 1 && (
        <div className="ov-card-pills" role="tablist" aria-label="Seleziona carta">
          {accounts.map((acc, idx) => (
            <button
              key={acc.account}
              type="button"
              role="tab"
              aria-selected={idx === active}
              className={`ov-card-pill ${idx === active ? 'active' : ''}`}
              onClick={() => setIndex(idx)}
            >
              {shortCardName(acc.account)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
