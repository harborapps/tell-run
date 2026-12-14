// Home computer / cloud server host. Runs the copier every minute and serves
// the status/settings API on PORT (default 8787).
//   node copier/node.js
// Settings come from copier/.env (made by `node copier/setup.js`).

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tick, handle, CORS } from './core.js';
import { kalshiClient } from './kalshi.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const envFile = path.join(here, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^"|"$/g, '');
  }
}
const env = process.env;
const keyPem = env.KALSHI_PRIVATE_KEY_FILE && fs.existsSync(path.resolve(here, env.KALSHI_PRIVATE_KEY_FILE))
  ? fs.readFileSync(path.resolve(here, env.KALSHI_PRIVATE_KEY_FILE), 'utf8') : env.KALSHI_PRIVATE_KEY;
const kalshi = kalshiClient({ keyId: env.KALSHI_KEY_ID, privateKeyPem: keyPem, base: env.KALSHI_BASE || undefined });

const dataFile = path.resolve(here, env.DATA_FILE || 'state.json');
let db = {};
try { db = JSON.parse(fs.readFileSync(dataFile, 'utf8')); } catch { db = {}; }
const store = {
  get: async (k) => db[k] ?? null,
  put: async (k, v) => { db[k] = v; fs.writeFileSync(`${dataFile}.tmp`, JSON.stringify(db)); fs.renameSync(`${dataFile}.tmp`, dataFile); },
};

let running = false;
async function runTick() {
  if (running) return;
  running = true;
  try { await tick({ store, kalshi, log: (m) => console.log(new Date().toISOString(), m) }); }
  catch (e) { console.error(new Date().toISOString(), 'tick failed:', e.message); }
  finally { running = false; }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://local');
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || url.searchParams.get('token');
  let body = null;
  if (req.method === 'POST') {
    const chunks = []; for await (const c of req) chunks.push(c);
    try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch { body = {}; }
  }
  const r = await handle({ method: req.method, path: url.pathname.replace(/\/+$/, '') || '/', token, body }, { store, adminToken: env.ADMIN_TOKEN, hasKeys: kalshi.hasKeys, runTick });
  res.writeHead(r.status, { 'content-type': 'application/json', ...CORS });
  res.end(r.json === null ? undefined : JSON.stringify(r.json));
});

const port = Number(env.PORT || 8787);
server.listen(port, env.HOST || '127.0.0.1', () => {
  console.log(`Tell Copier running on http://${env.HOST || '127.0.0.1'}:${port}  (Kalshi key: ${kalshi.hasKeys ? 'yes' : 'no, paper only'})`);
  if (!env.ADMIN_TOKEN) console.log('No ADMIN_TOKEN set: run `node copier/setup.js` first.');
});
runTick();
setInterval(runTick, 60e3);
