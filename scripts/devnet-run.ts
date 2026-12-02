/**
 * Devnet run of the real app flow against the devnet pm-AMM program (same binary as mainnet).
 * Every user wallet holds 0 SOL: stakes, trades and claims go through the gas relayer.
 *
 *   CLUSTER=devnet npx tsx scripts/devnet-run.ts setup     # split keeper SOL, create mock USDC, fund test wallets
 *   CLUSTER=devnet DEV_LOGIN=0 pnpm start &                # the app (API used for user actions)
 *   CLUSTER=devnet npx tsx scripts/devnet-run.ts run       # ~20 min: vaults A (full), B (void), C (refund)
 *
 * A = app pledge (program_users milestone): team YES via /api/tx+/api/relay -> nobody doubts ->
 *     keeper house-seeds $1 NO -> keeper launch -> 3 outsiders swap via the app -> keeper resolves
 *     from on-chain evidence (sha256 in memo) -> keeper settles -> claims via the app.
 * B = raw vault whose resolver is an off-curve PDA (nobody can resolve) -> launch -> outsider swap ->
 *     permissionless void after the 300 s grace -> pro-rata refunds.
 * C = one-sided vault -> refund_bet.
 * Writes data/devnet-run.json and docs/DEVNET-RUN.md.
 */
import fs from "node:fs";
import path from "node:path";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { cluster, dataDir, explorerAddress, explorerTx, loadEnvLocal, loadKeypair, loadOrCreateKeypair, rpcUrl, repoRoot, PM_AMM_PROGRAM_ID } from "../src/lib/core/config";
import { ShipOrSlipKit, topUpIx, BET_POSITION_RENT_LAMPORTS } from "../src/lib/core/kit";
import { ensureDaoAta, ensureMockUsdc, mintTo } from "../src/lib/core/localnet";
import { Relayer } from "../src/lib/core/relayer";
import { createPledge, keeperTick, type ServiceCtx } from "../src/lib/core/service";
import { indexPledges } from "../src/lib/core/indexer";
import { store } from "../src/lib/core/store";

loadEnvLocal();
const APP = process.env.APP_URL || "http://localhost:3000";
const COMMIT = Number(process.env.RUN_COMMIT_SECS || 120);
const MARKET = Number(process.env.RUN_MARKET_SECS || 600);
const GRACE_B = 300;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);

type Rec = { step: string; vault?: string; sig?: string; detail?: string; at: string };
const STATE = path.join(dataDir(), "devnet-run.json");
const state: { txs: Rec[]; mint?: string; pledgeA?: string; vaultB?: string; vaultC?: string; marketA?: string; marketB?: string; traction?: unknown; wallets?: Record<string, string>; notes: string[] } =
  fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : { txs: [], notes: [] };
const save = () => { fs.mkdirSync(dataDir(), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify(state, null, 2)); };
const rec = (step: string, sig?: string, vault?: string, detail?: string) => {
  state.txs.push({ step, sig, vault, detail, at: new Date().toISOString() });
  save();
  console.log(`${new Date().toISOString().slice(11, 19)} ${step} ${sig ? sig.slice(0, 16) + "…" : ""} ${detail ?? ""}`);
};

