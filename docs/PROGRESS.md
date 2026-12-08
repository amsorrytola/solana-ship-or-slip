# Progress log

## 2026-12-02 (Wed)

**Core lib (`src/lib/core`)**
- `kit.ts` wraps `@pm-amm/sdk@0.2.0` at the instruction level for all 8 Bet Vault v2 instructions plus `swap` and `claim_winnings`. It never signs, so the same builders serve the keeper, the relayer and a browser wallet.
- `relayer.ts`: fee-payer policy that allows only pm-AMM user instructions (commit, swap, claim, refund, settle, void), ATA creation, compute budget and a capped first-position rent top-up. It also has per-wallet and per-IP rate limits and a daily budget, and it simulates every transaction before co-signing.
- `milestones.ts`: three templates a team can't trivially force (a release with all CI green, a program deployed in the window and named in the README, N+ outside wallets using the program). Evidence is canonical JSON and its sha256 goes in the resolve transaction's memo.
- `service.ts`: `createPledge` (the keeper creates the vault and is its authority and resolver) and `keeperTick` (disclosed house NO seed, then launch, then resolve from evidence, then settle, or void after the grace period).
- `indexer.ts`: instruction-level traction (stakers, stake volume, outside traders, swap volume, DAO fees) with house, keeper, relayer and team wallets excluded.

**Tests**
- Unit (`pnpm test`): 12 pass (relayer policy, milestone evaluation and hashing, price curve).
- Integration (`pnpm test:integration`, local validator with the **mainnet-dumped** pm-AMM binary, sha256 `5507fbf8…`):
  - `lifecycle.test.ts` **passes** (13 min). It covers vault A (commit, including a 0-SOL doubter going through the relayer with a rent top-up; launch at 60%; the live curve price matches the launch price; a relayed swap; resolve with an evidence memo; settle; `claim_bet` and `claim_winnings`), vault B (void after grace, pro-rata refund 1.63/2) and vault C (`refund_bet`), plus 8 negative checks. DAO fees were 0.0356 USDC and the relayer spent 0.0057 SOL in total.
  - `keeper.test.ts` **passes** (8 min). The pledge goes through the house $1 NO seed (once, inside the lead window), keeper launch and 3 outside swaps. The indexer reports 3 traders, 3 USDC of volume, about 0.03 USDC of DAO fees and 0 stakers, because the team and house are excluded. The keeper then resolves `program_users` YES from RPC evidence (the published JSON re-hashes to the memo, and the team wallet is excluded), settles, and the team claims more than its stake.
- App smoke (`test/smoke/app-smoke.ts` against `next start`, localnet): dev login, then create pledge, then the team stakes YES through the relayer from a wallet with 0 SOL (**1.4 s from pledge to staked**). The team-NO and over-cap stake attempts are rejected. A doubter uses the faucet and stakes NO. All pages, the OG card (PNG), the signal and the badge return 200, and an unauthenticated pledge gets 401.
- `next build` passes.

**App (Next.js 15)**
- Pages: home, new pledge (GitHub OAuth through NextAuth, with a dev login on localnet only), pledge page (doubt, "Trade this pot", sell, claim, refund, faucet, share), `/traction`, `/resolutions`, and an OG share card per pledge.
- APIs: `/api/pledges`, `/api/tx` (builds the transaction and enforces the caps and the "team takes only YES" rule), `/api/relay`, `/api/faucet` (localnet mint or the devnet pm-AMM faucet), `/api/evidence/:vault`, `/api/traction`, `/api/signal/:owner/:repo` (accountability signal) and `/api/badge/:owner/:repo` (README badge).

**Known gaps / notes**
- The SDK's `estimateSwapOutput` over-estimates a buy by about 16% compared with the actual fill (1.73 quoted vs 1.49 received). The UI shows the price only, and trades go out with `minOutput=0` under the $5 trade cap. TODO: exact quotes via `simulateTransaction`.
- The store is a JSON file (`data/`). Hosting needs Postgres or KV.
- The real GitHub OAuth app ("Ship-or-Slip (dev)") is configured in `.env.local`. `AUTH_SECRET` is accepted as the NextAuth secret. The OAuth round-trip has not been exercised in a browser yet, because the automated smoke test uses `DEV_LOGIN=1`, which is localnet only.

