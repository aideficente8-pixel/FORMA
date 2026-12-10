import { mkdir, readFile, writeFile, rename, chmod } from 'node:fs/promises';
import { homedir, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { isLocalRequest } from './local-request.mjs';

const configDir = join(homedir(), '.config', 'forma');
const ingestConfigFile = join(configDir, 'ingest.json');
const geminiConfigFile = join(configDir, 'gemini.json');
const queueDir = join(homedir(), 'Library', 'Application Support', 'Forma', 'Pings');
const queueFile = join(queueDir, 'pings.json');

let queueLock = Promise.resolve();

function corsHeaders(req) {
  const origin = req.headers.origin;
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  };
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
  }
  return headers;
}

function sendJson(req, res, status, data) {
  res.writeHead(status, corsHeaders(req));
  res.end(JSON.stringify(data));
}

function isLocalHost(host) {
  const port = Number(process.env.FORMA_PORT || 5199);
  return [`localhost:${port}`, `127.0.0.1:${port}`].includes(String(host || '').toLowerCase());
}

async function readBody(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (Buffer.byteLength(text) > 512 * 1024) {
      throw Object.assign(new Error('Payload troppo grande'), { status: 413 });
    }
  }
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error('JSON non valido'), { status: 400 });
  }
}

export async function getOrCreateIngestConfig() {
  try {
    const raw = JSON.parse(await readFile(ingestConfigFile, 'utf8'));
    if (typeof raw?.token === 'string' && raw.token.length >= 24) return raw;
  } catch {}
  const token = `forma_${randomBytes(24).toString('hex')}`;
  const cfg = { token, createdAt: new Date().toISOString() };
  await mkdir(configDir, { recursive: true, mode: 0o700 });
  await chmod(configDir, 0o700).catch(() => {});
  await writeFile(ingestConfigFile, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  await chmod(ingestConfigFile, 0o600).catch(() => {});
  return cfg;
}

async function rotateToken() {
  const token = `forma_${randomBytes(24).toString('hex')}`;
  const cfg = { token, createdAt: new Date().toISOString() };
  await mkdir(configDir, { recursive: true, mode: 0o700 });
  await writeFile(ingestConfigFile, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  await chmod(ingestConfigFile, 0o600).catch(() => {});
  return cfg;
}

async function readGeminiConfig() {
  try {
    const v = JSON.parse(await readFile(geminiConfigFile, 'utf8'));
    if (typeof v?.apiKey === 'string' && typeof v?.model === 'string') return v;
  } catch {}
  return null;
}

function validBearer(req, expectedToken) {
  const auth = String(req.headers.authorization || '');
  if (!auth.startsWith('Bearer ')) return false;
  const provided = auth.slice(7).trim();
  const a = Buffer.from(provided);
  const b = Buffer.from(expectedToken);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function getReachableUrls(port = 5199) {
  const urls = [`http://localhost:${port}`];
  const interfaces = networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    for (const info of entries || []) {
      if (info.family === 'IPv4' && !info.internal) {
        urls.push(`http://${info.address}:${port}`);
      }
    }
  }
  return [...new Set(urls)];
}

// --- Deterministic parser + hash matching src/pingEngine.ts ---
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

const CURRENCY_MAP = { '£': 'GBP', gbp: 'GBP', '€': 'EUR', eur: 'EUR', '$': 'USD', usd: 'USD' };

function parseLocalizedNumber(raw) {
  let s = String(raw || '').trim().replace(/\s+/g, '');
  if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(s)) s = s.replace(/,/g, '');
  else if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0 || n > 1e9) return undefined;
  return Math.round(n * 100) / 100;
}

function inferAccount(pkg, title, body, appLabel) {
  const combined = `${appLabel || ''} ${title || ''} ${body || ''} ${pkg || ''}`.toLowerCase();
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
  return (appLabel || '').trim() || 'Barclays';
}

