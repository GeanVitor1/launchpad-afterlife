# Launchpad Afterlife

**Follow the token beyond the launchpad. See what the index misses.**

Launchpad Afterlife audits Solana launchpad tokens after launch. It draws pump.fun launches at random **from the chain itself**
(not from an index), then puts what the **CoinGecko on-chain API reports** next to what **Solana can verify**: reported pool
reserve vs. quote reserves actually deposited in the bonding curve, a protocol-exact sell simulation, the token→pool link,
graduation, and whether the index still lists pools of a given hour.

**Most launchpad studies start from the index. We start from the chain.** That gives two things a reader can use:
- **See the index's coverage limits.** Because the sample comes from Solana, tokens the index no longer returns are counted,
  not silently missing, and the Index Retention screen shows how coverage fades with token age.
- **Read launch liquidity correctly.** For an unfinished bonding curve the index's "total reserve" is mostly the launch
  token's own unsold supply; the SOL actually deposited, read on-chain, is usually a tiny fraction. The app shows both, and
  why both are right, so a researcher, analyst or writer doesn't mistake one for the other.

Built for the Long Tail hackathon (CoinGecko API × Superteam). Research tool, not investment advice. No wallet connection, no
signatures, no transactions.

## Live data vs. historical results
- **Live (default).** A small server re-observes the pre-registered random sample *now*: it reads every bonding curve on Solana
  and queries the same tokens on the CoinGecko API (Analyst plan). The app header shows `LIVE · last query <time>`, the cache
  state and the next refresh. Nothing is computed from stored API responses.
- **Historical results (not published yet).** The aggregate counts of the dated 8 Dec 2026 collection are withheld from
  this repository until CoinGecko confirms that publishing aggregates derived from API data is allowed. The app has a
  separate *HISTORICAL · frozen · not live* panel for them, off by default (`VITE_SHOW_HISTORICAL_AGGREGATES`).
- **Not in this repository:** raw API responses, per-token API values from past collections, and copies of CoinGecko
  documentation. The sample file `data/chain-sample.json` contains public blockchain data only (signatures, mints,
  bonding-curve addresses, on-chain launch counts per hour).

## Screens
| Screen | What you can do |
|---|---|
| **Observatory** | Headline comparison (index total reserve vs. quote reserve verified on-chain, same curves, same moment) and the evidence behind it |
| **Liquidity Auditor** | Every sampled token, sorted by the gap between index and chain; open one to see its journey and the source of every number; sell simulator |
| **Cohort Explorer** | Switch the pre-registered thresholds (L ∈ {100, 1000, 10000} USD, T ∈ {1, 10, 50} trades); every category is recomputed with Wilson 95% intervals |
| **Index Retention** | For the same clock hours: launches signed on-chain vs. pools the megafilter still returns; tokens with no token→pool link |
| **Methodology** | Sampling frame, definitions, live reconciliation table, sell-simulator validation |

### Screenshots
Captured from the live app on 2026-12-09 (last query 13:05 UTC). They show the app as it displays CoinGecko data, with
attribution; they are not a dataset. Current values: open the live app.

![Observatory: index total reserve vs. quote reserve verified on Solana](screenshots/01-observatory.png)
![Liquidity Auditor: every sampled token, index and chain side by side](screenshots/02-auditor.png)
![Index Retention: launches signed on-chain vs. pools the megafilter still returns](screenshots/04-retention.png)

## Built during the hackathon
The whole project (sampling pipeline, live server, app and tests) was written from scratch from 1 Dec 2026 for Long Tail. It is
not an existing product with a new feature.

## How the CoinGecko API is used
Server-side only, through five fixed routes (`/api/live/status`, `cohort-1`, `cohort-7`, `cohort-30`, `retention`). Visitors
cannot pass addresses, paths or parameters to the API: the server is not a proxy.

| Endpoint (pro-api.coingecko.com/api/v3) | Purpose | Calls per refresh |
|---|---|---|
| `GET /onchain/networks/solana/tokens/{mint}/pools` | Token→pool link and each token's own pools (`reserve_in_usd`, 24 h transactions) | ≈ 300 |
| `GET /onchain/networks/solana/pools/multi/{≤30 addresses}?include=base_token,quote_token` | Each bonding curve by address: reserve, quote price and decimals, launchpad status; read in the same batch as the chain | ≈ 12 |
| `GET /onchain/pools/megafilter?networks=solana&dexes=pump-fun&…&page=n` | Pools the index lists for fixed clock hours, all pages | ≈ 90 |

- **Quota control:** a refresh costs about 400 calls. Results are cached for `LIVE_TTL_MINUTES` (default 360, hard maximum 1440,
  i.e. data are refreshed at least every 24 h), so visitors never trigger extra calls inside that window, and concurrent
  visitors share one refresh. Before every refresh the server reads the key's **own monthly usage counter** (`GET /key`), which
  CoinGecko keeps for the key, not for a server instance: if usage plus the refresh cost exceeds the monthly pace
  (`LIVE_MONTHLY_CALL_CAP`, default 60,000, spread over the month plus `LIVE_PACE_SLACK`), the refresh is refused. The monthly
  pace is cumulative, so calls not used on quiet days stay available later. Restarts do not reset it. Each refresh reserves
  its cost before reading the counter, so concurrent refreshes **inside one server instance** cannot pass on the same reading;
  this reservation is not shared between instances (the Free plan runs one instance; with several, each could exceed the pace
  by at most one refresh). If the usage check fails, no refresh happens. The per-instance daily ceiling
  (`LIVE_DAILY_CALL_BUDGET`) is in memory and resets when the server restarts: an extra brake, not a persistent limit.
