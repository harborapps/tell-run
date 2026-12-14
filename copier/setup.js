// One-time setup for the home computer / cloud server host.
//   node copier/setup.js
// Asks for your Kalshi API key (optional), makes a private access token for
// the Tell app, writes copier/.env, and on Linux writes a service file so the
// copier starts on boot.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { importKey } from './kalshi.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = async (q, d = '') => ((await rl.question(d ? `${q} [${d}] ` : `${q} `)).trim() || d);

console.log('\nTell Copier setup\n=================');
console.log('Paper copying works without a Kalshi key. Add one now or later for real-money copies.\n');

const env = {};
const envFile = path.join(here, '.env');
if (fs.existsSync(envFile)) for (const l of fs.readFileSync(envFile, 'utf8').split('\n')) { const m = l.match(/^([A-Z_]+)=(.*)$/); if (m) env[m[1]] = m[2]; }

if ((await ask('Add a Kalshi API key now? (y/n)', env.KALSHI_KEY_ID ? 'n' : 'y')).toLowerCase().startsWith('y')) {
  env.KALSHI_KEY_ID = await ask('Kalshi API Key ID:');
  const keyPath = path.resolve(await ask('Path to the private key file you downloaded from Kalshi:'));
  const pem = fs.readFileSync(keyPath, 'utf8');
  try { await importKey(pem); } catch (e) { console.error(`That key file could not be read: ${e.message}`); process.exit(1); }
  const dest = path.join(here, 'kalshi-key.pem');
  fs.writeFileSync(dest, pem, { mode: 0o600 });
  env.KALSHI_PRIVATE_KEY_FILE = 'kalshi-key.pem';
  console.log('Key saved to copier/kalshi-key.pem (only you can read it).');
}

env.ADMIN_TOKEN ||= crypto.randomBytes(24).toString('base64url');
env.PORT ||= '8787';
env.HOST ||= '127.0.0.1';
fs.writeFileSync(envFile, Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 });
console.log('\nSaved copier/.env');

if (os.platform() === 'linux') {
  const node = process.execPath;
  const unit = `[Unit]
Description=Tell Copier
After=network-online.target

[Service]
WorkingDirectory=${path.dirname(here)}
ExecStart=${node} ${path.join(here, 'node.js')}
Restart=always
User=${os.userInfo().username}

[Install]
WantedBy=multi-user.target
`;
  fs.writeFileSync(path.join(here, 'tell-copier.service'), unit);
  console.log('\nTo start it now and on every boot, run:');
  console.log(`  sudo cp ${path.join(here, 'tell-copier.service')} /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now tell-copier`);
} else {
  console.log('\nTo start it, run:  node copier/node.js   (keep this window open, or see the guide to start it on login)');
}

console.log(`\nYour access token (paste into Tell → Copier):\n  ${env.ADMIN_TOKEN}\n`);
console.log('To reach it from your phone, give it a secure address with Tailscale Funnel:');
console.log(`  tailscale funnel --bg ${env.PORT}`);
console.log('Then paste the https://… address it prints into Tell → Copier.\n');
rl.close();
