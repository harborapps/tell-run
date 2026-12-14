// Offline copier tests (no network). `node copier/test.js`
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { parseThreshold, kalshiSide, matchKalshi, sizeTrade, tick, handle, eligibility, MAX_BOTS } from './core.js';
import { importKey, signRequest } from './kalshi.js';

let passed = 0;
const t = async (name, fn) => { try { await fn(); passed++; } catch (e) { console.error(`FAIL ${name}\n`, e); process.exitCode = 1; } };

await t('parse above', () => assert.deepEqual(parseThreshold('Will the price of Bitcoin be above $92,000 on December 13?'), { asset: 'BTC', dir: 'above', strike: 92000 }));
await t('parse below with k', () => assert.deepEqual(parseThreshold('Ethereum below 3.2k on Dec 14?'), { asset: 'ETH', dir: 'below', strike: 3200 }));
await t('parse rejects up/down and dip', () => {
  assert.ok(parseThreshold('Bitcoin Up or Down - 10:15AM-10:30AM ET').unsupported);
  assert.ok(parseThreshold('Will Bitcoin dip to $40,000 in December?').unsupported);
  assert.ok(parseThreshold('Will Solana be above $150 on Dec 13?').unsupported);
});
await t('side mapping', () => {
  assert.equal(kalshiSide({ dir: 'above' }, 'Yes'), 'yes');
  assert.equal(kalshiSide({ dir: 'above' }, 'No'), 'no');
  assert.equal(kalshiSide({ dir: 'below' }, 'Yes'), 'no');
  assert.equal(kalshiSide({ dir: 'below' }, 'No'), 'yes');
});
const END = Date.parse('2026-12-13T17:00:00Z');
const mk = (strike, close = END, extra = {}) => ({ ticker: `KXBTCD-${strike}`, strike_type: 'greater', floor_strike: strike, close_time: new Date(close).toISOString(), yes_ask_dollars: '0.55', no_ask_dollars: '0.47', ...extra });
await t('match nearest level and deadline', () => {
  const r = matchKalshi([mk(91750), mk(92000), mk(92000, END + 5 * 3600e3)], { strike: 92000 }, END);
  assert.equal(r.m.ticker, 'KXBTCD-92000');
  assert.equal(Date.parse(r.m.close_time), END);
  assert.equal(matchKalshi([mk(95000)], { strike: 92000 }, END), null);
});
await t('fractional sizing: $5k bot bet on $100k bot -> $5 on $100', () => {
  const s = sizeTrade({ botUsdc: 5000, botCapital: 100000, bankroll: 100, price: 0.5, maxPerTrade: 5 });
  assert.equal(s.contracts, 10);
  const capped = sizeTrade({ botUsdc: 50000, botCapital: 100000, bankroll: 100, price: 0.5, maxPerTrade: 5 });
  assert.equal(capped.contracts, 10, 'capped at max per trade');
  assert.equal(sizeTrade({ botUsdc: 100, botCapital: 100000, bankroll: 100, price: 0.5, maxPerTrade: 5 }).contracts, 0, 'too small');
  assert.equal(sizeTrade({ botUsdc: 5000, botCapital: 1139424, bankroll: 10, price: 0.5, maxPerTrade: 2, minPerTrade: 1 }).contracts, 2, 'min bet lifts a tiny copy to $1');
});

await t('RSA PKCS#1 key signs like Kalshi expects', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs1', format: 'pem' });
  const imported = await importKey(pem);
  const { ts, signature } = await signRequest(imported, 'get', '/trade-api/v2/portfolio/balance?x=1', 1700000000000);
  const ok = crypto.verify('sha256', Buffer.from(`${ts}GET/trade-api/v2/portfolio/balance`), { key: publicKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, Buffer.from(signature, 'base64'));
  assert.ok(ok);
});
await t('Ed25519 key signs', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const imported = await importKey(privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const { ts, signature } = await signRequest(imported, 'POST', '/trade-api/v2/portfolio/orders', 1);
  assert.ok(crypto.verify(null, Buffer.from(`${ts}POST/trade-api/v2/portfolio/orders`), publicKey, Buffer.from(signature, 'base64')));
});

// ---------- end-to-end with fake Polymarket + Kalshi ----------
const W = '0x' + 'a'.repeat(40);
let activity = [];
const fakeFetch = async (url) => {
  const u = String(url);
  const json = u.includes('/v2/value') ? { data: { value: 100000 } }
    : u.includes('/v2/activity') ? { data: activity }
    : u.includes('gamma-api') ? [{ endDate: new Date(END).toISOString() }]
    : {};
  return { ok: true, json: async () => json };
};
const orders = [];
const fakeKalshi = (hasKeys) => ({
  hasKeys,
  markets: async () => [mk(92000)],
  market: async () => ({ result: 'yes' }),
  balance: async () => ({ balance: 10000 }),
  buy: async (o) => { orders.push(o); return { order_id: `o${orders.length}`, fill_count: o.count, taker_fill_cost: o.count * o.priceCents, taker_fees: 2 }; },
});
const mem = () => { const d = {}; return { get: async (k) => d[k] ?? null, put: async (k, v) => { d[k] = structuredClone(v); }, d }; };
const trade = (id, ts) => ({ type: 'TRADE', side: 'BUY', transaction_hash: id, condition_id: 'c1', title: 'Will the price of Bitcoin be above $92,000 on December 13?', outcome: 'Yes', price: 0.55, usdc_size: 5000, timestamp: Math.floor(ts / 1000) });