- **Failures:** a source that fails is reported as unavailable (HTTP 503 with the reason). A failed refresh may serve the
  previous good result, marked *stale*, only if it is under 24 h old. Missing, `null` and zero values stay distinct; nothing is
  estimated in place of missing data.
- **Key:** read from the server environment variable `CG_PRO_API_KEY`, sent only in the `x-cg-pro-api-key` request header. It is
  never written to a URL, a log, a response or the browser bundle (`npm test` checks this).

## How Solana is used
- **Sampling frame:** `getSignaturesForAddress` on the pump.fun mint authority `TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM`
  lists every launch in a 24 h window (e.g. 40,582), so the denominator does not depend on any index. 100 launches per cohort
  were drawn with recorded seeds (`data/chain-sample.json`).
- **Live state:** `getMultipleAccounts` on each bonding-curve PDA (virtual and real reserves, `complete` flag), read in the same
  batch as `pools/multi`.
- **Sell simulator:** constant-product math on virtual reserves with the observed fee model, validated against real on-chain
  sell events (`data/fixtures/`, decoded `TradeEvent` logs).

## Run it
Requirements: Node.js ≥ 20.12.
```bash
npm install
npm test                 # unit tests (no network)
npm run build
cp .env.example .env     # put your CoinGecko API key in CG_PRO_API_KEY (never commit .env)
npm run serve            # http://localhost:8787 — serves the app and /api/live/*
```
Without a key the app starts and says that live data is unavailable; it does not fall back to stored data.
For UI development: `npm run serve` in one terminal and `npm run dev` (Vite, http://localhost:5173, proxies `/api`) in another.

### Environment variables (server only)
| Variable | Default | Meaning |
|---|---|---|
| `CG_PRO_API_KEY` | — | CoinGecko API key (Analyst/Pro). Required for live data |
| `SOLANA_RPC_URL` | public mainnet-beta | Any Solana RPC endpoint |
| `LIVE_TTL_MINUTES` | 360 | Cache lifetime; clamped to 5–1440 |
| `LIVE_MONTHLY_CALL_CAP` | 60000 | Global monthly cap, checked against the key's usage counter (`GET /key`) |
| `LIVE_PACE_SLACK` | 1500 | Calls allowed above the month-to-date pace |
| `LIVE_DAILY_CALL_BUDGET` | 3000 | Extra per-instance ceiling per UTC day |
| `LIVE_RETENTION_HOURS_PER_COHORT` | 1 | Clock hours re-queried in the megafilter per cohort (1–4) |
| `VITE_SHOW_HISTORICAL_AGGREGATES` | 0 | Build-time: show the frozen aggregate results panel |

### Deploy (not done yet)
`render.yaml` describes one Render web service on the Free plan (single instance, HTTPS): `npm ci && npm run build`, then
`npm run serve`. Set `CG_PRO_API_KEY` as a secret environment variable in the Render dashboard. A free service sleeps after
15 minutes without traffic; the first visit after that takes about a minute, then the live refresh runs (guarded as above).

## Methodology and reproducibility
- [METHODOLOGY.md](docs/METHODOLOGY.md): pre-registered methodology (v2, Portuguese), thresholds fixed before data
  collection.
- `src/lib/metrics.ts`, `src/lib/retention.ts`, `src/lib/reconcile.ts`: every classification and statistic (pure functions).
- `collect/`: the research collection scripts (sampling frame, census, reconciliation, Analyst re-check, retention, sell
  validation). They need your own key and write raw responses to `raw/` and `data/pro/`, which are git-ignored and must not be
  committed.
- `pipeline/build-chain-sample.ts`: rebuilds the chain-only sample from a census.

## Limitations
- Cross-sectional cohorts, not longitudinal tracking; n = 100 per cohort, too small for rare outcomes. The live mode re-observes
  the same sample, so each cohort is older than its label (age at the draw).
- pump.fun only: its on-chain frame is exact. Other launchpads are not mixed in until a comparable frame exists.
- Verified quote reserves are an upper bound for all holders together, not a sale price.
- The megafilter counts are approximate: paging moves with the server clock and pages can repeat pools; the API ignores windows
  shorter than about a minute. CoinGecko documents no rule for which pools the megafilter lists, and no cause is claimed.
- The live mode does not repeat the per-token megafilter window or the last-trade search (about 600 extra calls per refresh);
  those screens say so instead of showing zeros.
- Trade counts can include bots or wash trading.

## Attribution
Data by [CoinGecko API](https://www.coingecko.com/en/api) — "Powered by CoinGecko API" and "On-chain data provided by
GeckoTerminal" are shown next to the data in the app. Chain state: Solana mainnet RPC. See [ATTRIBUTION.md](ATTRIBUTION.md).

## License
Source code and documentation written for this project: [MIT](LICENSE). The license does not cover CoinGecko API data (not
included; governed by the CoinGecko API Terms), public Solana blockchain data in `data/`, dependencies or fonts, which keep
their own terms. See the scope note in [NOTICE](NOTICE).
