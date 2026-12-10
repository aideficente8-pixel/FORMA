import type {
  BankPing,
  CategorizationRule,
  Database,
  PingSource,
  PingStatus,
  RuleMatchType,
  Transaction,
} from './types';

export type RawPingInput = {
  id?: string;
  source?: PingSource;
  packageName?: string;
  app?: string;
  appLabel?: string;
  title?: string;
  body?: string;
  text?: string;
  timestamp?: string;
  receivedAt?: string;
  // Optional pre-parsed fields (e.g. from Mac Gemini fallback)
  parsedAmount?: number;
  originalAmount?: number;
  originalCurrency?: string;
  type?: 'Income' | 'Expense';
  merchant?: string;
  account?: string;
  parseMethod?: 'regex' | 'gemini' | 'manual';
  confidence?: number;
  hash?: string;
};

export type KnownBankApp = {
  packageName: string;
  label: string;
  account: string;
  defaultEnabled: boolean;
};

export const KNOWN_BANK_APPS: KnownBankApp[] = [
  { packageName: 'com.barclays.android.barclaysmobilebanking', label: 'Barclays', account: 'Barclays', defaultEnabled: true },
  { packageName: 'com.uphold.wallet', label: 'Uphold', account: 'Uphold', defaultEnabled: true },
  { packageName: 'com.capitalone.uk.mobile', label: 'Capital One UK', account: 'Capital One', defaultEnabled: true },
  { packageName: 'com.konylabs.capitalone', label: 'Capital One', account: 'Capital One', defaultEnabled: true },
  { packageName: 'com.zable.app', label: 'Zable', account: 'Zable', defaultEnabled: true },
  { packageName: 'uk.co.zable', label: 'Zable UK', account: 'Zable', defaultEnabled: true },
  { packageName: 'com.google.android.apps.walletnfcrel', label: 'Google Wallet', account: 'Barclays', defaultEnabled: true },
  { packageName: 'co.uk.getmondo', label: 'Monzo', account: 'Monzo', defaultEnabled: false },
  { packageName: 'com.revolut.revolut', label: 'Revolut', account: 'Revolut', defaultEnabled: false },
  { packageName: 'com.chase.uk', label: 'Chase UK', account: 'Chase UK', defaultEnabled: false },
  { packageName: 'com.starlingbank.android', label: 'Starling', account: 'Starling', defaultEnabled: false },
  { packageName: 'com.americanexpress.android.acctsvcs.uk', label: 'Amex UK', account: 'Amex', defaultEnabled: false },
  { packageName: 'com.paypal.android.p2pmobile', label: 'PayPal', account: 'PayPal', defaultEnabled: false },
  { packageName: 'com.transferwise.android', label: 'Wise', account: 'Wise', defaultEnabled: false },
];

export const DEFAULT_ALLOWED_PACKAGES = KNOWN_BANK_APPS.filter(a => a.defaultEnabled).map(a => a.packageName);

export type ParsedNotification = {
  ignored: boolean;
  amount?: number;
  originalAmount?: number;
  originalCurrency: string;
  type: 'Income' | 'Expense';
  merchant?: string;
  account: string;
  confidence: number;
};

const IGNORE_PATTERNS = [
  /\b(one[\s-]?time\s+passcode|verification\s+code|security\s+code|codice\s+di\s+verifica|otp|passcode|pin\s+is|login\s+code)\b/i,
  /\b(statement\s+is\s+ready|new\s+statement|estratto\s+conto\s+disponibile|paperless\s+statement)\b/i,
  /\b(rate\s+our\s+app|feedback|survey|special\s+offer|offerta\s+speciale|earn\s+cashback|invite\s+a\s+friend)\b/i,
  /\b(approve\s+this\s+login|confirm\s+it'?s\s+you|autorizza\s+l'?accesso)\b/i,
];