async function main() {
  if (cluster() !== "devnet") throw new Error("CLUSTER=devnet required");
  const conn = new Connection(rpcUrl("devnet"), "confirmed");
  const keeper = loadKeypair("keeper"), relayerKey = loadKeypair("relayer"), house = loadKeypair("house"), faucet = loadKeypair("faucet");
  const users = Object.fromEntries(["team", "bob", "carol", "dave", "erin"].map((n) => [n, loadOrCreateKeypair(`devnet-${n}`)])) as Record<string, Keypair>;
  state.wallets = { keeper: keeper.publicKey.toBase58(), relayer: relayerKey.publicKey.toBase58(), house: house.publicKey.toBase58(), faucet: faucet.publicKey.toBase58(), ...Object.fromEntries(Object.entries(users).map(([k, v]) => [k, v.publicKey.toBase58()])) };

  if (process.argv[2] === "setup") {
    const relayerSol = await conn.getBalance(relayerKey.publicKey);
    if (relayerSol < 0.1 * LAMPORTS_PER_SOL) {
      // Budget of 2 devnet SOL: keeper keeps ~1.17 (vault rent ~0.05/launched vault), relayer 0.5, house 0.2, faucet 0.13.
      const tx = new Transaction().add(
        SystemProgram.transfer({ fromPubkey: keeper.publicKey, toPubkey: relayerKey.publicKey, lamports: 0.5 * LAMPORTS_PER_SOL }),
        SystemProgram.transfer({ fromPubkey: keeper.publicKey, toPubkey: house.publicKey, lamports: 0.2 * LAMPORTS_PER_SOL }),
        SystemProgram.transfer({ fromPubkey: keeper.publicKey, toPubkey: faucet.publicKey, lamports: 0.13 * LAMPORTS_PER_SOL }),
      );
      tx.feePayer = keeper.publicKey;
      const kit0 = new ShipOrSlipKit(conn, PublicKey.default);
      rec("split keeper SOL -> relayer 0.5 / house 0.2 / faucet 0.13", await kit0.send(tx.instructions, [keeper]));
    }
    const mintKp = loadOrCreateKeypair("mock-usdc-mint-devnet");
    const existed = !!(await conn.getAccountInfo(mintKp.publicKey));
    const mint = await ensureMockUsdc(conn, faucet, mintKp, faucet.publicKey);
    state.mint = mint.toBase58();
    if (!existed) rec("create mock USDC mint (6 dp, faucet = authority)", undefined, undefined, mint.toBase58());
    await ensureDaoAta(conn, faucet, mint);
    const kit = new ShipOrSlipKit(conn, mint);
    for (const [n, kp] of [...Object.entries(users), ["house", house] as const]) {
      if ((await kit.usdcBalance(kp.publicKey)) < 5) rec(`faucet: mint 20 test USDC to ${n}`, await mintTo(conn, faucet, mint, faucet, kp.publicKey, 20));
    }
    save();
    return;
  }

  const mint = new PublicKey(state.mint!);
  const kit = new ShipOrSlipKit(conn, mint);
  const relayer = new Relayer(conn, relayerKey);
  const ctx: ServiceCtx = {
    kit, cluster: "devnet", keeper, house, houseSeedLeadSecs: Math.min(100, COMMIT - 20), minMarketSecs: MARKET,
    excludeWallets: [relayerKey.publicKey.toBase58(), faucet.publicKey.toBase58()],
    fetchDeps: { connectionFor: () => conn, maxSignatures: 300 },
  };
  const tick = async () => { for (const a of await keeperTick(ctx)) rec(`keeper: ${a.action}`, a.sig, a.pledge, a.error ?? a.detail); };

  // user action through the running app: build (/api/tx) -> wallet signs -> /api/relay
  const app = async (who: string, body: Record<string, unknown>) => {
    const kp = users[who];
    const b = await fetch(`${APP}/api/tx`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, wallet: kp.publicKey.toBase58() }) }).then((r) => r.json());
    if (b.error) throw new Error(`${who} ${body.action}: ${b.error}`);
    const tx = Transaction.from(Buffer.from(b.tx, "base64"));
    tx.partialSign(kp);
    const r = await fetch(`${APP}/api/relay`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tx: tx.serialize({ requireAllSignatures: false }).toString("base64") }) }).then((r) => r.json());
    if (r.error) throw new Error(`${who} ${body.action} relay: ${r.error}`);
    return r.signature as string;
  };
  // raw-vault user action through the same relayer code, in process
  const relay = async (who: string, ixs: Awaited<ReturnType<typeof kit.commitIxs>>, topUp = 0) => {
    const kp = users[who];
    const tx = new Transaction();
    // same rule as /api/tx: top up a first-position rent only if the wallet can't cover it
    if (topUp && (await conn.getBalance(kp.publicKey)) >= topUp + 5000) topUp = 0;
    if (topUp) tx.add(topUpIx(relayerKey.publicKey, kp.publicKey, topUp));
    tx.add(...ixs);
    tx.feePayer = relayerKey.publicKey;
    tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
    tx.partialSign(kp);
    return (await relayer.relay(tx.serialize({ requireAllSignatures: false }))).signature;
  };
  const rp = relayerKey.publicKey;

  // A pledge whose doubt window closed one-sided (house seed missed) can't launch: refund it via the app, start a new A.
  if (state.pledgeA && !store.get(state.pledgeA)!.market) {
    const v = await kit.vaultView(new PublicKey(store.get(state.pledgeA)!.vault));
    if (v?.status === "refundable") {
      rec(`A0 refund_bet team (app; pledge ${state.pledgeA} closed one-sided, never launched)`, await app("team", { action: "refundBet", pledgeId: state.pledgeA }), v.address);
      state.notes.push(`Pledge ${state.pledgeA} closed its doubt window one-sided (the run was interrupted before the house seed), so it could not launch; the team refunded through the app.`);
      state.pledgeA = undefined;
      save();
    }
  }
  // ---------------- create A (app pledge), B (void), C (refund)
  if (!state.pledgeA) {
    const p = await createPledge(ctx, {
      spec: { repo: "justwasif/solana-ship-or-slip", template: "program_users", params: { programId: PM_AMM_PROGRAM_ID.toBase58(), cluster: "devnet", minWallets: 3, teamWallets: [users.team.publicKey.toBase58()] }, deadlineTs: now() + COMMIT + MARKET },
      githubLogin: "justwasif",
      teamWallet: users.team.publicKey.toBase58(),
      commitSecs: COMMIT,
    });
    state.pledgeA = p.id;
    rec("A initialize_bet_vault (createPledge, keeper = authority + resolver)", p.createdSig, p.vault, p.title);
    rec("A bet_commit team YES 2 (app /api/tx + /api/relay, 0-SOL wallet, rent top-up)", await app("team", { action: "commit", pledgeId: p.id, side: "yes", amountUsdc: 2 }), p.vault);

  }
  if (!state.vaultB) {
    const pdaResolver = PublicKey.findProgramAddressSync([Buffer.from("sos-no-resolver")], SystemProgram.programId)[0];
    const B = await kit.initializeIxs({ authority: keeper.publicKey, name: "SoS devnet B: void path", commitDurationSecs: COMMIT, marketDurationSecs: MARKET, minTotalUsdc: 2, resolver: pdaResolver, voidGraceSecs: GRACE_B });
    rec("B initialize_bet_vault (resolver = off-curve PDA, grace 300 s)", await kit.send(B.ixs, [keeper]), B.betVault.toBase58());
    state.vaultB = B.betVault.toBase58();
    const C = await kit.initializeIxs({ authority: keeper.publicKey, name: "SoS devnet C: refund path", commitDurationSecs: COMMIT, marketDurationSecs: MARKET, minTotalUsdc: 2 });
    rec("C initialize_bet_vault", await kit.send(C.ixs, [keeper]), C.betVault.toBase58());
    state.vaultC = C.betVault.toBase58();
    rec("B bet_commit team YES 2 (relayed)", await relay("team", await kit.commitIxs({ signer: users.team.publicKey, betVault: B.betVault, side: "yes", amountUsdc: 2, payer: rp }), BET_POSITION_RENT_LAMPORTS), state.vaultB);
    rec("B bet_commit bob NO 2 (relayed, rent top-up)", await relay("bob", await kit.commitIxs({ signer: users.bob.publicKey, betVault: B.betVault, side: "no", amountUsdc: 2, payer: rp }), BET_POSITION_RENT_LAMPORTS), state.vaultB);
  }
  if (!state.txs.some((t) => t.step.startsWith("C bet_commit"))) {
    rec("C bet_commit team YES 1 (one-sided, relayed, rent top-up)", await relay("team", await kit.commitIxs({ signer: users.team.publicKey, betVault: new PublicKey(state.vaultC!), side: "yes", amountUsdc: 1, payer: rp }), BET_POSITION_RENT_LAMPORTS), state.vaultC);
  }
  const pA = () => store.get(state.pledgeA!)!;
  const vB = new PublicKey(state.vaultB!), vC = new PublicKey(state.vaultC!);

  // ---------------- doubt window: house seed (nobody doubted A), then launches
  while (!pA().market) {
    await tick();
    if (!pA().market) await sleep(10_000);
  }
  state.marketA = pA().market;
  if (!state.marketB) {
    const L = await kit.launchIxs({ payer: keeper.publicKey, betVault: vB });
    rec("B launch_bet_vault (keeper = authority)", await kit.send(L.ixs, [keeper]), state.vaultB, L.market.toBase58());
    state.marketB = L.market.toBase58();
    rec("C refund_bet team (one-sided, relayed)", await relay("team", await kit.refundBetIxs({ signer: users.team.publicKey, betVault: vC, payer: rp })), state.vaultC);
  }

  // ---------------- outside trading via the app
  if (!state.txs.some((t) => t.step.startsWith("A swap"))) {
    const id = state.pledgeA!;
    rec("A swap carol usdcToYes 1 (app, relayed)", await app("carol", { action: "swap", pledgeId: id, direction: "usdcToYes", amountIn: 1_000_000 }), pA().vault);
    rec("A swap dave usdcToNo 1 (app, relayed)", await app("dave", { action: "swap", pledgeId: id, direction: "usdcToNo", amountIn: 1_000_000 }), pA().vault);
    rec("A swap erin usdcToYes 1 (app, relayed)", await app("erin", { action: "swap", pledgeId: id, direction: "usdcToYes", amountIn: 1_000_000 }), pA().vault);
    const daveNo = (await kit.marketBalances(new PublicKey(state.marketA!), users.dave.publicKey)).no;
    rec("A swap dave noToUsdc half (app, relayed: outsider exits early)", await app("dave", { action: "swap", pledgeId: id, direction: "noToUsdc", amountIn: Math.floor(daveNo / 2) }), pA().vault);
    rec("B swap carol usdcToYes 1 (relayed)", await relay("carol", await kit.swapIxs({ signer: users.carol.publicKey, market: new PublicKey(state.marketB!), direction: "usdcToYes", amountIn: 1_000_000, minOutput: 0, payer: rp })), state.vaultB);
    const v = await kit.vaultView(new PublicKey(pA().vault));
    state.notes.push(`A live SHIP price after trades: ${(v!.yesPrice * 100).toFixed(1)}% (launched at ${v!.priceBps / 100}%)`);
  }

  // ---------------- resolve + settle A (keeper), claims via the app
  while (!pA().settleSig) {
    const left = pA().spec.deadlineTs - now();
    if (left > 0) { console.log(`waiting ${left}s for A deadline`); await sleep(Math.min(left + 5, 60) * 1000); continue; }
    await tick();
    if (!pA().settleSig) await sleep(10_000);
  }
  if (!state.txs.some((t) => t.step.startsWith("A claim"))) {
    const id = state.pledgeA!;
    rec("A claim_bet team (winner, app)", await app("team", { action: "claimBet", pledgeId: id }), pA().vault);
    rec("A claim_bet house (loser, closes position)", await kit.send(await kit.claimBetIxs({ signer: house.publicKey, betVault: new PublicKey(pA().vault) }), [house]), pA().vault);
    for (const n of ["carol", "dave", "erin"]) rec(`A claim_winnings ${n} (app)`, await app(n, { action: "claimWinnings", pledgeId: id }), pA().vault);
  }

  // ---------------- void B after grace, refunds
  if (!state.txs.some((t) => t.step.startsWith("B void"))) {
    const v = (await kit.vaultView(vB))!;
    const wait = v.marketEndTs + v.voidGraceSecs - now() + 5;
    if (wait > 0) { console.log(`waiting ${wait}s for B void grace`); await sleep(wait * 1000); }
    rec("B void_bet_vault (permissionless; resolver never resolved)", await kit.send(await kit.voidIxs({ signer: keeper.publicKey, betVault: vB }), [keeper]), state.vaultB);
    for (const n of ["team", "bob"]) {
      const before = await kit.usdcBalance(users[n].publicKey);
      const sig = await relay(n, await kit.claimBetIxs({ signer: users[n].publicKey, betVault: vB, payer: rp }));
      rec(`B claim_bet ${n} refund (relayed)`, sig, state.vaultB, `${((await kit.usdcBalance(users[n].publicKey)) - before).toFixed(4)} of 2 USDC back`);
    }
  }

  // ---------------- indexer + report
  const t = await indexPledges(conn, "devnet", store.pledges().filter((p) => p.cluster === "devnet"), [keeper, relayerKey, house, faucet].map((k) => k.publicKey.toBase58()));
  store.saveTraction(t);
  state.traction = t.totals;
  const finalA = await kit.vaultView(new PublicKey(pA().vault));
  state.notes.push(`A outcome: ${pA().resolution?.side} (${pA().resolution?.reason}); evidence sha256 ${pA().resolution?.evidenceHash}; vault status ${finalA?.status}`);
  save();
  writeReport(pA());
}

