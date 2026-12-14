# Tell Copier

Follows up to 10 Polymarket bots and copies their Bitcoin/Ether price-level trades onto matching Kalshi markets within about a minute, scaled to your bankroll.

- **Paper first:** every bot is copied on paper. Real money unlocks per bot only after 30 days on paper, 20+ settled trades and a profit, and only when you switch it on in Tell.
- **Hard limits on real money:** max per trade, max in open bets, daily loss stop, daily trade cap, max price above the bot's, pause, and a master off switch.
- **Your keys, your account:** you run the copier yourself. Tell's app only talks to it with your access token.

## Where it can run

| Host | Cost | Setup |
|---|---|---|
| Cloudflare Workers | Free | [Deploy to Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/harborapps/Tell), then add secrets `ADMIN_TOKEN` (and later `KALSHI_KEY_ID`, `KALSHI_PRIVATE_KEY`) |
| Home computer | Free | Node 20+, `git clone https://github.com/harborapps/Tell && cd Tell && node copier/setup.js`, then `tailscale funnel --bg 8787` for a phone-reachable https address |
| Cloud server | ~$5/mo | Same as home computer on a small Ubuntu server |

Full step-by-step guides are in the app: Tell → Copier.

## How a copy works

1. Every minute it reads each followed bot's newest public Polymarket buys.
2. Price-level markets ("Bitcoin above $92,000 on Dec 13") are matched to the Kalshi market with the nearest level (within 0.6%) and deadline (within 90 minutes). Up/Down, touch and range markets are skipped.
3. Size = bot's bet × your bankroll ÷ bot's portfolio value, capped at your max per trade.
4. It buys only if Kalshi's price is no more than your slippage limit above what the bot paid, with an immediate-or-cancel order.
5. Positions are held to settlement, like the bots do.

Files: `core.js` (logic), `kalshi.js` (signed Kalshi API), `worker.js` (Cloudflare), `node.js` (home/server), `setup.js`, `test.js`.