const NOW = END - 6 * 3600e3;
const store = mem();
await store.put('config', { bankroll: 100, bots: [{ wallet: W, name: 'testbot', mode: 'live' }], liveEnabled: true, limits: { maxTradesPerDay: 1 } });

await t('first run only starts watching', async () => {
  activity = [trade('old', NOW - 3600e3)];
  const s = await tick({ store, kalshi: fakeKalshi(true), fetchImpl: fakeFetch, now: NOW });
  assert.equal(s.bots[W].paper.open.length, 0);
});
await t('new buy is copied on paper; real copy blocked until proven', async () => {
  activity = [trade('t1', NOW + 30e3), trade('old', NOW - 3600e3)];
  const s = await tick({ store, kalshi: fakeKalshi(true), fetchImpl: fakeFetch, now: NOW + 60e3 });
  const p = s.bots[W].paper.open[0];
  assert.equal(p.side, 'yes');
  assert.equal(p.contracts, 9, '$5 / 55c');
  assert.equal(orders.length, 0);
  assert.match(s.bots[W].skipped.at(-1).reason, /more days on paper/);
});
await t('after a profitable month on paper, real copies go through with limits', async () => {
  const st = store.d.state;
  st.bots[W].paperStartedAt = NOW - 31 * 864e5;
  st.bots[W].paper.closed = Array.from({ length: 20 }, (_, i) => ({ pnl: 1, won: true, settledAt: NOW - i }));
  await store.put('state', st);
  assert.ok(eligibility(st.bots[W], NOW).eligible);
  activity = [trade('t2', NOW + 90e3), trade('t3', NOW + 95e3)];
  const s = await tick({ store, kalshi: fakeKalshi(true), fetchImpl: fakeFetch, now: NOW + 120e3 });
  assert.equal(orders.length, 1, 'second blocked by 1/day limit');
  assert.equal(orders[0].side, 'yes');
  assert.equal(orders[0].priceCents, 55);
  assert.equal(s.bots[W].live.open.length, 1);
  assert.match(s.bots[W].skipped.at(-1).reason, /daily trade limit/);
});
await t('kill switch: liveEnabled off blocks real copies', async () => {
  await store.put('config', { ...store.d.config, liveEnabled: false, limits: { maxTradesPerDay: 99 } });
  activity = [trade('t4', NOW + 150e3)];
  await tick({ store, kalshi: fakeKalshi(true), fetchImpl: fakeFetch, now: NOW + 180e3 });
  assert.equal(orders.length, 1);
});
await t('settles after close', async () => {
  const s = await tick({ store, kalshi: fakeKalshi(true), fetchImpl: fakeFetch, now: END + 10 * 60e3 });
  assert.equal(s.bots[W].live.open.length, 0);
  assert.ok(s.bots[W].live.closed[0].won);
  assert.ok(s.bots[W].live.closed[0].pnl > 0);
});
await t('429 from Polymarket is retried and not reported as an error', async () => {
  const st3 = mem();
  await st3.put('config', { bots: [{ wallet: W }] });
  let calls = 0;
  const limited = async (url) => { if (String(url).includes('/v2/activity')) { calls++; return { ok: false, status: 429, json: async () => ({}) }; } return fakeFetch(url); };
  const s = await tick({ store: st3, kalshi: fakeKalshi(false), fetchImpl: limited, now: NOW });
  assert.equal(calls, 2, 'one retry');
  assert.equal(s.errors.length, 0);
  assert.equal(s.bots[W].today.busy, 1);
});
await t('API: token required, max 10 bots', async () => {
  const ctx = { store, adminToken: 'secret', hasKeys: false, runTick: async () => {} };
  assert.equal((await handle({ method: 'GET', path: '/status', token: 'nope' }, ctx)).status, 401);
  assert.equal((await handle({ method: 'GET', path: '/status', token: 'secret' }, ctx)).status, 200);
  const many = Array.from({ length: MAX_BOTS + 1 }, (_, i) => ({ wallet: '0x' + String(i).padStart(40, '0') }));
  assert.equal((await handle({ method: 'POST', path: '/config', token: 'secret', body: { bots: many } }, ctx)).status, 400);
});

await t('password unlock skips the paper trial', async () => {
  const st2 = mem();
  await st2.put('config', { bankroll: 100, bots: [{ wallet: W, mode: 'live' }] });
  const ctx = { store: st2, adminToken: 'secret', hasKeys: true, runTick: async () => {} };
  const bad = await handle({ method: 'POST', path: '/config', token: 'secret', body: { unlockPassword: 'guess' } }, ctx);
  assert.equal(bad.status, 403);
  // The real password is never written in this public repo. Set TELL_UNLOCK_TEST to check it.
  if (!process.env.TELL_UNLOCK_TEST) { console.log('(skipping correct-password check: TELL_UNLOCK_TEST not set)'); return; }
  const good = await handle({ method: 'POST', path: '/config', token: 'secret', body: { unlockPassword: process.env.TELL_UNLOCK_TEST } }, ctx);
  assert.equal(good.status, 200);
  assert.equal(good.json.paperBypass, true);
  assert.ok(good.json.bots[0].eligibility.eligible);
  const relock = await handle({ method: 'POST', path: '/config', token: 'secret', body: { paperBypass: false } }, ctx);
  assert.equal(relock.json.paperBypass, false);
});

console.log(process.exitCode ? 'COPIER TESTS FAILED' : `All ${passed} copier tests passed`);
