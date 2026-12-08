/**
 * Edit decision lists for render.mjs. Clip times are seconds into video/raw/<clip>.webm, or a mark
 * label from video/raw/marks.json ("label+1.5"). `speed` > 1 is labelled "sped up N×" on screen.
 * Captions match the scenes in docs/SCRIPT.md (the narration there is for an optional voice-over;
 * these videos are silent).
 *
 * The run behind these clips (devnet, Dec 8 2026), pledge drift-byykg on justwasif/drift:
 * team YES 2 -> doubter NO 3 -> keeper launch at 40% -> outsider buys SLIP for 2 (40% -> 19%)
 * -> deadline, keeper reads GitHub releases: none in window -> resolve NO -> settle
 * -> doubter claims 5.21 USDC, outsider redeems 2.76 SLIP for 2.76 USDC. Signatures: docs/DEVNET-RUN.md.
 */
const JSON_ZOOM = { x: 0, y: 0, w: 640, h: 360 };
// The settled pledge page: title, odds, "You" card and the SLIPPED verdict with its evidence hash.
const VERDICT_ZOOM = { x: 96, y: 108, w: 1088, h: 612 };

export const LONG = [
  // 1. Hook (0:00-0:14): the result first.
  { clip: "04-resolved", from: 2.3, to: 9.3, zoom: VERDICT_ZOOM, captionTop: true, caption: "A team pledged a GitHub release with green CI, due in 15 minutes, and staked 2 USDC on itself." },
  { clip: "04-resolved", from: 9.3, to: 16.3, zoom: VERDICT_ZOOM, captionTop: true, caption: "GitHub's API shows no release. The market settled <span style='color:#f43f5e'>SLIPPED</span>. Real devnet transactions." },
  // 2. What it is (0:14-0:27).
  {
    card: {
      kicker: "Ship-or-Slip",
      title: "Bet on builders.",
      sub: "Pledge a public GitHub milestone. Doubters take the other side. The pot becomes a live pm-AMM market. Public data settles it.",
      bullets: ["Built on pm-AMM Bet Vault v2: on mainnet, SDK-only, no UI until now", "All 8 bet-vault instructions, plus swap and claim_winnings", "Gas relayer: users never need SOL"],
    },
    dur: 13,
  },
  // 3. Pledge (0:27-0:58).
  { clip: "01-pledge", from: 0, to: 12, speed: 1.5, caption: "Devnet demo login (GitHub OAuth in production) and an in-browser demo wallet holding 0 SOL." },
  { clip: "01-pledge", from: 12, to: 24.3, speed: 1.5, caption: "20 test USDC from the faucet. Milestone: a tagged release with every CI check green, in 15 min." },
  { clip: "01-pledge", from: 24.3, to: 47.3, speed: 3, caption: "Pledge + stake 2 USDC on YES. The keeper opens a Bet Vault; our relayer pays the gas." },
  { clip: "01-pledge", from: 47.3, to: 54.5, caption: "Pledged. A share card and \"Post on X\" so doubters can take the other side." },
  // 4. Doubt (0:58-1:18).
  { clip: "02-doubt", from: 0, to: 16, speed: 2, caption: "A doubter opens the link, connects a demo wallet and gets test USDC." },
  { clip: "02-doubt", from: 20.5, to: 38, speed: 1.5, caption: "Doubt it: 3 USDC on NO. The stakes now imply 40% SHIP." },
  // 5. Launch + trade (1:18-1:46).
  { clip: "03-trade", from: 0, to: 7.5, caption: "Doubt window closed. The keeper called launch_bet_vault: the pot is now a pm-AMM market at 40%." },
  { clip: "03-trade", from: 7.5, to: 21, speed: 2.5, caption: "An outsider who never staked joins: demo wallet, test USDC." },
  { clip: "03-trade", from: 21, to: 36, caption: "Buy SLIP for 2 USDC. No market maker: the pot is the liquidity. SHIP 40% → 19%." },
  // 6. Resolve from GitHub (1:46-2:06).
  { clip: "04-resolved", from: 2.3, to: 14.3, speed: 1.5, zoom: VERDICT_ZOOM, captionTop: true, caption: "Deadline. The keeper snapshots GitHub's releases API: no release in the window. Resolve NO, settle." },
  { clip: "04-resolved", from: 20.2, to: 25.7, zoom: JSON_ZOOM, caption: "The evidence JSON is published. Its sha256 is written in the resolve transaction's memo." },
  { clip: "04-resolved", from: 26, to: 33, caption: "Resolution log: every outcome, its evidence and its hash. Anyone can re-check." },
  // 7. Claims (2:06-2:22).
  { clip: "05-claim", from: 23, to: 31, caption: "The doubter claims: 3 USDC staked, 5.21 USDC back (the pot plus what it earned as liquidity)." },
  { clip: "06-redeem", from: 6, to: 14, caption: "The outsider redeems 2.76 SLIP for 2.76 USDC. All user wallets held 0 SOL." },
  // 8. Proof (2:22-2:43).
  { clip: "07-proof", from: 0.5, to: 8.5, caption: "Traction page, indexed from chain. On devnet every wallet is ours: this is not traction." },
  { clip: "07-proof", from: 13.8, to: 19.8, zoom: JSON_ZOOM, caption: "Accountability signal per repo: pledges, shipped vs slipped, odds vs outcome, evidence hashes." },
  { clip: "07-proof", from: 23, to: 37, speed: 2, caption: "Solana Explorer, devnet: the resolve transaction, with the Memo instruction carrying the hash." },
  // 9. What's real (2:43-2:55).
  {
    card: {
      kicker: "What's real",
      title: "Devnet, end to end.",
      bullets: [
        "Every stake, trade, resolution and claim above is a devnet transaction (test USDC)",
        "Demo login + burner wallets are devnet-only; production uses GitHub OAuth (repo admins)",
        "Local tests run the byte-identical mainnet pm-AMM binary",
        "Mainnet: not launched yet. No real users, no traction claimed",
      ],
    },
    dur: 12,
  },
];

export const SHORT = [
  { clip: "04-resolved", from: 3, to: 7.5, cropY: 40, crop: { x: 170, y: 40, w: 940, h: 680 }, caption: "GitHub says: no release. <span style='color:#f43f5e'>SLIPPED.</span>", captionTop: true },
  { clip: "01-pledge", from: 16.5, to: 25, speed: 3, crop: { x: 170, y: 60, w: 940, h: 640 }, caption: "A team pledged a release with green CI in 15 min", captionTop: true },
  { clip: "01-pledge", from: 47.3, to: 50.3, crop: { x: 170, y: 60, w: 940, h: 640 }, caption: "…and staked 2 USDC on YES", captionTop: true },
  { clip: "02-doubt", from: 22, to: 36, speed: 3, crop: { x: 170, y: 40, w: 940, h: 680 }, caption: "A doubter staked 3 on NO", captionTop: true },
  { clip: "03-trade", from: 22, to: 33, speed: 2, crop: { x: 170, y: 40, w: 940, h: 680 }, caption: "Live pm-AMM market: an outsider buys SLIP, 40% → 19%", captionTop: true },
  { clip: "05-claim", from: 24, to: 31, speed: 1.5, crop: { x: 170, y: 40, w: 940, h: 680 }, caption: "Doubter claims 5.21 USDC. 0 SOL: gas sponsored", captionTop: true },
  { card: { kicker: "Ship-or-Slip", title: "Bet on builders.", sub: "pm-AMM Bet Vault v2 · devnet demo, test USDC · not mainnet" }, dur: 4 },
];