function writeReport(a: ReturnType<typeof store.get>) {
  const L = (sig?: string) => (sig ? `[${sig.slice(0, 20)}…](${explorerTx(sig, "devnet")})` : "");
  const A = (addr?: string) => (addr ? `[${addr.slice(0, 8)}…](${explorerAddress(addr, "devnet")})` : "");
  const md = `# Devnet run (pm-AMM ${PM_AMM_PROGRAM_ID.toBase58()})

Generated by \`scripts/devnet-run.ts\` on ${new Date().toISOString()}. Devnet only, test money: our own mock USDC mint
${A(state.mint)} (6 dp, faucet key is the mint authority). The pm-AMM devnet program is byte-identical in behaviour to mainnet
(see the local tests that ran the mainnet dump). **All five user wallets held 0 SOL**; every user tx was fee-paid by the relayer.

| Role | Wallet |
|---|---|
${Object.entries(state.wallets || {}).map(([k, v]) => `| ${k} | ${A(v)} |`).join("\n")}

**Vaults:** A (app pledge \`${state.pledgeA}\`) ${A(a?.vault)} → market ${A(state.marketA)} · B (void) ${A(state.vaultB)} → market ${A(state.marketB)} · C (refund) ${A(state.vaultC)}

Durations: doubt window ${COMMIT} s, market ${MARKET} s (the program rejects 300 s; the app default is ≥ 1 h — shortened here so the whole lifecycle fits one session), void grace 24 h for A, 300 s for B.

## Transactions (in order)

| # | Step | Tx | Detail |
|---|---|---|---|
${state.txs.map((t, i) => `| ${i + 1} | ${t.step} | ${L(t.sig)} | ${(t.detail || "").replace(/\|/g, "/")} |`).join("\n")}

## Results

${state.notes.map((n) => `- ${n}`).join("\n")}
- Evidence JSON for A: \`data/resolutions/${a?.vault}.json\` (served at \`/api/evidence/${a?.vault}\`); its sha256 is in the memo of the resolve tx above.
- Indexer totals (house, keeper, relayer, faucet and team wallets excluded): \`${JSON.stringify(state.traction)}\`
`;
  fs.writeFileSync(path.join(repoRoot(), "docs", "DEVNET-RUN.md"), md);
  console.log("wrote docs/DEVNET-RUN.md");
}

main().then(() => process.exit(0)).catch((e) => { state.notes.push(`ERROR: ${String((e as Error)?.message || e).slice(0, 300)}`); save(); console.error(e); process.exit(1); });