## Next
1. Click through the OAuth sign-in and a wallet (Phantom) in a browser on localnet.
2. Devnet mode: fund the keeper, relayer and house with devnet SOL (faucet.solana.com, GitHub login, done manually) and use the mUSDC faucet. Then run the same flows and the indexer on devnet for explorer links.
3. Exact swap quotes via simulation, and a hosted DB plus deploy (Vercel + a keeper worker).
4. Mainnet: only after an explicit go-ahead (it needs ~0.05 SOL per vault and a funded relayer).

## 2026-12-02: devnet run
- The keeper's 2 devnet SOL was split: keeper 1.17, relayer 0.5, house 0.2, faucet 0.13. We created our own devnet mock USDC mint (`4VyYGTj5…`).
- `scripts/devnet-run.ts` ran the app flow on the devnet pm-AMM program. Every signature is in [DEVNET-RUN.md](DEVNET-RUN.md).
  - **A** (app pledge, full lifecycle): team YES through the app relayer, then the house NO seed, keeper launch (66.7%), 4 outsider swaps through the app (price moved to 87.9%), keeper resolve (evidence hash in the memo), settle, `claim_bet` and 3× `claim_winnings`.
  - **B**: void after the 300 s grace, then 2 pro-rata refunds (1.63/2 each).
  - **C**: one-sided `refund_bet`.
- Total SOL spent was about 0.08 (vault and market rent, ATAs, fees). Remaining: keeper 1.106, relayer 0.489, house 0.200, faucet 0.124.
- Fixes found along the way: `program_users` now counts distinct *signers* (relayed users don't pay fees) and excludes infra wallets. The faucet mints our devnet mock USDC. Scripts now exit cleanly (an open websocket kept them alive).

## 2026-12-08 (Tue): devnet browser demo, video
**Gaps found against BOUNTY-IDEA.md and the log above**
- No browser run of the product had ever happened. The devnet run drove the API from a script, and its milestone was `program_users` (RPC), so resolving from **GitHub state** had not been shown on-chain.
- GitHub OAuth can't be completed headlessly with the owner's account, and a browser without a wallet extension couldn't sign.
- The faucet used `alert()`; there was no faucet on the pledge form, so a fresh wallet couldn't pledge; durations were in days and hours, so a short demo window was awkward.
- The traction page didn't say that devnet numbers are our own wallets.
- There was no demo video and no script.

**Done**
- **Devnet demo mode** (`DEMO_MODE=1`, devnet only, `src/lib/core/demo.ts`): a demo-user sign-in limited to the operator's `DEMO_REPOS`, an in-browser burner "Devnet demo wallet" adapter, a banner on every page and a "devnet demo" label on its pledges. Unit tests cover the gating (14 unit tests pass).
- UI: an inline faucet on the pledge page and the pledge form; the deadline is in hours and the doubt window in minutes; a devnet "not traction" notice; after close, the odds read "last market price"; the faucet limit is configurable (`FAUCET_PER_DAY`); the layout renders at request time, so the banner and cluster pill follow the runtime env.
- **Browser run on devnet** (Playwright, `video/record.mjs`): pledge `drift-byykg` on `justwasif/drift` (release_ci). Team YES 2, doubter NO 3, keeper launch at 40%, outsider buys SLIP 2 (→ 19%) and SHIP 1, the keeper resolves **NO from GitHub's releases API** (evidence hash in the memo, verified), settle, doubter claims 5.21, outsider redeems. 13 transactions, all user wallets at 0 SOL. Signatures are in DEVNET-RUN.md.
- Video: `video/ship-or-slip-demo-16x9.mp4` (2:55) and `video/ship-or-slip-short-9x16.mp4` (0:29), rendered by `video/render.mjs` from `video/scenes.mjs`. The voice-over script is `docs/SCRIPT.md`.
- `playwright@1.65.1` was added as a devDependency (recording only).

**Still open:** the GitHub OAuth round-trip in a real browser, hosting (DB plus deploy), exact quotes, mainnet (not started; gated by `ALLOW_MAINNET`).
