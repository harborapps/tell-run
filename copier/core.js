// Tell Copier: follows up to 10 Polymarket bots and mirrors their crypto
// price-level trades onto matching Kalshi markets, scaled to your bankroll.
//
// Every followed bot is copied on paper. Real-money copying for a bot only
// unlocks after 30 days on paper with 20+ settled trades and a profit, and
// only when you switch it on. Hard limits apply to every real trade.
//
// Host-agnostic: the host passes a key/value store, a Kalshi client and fetch.

import { kalshiFee } from '../docs/lib/pricing.js';
import { kalshiPrice as kp } from '../docs/lib/sources.js';

export const MAX_BOTS = 10;

// Password that skips the paper trial. Only a salted PBKDF2 hash is stored.
const UNLOCK = { salt: '00cacc478f64b06cd11240f2732efe78', iterations: 20000, hash: 'de8514f6d325c6c00b71f899c0b3addd160d71e5e596978c0a53a6ed6ea4a65c' };
const hexToBytes = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));

export async function checkUnlock(password) {
  if (typeof password !== 'string' || !password) return false;
  const subtle = globalThis.crypto.subtle;
  const key = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: hexToBytes(UNLOCK.salt), iterations: UNLOCK.iterations }, key, 256));
  const want = hexToBytes(UNLOCK.hash);
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= bits[i] ^ want[i];
  return diff === 0;
}
export const PAPER_DAYS = 30;
export const MIN_PAPER_TRADES = 20;
const DAY = 864e5;
const PM_DATA = 'https://data-api.polymarket.com';
const PM_GAMMA = 'https://gamma-api.polymarket.com';
const SERIES = { BTC: 'KXBTCD', ETH: 'KXETHD' };

export function defaultConfig() {
  return {
    bankroll: 100,
    bots: [],
    liveEnabled: false,
    paused: false,
    limits: { minPerTrade: 1, maxPerTrade: 5, maxOpenLive: 50, dailyLossLimit: 20, maxTradesPerDay: 30, maxSlippage: 0.04 },
  };
}

function emptyBot(now) {
  return { lastTs: null, seen: [], capital: null, capitalAt: 0, paperStartedAt: now, paper: { open: [], closed: [] }, live: { open: [], closed: [] }, skipped: [] };
}

const pick = (o, ...keys) => { for (const k of keys) if (o?.[k] !== undefined && o[k] !== null && o[k] !== '') return o[k]; };
const etDate = (ts) => new Date(ts).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const r2 = (v) => Math.round(v * 100) / 100;

// ---------- reading a bot's trade ----------

/** "Will the price of Bitcoin be above $92,000 on December 13?" -> {asset, dir, strike} */
export function parseThreshold(title) {
  const t = String(title).toLowerCase();
  if (/up or down/.test(t)) return { unsupported: 'Up/Down market (speed or pair trade, not copyable)' };
  const asset = /bitcoin|\bbtc\b/.test(t) ? 'BTC' : /ethereum|\beth\b/.test(t) ? 'ETH' : null;
  if (!asset) return { unsupported: 'Not a Bitcoin or Ether market' };
  if (/(dip|reach|hit|between|range|all[- ]time)/.test(t)) return { unsupported: 'Touch or range market (no Kalshi match)' };
  const m = t.match(/(above|greater than|over|higher than|below|less than|under|lower than)\s*\$?\s*([\d,]+(?:\.\d+)?)\s*(k)?/);
  if (!m) return { unsupported: 'Could not read the price level' };
  let strike = Number(m[2].replace(/,/g, ''));
  if (m[3]) strike *= 1000;
  const dir = /above|greater|over|higher/.test(m[1]) ? 'above' : 'below';
  return { asset, dir, strike };
}

export function normActivity(a) {
  const ts = Number(pick(a, 'timestamp')) * 1000;
  return {
    id: String(pick(a, 'transaction_hash', 'transactionHash', 'id') || `${ts}-${pick(a, 'condition_id', 'conditionId')}-${pick(a, 'size')}`),
    type: String(pick(a, 'type') || '').toUpperCase(),
    side: String(pick(a, 'side') || '').toUpperCase(),
    conditionId: pick(a, 'condition_id', 'conditionId') || '',
    title: pick(a, 'title') || '',
    outcome: String(pick(a, 'outcome') || ''),
    price: Number(pick(a, 'price')),
    usdc: Number(pick(a, 'usdc_size', 'usdcSize')) || Number(pick(a, 'size')) * Number(pick(a, 'price')),
    ts,
  };
}

