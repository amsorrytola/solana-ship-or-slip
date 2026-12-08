# Ship-or-Slip

**Bet on builders.** A team pledges a milestone that anyone can verify and stakes $1–5 on itself. Doubters take the other side. When the doubt window closes, the pot becomes a live **pm-AMM** market that anyone can trade. Public data decides the outcome, and the sha256 of the evidence is written on-chain.

Built on **pm-AMM Bet Vault v2** (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`, `@pm-amm/sdk@0.2.0`). The PREDICT docs say Bet Vault v2 is "SDK-only, no UI". This is a UI for it.

## Why pm-AMM (and not a parimutuel pot)

- **The pot is the liquidity.** `launch_bet_vault` turns the stakes into a market whose opening odds are the stake ratio (3 YES vs 2 NO opens at exactly 60%, verified in the test). No market makers, no seed capital.
- **Outsiders can enter and exit at any time.** A parimutuel pot is all-or-nothing until the end. On pm-AMM, a spectator can buy SHIP after a strong commit and sell it before the deadline.
- **Liquidity decays toward the deadline** (`L_eff = L0·√(T−t)`). That suits a "will they ship by T?" question, because information arrives late and the price should move more as T approaches. LP loss is uniform and predictable, and the bettors' pot is the LP.
- **Fees feed the winners.** Of the 2% swap fee, 1% goes to the PREDICT DAO and 1% goes back into the vault, so the winning side shares the trading activity.
- **A safety net is built in.** If the resolver never shows up, anyone can call `void_bet_vault` 24 h after the deadline and every stake is refunded pro-rata.

All 8 Bet Vault instructions are used: `initialize_bet_vault`, `bet_commit`, `launch_bet_vault`, `resolve_bet_vault`, `settle_bet_vault`, `claim_bet`, `void_bet_vault` and `refund_bet`. So are `swap` and `claim_winnings` on the launched market.

## Milestones that can be checked, and are hard to fake

An easy target like "20 commits by Sunday" lets the team force the outcome, and then no rational doubter would bet. The templates are chosen to avoid that. Each one is evaluated from public data only:

| Template | Passes when | Data |
|---|---|---|
| `release_ci` | A non-draft GitHub release is published in the window, and its tagged commit has ≥ 1 check run with all of them passing | GitHub releases + check-runs API |
| `program_deployed` | The program is deployed or upgraded inside the window, is executable at the deadline, and its ID appears in the repo README | Solana RPC (ProgramData deploy slot) + README |
| `program_users` | ≥ N distinct **outside** fee payers use the program in the window (the team wallets and the upgrade authority are excluded) | Solana RPC |

The keeper takes the snapshot at the deadline and stores it as canonical JSON (`/api/evidence/<vault>`). It then calls `resolve_bet_vault` with the memo `sos:resolve:<side>:sha256=<hash>`, so anyone can re-hash the evidence and compare it with the transaction. See `/resolutions`.

## The product

- **Pledge in under a minute:** sign in with GitHub (you must be an admin of a public repo, so it's opt-in only), pick a template, connect a wallet, and stake YES. You then land on the pledge page, which has a share card (OpenGraph image with the live odds) and a "Post on X" button.
- **Gas is sponsored:** the relayer pays fees, ATA rent and the rent for a first stake position. It only co-signs pm-AMM user instructions and ATA creation, and it is rate-limited per wallet and per IP with a daily budget. Users never need SOL.
- **Keeper:** if nobody has doubted shortly before the window closes, a **disclosed** house wallet stakes $1 NO so the pledge can launch. The keeper then launches, resolves from evidence, settles, and voids if needed. House stakes are excluded from every user count.
- **Traction page** (`/traction`): stakers, stake volume, outside traders, swap volume and DAO fees. The numbers come from parsing pm-AMM instructions on every Ship-or-Slip vault and market. Every transaction is listed, and the house, keeper, relayer and team wallets are listed and excluded.
- **Accountability signal** (life after the hackathon): `/api/signal/<owner>/<repo>` returns a repo's record (pledges, shipped/slipped, market odds at launch vs outcome, evidence hashes), and `/api/badge/<owner>/<repo>` serves a README badge. The goal is a public, money-backed ship record for any funded build: hackathon teams, grants, bounties, and Spark/Backable raises ("will this funded team ship v2 by T?").
- **Guardrails:** $5 per stake, $25 per pot and $5 per trade; a team can only take YES on its own pledge.

## What's real

- **Devnet browser demo (Dec 8, 2026): a pledge created, traded, resolved from GitHub and claimed entirely through the browser UI.** Playwright drove the running app in three browsers (team, doubter, outsider), each with an in-browser devnet demo wallet holding 0 SOL:
  - the team pledged "`justwasif/drift` publishes a GitHub release with every CI check passing" (due in 15 min) and staked 2 test USDC on YES;
  - a doubter staked 3 on NO; the keeper launched the pot as a pm-AMM market at 40%; the outsider bought SLIP for 2 (price went to 19%);
  - at the deadline the keeper read GitHub's releases API, found no release in the window, and resolved **NO** with the evidence sha256 in the memo, then settled;
  - the doubter claimed 5.21 USDC for a 3 USDC stake, and the outsider redeemed 2.76 SLIP.

  All 13 signatures, plus the evidence JSON, are in [docs/DEVNET-RUN.md](docs/DEVNET-RUN.md#browser-demo-run-dec-8-2026-pledge-drift-byykg-resolved-from-github). The sign-in was the **devnet demo user** (see below), not GitHub OAuth. The demo video is cut from this run.
- **Devnet (Dec 2, 2026): one full lifecycle on the live devnet pm-AMM program, run through the app's own API.** Every transaction signature is in [docs/DEVNET-RUN.md](docs/DEVNET-RUN.md). The sequence:
  - a pledge was created and the team staked YES through `/api/tx` + `/api/relay`;
  - nobody doubted, so the keeper's disclosed house wallet seeded $1 NO;
  - the keeper launched the market and 3 outside wallets traded 4 times through the app (one sold out early);
  - the keeper resolved from on-chain evidence with its sha256 in the memo, then settled;
  - the winner claimed, and the outside traders redeemed their tokens.

  The same run covered a void (a resolver nobody can sign for, so it was voided after the grace period and both stakers got pro-rata refunds) and a one-sided `refund_bet`.
  - All 5 user wallets held **0 SOL**; the relayer paid every fee.
  - The collateral is our own devnet mock USDC, so it is test money.
  - The markets ran 10 minutes, not the app's ≥ 1 h default, so the whole lifecycle fit in one session.
  - These are our own test wallets. They are **not** traction.
- **Local:** the integration tests run against the **byte-identical mainnet binary** (numbers below).
- **GitHub OAuth:** the real OAuth app is configured. Pledging requires a GitHub login that is an **admin** of a **public** repo, checked against the GitHub API. The OAuth round-trip has not been exercised in a browser yet, because it can't be automated headlessly with the owner's account.
- **Mainnet:** nothing yet. There are no mainnet transactions and no real users. The traction page reports only what the indexer finds on the configured cluster, and on devnet it says plainly that every wallet is ours.
- **Not built:** hosting (the store is a JSON file), exact swap quotes, the 18+/geo gate, and a PDA resolver.

## Honest metrics

| Measured (local, mainnet binary) | Value |
|---|---|
| Full lifecycle (3 vaults, 8 negative checks) | passes (`test/integration/lifecycle.test.ts`) |
| Vault rent (init) / market rent (launch) | ~0.0072 SOL / ~0.041 SOL, not recoverable |
| Stake position rent | ~0.0016 SOL, refunded to the staker on claim |
| Relayer SOL spent for 6 sponsored transactions | 0.0057 SOL |
| DAO fees on 4 × ~$1 swaps | 0.036 USDC |
| Void after outsiders traded | stakers got back 1.63 of 2 USDC (a void is not a full refund once outsiders have traded) |

Known limits:
- Bettors cannot exit after launch; only outsiders can trade.
- The resolver is an app key. It is mitigated by public evidence plus the on-chain hash and the permissionless void, but it is not trustless. On-chain-checkable templates (`program_*`) make a PDA resolver possible later.
- The SDK's swap estimate over-quotes buys by about 16%. Trades are capped at $5.
- Pledge metadata lives in a JSON file (`data/`). Production needs a database.

## Run it locally

```bash
pnpm install
bash scripts/local-validator.sh --bg      # dumps the mainnet pm-AMM + Metaplex programs (read-only) into fixtures/, RPC on :8999
pnpm setup:local                          # dev keys in keys/ (gitignored), mock USDC mint, DAO fee ATA
pnpm dev                                  # http://localhost:3000
pnpm keeper                               # separate terminal
pnpm indexer                              # separate terminal
```

Tests:
```bash
pnpm test                                 # unit (14)
pnpm test:integration                     # ~22 min, waits on the real clock (min market duration ~7 min, void grace 5 min)
```

Config lives in `.env.local` (see `.env.example`). `CLUSTER=localnet|devnet|mainnet-beta`. Mainnet is refused unless `ALLOW_MAINNET=1` is set.

**Devnet mode:** `CLUSTER=devnet` uses our own devnet mock USDC if `keys/mock-usdc-mint-devnet.json` exists (the faucet key is its mint authority). Otherwise it uses the pm-AMM devnet mUSDC mint (`3WQ8…`), and the faucet button proxies the pm-AMM team's mUSDC faucet. Keeper and relayer keys need devnet SOL, which you can get from faucet.solana.com (public RPC airdrops are closed).

**Devnet demo mode** (for judges, and for the recorded demo): set `CLUSTER=devnet DEMO_MODE=1 DEMO_REPOS=owner/repo[,…]`. It is refused on any other cluster.
- "Continue as devnet demo user" appears next to GitHub sign-in. The demo user can pledge **only** on the repos the operator lists in `DEMO_REPOS`, and it skips the GitHub admin check, so its pledges carry a "devnet demo" label.
- A "Devnet demo wallet" (a burner keypair in the browser's localStorage) appears in the wallet picker, so a browser without an extension can sign. It holds no SOL, because the relayer pays.
- A banner on every page says it's devnet test money. Everything else is unchanged: every stake, trade, resolution and claim is a real devnet transaction.

## Demo video

`video/ship-or-slip-demo-16x9.mp4` (1280×720, 2:55, silent, captioned) and `video/ship-or-slip-short-9x16.mp4` (720×1280, 0:29, result first) are cut from Playwright recordings of the devnet browser demo above. The voice-over script is [docs/SCRIPT.md](docs/SCRIPT.md). Sped-up parts are labelled; nothing in the UI was edited. To re-record and re-render:

```bash
# 1. app + keeper on devnet in demo mode (keeper/relayer/faucet keys need devnet SOL)
export CLUSTER=devnet DEMO_MODE=1 DEMO_REPOS=owner/repo MIN_MARKET_SECS=600 FAUCET_PER_DAY=12 NEXTAUTH_URL=http://localhost:3100
npx next build && npx next start -p 3100 &
KEEPER_INTERVAL_SECS=15 npx tsx scripts/keeper.ts &
# 2. record (~20 min: pledge, doubt, wait for launch, trade, wait for the deadline, claims, proof pages)
DEMO_REPO=owner/repo node video/record.mjs          # raw clips + marks + signatures in video/raw/ (gitignored)
# 3. render (ffmpeg + Chrome for title cards / captions); edit points are in video/scenes.mjs
node video/render.mjs                                # or: long | short
```
On NixOS the scripts use the system Chrome (`CHROME_PATH` overrides).

## Layout

```
src/lib/core/    kit (SDK wrapper) · relayer · milestones · service (pledge + keeper) · indexer · store · config
src/app/         Next.js pages + API routes (pledges, tx, relay, faucet, evidence, traction, signal, badge, auth)
scripts/         local-validator.sh · setup-local · keeper · indexer · devnet-run · balances
video/           record.mjs (Playwright) · scenes.mjs (edit list) · render.mjs (ffmpeg) · the two mp4s
test/            unit/ + integration/ (local validator, mainnet binary)
docs/            PROGRESS.md (log) · DEVNET-RUN.md (every devnet signature) · SCRIPT.md (video voice-over)
```
