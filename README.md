# ExitGuard — Can I actually sell this?

Autonomous exit-risk agent for Solana wallets, built for the CoinGecko
Long Tail AI Agents hackathon (Superteam Earn).

**Live:** https://exit-guard-eight.vercel.app ·
**Repo:** https://github.com/ryukein1997-source/Exit-Guard

Paste a Solana wallet → the agent compares each holding's **paper value**
with its **exit-adjusted value** (what a sell would actually return after
pool slippage at your position size), then **keeps re-checking on a
schedule**: reserve drains, whale concentration, and haircut drift trigger
alerts carrying a signable Jupiter exit. Every figure is cited with its
endpoint and fetch timestamp.

## Screenshots

Agent alerts fired from the agent's own sampled reserve history (QNTS/LDR
drains, each cited with endpoint + timestamp):

![ExitGuard home — agent alerts](docs/screenshots/home.png)

Position autopsy — agent-sampled reserve history, paper vs exit-adjusted
bands, holder concentration, per-token alert ledger, signable exit:

![QNTS position autopsy](docs/screenshots/autopsy-qnts.png)

## How CoinGecko API is used

- **Wallet balances** (`/onchain/wallets/{address}/balances?networks=solana`,
  Analyst) — holdings with USD value per position.
- **Wallet PnL** (`/onchain/wallets/{address}/pnl`) — cost-basis join:
  "up 3.0× on paper, 1.4× if you exit now".
- **Token + top pools** (`/onchain/networks/solana/tokens/{mint}?include=top_pools`)
  — price, one-sided total reserve, top-pool both-sides reserve.
- **Top holders** (`/onchain/networks/solana/tokens/{mint}/top_holders`) —
  top-10 concentration and whale-move detection.
- No historical-reserve endpoint exists, so the agent **self-samples**
  reserves every check and builds its own cited reserve history — that
  evidence ledger is the autonomous loop's memory.

Without an API key the app runs in a clearly labelled demo mode on the
keyless GeckoTerminal mirror of the same onchain dataset.

## How Solana is used

- Holdings are live Solana wallet positions (SPL tokens).
- Exit estimates use a constant-product band model validated against
  Jupiter quotes (mean error 0.7–1.6% at retail size, conservative).
- Alerts carry a **Solana Action** (`/api/actions/exit`) whose POST builds
  a Jupiter Swap V2 transaction sized to the position — signable in-app,
  via dial.to Blink, or QR. The server never touches keys.

## Run it

```bash
npm install
cp .env.example .env   # optional: add COINGECKO_API_KEY for live wallets
npm run dev            # http://localhost:3000
npm run check:once     # one autonomous check cycle -> cited evidence rows
npm run loop           # local 10-minute evidence loop
npm run test:model     # exit-model regression tests vs recorded Jupiter quotes
```

Data by [CoinGecko](https://www.coingecko.com). Not financial advice.

## Alert policy

Evaluated every check cycle over the self-sampled evidence store
(`src/lib/alerts.ts`): reserve drain ≥15% from trailing peak (amber) /
≥30% (red); top-10 holder share move ≥3 pts / ≥6 pts; reference-exit
($1,000) haircut worsening ≥3 pts / ≥6 pts or crossing into red. Same
mint+kind re-fires at most once per 6h unless severity escalates. Every
alert cites the evidence rows (endpoint + timestamp) behind it.

## Evidence store: sqlite → Turso

Local dev uses a sqlite file via `node:sqlite` (`data/evidence.db`).
Production uses Turso/libsql with the same schema (checks / evidence /
alerts) when `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN` are set
(see `.env.example`); `src/lib/db.ts` is the only module that touches
the store. `scripts/seed-turso.ts` copies the locally sampled evidence
history into Turso so the production ledger starts with the real
reserve history the agent collected.

## Autonomous loop in production

Vercel Hobby cron is too coarse, so an external scheduler triggers the
agent: `.github/workflows/evidence-cron.yml` calls
`GET /api/cron/check` every ~10 minutes with
`Authorization: Bearer $CRON_SECRET` (repo secret matching the Vercel
env var). Each cycle re-samples watched pools, appends cited evidence
rows, and evaluates the alert policy above.