/** Pick the Kalshi "above $X" market closest to the bot's level and deadline. */
export function matchKalshi(markets, parsed, endTs) {
  let best = null;
  for (const m of markets) {
    if (!/^greater/.test(m.strike_type || '')) continue;
    const strike = Number(m.floor_strike);
    const close = Date.parse(m.close_time);
    if (!(strike > 0) || !Number.isFinite(close)) continue;
    if (Math.abs(close - endTs) > 90 * 60e3) continue;
    const gap = Math.abs(strike - parsed.strike) / parsed.strike;
    if (gap > 0.006) continue;
    const score = gap + Math.abs(close - endTs) / (90 * 60e3) * 0.001;
    if (!best || score < best.score) best = { m, strike, close, score };
  }
  return best;
}

/** Bot bought `outcome` on "above/below K". Which Kalshi side means the same thing? */
export function kalshiSide(parsed, outcome) {
  const yes = /^yes$/i.test(outcome);
  if (!yes && !/^no$/i.test(outcome)) return null;
  return parsed.dir === 'above' ? (yes ? 'yes' : 'no') : (yes ? 'no' : 'yes');
}

/** Scale the bot's dollar amount down to your bankroll. */
export function sizeTrade({ botUsdc, botCapital, bankroll, price, maxPerTrade, minPerTrade = 0 }) {
  const scale = bankroll / Math.max(botCapital || 0, 1000);
  // Scaled copy, raised to your minimum bet, never above your maximum.
  let dollars = Math.min(Math.max(botUsdc * scale, minPerTrade), maxPerTrade);
  let contracts = Math.floor(dollars / price);
  if (contracts < 1 && dollars >= price * 0.5 && price <= maxPerTrade) contracts = 1;
  return { scale, dollars, contracts };
}

// ---------- results ----------

export function stats(book) {
  const c = book.closed;
  const pnl = c.reduce((a, x) => a + x.pnl, 0);
  return { settled: c.length, wins: c.filter((x) => x.won).length, pnl: r2(pnl), open: book.open.length, openCost: r2(book.open.reduce((a, x) => a + x.cost, 0)) };
}

export function eligibility(bot, now = Date.now(), bypass = false) {
  const s = stats(bot.paper);
  const days = (now - bot.paperStartedAt) / DAY;
  if (bypass) return { eligible: true, reasons: [], days: Math.floor(days), bypassed: true };
  const reasons = [];
  if (days < PAPER_DAYS) reasons.push(`${Math.ceil(PAPER_DAYS - days)} more days on paper`);
  if (s.settled < MIN_PAPER_TRADES) reasons.push(`${MIN_PAPER_TRADES - s.settled} more settled paper trades`);
  if (s.pnl <= 0) reasons.push('paper results must be profitable');
  return { eligible: reasons.length === 0, reasons, days: Math.floor(days) };
}

// ---------- the minute-by-minute loop ----------