const INCOME_PATTERNS = [
  /\b(you\s+received|received|incoming|credited|refund|refunded|cashback|salary|paid\s+in|deposit|deposited|money\s+in|hai\s+ricevuto|accredito|rimborso|bonifico\s+in\s+entrata)\b/i,
  /(?:^|\s)\+\s*[£€$]/,
];

const CURRENCY_MAP: Record<string, string> = {
  '£': 'GBP',
  gbp: 'GBP',
  '€': 'EUR',
  eur: 'EUR',
  '$': 'USD',
  usd: 'USD',
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function parseLocalizedNumber(raw: string): number | undefined {
  let s = raw.trim().replace(/\s+/g, '');
  if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(s)) {
    s = s.replace(/,/g, '');
  } else if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (/^\d+,\d{1,2}$/.test(s)) {
    s = s.replace(',', '.');
  }
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0 || n > 1e9) return undefined;
  return round2(n);
}

export function inferAccountFromNotification(packageName: string, title: string, body: string, appLabel?: string): string {
  const pkg = (packageName || '').toLowerCase().trim();
  const known = KNOWN_BANK_APPS.find(a => a.packageName.toLowerCase() === pkg);
  const combined = `${appLabel || ''} ${title || ''} ${body || ''} ${pkg}`.toLowerCase();

  // Check explicit bank names in notification text first (e.g. Google Wallet saying "Barclays" or "Capital One")
  if (combined.includes('capital one')) return 'Capital One';
  if (combined.includes('barclays') || combined.includes('barclaycard')) return 'Barclays';
  if (combined.includes('zable')) return 'Zable';
  if (combined.includes('uphold')) return 'Uphold';
  if (combined.includes('monzo')) return 'Monzo';
  if (combined.includes('revolut')) return 'Revolut';
  if (combined.includes('chase')) return 'Chase UK';
  if (combined.includes('starling')) return 'Starling';
  if (combined.includes('amex') || combined.includes('american express')) return 'Amex';
  if (combined.includes('paypal')) return 'PayPal';
  if (combined.includes('wise')) return 'Wise';

  if (known) return known.account;
  if (appLabel && appLabel.trim()) return appLabel.trim();
  return 'Barclays';
}