function cleanMerchant(raw) {
  return String(raw || '')
    .replace(/^[\s:–—-]+/, '')
    .replace(/\b(on\s+your\s+.+|using\s+your\s+.+|with\s+your\s+.+|con\s+carta\s+.+|sul\s+conto\s+.+|ending\s+in\s+\d{4}.*|card\s+\*{2,4}\d{4}.*|available\s+balance.*|saldo\s+disponibile.*)$/i, '')
    .replace(/[.,;!?]+$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

export function parsePingServer(input) {
  const pkg = String(input.packageName || input.app || 'unknown.bank').trim();
  const title = String(input.title || '').trim();
  const body = String(input.body ?? input.text ?? '').trim();
  const combined = `${title} ${body}`.trim();
  const account = inferAccount(pkg, title, body, input.appLabel);

  if (!combined || IGNORE_PATTERNS.some(re => re.test(combined))) {
    return { ignored: true, account, originalCurrency: 'GBP', type: 'Expense', confidence: 0 };
  }

  let amount;
  let originalCurrency = 'GBP';
  const symbolFirst = combined.match(/([+-])?\s*([£€$])\s*(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)/);
  const codeBefore = combined.match(/\b(GBP|EUR|USD)\s*([+-])?\s*(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)/i);
  const codeAfter = combined.match(/([+-])?\s*(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(GBP|EUR|USD|£|€|\$)\b/i);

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
    return { ignored: false, needsAi: true, account, originalCurrency: 'GBP', type: 'Expense', confidence: 0 };
  }

  const type = INCOME_PATTERNS.some(re => re.test(combined)) ? 'Income' : 'Expense';
  const regexes = [
    /\b(?:at|presso|da|su|a|to|from)\s+([A-Za-z0-9&'’.*\/\- ]{2,60}?)(?=\s*(?:\.|,|!|\?|\bon\s+\d|\busing\b|\bwith\s+your\b|\bcard\b|\bending\b|\bfor\s+[£€$]|\bcon\s+carta|\bsul\s+conto|\bavailable|\bsaldo|$))/i,
    /^([A-Za-z0-9&'’.*\/\- ]{2,45}?)\s*(?:[:–—-]|\|)\s*[+-]?\s*(?:[£€$]|GBP|EUR|USD)/i,
    /(?:[£€$]\s*\d[\d.,]*|\d[\d.,]*\s*(?:GBP|EUR|USD))\s*(?:·|•|–|—|-|:)\s*([A-Za-z0-9&'’.*\/\- ]{2,50})/i,
  ];

  let merchant;
  for (const text of [body, combined, title].filter(Boolean)) {
    for (const re of regexes) {
      const m = text.match(re);
      if (m?.[1]) {
        const cleaned = cleanMerchant(m[1]);
        if (cleaned.length >= 2 && !/^(barclays|uphold|capital one|zable|google wallet|google pay|pagamento carta|card payment|payment|transaction|spesa|acquisto|alert|bank)$/i.test(cleaned)) {
          merchant = cleaned;
          break;
        }
      }
    }
    if (merchant) break;
  }

  return {
    ignored: false,
    needsAi: !merchant,
    amount,
    originalAmount: amount,
    originalCurrency,
    type,
    merchant: merchant || cleanMerchant(title || body).slice(0, 48) || 'Movimento bancario',
    account,
    confidence: merchant ? 0.92 : 0.65,
  };
}

export function computePingHashServer({ timestamp, amount, merchant, body }) {
  const epoch = Date.parse(timestamp);
  const bucket = Number.isFinite(epoch) ? Math.floor(epoch / 120_000) : 0;
  const pence = amount !== undefined ? Math.round(amount * 100) : 0;
  const normalizedSubject = String(merchant || body || '')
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
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

async function parseWithGeminiFallback(input) {
  const cfg = await readGeminiConfig();
  if (!cfg) return null;
  try {
    const prompt = `Estrai i dati di questa notifica bancaria in JSON stretto con le chiavi: {"isTransaction": boolean, "amount": number|null, "currency": "GBP"|"EUR"|"USD", "type": "Expense"|"Income", "merchant": string|null, "account": string|null}. Rispondi SOLO con il JSON.\nApp: ${input.packageName || ''}\nTitolo: ${input.title || ''}\nTesto: ${input.body || input.text || ''}`;
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: 256, responseMimeType: 'application/json' },
        }),
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!response.ok) return null;
    const data = await response.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('').trim();
    if (!rawText) return null;
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.isTransaction === false) return { ignored: true };
    const amt = Number(parsed.amount);
    if (!Number.isFinite(amt) || amt <= 0) return null;
    return {
      ignored: false,
      amount: Math.round(amt * 100) / 100,
      originalAmount: Math.round(amt * 100) / 100,
      originalCurrency: ['GBP', 'EUR', 'USD'].includes(parsed.currency) ? parsed.currency : 'GBP',
      type: parsed.type === 'Income' ? 'Income' : 'Expense',
      merchant: typeof parsed.merchant === 'string' && parsed.merchant.trim() ? parsed.merchant.trim().slice(0, 80) : undefined,
      account: typeof parsed.account === 'string' && parsed.account.trim() ? parsed.account.trim().slice(0, 60) : undefined,
      parseMethod: 'gemini',
      confidence: 0.85,
    };
  } catch {
    return null;
  }
}

async function readQueue() {
  try {
    const parsed = JSON.parse(await readFile(queueFile, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeQueue(items) {
  await mkdir(queueDir, { recursive: true, mode: 0o700 });
  const trimmed = items.slice(0, 400);
  const tmp = `${queueFile}.${Date.now()}.tmp`;
  await writeFile(tmp, JSON.stringify(trimmed, null, 2), { mode: 0o600 });
  await rename(tmp, queueFile);
}

function serialized(fn) {
  const next = queueLock.catch(() => {}).then(fn);
  queueLock = next;
  return next;
}

export async function handlePings(req, res, pathname) {
  if (!pathname.startsWith('/api/ingest')) return false;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders(req));
    res.end();
    return true;
  }

  try {
    const cfg = await getOrCreateIngestConfig();
    const host = req.headers.host;
    const origin = req.headers.origin;
    const local = isLocalHost(host);
    const sameOriginLocal = isLocalRequest(req) && local && (!origin || origin === `http://${host}`);
    const hasBearer = validBearer(req, cfg.token);

    // 1) Localhost config discovery (for FORMA UI on Mac)
    if (req.method === 'GET' && pathname === '/api/ingest/config') {
      if (!sameOriginLocal) {
        sendJson(req, res, 403, { error: 'Configurazione disponibile solo su Forma locale' });
        return true;
      }
      const gemini = await readGeminiConfig();
      sendJson(req, res, 200, {
        token: cfg.token,
        createdAt: cfg.createdAt,
        port: Number(process.env.FORMA_PORT || 5199),
        urls: getReachableUrls(Number(process.env.FORMA_PORT || 5199)),
        geminiAvailable: !!gemini,
      });
      return true;
    }

    // 2) Rotate bearer token (localhost UI only)
    if (req.method === 'POST' && pathname === '/api/ingest/token/rotate') {
      if (!sameOriginLocal) {
        sendJson(req, res, 403, { error: 'Operazione consentita solo su Forma locale' });
        return true;
      }
      const nextCfg = await rotateToken();
      sendJson(req, res, 200, { token: nextCfg.token, createdAt: nextCfg.createdAt });
      return true;
    }

    // 3) Health / connection check (Bearer or localhost)
    if (req.method === 'GET' && pathname === '/api/ingest/health') {
      if (!hasBearer && !sameOriginLocal) {
        sendJson(req, res, 401, { error: 'Token Bearer mancante o non valido' });
        return true;
      }
      sendJson(req, res, 200, { ok: true, service: 'forma-ingest', serverTime: new Date().toISOString() });
      return true;
    }

    // 4) Ingest a bank notification ping (Bearer token from Android/Tasker/curl OR localhost)
    if (req.method === 'POST' && (pathname === '/api/ingest/ping' || pathname === '/api/ingest/notification')) {
      if (!hasBearer && !sameOriginLocal) {
        sendJson(req, res, 401, { error: 'Token Bearer mancante o non valido' });
        return true;
      }
      const input = await readBody(req);
      const packageName = String(input.packageName || input.app || 'unknown.bank').trim().slice(0, 140);
      const title = String(input.title || '').trim().slice(0, 240);
      const body = String(input.body ?? input.text ?? '').trim().slice(0, 1200);
      if (!title && !body) {
        sendJson(req, res, 400, { error: 'Inserisci almeno title o body/text della notifica' });
        return true;
      }

      const timestamp =
        input.timestamp && Number.isFinite(Date.parse(input.timestamp))
          ? new Date(input.timestamp).toISOString()
          : new Date().toISOString();

      let parsed = parsePingServer({ packageName, appLabel: input.appLabel, title, body });
      let parseMethod = 'regex';

      if (parsed.needsAi && !parsed.ignored) {
        const ai = await parseWithGeminiFallback({ packageName, title, body });
        if (ai) {
          if (ai.ignored) {
            parsed = { ...parsed, ignored: true };
          } else {
            parsed = {
              ...parsed,
              amount: ai.amount ?? parsed.amount,
              originalAmount: ai.originalAmount ?? parsed.originalAmount,
              originalCurrency: ai.originalCurrency || parsed.originalCurrency,
              type: ai.type || parsed.type,
              merchant: ai.merchant || parsed.merchant,
              account: ai.account || parsed.account,
              confidence: ai.confidence ?? parsed.confidence,
            };
            parseMethod = 'gemini';
          }
        }
      }

      const hash = computePingHashServer({
        timestamp,
        amount: parsed.amount,
        merchant: parsed.merchant,
        body: `${title} ${body}`,
      });

      const record = {
        id: typeof input.id === 'string' && input.id.trim() ? input.id.trim().slice(0, 100) : `ping_${randomUUID()}`,
        source: ['android_native', 'android_bridge', 'ios_shortcut', 'webhook', 'manual_test'].includes(input.source)
          ? input.source
          : 'android_bridge',
        packageName,
        appLabel: typeof input.appLabel === 'string' ? input.appLabel.trim().slice(0, 80) : undefined,
        title,
        body,
        timestamp,
        receivedAt: new Date().toISOString(),
        hash,
        parsedAmount: parsed.ignored ? undefined : parsed.amount,
        originalAmount: parsed.ignored ? undefined : parsed.originalAmount,
        originalCurrency: parsed.originalCurrency || 'GBP',
        type: parsed.type || 'Expense',
        merchant: parsed.ignored ? undefined : parsed.merchant,
        account: parsed.account || 'Barclays',
        parseMethod,
        confidence: parsed.confidence ?? 0,
        ignored: Boolean(parsed.ignored),
        synced: false,
      };

      const outcome = await serialized(async () => {
        const items = await readQueue();
        const duplicate = items.some(item => item.hash === hash && !item.ignored);
        const stored = { ...record, duplicate };
        await writeQueue([stored, ...items]);
        return { duplicate, ping: stored };
      });

      sendJson(req, res, outcome.duplicate ? 200 : 201, {
        ok: true,
        duplicate: outcome.duplicate,
        ping: outcome.ping,
      });
      return true;
    }

    // 5) Fetch queued pings (for FORMA UI polling or sync)
    if (req.method === 'GET' && pathname === '/api/ingest/pings') {
      if (!hasBearer && !sameOriginLocal) {
        sendJson(req, res, 401, { error: 'Non autorizzato' });
        return true;
      }
      const query = new URL(req.url, 'http://localhost').searchParams;
      const includeSynced = query.get('all') === '1';
      const items = await readQueue();
      const filtered = includeSynced ? items : items.filter(i => !i.synced);
      sendJson(req, res, 200, { pings: filtered, totalQueued: items.length, serverTime: new Date().toISOString() });
      return true;
    }

    // 6) Acknowledge synced pings
    if (req.method === 'POST' && pathname === '/api/ingest/pings/ack') {
      if (!hasBearer && !sameOriginLocal) {
        sendJson(req, res, 401, { error: 'Non autorizzato' });
        return true;
      }
      const input = await readBody(req);
      const ids = Array.isArray(input.ids) ? new Set(input.ids.map(String)) : new Set();
      await serialized(async () => {
        const items = await readQueue();
        const next = items.map(item => (ids.has(item.id) ? { ...item, synced: true } : item));
        await writeQueue(next);
      });
      sendJson(req, res, 200, { ok: true, acknowledged: ids.size });
      return true;
    }

    sendJson(req, res, 404, { error: 'Endpoint ingest non trovato' });
    return true;
  } catch (error) {
    const status = error?.status || 500;
    sendJson(req, res, status, { error: error?.message || 'Errore interno ingest' });
    return true;
  }
}
