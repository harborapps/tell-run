// Kalshi API client with request signing. Uses WebCrypto only, so the same
// code runs in Node 20+ and Cloudflare Workers.
//
// Signing (Kalshi docs): headers KALSHI-ACCESS-KEY, KALSHI-ACCESS-TIMESTAMP (ms),
// KALSHI-ACCESS-SIGNATURE = base64(sign(timestamp + METHOD + path-without-query)).
// RSA keys: RSA-PSS, SHA-256, salt = 32. Ed25519 keys: plain Ed25519.

export const KALSHI_BASE = 'https://api.elections.kalshi.com';
export const KALSHI_DEMO = 'https://external-api.demo.kalshi.co';

const b64ToBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const bytesToB64 = (bytes) => { let s = ''; for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b); return btoa(s); };

function derLen(n) {
  if (n < 0x80) return [n];
  const out = [];
  while (n > 0) { out.unshift(n & 0xff); n >>= 8; }
  return [0x80 | out.length, ...out];
}

/** Wrap a PKCS#1 RSAPrivateKey in a PKCS#8 PrivateKeyInfo so WebCrypto can import it. */
export function pkcs1ToPkcs8(pkcs1) {
  const algId = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const version = [0x02, 0x01, 0x00];
  const octet = [0x04, ...derLen(pkcs1.length), ...pkcs1];
  const body = [...version, ...algId, ...octet];
  return new Uint8Array([0x30, ...derLen(body.length), ...body]);
}

function pemBody(pem) {
  return String(pem).replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
}

/** Import a Kalshi private key (RSA PKCS#1, RSA PKCS#8, or Ed25519 PKCS#8 PEM). */
export async function importKey(pem) {
  const subtle = globalThis.crypto.subtle;
  let der = b64ToBytes(pemBody(pem));
  if (/BEGIN RSA PRIVATE KEY/.test(pem)) der = pkcs1ToPkcs8(der);
  try {
    const key = await subtle.importKey('pkcs8', der, { name: 'RSA-PSS', hash: 'SHA-256' }, false, ['sign']);
    return { key, alg: { name: 'RSA-PSS', saltLength: 32 } };
  } catch {
    const key = await subtle.importKey('pkcs8', der, { name: 'Ed25519' }, false, ['sign']);
    return { key, alg: { name: 'Ed25519' } };
  }
}

export async function signRequest(imported, method, path, ts = Date.now()) {
  const msg = new TextEncoder().encode(`${ts}${method.toUpperCase()}${path.split('?')[0]}`);
  const sig = await globalThis.crypto.subtle.sign(imported.alg, imported.key, msg);
  return { ts: String(ts), signature: bytesToB64(sig) };
}

export function kalshiClient({ keyId, privateKeyPem, base = KALSHI_BASE, fetchImpl = fetch } = {}) {
  let imported = null;
  async function call(method, path, body) {
    const full = `/trade-api/v2${path}`;
    const headers = { accept: 'application/json' };
    if (body) headers['content-type'] = 'application/json';
    if (keyId && privateKeyPem) {
      imported ||= await importKey(privateKeyPem);
      const { ts, signature } = await signRequest(imported, method, full);
      headers['KALSHI-ACCESS-KEY'] = keyId;
      headers['KALSHI-ACCESS-TIMESTAMP'] = ts;
      headers['KALSHI-ACCESS-SIGNATURE'] = signature;
    }
    const res = await fetchImpl(`${base}${full}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = { raw: text }; }
    if (!res.ok) throw new Error(`Kalshi ${res.status}: ${json?.error?.message || json?.message || text.slice(0, 160)}`);
    return json;
  }
  return {
    hasKeys: !!(keyId && privateKeyPem),
    markets: (series) => call('GET', `/markets?series_ticker=${series}&status=open&limit=1000`).then((j) => j.markets || []),
    market: (ticker) => call('GET', `/markets/${ticker}`).then((j) => j.market || j),
    balance: () => call('GET', '/portfolio/balance'),
    /** Buy now at no worse than `priceCents`; whatever can't fill immediately is cancelled. */
    buy: ({ ticker, side, count, priceCents, clientOrderId }) => call('POST', '/portfolio/orders', {
      ticker, side, action: 'buy', count, type: 'limit',
      [side === 'yes' ? 'yes_price' : 'no_price']: priceCents,
      time_in_force: 'immediate_or_cancel', client_order_id: clientOrderId,
    }).then((j) => j.order || j),
  };
}
