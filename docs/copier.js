// Copier tab: connects to the user's own Tell Copier (Cloudflare, home
// computer or cloud server). Tell itself never sees Kalshi keys; the address
// and access token are kept only in this browser.

const LS = 'tell.copier';
const REPO = 'https://github.com/harborapps/Tell';
const DEPLOY = `https://deploy.workers.cloudflare.com/?url=${encodeURIComponent(REPO)}`;

export function initCopier(h) {
  const { $, esc, money, pct, ago, short, getLeaders, KINGS } = h;
  const out = () => $('#copier-out');
  let conn = load();
  let status = null;
  let busy = false;

  function load() { try { return JSON.parse(localStorage.getItem(LS)) || null; } catch { return null; } }
  function save(c) { conn = c; try { c ? localStorage.setItem(LS, JSON.stringify(c)) : localStorage.removeItem(LS); } catch { /* private mode */ } }

  async function api(method, path, body) {
    const res = await fetch(`${conn.url.replace(/\/+$/, '')}${path}`, {
      method, headers: { authorization: `Bearer ${conn.token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || `Copier answered ${res.status}`);
    return j;
  }

  // ---------- not connected: setup ----------
  const token = () => { const a = new Uint8Array(24); crypto.getRandomValues(a); return btoa(String.fromCharCode(...a)).replace(/[+/=]/g, (c) => ({ '+': '-', '/': '_', '=': '' }[c])); };

  function setupHtml(err) {
    return `
    <div class="card">
      <h2>Copy a bot, on autopilot</h2>
      <p>Your own copier watches up to 10 Polymarket bots and copies their Bitcoin and Ether price-level trades onto matching Kalshi markets within about a minute, scaled to your money. A $5,000 bet by a $100,000 bot becomes a $5 bet on a $100 bankroll.</p>
      <ul>
        <li><b>Paper first, always:</b> real money unlocks for a bot only after 30 days on paper, 20+ settled trades and a profit.</li>
        <li><b>Hard limits:</b> max per trade, max money in open bets, daily loss stop, daily trade cap, and an off switch.</li>
        <li><b>Your keys stay yours:</b> the copier runs on your own account. Tell never sees your Kalshi key.</li>
      </ul>
      <p class="muted small">Only bots that trade Bitcoin/Ether price levels can be copied; Tell tags them COPY in the top lists. Speed and pair bots lose their edge within seconds.</p>
    </div>

    <div class="card">
      <h2>Connect your copier</h2>
      <label class="field">Copier address<input id="cp-url" placeholder="https://tell-copier.yourname.workers.dev" value="${esc(conn?.url || '')}" autocapitalize="off"></label>
      <label class="field">Access token<input id="cp-token" placeholder="your ADMIN_TOKEN" value="${esc(conn?.token || '')}" autocapitalize="off"></label>
      <div class="btn-row"><button class="primary" id="cp-connect" style="padding:10px 16px">Connect</button></div>
      ${err ? `<p class="bad-t small">${esc(err)}</p>` : ''}
    </div>

    <div class="card">
      <h2>Set up a copier</h2>
      <p class="muted small">Pick one place for it to run. All three are paper-only until you add a Kalshi key.</p>

      <details open><summary>1 · Cloudflare (free, recommended)</summary>
        <p class="muted small">Runs in the cloud every minute. Nothing to keep switched on at home.</p>
        <ol class="steps">
          <li>Make free accounts at <a href="https://github.com/signup" target="_blank" rel="noopener">GitHub</a> and <a href="https://dash.cloudflare.com/sign-up" target="_blank" rel="noopener">Cloudflare</a>.</li>
          <li>Tap <a href="${DEPLOY}" target="_blank" rel="noopener"><b>Deploy to Cloudflare</b></a>. It copies Tell to your GitHub and starts the copier on your Cloudflare account.</li>
          <li>In Cloudflare open <b>Workers &amp; Pages → tell-copier → Settings → Variables and Secrets</b> and add a secret named <code>ADMIN_TOKEN</code>. Use this one (tap to copy):
            <pre class="cmd" id="cp-newtoken">${token()}</pre></li>
          <li>Copy the worker's address (like <code>https://tell-copier.yourname.workers.dev</code>) and paste it with the token above under <b>Connect your copier</b>.</li>
          <li>Later, for real money, add two more secrets: <code>KALSHI_KEY_ID</code> and <code>KALSHI_PRIVATE_KEY</code> (paste the whole key file).</li>
        </ol>
        <p class="muted small">The free plan covers this. If Cloudflare ever reports "CPU limit" errors, the $5/month Workers plan removes them.</p>
      </details>

      <details><summary>2 · A computer at home</summary>
        <p class="muted small">A Raspberry Pi, old PC or Mac that stays on. Turn off sleep.</p>
        <ol class="steps">
          <li>Install <a href="https://nodejs.org" target="_blank" rel="noopener">Node.js</a> 20 or newer.</li>
          <li>Open a terminal and run:<pre class="cmd">git clone ${REPO} && cd Tell && node copier/setup.js</pre>It asks for your Kalshi key (optional) and prints your access token.</li>
          <li>Linux / Raspberry Pi: run the one <code>sudo</code> command it prints, so it starts on every boot. Windows or Mac: run <code>node copier/node.js</code> and leave it open (or add it to startup apps).</li>
          <li>To reach it from your phone, install <a href="https://tailscale.com/download" target="_blank" rel="noopener">Tailscale</a> (free) on that computer and run:<pre class="cmd">tailscale funnel --bg 8787</pre>Paste the https address it prints and your token under <b>Connect your copier</b>.</li>
        </ol>
      </details>

      <details><summary>3 · A cloud server (about $5/month)</summary>
        <p class="muted small">Most control. Any small Ubuntu server (DigitalOcean, Hetzner, Vultr…).</p>
        <ol class="steps">
          <li>Create the smallest Ubuntu server and log in with SSH.</li>
          <li>Install Node.js and git:<pre class="cmd">curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs git</pre></li>
          <li>Install the copier:<pre class="cmd">git clone ${REPO} && cd Tell && node copier/setup.js</pre>Then run the <code>sudo</code> command it prints so it runs forever.</li>
          <li>Give it a secure address:<pre class="cmd">curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up && sudo tailscale funnel --bg 8787</pre>Paste that https address and your token under <b>Connect your copier</b>.</li>
        </ol>
      </details>

      <details><summary>Getting a Kalshi API key (for real money)</summary>
        <ol class="steps">
          <li>On a computer, log in at <a href="https://kalshi.com" target="_blank" rel="noopener">kalshi.com</a> → <b>Account &amp; security → API keys → Create key</b>.</li>
          <li>Download the private key file right away (Kalshi shows it once) and note the <b>Key ID</b>.</li>
          <li>Put both only on your copier (Cloudflare secrets or <code>setup.js</code>). Never paste them into Tell or share them.</li>
          <li>Fund your Kalshi account with only what you can afford to lose. The copier never moves money in or out.</li>
        </ol>
      </details>
    </div>`;
  }

  // ---------- connected: dashboard ----------
  const statRow = (k, v, cls = '') => `<div class="stat"><div class="k">${k}</div><div class="v ${cls}">${v}</div></div>`;
  const sign = (v) => (v > 0 ? 'good-t' : v < 0 ? 'bad-t' : '');

  function dashHtml(s) {
    const L = s.limits;
    const ranked = [...s.bots].sort((a, b) => (b.paper?.pnl ?? -1e9) - (a.paper?.pnl ?? -1e9));
    const rank = new Map(ranked.map((b, i) => [b.wallet, i + 1]));
    const liveBots = s.bots.filter((b) => b.mode === 'live').length;
    const stale = !s.lastTick || Date.now() - s.lastTick > 20 * 60e3;
    return `
    <div class="card">
      <div class="king-h"><h2>Your copier</h2><span class="pill ${s.paused ? 'warn' : stale ? 'bad' : 'good'}">${s.paused ? 'Paused' : stale ? 'Not checking in' : 'Running'}</span></div>
      <p class="muted small">Last check ${s.lastTick ? ago(s.lastTick) : 'never'} · ${s.hasKeys ? 'Kalshi key connected' : 'no Kalshi key (paper only)'}${s.balance !== null ? ` · Kalshi balance ${money(s.balance, 2)}` : ''}</p>
      <div class="banner ${s.liveEnabled ? 'live' : 'paper'}">${s.liveEnabled
        ? `<b>Real money is ON.</b> ${liveBots ? `${liveBots} bot(s) set to real money.` : 'No bot is set to real money yet.'} Today: ${s.liveDay?.trades || 0} real trades, ${money(s.liveDay?.realized || 0, 2)} settled.`
        : '<b>Paper only.</b> Nothing real is traded until you switch real money on and a bot qualifies.'}</div>
      <div class="btn-row">
        <button class="ghost" id="cp-pause">${s.paused ? 'Resume' : 'Pause everything'}</button>
        ${s.liveEnabled ? '<button class="danger" id="cp-live-off">Turn real money OFF</button>' : `<button class="ghost" id="cp-live-on" ${s.hasKeys ? '' : 'disabled'}>Allow real money</button>`}
        <button class="ghost" id="cp-refresh">Check now</button>
      </div>
      ${stale && !s.paused ? '<p class="muted small">No check-in for 20+ minutes. Make sure the copier\'s computer or Cloudflare worker is running.</p>' : ''}
    </div>

    <div class="card">
      <h3 style="margin-top:0">Bots you follow (${s.bots.length}/10)</h3>
      ${s.bots.length ? ranked.map((b) => botHtml(b, rank.get(b.wallet), s)).join('') : '<p class="muted">None yet. Add up to 10 below. They all start on paper.</p>'}
    </div>

    <div class="card">
      <h3 style="margin-top:0">Add a bot</h3>
      <div class="chips" id="cp-suggest">${suggestions(s).map((x) => `<button class="chip" data-add="${esc(x.wallet)}" data-name="${esc(x.name)}">+ ${esc(x.name)}${x.note ? `<small>${esc(x.note)}</small>` : ''}</button>`).join('') || '<span class="muted small">Loading top bots…</span>'}</div>
      <div class="row" style="margin-top:10px"><input id="cp-addw" placeholder="0x wallet" autocapitalize="off"><button class="primary" id="cp-addbtn">Add</button></div>
      <p class="muted small">Tip: X-Ray a bot first. Only "Option-pricing loop" bots trade markets the copier can match.</p>
    </div>

    <div class="card">
      <h3 style="margin-top:0">Money and limits</h3>
      <div class="calc-grid">
        <label>Your bankroll $<input id="cp-bank" inputmode="decimal" value="${s.bankroll}"></label>
        <label>Max per trade $<input id="cp-mpt" inputmode="decimal" value="${L.maxPerTrade}"></label>
        <label>Max in open bets $<input id="cp-mol" inputmode="decimal" value="${L.maxOpenLive}"></label>
        <label>Daily loss stop $<input id="cp-dll" inputmode="decimal" value="${L.dailyLossLimit}"></label>
        <label>Max trades per day<input id="cp-mtd" inputmode="numeric" value="${L.maxTradesPerDay}"></label>
        <label>Max price above bot ¢<input id="cp-slip" inputmode="numeric" value="${Math.round(L.maxSlippage * 100)}"></label>
      </div>
      <div class="btn-row"><button class="primary" id="cp-save" style="padding:10px 16px">Save</button></div>
      <p class="muted small">Bankroll sets the copy size: your bankroll ÷ the bot's size × the bot's bet. The limits apply to real money; paper copies use bankroll and max per trade.</p>
    </div>

    <div class="card">
      <h3 style="margin-top:0">Activity</h3>
      ${s.log.length ? `<table>${s.log.slice(0, 25).map((l) => `<tr><td class="t ${l.real ? 'bad-t' : ''}">${esc(l.msg)}</td><td class="muted small" style="white-space:nowrap">${ago(l.at)}</td></tr>`).join('')}</table>` : '<p class="muted">Nothing yet.</p>'}
      ${s.errors.length ? `<h3>Recent errors</h3>${s.errors.map((e) => `<p class="muted small">${esc(e.msg)}</p>`).join('')}` : ''}
    </div>
    <div class="btn-row" style="margin:0 0 14px"><button class="ghost" id="cp-disconnect">Disconnect this phone</button></div>
    <p class="disclaimer">You run this copier on your own account with your own money. Copying a bot copies its losses too. Not financial advice.</p>`;
  }

  function botHtml(b, rank, s) {
    const p = b.paper || { settled: 0, wins: 0, pnl: 0, open: 0 };
    const lv = b.live || { settled: 0, wins: 0, pnl: 0, open: 0 };
    const e = b.eligibility;
    const live = b.mode === 'live';
    return `<div class="botc">
      <div class="king-h"><b>#${rank} ${esc(b.name || short(b.wallet))}</b><span class="pill ${live ? 'bad' : 'warn'}">${live ? 'Real money' : 'Paper'}</span></div>
      <p class="muted small">${e.days} day${e.days === 1 ? '' : 's'} on paper${b.capital ? ` · bot size ${money(b.capital)}` : ''}</p>
      <div class="stats">
        ${statRow('Paper profit', money(p.pnl, 2), sign(p.pnl))}
        ${statRow('Paper settled', `${p.settled}${p.settled ? ` · ${pct(p.wins / p.settled)} won` : ''}`)}
        ${live || lv.settled || lv.open ? statRow('Real profit', money(lv.pnl, 2), sign(lv.pnl)) + statRow('Real open', `${lv.open} (${money(lv.openCost, 2)})`) : ''}
      </div>
      ${e.eligible ? '<p class="good-t small"><b>Proven on paper.</b> Eligible for real money.</p>' : `<p class="muted small">Real money unlocks after: ${esc(e.reasons.join(', '))}.</p>`}
      <div class="btn-row">
        ${live ? `<button class="ghost" data-mode="paper" data-w="${b.wallet}">Back to paper</button>`
          : `<button class="go" data-mode="live" data-w="${b.wallet}" ${e.eligible ? '' : 'disabled'}>Use real money</button>`}
        <button class="ghost" data-xray="${b.wallet}">X-Ray</button>
        <button class="danger" data-remove="${b.wallet}">Remove</button>
      </div>
      ${b.skipped.length ? `<details><summary class="small">Recent skips (${b.skipped.length})</summary>${b.skipped.slice().reverse().map((x) => `<p class="muted small">${esc(x.reason)}<br>${esc(x.title)}</p>`).join('')}</details>` : ''}
    </div>`;
  }

  function suggestions(s) {
    const have = new Set(s.bots.map((b) => b.wallet));
    const L = getLeaders() || {};
    const nm = (x) => (x.name && !/^0x/.test(x.name) ? x.name : short(x.wallet));
    const copyable = (L.copyable || []).map((x) => ({ wallet: x.wallet, name: nm(x), note: `copyable · +$${Math.round(x.pnl / 1000)}k this month` }));
    const top = (L.polymarket || []).filter((x) => !x.copyable).map((x) => ({ wallet: x.wallet, name: nm(x), note: 'top bot, mostly not copyable' }));
    const seen = new Set();
    return [...copyable, ...top].filter((x) => !have.has(x.wallet) && !seen.has(x.wallet) && seen.add(x.wallet)).slice(0, 12);
  }

  // ---------- actions ----------
  async function refresh(run = false) {
    if (!conn) { out().innerHTML = setupHtml(); bindSetup(); return; }
    if (!status) out().innerHTML = '<div class="card loading"><div class="spin"></div><span>Connecting to your copier…</span></div>';
    try {
      status = await api(run ? 'POST' : 'GET', run ? '/tick' : '/status');
      out().innerHTML = dashHtml(status);
      bindDash();
    } catch (e) {
      out().innerHTML = setupHtml(`Couldn't reach your copier: ${e.message}`);
      bindSetup();
    }
  }

  async function update(patch, msg) {
    if (busy) return; busy = true;
    try { status = await api('POST', '/config', patch); out().innerHTML = dashHtml(status); bindDash(); if (msg) flash(msg); }
    catch (e) { alert(e.message); }
    finally { busy = false; }
  }
  const flash = (m) => { const d = document.createElement('div'); d.className = 'card'; d.style.cssText = 'position:fixed;left:14px;right:14px;bottom:80px;z-index:9;text-align:center'; d.textContent = m; document.body.append(d); setTimeout(() => d.remove(), 2200); };
  const botsPatch = (fn) => ({ bots: fn(status.bots.map(({ wallet, name, mode, capital }) => ({ wallet, name, mode, capital }))) });

  function bindSetup() {
    $('#cp-connect')?.addEventListener('click', () => {
      const url = $('#cp-url').value.trim(); const tk = $('#cp-token').value.trim();
      if (!/^https:\/\//.test(url) && !/^http:\/\/(localhost|127\.)/.test(url)) { out().innerHTML = setupHtml('The address must start with https://'); bindSetup(); return; }
      save({ url, token: tk }); status = null; refresh();
    });
    $('#cp-newtoken')?.addEventListener('click', (e) => { navigator.clipboard?.writeText(e.target.textContent.trim()); flash('Token copied'); $('#cp-token').value = e.target.textContent.trim(); });
  }

  function bindDash() {
    $('#cp-refresh').onclick = () => refresh(true);
    $('#cp-pause').onclick = () => update({ paused: !status.paused }, status.paused ? 'Resumed' : 'Paused');
    $('#cp-live-on') && ($('#cp-live-on').onclick = () => {
      if (confirm('Allow real-money copies?\n\nOnly bots you switch to "Use real money" (after a proven month on paper) will trade, within your limits. You can turn this off any time.')) update({ liveEnabled: true }, 'Real money allowed');
    });
    $('#cp-live-off') && ($('#cp-live-off').onclick = () => update({ liveEnabled: false }, 'Real money is OFF'));
    $('#cp-disconnect').onclick = () => { if (confirm('Forget this copier on this phone? The copier keeps running.')) { save(null); status = null; refresh(); } };
    $('#cp-save').onclick = () => update({
      bankroll: Number($('#cp-bank').value),
      limits: { maxPerTrade: Number($('#cp-mpt').value), maxOpenLive: Number($('#cp-mol').value), dailyLossLimit: Number($('#cp-dll').value), maxTradesPerDay: Number($('#cp-mtd').value), maxSlippage: Number($('#cp-slip').value) / 100 },
    }, 'Saved');
    const add = (wallet, name) => {
      wallet = String(wallet).trim().toLowerCase();
      if (!/^0x[0-9a-f]{40}$/.test(wallet)) return alert('Paste a 0x wallet address (X-Ray a username first to find it).');
      if (status.bots.length >= 10) return alert('You can follow up to 10 bots. Remove one first.');
      update(botsPatch((bots) => [...bots, { wallet, name: name || '', mode: 'paper' }]), 'Following on paper');
    };
    $('#cp-addbtn').onclick = () => add($('#cp-addw').value);
    $('#cp-suggest').onclick = (e) => { const b = e.target.closest('[data-add]'); if (b) add(b.dataset.add, b.dataset.name); };
    out().querySelectorAll('[data-remove]').forEach((b) => (b.onclick = () => { if (confirm('Stop following this bot? Open bets still settle.')) update(botsPatch((bots) => bots.filter((x) => x.wallet !== b.dataset.remove)), 'Removed'); }));
    out().querySelectorAll('[data-mode]').forEach((b) => (b.onclick = () => {
      const to = b.dataset.mode;
      if (to === 'live' && !confirm(`Copy this bot with REAL money?\n\nEach copy is capped at $${status.limits.maxPerTrade}, with a $${status.limits.dailyLossLimit} daily loss stop and $${status.limits.maxOpenLive} max in open bets.${status.liveEnabled ? '' : '\n\nReal money is still switched off overall: tap "Allow real money" too.'}`)) return;
      update(botsPatch((bots) => bots.map((x) => (x.wallet === b.dataset.w ? { ...x, mode: to } : x))), to === 'live' ? 'Set to real money' : 'Back to paper');
    }));
    out().querySelectorAll('[data-xray]').forEach((b) => (b.onclick = () => h.xray(b.dataset.xray)));
  }

  return {
    show: () => refresh(),
    follow: (wallet, name) => {
      h.showTab('copier');
      if (!conn || !status) return flash('Connect your copier first');
      if (status.bots.some((b) => b.wallet === wallet)) return flash('Already following');
      if (status.bots.length >= 10) return flash('Already following 10 bots');
      update(botsPatch((bots) => [...bots, { wallet, name: name || '', mode: 'paper' }]), 'Following on paper');
    },
  };
}
