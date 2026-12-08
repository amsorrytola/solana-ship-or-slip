# Ship-or-Slip: demo video script (voice-over)

- **Video:** `video/ship-or-slip-demo-16x9.mp4`, 1280×720, **2:55**, silent with on-screen captions. This script is the optional voice-over for it. The scene times below match the render; `node video/render.mjs long` prints the timeline.
- **Short:** `video/ship-or-slip-short-9x16.mp4`, 720×1280, 0:29, result first. Captions only, with no voice-over.
- **Footage:** a real run on **devnet** recorded with Playwright on Dec 8 2026 (pledge `drift-byykg` on `justwasif/drift`). Every stake, trade, resolution and claim is a devnet transaction; the signatures are in [DEVNET-RUN.md](DEVNET-RUN.md). Waiting periods are cut, and sped-up parts carry a "sped up N×" label.
- **Pace:** about 150 words per minute, so a scene of N seconds holds about 2.5·N words. Word counts are below.
- **Honesty rules for the read:** say "devnet" and "test USDC" and never "users" or "traction". The demo login and wallets are the devnet demo mode, not GitHub OAuth.

| # | Time | Seconds | Words (budget) |
|---|---|---|---|
| 1 | 0:00–0:14 | 14 | 32 (35) |
| 2 | 0:14–0:27 | 13 | 30 (32) |
| 3 | 0:27–0:58 | 31 | 65 (77) |
| 4 | 0:58–1:18 | 20 | 36 (50) |
| 5 | 1:18–1:46 | 28 | 48 (70) |
| 6 | 1:46–2:06 | 20 | 40 (50) |
| 7 | 2:06–2:22 | 16 | 32 (40) |
| 8 | 2:22–2:43 | 21 | 42 (52) |
| 9 | 2:43–2:55 | 12 | 25 (30) |
| | **total** | **175** | **350 ≈ 2:20 spoken; the remaining ~35 s are pauses on screen changes** |

---

## 1. Hook (0:00–0:14)
**On screen:** a settled pledge, zoomed in. "justwasif/drift publishes a GitHub release with every CI check passing" at 40% / 60%, the SLIPPED card with "no release published in the window" and the evidence sha256.
**Captions:** "A team pledged a GitHub release with green CI, due in 15 minutes, and staked 2 USDC on itself." / "GitHub's API shows no release. The market settled SLIPPED. Real devnet transactions."

> This team bet two dollars that they'd ship a GitHub release, with green CI, in fifteen minutes. A doubter took the other side. GitHub's API says: no release. The market settled — slipped.

(32 words)

## 2. What it is (0:14–0:27)
**On screen:** a title card, "Ship-or-Slip: Bet on builders." Three lines: built on pm-AMM Bet Vault v2 (on mainnet, SDK-only, no UI until now); all 8 bet-vault instructions plus swap and claim_winnings; a gas relayer, so users never need SOL.

> Ship-or-Slip turns a public GitHub milestone into a prediction market. It's built on pm-AMM Bet Vault v2, which is live on mainnet but SDK-only. This is a UI for it.

(30 words)

## 3. Pledge (0:27–0:58)
**On screen:** the home page, then Pledge, then "Continue as devnet demo user". Select Wallet opens "Devnet demo wallet", then "Get test USDC" (+20). The team types the repo `justwasif/drift`, picks the milestone "Tagged release with every CI check green", sets a deadline of 0.25 h and a doubt window of 3 min, and clicks "Pledge + stake 2 USDC on YES" (sped up 3× while it works). It lands on the pledge page with "You are on the hook" and Post on X.

> In production a team signs in with GitHub and must be a repo admin. For this recording we use the devnet demo login and an in-browser wallet that holds zero SOL. The team gets test USDC, picks a milestone — a tagged release with every CI check green — and stakes two dollars on yes. Our keeper opens the bet vault, and our relayer pays the gas.

(65 words)

## 4. Doubt (0:58–1:18)
**On screen:** a second browser opens the pledge link at 100% SHIP, connects its own demo wallet, gets test USDC, enters 3 and clicks "Doubt it (NO)". "Done" appears, and the odds move to 40% / 60% "implied by stakes".

