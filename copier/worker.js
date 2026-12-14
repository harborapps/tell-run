// Cloudflare Worker host: runs the copier every minute (cron) and serves
// the status/settings API the Tell app talks to.
// Secrets (Worker → Settings → Variables and Secrets):
//   ADMIN_TOKEN          the password the Tell app uses
//   KALSHI_KEY_ID        optional, needed only for real-money copies
//   KALSHI_PRIVATE_KEY   optional, the whole .pem/.txt file contents
// KV binding: STATE

import { tick, handle, CORS } from './core.js';
import { kalshiClient } from './kalshi.js';

const kvStore = (kv) => ({ get: (k) => kv.get(k, 'json'), put: (k, v) => kv.put(k, JSON.stringify(v)) });
const client = (env) => kalshiClient({ keyId: env.KALSHI_KEY_ID, privateKeyPem: env.KALSHI_PRIVATE_KEY, base: env.KALSHI_BASE || undefined });

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(tick({ store: kvStore(env.STATE), kalshi: client(env) }));
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '') || url.searchParams.get('token');
    let body = null;
    if (request.method === 'POST') { try { body = await request.json(); } catch { body = {}; } }
    const store = kvStore(env.STATE);
    const kalshi = client(env);
    const r = await handle(
      { method: request.method, path: url.pathname.replace(/\/+$/, '') || '/', token, body },
      { store, adminToken: env.ADMIN_TOKEN, hasKeys: kalshi.hasKeys, runTick: () => tick({ store, kalshi }) },
    );
    return new Response(r.json === null ? null : JSON.stringify(r.json), { status: r.status, headers: { 'content-type': 'application/json', ...CORS } });
  },
};
