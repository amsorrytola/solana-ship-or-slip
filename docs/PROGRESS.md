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