export async function tick({ store, kalshi, fetchImpl = fetch, now = Date.now(), log: extLog } = {}) {
  const config = { ...defaultConfig(), ...((await store.get('config')) || {}) };
  config.limits = { ...defaultConfig().limits, ...(config.limits || {}) };
  const state = (await store.get('state')) || { bots: {}, log: [], errors: [], liveDay: null, pmEnd: {} };
  const strip = (st) => JSON.stringify({ ...st, lastTick: 0, bots: Object.fromEntries(Object.entries(st.bots || {}).map(([k, b]) => [k, { ...b, checkedAt: 0 }])) });
  const before = strip(state);
  state.pmEnd ||= {};
  const log = (msg, extra = {}) => { state.log.push({ at: now, msg, ...extra }); extLog?.(msg); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const getJson = async (url) => {
    for (let attempt = 0; ; attempt++) {
      const r = await fetchImpl(url, { headers: { accept: 'application/json' } });
      if (r.ok) return r.json();
      if (r.status === 429 && attempt === 0) { await sleep(1500); continue; }
      const e = new Error(`${r.status} ${new URL(url).pathname}`); e.status = r.status; throw e;
    }
  };

  const today = etDate(now);
  if (!state.liveDay || state.liveDay.date !== today) state.liveDay = { date: today, trades: 0, realized: 0 };

  // 1. settle anything past its close (at most 15 lookups per run)
  let settleBudget = 15;
  for (const [wallet, bot] of Object.entries(state.bots)) {
    for (const bookName of ['paper', 'live']) {
      const book = bot[bookName];
      const still = [];
      for (const p of book.open) {
        if (now < p.closeTs + 5 * 60e3 || settleBudget <= 0) { still.push(p); continue; }
        settleBudget--;
        try {
          const m = await kalshi.market(p.ticker);
          const result = String(m.result || '').toLowerCase();
          if (result !== 'yes' && result !== 'no') { still.push(p); continue; }
          const won = result === p.side;
          const pnl = r2((won ? p.contracts : 0) - p.cost);
          book.closed.push({ ...p, result, won, pnl, settledAt: now });
          if (bookName === 'live' && etDate(now) === today) state.liveDay.realized = r2(state.liveDay.realized + pnl);
          log(`${bookName === 'live' ? 'REAL' : 'Paper'} ${won ? 'win' : 'loss'} ${pnl >= 0 ? '+' : ''}$${pnl.toFixed(2)} · ${p.label}`, { wallet });
        } catch (e) { still.push(p); state.errors.push({ at: now, msg: `settle ${p.ticker}: ${e.message}` }); }
      }
      book.open = still;
      book.closed = book.closed.slice(-500);
    }
  }

  // 2. watch each followed bot for new buys
  const marketsCache = {};
  const kalshiMarkets = async (asset) => (marketsCache[asset] ||= await kalshi.markets(SERIES[asset]));

  for (const cfgBot of config.bots.slice(0, MAX_BOTS)) {
    const wallet = cfgBot.wallet.toLowerCase();
    const bot = (state.bots[wallet] ||= emptyBot(now));
    bot.skipped ||= [];
    if (!bot.today || bot.today.date !== today) bot.today = { date: today, seen: 0, copied: 0, skipped: 0, busy: 0 };
    bot.checkedAt = now;
    try {
      // bot size, refreshed every 6 hours
      if (!bot.capital || now - bot.capitalAt > 6 * 3600e3) {
        try {
          const v = await getJson(`${PM_DATA}/v2/value?user=${wallet}`);
          bot.capital = Number(v?.data?.value ?? v?.value ?? (Array.isArray(v) ? v[0]?.value : NaN)) || bot.capital;
          bot.capitalAt = now;
        } catch { /* keep the old figure */ }
      }
      const capital = Number(cfgBot.capital) > 0 ? Number(cfgBot.capital) : bot.capital;

      const j = await getJson(`${PM_DATA}/v2/activity?user=${wallet}&limit=50`);
      const rows = (Array.isArray(j) ? j : j.data || []).map(normActivity).filter((a) => a.type === 'TRADE' && a.side === 'BUY');
      const maxTs = Math.max(0, ...rows.map((r) => r.ts));
      if (bot.lastTs === null) { bot.lastTs = maxTs; log(`Started watching ${cfgBot.name || wallet.slice(0, 8)}`, { wallet }); continue; }
      const fresh = rows.filter((r) => r.ts >= bot.lastTs && !bot.seen.includes(r.id)).sort((a, b) => a.ts - b.ts);
      bot.lastTs = Math.max(bot.lastTs, maxTs);

      for (const t of fresh) {
        bot.seen.push(t.id);
        bot.today.seen++;
        const skip = (reason) => { bot.today.skipped++; bot.skipped.push({ at: now, title: t.title, reason }); bot.skipped = bot.skipped.slice(-20); };
        if (now - t.ts > 10 * 60e3) { skip('Too old to copy (over 10 minutes)'); continue; }
        const parsed = parseThreshold(t.title);
        if (parsed.unsupported) { skip(parsed.unsupported); continue; }
        const side = kalshiSide(parsed, t.outcome);
        if (!side) { skip(`Unknown outcome "${t.outcome}"`); continue; }

        let endTs = state.pmEnd[t.conditionId];
        if (!endTs) {
          const g = await getJson(`${PM_GAMMA}/markets?condition_ids=${t.conditionId}`);
          const mk = Array.isArray(g) ? g[0] : g?.data?.[0];
          endTs = Date.parse(pick(mk || {}, 'endDate', 'end_date', 'endDateIso'));
          if (!Number.isFinite(endTs)) { skip('Could not find the deadline'); continue; }
          state.pmEnd[t.conditionId] = endTs;
        }

        const match = matchKalshi(await kalshiMarkets(parsed.asset), parsed, endTs);
        if (!match) { skip('No Kalshi market with the same level and deadline'); continue; }
        const ask = kp(match.m, `${side}_ask`);
        if (!(ask > 0 && ask < 0.98)) { skip('No Kalshi price to buy at'); continue; }
        if (ask > t.price + config.limits.maxSlippage) { skip(`Kalshi ${Math.round(ask * 100)}¢ vs bot ${Math.round(t.price * 100)}¢: too expensive`); continue; }

        const size = sizeTrade({ botUsdc: t.usdc, botCapital: capital, bankroll: config.bankroll, price: ask, maxPerTrade: config.limits.maxPerTrade, minPerTrade: config.limits.minPerTrade });
        if (size.contracts < 1) { skip(`Too small for your bankroll ($${size.dollars.toFixed(2)}): raise Min per trade`); continue; }

        const label = `${parsed.asset} ${parsed.dir === 'above' ? '≥' : '<'} $${match.strike.toLocaleString('en-US')} · ${side.toUpperCase()} ${Math.round(ask * 100)}¢`;
        const base = { ticker: match.m.ticker, side, price: ask, closeTs: match.close, label, botUsdc: r2(t.usdc), botPrice: t.price, copiedAt: now, lagSec: Math.round((now - t.ts) / 1000) };

        // paper copy, always
        const pFee = kalshiFee(ask, size.contracts);
        bot.paper.open.push({ ...base, contracts: size.contracts, fee: pFee, cost: r2(size.contracts * ask + pFee) });
        log(`Paper copy: ${size.contracts} × ${label}`, { wallet });
        bot.today.copied++;

        // real copy, only when every gate is open
        const elig = eligibility(bot, now, !!config.paperBypass);
        if (cfgBot.mode !== 'live') continue;
        const why = [];
        if (!config.liveEnabled) why.push('real money is switched off');
        if (config.paused) why.push('copier is paused');
        if (!kalshi.hasKeys) why.push('no Kalshi API key');
        if (!elig.eligible) why.push(elig.reasons.join(', '));
        const openLive = Object.values(state.bots).reduce((a, b) => a + b.live.open.reduce((x, p) => x + p.cost, 0), 0);
        const estCost = size.contracts * ask + pFee;
        if (state.liveDay.trades >= config.limits.maxTradesPerDay) why.push('daily trade limit reached');
        if (-state.liveDay.realized >= config.limits.dailyLossLimit) why.push('daily loss limit reached');
        if (openLive + estCost > config.limits.maxOpenLive) why.push('max money in open bets reached');
        if (why.length) { skip(`Real copy blocked: ${why.join('; ')}`); continue; }

        try {
          const order = await kalshi.buy({ ticker: match.m.ticker, side, count: size.contracts, priceCents: Math.round(ask * 100), clientOrderId: `tell-${t.id}`.slice(0, 60) });
          const filled = Number(order.fill_count ?? order.filled_count ?? 0);
          if (filled < 1) { skip('Real order did not fill (price moved)'); continue; }
          const costCents = Number(order.taker_fill_cost ?? 0) + Number(order.taker_fees ?? 0) + Number(order.maker_fill_cost ?? 0) + Number(order.maker_fees ?? 0);
          const cost = costCents > 0 ? costCents / 100 : r2(filled * ask + kalshiFee(ask, filled));
          bot.live.open.push({ ...base, contracts: filled, cost: r2(cost), orderId: order.order_id });
          state.liveDay.trades++;
          log(`REAL copy: ${filled} × ${label} ($${cost.toFixed(2)})`, { wallet, real: true });
        } catch (e) {
          skip(`Real order failed: ${e.message}`);
          state.errors.push({ at: now, msg: `order ${match.m.ticker}: ${e.message}` });
        }
      }
      bot.seen = bot.seen.slice(-300);
    } catch (e) {
      bot.today.busy = (bot.today.busy || 0) + 1;
      // Polymarket rate limits are normal: the next minute catches up (trades up to 10 min old are still copied).
      if (e.status !== 429) state.errors.push({ at: now, msg: `${cfgBot.name || wallet.slice(0, 8)}: ${e.message}` });
    }
  }

  if (kalshi.hasKeys && (!state.balanceAt || now - state.balanceAt > 15 * 60e3)) {
    try { const b = await kalshi.balance(); state.balance = Number(b.balance) / 100; state.balanceAt = now; } catch (e) { state.errors.push({ at: now, msg: `balance: ${e.message}` }); }
  }
  state.log = state.log.slice(-150);
  state.errors = state.errors.slice(-30);
  const ends = Object.entries(state.pmEnd);
  if (ends.length > 400) state.pmEnd = Object.fromEntries(ends.slice(-200));
  const changed = strip(state) !== before;
  if (changed || !state.lastTick || now - state.lastTick >= 15 * 60e3) {
    state.lastTick = now;
    await store.put('state', state);
  }
  return state;
}

// ---------- status + settings API (used by the Tell app) ----------

export function summary(config, state, now = Date.now(), hasKeys = false) {
  return {
    now, lastTick: state?.lastTick || null, hasKeys,
    bankroll: config.bankroll, liveEnabled: config.liveEnabled, paused: config.paused, limits: config.limits, paperBypass: !!config.paperBypass,
    balance: state?.balance ?? null, liveDay: state?.liveDay || null,
    bots: config.bots.map((b) => {
      const s = state?.bots?.[b.wallet.toLowerCase()];
      return {
        ...b,
        capital: s?.capital ?? null,
        paper: s ? stats(s.paper) : null,
        live: s ? stats(s.live) : null,
        eligibility: s ? eligibility(s, now, !!config.paperBypass) : (config.paperBypass ? { eligible: true, reasons: [], days: 0, bypassed: true } : { eligible: false, reasons: ['waiting for first check'], days: 0 }),
        skipped: s?.skipped?.slice(-5) || [],
        today: s?.today?.date === etDate(now) ? s.today : { seen: 0, copied: 0, skipped: 0, busy: 0 },
        checkedAt: s?.checkedAt || null,
        recent: s ? [...s.live.closed.map((x) => ({ ...x, real: true })), ...s.paper.closed].sort((a, z) => z.settledAt - a.settledAt).slice(0, 10) : [],
        openPaper: s?.paper.open.slice(-10) || [],
        openLive: s?.live.open || [],
      };
    }),
    log: (state?.log || []).slice(-40).reverse(),
    errors: (state?.errors || []).slice(-5),
  };
}

export function validateConfig(input, current) {
  const next = { ...current, limits: { ...current.limits } };
  if (input.bankroll !== undefined) {
    const v = Number(input.bankroll);
    if (!(v >= 1 && v <= 1e6)) throw new Error('Bankroll must be between $1 and $1,000,000');
    next.bankroll = v;
  }
  if (input.limits) {
    for (const k of Object.keys(current.limits)) {
      if (input.limits[k] === undefined) continue;
      const v = Number(input.limits[k]);
      if (!(v >= 0)) throw new Error(`Bad value for ${k}`);
      next.limits[k] = v;
    }
  }
  if (input.bots) {
    if (!Array.isArray(input.bots) || input.bots.length > MAX_BOTS) throw new Error(`Follow up to ${MAX_BOTS} bots`);
    next.bots = input.bots.map((b) => {
      const wallet = String(b.wallet || '').toLowerCase();
      if (!/^0x[0-9a-f]{40}$/.test(wallet)) throw new Error(`Bad wallet: ${b.wallet}`);
      return { wallet, name: String(b.name || '').slice(0, 40), mode: b.mode === 'live' ? 'live' : 'paper', capital: Number(b.capital) > 0 ? Number(b.capital) : null };
    });
  }
  if (input.liveEnabled !== undefined) next.liveEnabled = !!input.liveEnabled;
  if (input.paused !== undefined) next.paused = !!input.paused;
  if (input.paperBypass === false) next.paperBypass = false; // re-locking needs no password
  return next;
}

/** Host-neutral request handler. req: {method, path, token, body}. Returns {status, json}. */
export async function handle(req, { store, adminToken, hasKeys, runTick }) {
  if (req.method === 'OPTIONS') return { status: 204, json: null };
  if (req.path === '/' || req.path === '') return { status: 200, json: { app: 'Tell Copier', ok: true, hint: 'Paste this address and your token into Tell → Copier.' } };
  if (!adminToken || req.token !== adminToken) return { status: 401, json: { error: 'Wrong or missing token' } };
  const config = { ...defaultConfig(), ...((await store.get('config')) || {}) };
  config.limits = { ...defaultConfig().limits, ...(config.limits || {}) };
  if (req.method === 'GET' && req.path === '/status') {
    return { status: 200, json: summary(config, await store.get('state'), Date.now(), hasKeys) };
  }
  if (req.method === 'POST' && req.path === '/config') {
    try {
      const body = req.body || {};
      if (body.unlockPassword !== undefined) {
        if (!(await checkUnlock(body.unlockPassword))) return { status: 403, json: { error: 'Wrong password' } };
        await store.put('config', { ...config, paperBypass: true });
        return { status: 200, json: summary({ ...config, paperBypass: true }, await store.get('state'), Date.now(), hasKeys) };
      }
      const next = validateConfig(body, config);
      await store.put('config', next);
      return { status: 200, json: summary(next, await store.get('state'), Date.now(), hasKeys) };
    } catch (e) { return { status: 400, json: { error: e.message } }; }
  }
  if (req.method === 'POST' && req.path === '/tick') {
    await runTick();
    return { status: 200, json: summary(config, await store.get('state'), Date.now(), hasKeys) };
  }
  return { status: 404, json: { error: 'Not found' } };
}

export const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
};