> Now a doubter opens the share link in a different browser, with its own wallet, and stakes three dollars on no. The odds now come straight from the stakes: two against three, so forty percent ship.

(36 words. Hold the last line while the bar moves.)

## 5. Launch and trade (1:18–1:46)
**On screen:** a third browser. The status reads "Trade this pot" at 40% (live market price). The outsider connects, gets test USDC, enters 2 and clicks "Buy SLIP". "Done" appears, and the price moves to 19% / 81%. "You hold 0.000 SHIP / 2.761 SLIP".

> When the doubt window closes, the keeper launches the vault. The pot itself becomes a pm-AMM market, opening at exactly the stake ratio. No market maker, no seed capital. An outsider who never staked buys slip for two dollars, and the price drops from forty to nineteen percent.

(48 words. Leave about 2 s of silence on the price change.)

## 6. Resolve from GitHub (1:46–2:06)
**On screen:** after the deadline, the pledge page shows Settled, the SLIPPED card and "no release published in the window". Then a zoom on the evidence JSON (`api.github.com/repos/justwasif/drift/releases`, the window timestamps and the sha256). Then the Resolution log.

> At the deadline, the keeper snapshots GitHub's releases API. There's no release inside the window, so it resolves no. The snapshot is published as JSON, and its hash goes into the resolve transaction's memo, so anyone can re-check the verdict.

(40 words)

## 7. Claims (2:06–2:22)
**On screen:** the doubter clicks "Claim stake payout", and the balance goes from USDC 17.00 to 22.21. The outsider clicks "Redeem SHIP/SLIP tokens", and the balance goes from 17.00 to 19.76.

> The doubter claims: three in, five twenty-one back — the pot plus what it earned as the market's liquidity. The outsider redeems their slip tokens. Not one of these wallets ever held SOL.

(32 words)

## 8. Proof (2:22–2:43)
**On screen:** the /traction page with the banner "devnet is test money … They are not traction" and the counts indexed from chain. Then a zoom on `/api/signal/justwasif/drift` (pledges, shipped/slipped, launch odds vs outcome, evidence hash). Then the resolve transaction on Solana Explorer (devnet), with its instruction list including the Memo program.

> Everything is indexed from chain. On devnet, every wallet is ours, so we label it: not traction. Each repo gets an accountability signal: pledges, shipped versus slipped, and the odds against the outcome. And here is the resolve transaction on the explorer.

(42 words)

## 9. What's real (2:43–2:55)
**On screen:** the "What's real" card. Every action shown is a devnet transaction with test USDC. The demo login and burner wallets are devnet-only, and production uses GitHub OAuth. The local tests run the byte-identical mainnet binary. Mainnet hasn't launched yet, and we claim no users.

> All of this ran on devnet with test money. The same code passes against the mainnet program binary. Mainnet is next. Ship-or-Slip: bet on builders.

(25 words)

---

## Short (9:16, 0:29, captions only)

| Time | On screen | Caption |
|---|---|---|
| 0:00–0:05 | Settled pledge, SLIPPED card | "GitHub says: no release. SLIPPED." |
| 0:05–0:07 | Pledge form filled (sped up 3×) | "A team pledged a release with green CI in 15 min" |
| 0:07–0:10 | "You are on the hook" | "…and staked 2 USDC on YES" |
| 0:10–0:15 | Doubter stakes NO (sped up 3×) | "A doubter staked 3 on NO" |
| 0:15–0:21 | Live market, Buy SLIP, 40% → 19% (sped up 2×) | "Live pm-AMM market: an outsider buys SLIP, 40% → 19%" |
| 0:21–0:25 | Claim stake payout → Done (sped up 1.5×) | "Doubter claims 5.21 USDC. 0 SOL: gas sponsored" |
| 0:25–0:29 | End card | "Ship-or-Slip · Bet on builders. pm-AMM Bet Vault v2 · devnet demo, test USDC · not mainnet" |