function cleanMerchantName(raw: string): string {
  return raw
    .replace(/^[\s:–—-]+/, '')
    .replace(/\b(on\s+your\s+.+|using\s+your\s+.+|with\s+your\s+.+|con\s+carta\s+.+|sul\s+conto\s+.+|ending\s+in\s+\d{4}.*|card\s+\*{2,4}\d{4}.*|available\s+balance.*|saldo\s+disponibile.*)$/i, '')
    .replace(/[.,;!?]+$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function extractMerchant(title: string, body: string): string | undefined {
  const candidates = [body, `${title} ${body}`, title].map(s => (s || '').trim()).filter(Boolean);

  const merchantRegexes = [
    // English: "at Pret A Manger", "to Amazon UK", "from Alex Smith", "with Uber"
    /\b(?:at|presso|da|su|a|to|from)\s+([A-Za-z0-9&'’.*\/\- ]{2,60}?)(?=\s*(?:\.|,|!|\?|\bon\s+\d|\busing\b|\bwith\s+your\b|\bcard\b|\bending\b|\bfor\s+[£€$]|\bcon\s+carta|\bsul\s+conto|\bavailable|\bsaldo|$))/i,
    // Format: "Pret A Manger - £24.50" or "TESCO EXPRESS: £12.99"
    /^([A-Za-z0-9&'’.*\/\- ]{2,45}?)\s*(?:[:–—-]|\|)\s*[+-]?\s*(?:[£€$]|GBP|EUR|USD)/i,
    // Format: "£24.50 · Pret A Manger" or "£24.50 - Pret A Manger"
    /(?:[£€$]\s*\d[\d.,]*|\d[\d.,]*\s*(?:GBP|EUR|USD))\s*(?:·|•|–|—|-|:)\s*([A-Za-z0-9&'’.*\/\- ]{2,50})/i,
  ];

  for (const text of candidates) {
    for (const re of merchantRegexes) {
      const m = text.match(re);
      if (m && m[1]) {
        const cleaned = cleanMerchantName(m[1]);
        if (
          cleaned.length >= 2 &&
          !/^(barclays|uphold|capital one|zable|google wallet|google pay|pagamento carta|card payment|payment|transaction|spesa|acquisto|alert|bank)$/i.test(cleaned)
        ) {
          return cleaned;
        }
      }
    }
  }

  // Fallback: if title looks like a merchant name (e.g. Google Wallet uses merchant as title)
  const cleanTitle = cleanMerchantName(title || '');
  if (
    cleanTitle.length >= 2 &&
    cleanTitle.length <= 45 &&
    !/^(barclays|uphold|capital one|zable|google wallet|google pay|pagamento|card payment|card purchase|transaction alert|debit card|credit card|spending alert|notifica|payment alert|payment received|bank alert)/i.test(cleanTitle)
  ) {
    return cleanTitle;
  }

  return undefined;
}

export function parseBankNotification(input: {
  packageName?: string;
  app?: string;
  appLabel?: string;
  title?: string;
  body?: string;
  text?: string;
}): ParsedNotification {
  const pkg = (input.packageName || input.app || '').trim();
  const title = (input.title || '').trim();
  const body = (input.body ?? input.text ?? '').trim();
  const combined = `${title} ${body}`.trim();
  const account = inferAccountFromNotification(pkg, title, body, input.appLabel);

  if (!combined || IGNORE_PATTERNS.some(re => re.test(combined))) {
    return { ignored: true, originalCurrency: 'GBP', type: 'Expense', account, confidence: 0 };
  }

  // Extract currency + amount
  let amount: number | undefined;
  let originalCurrency = 'GBP';

  const symbolFirst = combined.match(/([+-])?\s*([£€$])\s*(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)/);
  const codeAfter = combined.match(/([+-])?\s*(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(GBP|EUR|USD|£|€|\$)\b/i);
  const codeBefore = combined.match(/\b(GBP|EUR|USD)\s*([+-])?\s*(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)/i);

  if (symbolFirst) {
    originalCurrency = CURRENCY_MAP[symbolFirst[2].toLowerCase()] || 'GBP';
    amount = parseLocalizedNumber(symbolFirst[3]);
  } else if (codeBefore) {
    originalCurrency = CURRENCY_MAP[codeBefore[1].toLowerCase()] || 'GBP';
    amount = parseLocalizedNumber(codeBefore[3]);
  } else if (codeAfter) {
    originalCurrency = CURRENCY_MAP[codeAfter[3].toLowerCase()] || 'GBP';
    amount = parseLocalizedNumber(codeAfter[2]);
  }

  if (!amount) {
    return { ignored: true, originalCurrency: 'GBP', type: 'Expense', account, confidence: 0 };
  }

  const isIncome = INCOME_PATTERNS.some(re => re.test(combined));
  const merchant = extractMerchant(title, body);

  let confidence = 0.55;
  if (originalCurrency === 'GBP') confidence += 0.2;
  if (merchant) confidence += 0.2;
  if (KNOWN_BANK_APPS.some(a => a.packageName === pkg)) confidence += 0.05;

  return {
    ignored: false,
    amount,
    originalAmount: amount,
    originalCurrency,
    type: isIncome ? 'Income' : 'Expense',
    merchant: merchant || cleanMerchantName(title || body).slice(0, 48) || 'Movimento bancario',
    account,
    confidence: Math.min(1, round2(confidence)),
  };
}

/**
 * Deterministic 64-bit FNV-1a hex hash (sync, works identically in browser, WebView, Vitest, and Node).
 * Buckets timestamp into 2-minute windows to absorb push + SMS duplicates or Android retries.
 */
export function computePingHash(params: {
  timestamp: string;
  amount?: number;
  merchant?: string;
  body: string;
}): string {
  const epoch = Date.parse(params.timestamp);
  const bucket = Number.isFinite(epoch) ? Math.floor(epoch / 120_000) : 0;
  const pence = params.amount !== undefined ? Math.round(params.amount * 100) : 0;
  const normalizedSubject = (params.merchant || params.body || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 40);
  const raw = `${bucket}|${pence}|${normalizedSubject}`;
  let h1 = 0xdeadbeef ^ raw.length;
  let h2 = 0x41c6ce57 ^ raw.length;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return ((h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0'));
}

export function isDuplicatePing(existing: BankPing[], candidate: {
  hash: string;
  timestamp: string;
  parsedAmount?: number;
  merchant?: string;
  body: string;
}): boolean {
  if (existing.some(p => p.hash === candidate.hash && p.status !== 'ignored')) {
    return true;
  }
  const ts = Date.parse(candidate.timestamp);
  if (!Number.isFinite(ts) || candidate.parsedAmount === undefined) return false;

  const normMerchant = (candidate.merchant || candidate.body).toLowerCase().replace(/[^a-z0-9]/g, '');
  return existing.some(p => {
    if (p.status === 'ignored' || p.parsedAmount === undefined) return false;
    const pTs = Date.parse(p.timestamp);
    if (!Number.isFinite(pTs) || Math.abs(ts - pTs) > 120_000) return false;
    if (Math.round(p.parsedAmount * 100) !== Math.round(candidate.parsedAmount! * 100)) return false;
    const pNorm = (p.merchant || p.body).toLowerCase().replace(/[^a-z0-9]/g, '');
    return pNorm === normMerchant || (normMerchant.length >= 4 && pNorm.includes(normMerchant)) || (pNorm.length >= 4 && normMerchant.includes(pNorm));
  });
}

export function ruleMatchesPing(rule: CategorizationRule, ping: {
  merchant?: string;
  title: string;
  body: string;
  packageName: string;
}): boolean {
  if (!rule.enabled || !rule.pattern.trim()) return false;
  if (rule.packageName && rule.packageName.trim() && rule.packageName.trim().toLowerCase() !== ping.packageName.toLowerCase()) {
    return false;
  }
  const pattern = rule.pattern.trim();
  const merchant = (ping.merchant || '').trim().toLowerCase();
  const haystack = `${ping.merchant || ''} ${ping.title} ${ping.body}`.toLowerCase();

  if (rule.matchType === 'exact_merchant') {
    return merchant === pattern.toLowerCase();
  }
  if (rule.matchType === 'contains') {
    return haystack.includes(pattern.toLowerCase());
  }
  if (rule.matchType === 'regex') {
    try {
      return new RegExp(pattern, 'i').test(haystack);
    } catch {
      return false;
    }
  }
  return false;
}

export function findMatchingRule(rules: CategorizationRule[], ping: {
  merchant?: string;
  title: string;
  body: string;
  packageName: string;
}): CategorizationRule | undefined {
  const ordered = [...rules]
    .filter(r => r.enabled)
    .sort((a, b) => (b.priority - a.priority) || a.createdAt.localeCompare(b.createdAt));
  return ordered.find(rule => ruleMatchesPing(rule, ping));
}

function isoDateLondon(isoTimestamp: string): string {
  const parsed = Date.parse(isoTimestamp);
  const d = Number.isFinite(parsed) ? new Date(parsed) : new Date();
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export function ingestPingIntoDb(
  db: Database,
  raw: RawPingInput
): { db: Database; ping: BankPing; transaction?: Transaction } {
  const nowIso = new Date().toISOString();
  const timestamp = raw.timestamp && Number.isFinite(Date.parse(raw.timestamp)) ? new Date(raw.timestamp).toISOString() : nowIso;
  const packageName = (raw.packageName || raw.app || 'unknown.bank').trim();
  const title = (raw.title || '').trim();
  const body = (raw.body ?? raw.text ?? '').trim();
  const source: PingSource = raw.source || 'android_bridge';

  // If already ingested by exact id, skip cleanly
  const existingPings = db.bankPings || [];
  if (raw.id && existingPings.some(p => p.id === raw.id)) {
    const existing = existingPings.find(p => p.id === raw.id)!;
    const tx = existing.transactionId ? db.transactions.find(t => t.id === existing.transactionId) : undefined;
    return { db, ping: existing, transaction: tx };
  }

  const parsed = parseBankNotification({
    packageName,
    appLabel: raw.appLabel,
    title,
    body,
  });

  const amount = raw.parsedAmount ?? parsed.amount;
  const originalAmount = raw.originalAmount ?? parsed.originalAmount ?? amount;
  const originalCurrency = raw.originalCurrency || parsed.originalCurrency || 'GBP';
  const type = raw.type || parsed.type || 'Expense';
  const merchant = (raw.merchant || parsed.merchant || '').trim() || undefined;
  const account = (raw.account || parsed.account || 'Barclays').trim();
  const parseMethod = raw.parseMethod || 'regex';
  const confidence = raw.confidence ?? parsed.confidence;

  const hash = raw.hash || computePingHash({ timestamp, amount, merchant, body: `${title} ${body}` });
  const pingId = raw.id || `ping_${crypto.randomUUID()}`;

  // Ignored notification (OTP / promo / no amount)
  if (amount === undefined || (parsed.ignored && raw.parsedAmount === undefined)) {
    const ping: BankPing = {
      id: pingId,
      source,
      packageName,
      appLabel: raw.appLabel,
      title,
      body,
      timestamp,
      receivedAt: raw.receivedAt || nowIso,
      hash,
      status: 'ignored',
      account,
      originalCurrency,
      parseMethod,
      confidence: 0,
    };
    return {
      db: { ...db, bankPings: [ping, ...existingPings].slice(0, 400) },
      ping,
    };
  }

  // Deduplication check
  if (isDuplicatePing(existingPings, { hash, timestamp, parsedAmount: amount, merchant, body: `${title} ${body}` })) {
    const ping: BankPing = {
      id: pingId,
      source,
      packageName,
      appLabel: raw.appLabel,
      title,
      body,
      timestamp,
      receivedAt: raw.receivedAt || nowIso,
      hash,
      status: 'duplicate',
      parsedAmount: amount,
      originalAmount,
      originalCurrency,
      type,
      merchant,
      account,
      parseMethod,
      confidence,
    };
    return {
      db: { ...db, bankPings: [ping, ...existingPings].slice(0, 400) },
      ping,
    };
  }

  // Categorization rules engine
  const rules = db.categorizationRules || [];
  const matched = findMatchingRule(rules, { merchant, title, body, packageName });
  const validCategory = matched && db.tags.some(t => t.id === matched.categoryId) ? matched.categoryId : undefined;
  const finalAccount = matched?.account?.trim() || account;

  // Non-GBP notifications always stay pending_review so user can verify GBP conversion
  const isAuto = Boolean(validCategory) && originalCurrency === 'GBP';
  const status: PingStatus = isAuto ? 'auto_categorized' : 'pending_review';

  const txId = crypto.randomUUID();
  const tx: Transaction = {
    id: txId,
    type,
    description: merchant || title || 'Movimento bancario',
    amount,
    date: isoDateLondon(timestamp),
    recurring: false,
    account: finalAccount,
    tags: validCategory ? [validCategory] : [],
    subcategoryId: validCategory ? matched?.subcategoryId : undefined,
    sourceId: `ping:${hash}`,
    pingId,
  };

  const ping: BankPing = {
    id: pingId,
    source,
    packageName,
    appLabel: raw.appLabel,
    title,
    body,
    timestamp,
    receivedAt: raw.receivedAt || nowIso,
    hash,
    status,
    parsedAmount: amount,
    originalAmount,
    originalCurrency,
    type,
    merchant: tx.description,
    account: finalAccount,
    categoryId: validCategory,
    subcategoryId: matched?.subcategoryId,
    ruleId: matched?.id,
    transactionId: txId,
    parseMethod,
    confidence,
  };

  const nextRules = matched
    ? rules.map(r => (r.id === matched.id ? { ...r, hits: (r.hits || 0) + 1 } : r))
    : rules;

  return {
    db: {
      ...db,
      transactions: [...db.transactions, tx],
      bankPings: [ping, ...existingPings].slice(0, 400),
      categorizationRules: nextRules,
    },
    ping,
    transaction: tx,
  };
}

export function assignPingCategory(
  db: Database,
  pingId: string,
  categoryId: string,
  account?: string
): Database {
  const pings = db.bankPings || [];
  const target = pings.find(p => p.id === pingId);
  if (!target) return db;

  const validTag = db.tags.some(t => t.id === categoryId) ? categoryId : undefined;
  const nextAccount = account?.trim() || target.account || 'Barclays';

  const nextPings = pings.map(p =>
    p.id === pingId
      ? {
          ...p,
          categoryId: validTag,
          account: nextAccount,
          status: validTag ? ('auto_categorized' as PingStatus) : ('pending_review' as PingStatus),
        }
      : p
  );

  const nextTransactions = target.transactionId
    ? db.transactions.map(t =>
        t.id === target.transactionId
          ? { ...t, tags: validTag ? [validTag] : [], account: nextAccount }
          : t
      )
    : db.transactions;

  return { ...db, bankPings: nextPings, transactions: nextTransactions };
}

export function ignorePing(db: Database, pingId: string): Database {
  const pings = db.bankPings || [];
  const target = pings.find(p => p.id === pingId);
  if (!target) return db;

  return {
    ...db,
    bankPings: pings.map(p => (p.id === pingId ? { ...p, status: 'ignored' as PingStatus, transactionId: undefined } : p)),
    transactions: target.transactionId ? db.transactions.filter(t => t.id !== target.transactionId) : db.transactions,
  };
}

export function createRuleFromPing(
  db: Database,
  pingId: string,
  options: {
    categoryId: string;
    matchType?: RuleMatchType;
    pattern?: string;
    account?: string;
    applyRetroactively?: boolean;
  }
): { db: Database; rule: CategorizationRule; updatedCount: number } {
  const pings = db.bankPings || [];
  const target = pings.find(p => p.id === pingId);
  if (!target) throw new Error('Ping non trovato');
  if (!db.tags.some(t => t.id === options.categoryId)) throw new Error('Categoria non valida');

  const pattern = (options.pattern || target.merchant || target.title || '').trim();
  if (!pattern) throw new Error('Pattern della regola mancante');

  const rule: CategorizationRule = {
    id: `rule_${crypto.randomUUID()}`,
    name: pattern,
    pattern,
    matchType: options.matchType || 'contains',
    priority: 100,
    categoryId: options.categoryId,
    account: options.account || target.account,
    enabled: true,
    createdAt: new Date().toISOString(),
    hits: 0,
  };

  let nextDb: Database = {
    ...db,
    categorizationRules: [rule, ...(db.categorizationRules || [])],
  };

  let updatedCount = 0;
  const applyRetro = options.applyRetroactively !== false;

  if (applyRetro) {
    const matchedPingIds = new Set<string>();
    for (const p of nextDb.bankPings || []) {
      if (p.id === pingId || (p.status === 'pending_review' && ruleMatchesPing(rule, p))) {
        matchedPingIds.add(p.id);
      }
    }
    updatedCount = matchedPingIds.size;
    nextDb = {
      ...nextDb,
      bankPings: (nextDb.bankPings || []).map(p =>
        matchedPingIds.has(p.id)
          ? {
              ...p,
              categoryId: rule.categoryId,
              account: rule.account || p.account,
              ruleId: rule.id,
              status: 'auto_categorized' as PingStatus,
            }
          : p
      ),
      transactions: nextDb.transactions.map(t =>
        t.pingId && matchedPingIds.has(t.pingId)
          ? { ...t, tags: [rule.categoryId], account: rule.account || t.account }
          : t
      ),
      categorizationRules: (nextDb.categorizationRules || []).map(r =>
        r.id === rule.id ? { ...r, hits: updatedCount } : r
      ),
    };
  } else {
    nextDb = assignPingCategory(nextDb, pingId, rule.categoryId, rule.account);
    updatedCount = 1;
  }

  return { db: nextDb, rule, updatedCount };
}

export type EnvelopeRange = '1W' | '1M' | '3M' | '1Y';

export type CategoryEnvelopeStat = {
  tagId: string;
  name: string;
  color: string;
  spent: number;
  budget: number;
  remaining: number;
  pctOfSpend: number;
  pctOfBudget: number;
  overBudget: boolean;
  count: number;
};

export function filterTransactionsByRange(
  transactions: Transaction[],
  range: EnvelopeRange,
  anchorYear: number,
  anchorMonth: number,
  referenceDate = new Date()
): Transaction[] {
  const expenses = transactions.filter(t => t.type === 'Expense');
  if (range === '1Y') {
    return expenses.filter(t => +t.date.slice(0, 4) === anchorYear);
  }
  if (range === '1M') {
    const prefix = `${anchorYear}-${String(anchorMonth + 1).padStart(2, '0')}`;
    return expenses.filter(t => t.date.startsWith(prefix));
  }
  const days = range === '1W' ? 7 : 90;
  const end = new Date(referenceDate);
  const start = new Date(end.getTime() - days * 86_400_000);
  const startIso = start.toISOString().slice(0, 10);
  const endIso = end.toISOString().slice(0, 10);
  return expenses.filter(t => t.date >= startIso && t.date <= endIso);
}

export function computeEnvelopeStats(
  db: Database,
  transactions: Transaction[]
): { totalSpent: number; envelopes: CategoryEnvelopeStat[]; uncategorized: number; uncategorizedCount: number } {
  const expenses = transactions.filter(t => t.type === 'Expense');
  const totalSpent = round2(expenses.reduce((s, t) => s + t.amount, 0));
  const budgets = db.categoryBudgets || {};

  const envelopes: CategoryEnvelopeStat[] = db.tags.map(tag => {
    const matching = expenses.filter(t => t.tags.includes(tag.id));
    const spent = round2(matching.reduce((s, t) => s + t.amount, 0));
    const budget = round2(Number(budgets[tag.id] || 0));
    const remaining = budget > 0 ? round2(budget - spent) : 0;
    const pctOfSpend = totalSpent > 0 ? round2((spent / totalSpent) * 100) : 0;
    const pctOfBudget = budget > 0 ? round2((spent / budget) * 100) : 0;
    return {
      tagId: tag.id,
      name: tag.name,
      color: tag.color,
      spent,
      budget,
      remaining,
      pctOfSpend,
      pctOfBudget,
      overBudget: budget > 0 && spent > budget,
      count: matching.length,
    };
  });

  const uncatTxs = expenses.filter(t => !t.tags.length || !t.tags.some(id => db.tags.some(tag => tag.id === id)));
  const uncategorized = round2(uncatTxs.reduce((s, t) => s + t.amount, 0));

  return {
    totalSpent,
    envelopes: envelopes.sort((a, b) => b.spent - a.spent || b.budget - a.budget),
    uncategorized,
    uncategorizedCount: uncatTxs.length,
  };
}
