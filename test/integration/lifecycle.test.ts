/**
 * Full Bet Vault v2 lifecycle against the real (mainnet-dumped) pm-AMM binary on a local
 * validator, through ShipOrSlipKit and the gas relayer:
 *   A: happy path   init -> commit (team YES, doubter NO via relayer w/ 0 SOL) -> launch ->
 *                   swaps (one via relayer) -> resolve (+memo hash) -> settle -> claim_bet / claim_winnings
 *   B: void path    init -> commit -> launch -> swap -> void after grace -> pro-rata claim_bet
 *   C: refund path  one-sided -> refund_bet after the commit window
 * Run:  bash scripts/local-validator.sh --bg && pnpm test:integration   (~14 min, waits on real clock)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PROTOCOL_DAO, mapAnchorError } from "@pm-amm/sdk";
import { ShipOrSlipKit, topUpIx, BET_POSITION_RENT_LAMPORTS } from "../../src/lib/core/kit";
import { Relayer, checkRelayable } from "../../src/lib/core/relayer";
import { airdrop, ensureDaoAta, ensureMockUsdc, mintTo } from "../../src/lib/core/localnet";

const RPC = process.env.LOCALNET_RPC_URL || "http://127.0.0.1:8999";
const COMMIT = 60, MARKET = 420, GRACE = 300;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);
const waitUntil = async (ts: number, label: string) => {
  const ms = Math.max(0, (ts - now() + 3) * 1000);
  console.log(`  ... waiting ${Math.round(ms / 1000)}s for ${label}`);
  await sleep(ms);
};

async function expectFail(fn: () => Promise<unknown>, code?: string) {
  try {
    await fn();
  } catch (e) {
    if (code) {
      const mapped = mapAnchorError(e);
      const text = String((e as { logs?: string[] })?.logs?.join("\n") || (e as Error)?.message || e);
      assert.ok(mapped?.name === code || text.includes(code), `expected ${code}, got ${mapped?.name ?? text.slice(0, 300)}`);
    }
    return;
  }
  assert.fail(`expected failure${code ? ` (${code})` : ""}`);
}

test("bet vault lifecycle on the real pm-AMM binary", { timeout: 30 * 60_000 }, async () => {
  const conn = new Connection(RPC, "confirmed");
  await conn.getVersion(); // fails fast if no validator

  const [keeper, relayerKey, faucet, mintKp, alice, bob, carol, dave] = Array.from({ length: 8 }, () => Keypair.generate());
  for (const k of [keeper, relayerKey, faucet, alice, dave]) await airdrop(conn, k.publicKey, 5);
  // bob and carol hold NO SOL: everything they do goes through the relayer.

  const mint = await ensureMockUsdc(conn, faucet, mintKp, faucet.publicKey);
  await ensureDaoAta(conn, faucet, mint);
  for (const u of [alice, bob, carol, dave]) await mintTo(conn, faucet, mint, faucet, u.publicKey, 100);

  const kit = new ShipOrSlipKit(conn, mint);
  const relayer = new Relayer(conn, relayerKey);
  const usdcBal = async (owner: PublicKey) => Number((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(mint, owner))).value.amount) / 1e6;
  const daoAta = getAssociatedTokenAddressSync(mint, PROTOCOL_DAO, true);
  const dao0 = Number((await conn.getTokenAccountBalance(daoAta)).value.amount);

  /** User signs, relayer pays the fee (and optional rent top-up). */
  const viaRelayer = async (user: Keypair, ixs: Awaited<ReturnType<typeof kit.commitIxs>>, topUp = 0) => {
    const tx = new Transaction();
    if (topUp) tx.add(topUpIx(relayerKey.publicKey, user.publicKey, topUp));
    tx.add(...ixs);
    tx.feePayer = relayerKey.publicKey;
    tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
    tx.partialSign(user);
    return (await relayer.relay(tx.serialize({ requireAllSignatures: false }))).signature;
  };

  // ---- create 3 vaults (keeper = authority + resolver)
  const mk = async (name: string, resolver?: PublicKey) => {
    const r = await kit.initializeIxs({ authority: keeper.publicKey, name, commitDurationSecs: COMMIT, marketDurationSecs: MARKET, minTotalUsdc: 2, resolver: resolver ?? keeper.publicKey, voidGraceSecs: GRACE });
    await kit.send(r.ixs, [keeper]);
    return r.betVault;
  };
  const A = await mk("SoS test A: happy path");
  const B = await mk("SoS test B: void path");
  const C = await mk("SoS test C: refund path");
  const vA0 = await kit.vaultView(A);
  assert.equal(vA0?.status, "open");
  assert.equal(vA0?.resolver, keeper.publicKey.toBase58());

  // ---- commits
  await kit.send(await kit.commitIxs({ signer: alice.publicKey, betVault: A, side: "yes", amountUsdc: 3 }), [alice]);
  const bobSig = await viaRelayer(bob, await kit.commitIxs({ signer: bob.publicKey, betVault: A, side: "no", amountUsdc: 2, payer: relayerKey.publicKey }), BET_POSITION_RENT_LAMPORTS);
  assert.ok(bobSig);
  assert.ok((await conn.getBalance(bob.publicKey)) < 100_000, "bob's rent top-up went into his position; he never needed SOL");
  await kit.send(await kit.commitIxs({ signer: alice.publicKey, betVault: B, side: "yes", amountUsdc: 2 }), [alice]);
  await kit.send(await kit.commitIxs({ signer: dave.publicKey, betVault: B, side: "no", amountUsdc: 2 }), [dave]);
  await kit.send(await kit.commitIxs({ signer: alice.publicKey, betVault: C, side: "yes", amountUsdc: 1 }), [alice]);
  assert.deepEqual(await kit.position(A, bob.publicKey), { yesUsdc: 0, noUsdc: 2 });
  await expectFail(async () => kit.send(await kit.commitIxs({ signer: dave.publicKey, betVault: A, side: "yes", amountUsdc: 0.5 }), [dave]), "CommitTooSmall");

  // relayer refuses keeper-only instructions and anything touching the relayer key
  const bad = new Transaction().add(...(await kit.launchIxs({ payer: alice.publicKey, betVault: A })).ixs);
  bad.feePayer = relayerKey.publicKey;
  bad.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
  bad.partialSign(alice);
  assert.match(checkRelayable(bad, { relayer: relayerKey.publicKey }).reason || "", /launch_bet_vault not relayable/);

  // ---- launch
  await expectFail(async () => kit.send((await kit.launchIxs({ payer: keeper.publicKey, betVault: A })).ixs, [keeper]), "CommitPhaseNotEnded");
  await waitUntil(vA0!.commitEndTs, "commit window");
  assert.equal((await kit.vaultView(A))?.status, "launchable");
  assert.equal((await kit.vaultView(C))?.status, "refundable");
  await expectFail(async () => kit.send((await kit.launchIxs({ payer: dave.publicKey, betVault: A })).ixs, [dave]), "Unauthorized");
  const LA = await kit.launchIxs({ payer: keeper.publicKey, betVault: A });
  await kit.send(LA.ixs, [keeper]);
  const LB = await kit.launchIxs({ payer: keeper.publicKey, betVault: B });
  await kit.send(LB.ixs, [keeper]);
  const vA1 = (await kit.vaultView(A))!;
  assert.equal(vA1.status, "trading");
  assert.equal(vA1.priceBps, 6000, "3 YES vs 2 NO launches at 60%");
  assert.ok(Math.abs(vA1.yesPrice - 0.6) < 0.01, `live curve price ${vA1.yesPrice} ~ launch price 0.6`);

  // ---- refund path C
  const aliceBeforeRefund = await usdcBal(alice.publicKey);
  await kit.send(await kit.refundBetIxs({ signer: alice.publicKey, betVault: C }), [alice]);
  assert.equal(+(await usdcBal(alice.publicKey) - aliceBeforeRefund).toFixed(6), 1);

  // ---- outside trading
  const q = await kit.quoteBuy(LA.market, "yes", 1);
  const carolSwap = await kit.swapIxs({ signer: carol.publicKey, market: LA.market, direction: "usdcToYes", amountIn: 1_000_000, minOutput: 0, payer: relayerKey.publicKey });
  await viaRelayer(carol, carolSwap);
  const carolBal = await kit.marketBalances(LA.market, carol.publicKey);
  assert.ok(carolBal.yes > 0, "carol holds YES");
  console.log(`  quote ${q.tokensOut.toFixed(4)} YES vs actual ${(carolBal.yes / 1e6).toFixed(4)} (price ${q.priceBefore.toFixed(4)} -> ${q.priceAfter.toFixed(4)})`);
  const vA2 = (await kit.vaultView(A))!;
  assert.ok(vA2.yesPrice > vA1.yesPrice, "buying YES moves the price up");
  await kit.send(await kit.swapIxs({ signer: dave.publicKey, market: LA.market, direction: "usdcToNo", amountIn: 1_000_000, minOutput: 0 }), [dave]);
  const daveNo = (await kit.marketBalances(LA.market, dave.publicKey)).no;
  await kit.send(await kit.swapIxs({ signer: dave.publicKey, market: LA.market, direction: "noToUsdc", amountIn: Math.floor(daveNo / 2), minOutput: 0 }), [dave]);
  await kit.send(await kit.swapIxs({ signer: dave.publicKey, market: LB.market, direction: "usdcToYes", amountIn: 1_000_000, minOutput: 0 }), [dave]);
  const daoFees = (Number((await conn.getTokenAccountBalance(daoAta)).value.amount) - dao0) / 1e6;
  assert.ok(daoFees > 0, "DAO earned 1% swap fees");

  // ---- resolve / settle / claim (A)
  await expectFail(async () => kit.send(await kit.resolveIxs({ resolver: keeper.publicKey, betVault: A, side: "yes" }), [keeper]), "MarketNotExpired");
  await waitUntil(vA1.marketEndTs, "market end");
  assert.equal((await kit.vaultView(A))?.status, "resolvable");
  await expectFail(async () => kit.send(await kit.swapIxs({ signer: dave.publicKey, market: LA.market, direction: "usdcToYes", amountIn: 1_000_000, minOutput: 0 }), [dave]), "MarketExpired");
  await expectFail(async () => kit.send(await kit.resolveIxs({ resolver: dave.publicKey, betVault: A, side: "no" }), [dave]), "Unauthorized");
  const evidenceHash = createHash("sha256").update(JSON.stringify({ test: "snapshot" })).digest("hex");
  const resolveSig = await kit.send(await kit.resolveIxs({ resolver: keeper.publicKey, betVault: A, side: "yes", memo: `sos:resolve:yes:sha256=${evidenceHash}` }), [keeper]);
  const rtx = await conn.getTransaction(resolveSig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
  assert.ok(rtx?.meta?.logMessages?.some((l) => l.includes(evidenceHash)), "evidence hash is in the resolve tx memo");
  assert.equal((await kit.vaultView(A))?.status, "settleable");
  await kit.send(await kit.settleIxs({ signer: dave.publicKey, betVault: A }), [dave]);
  const vA3 = (await kit.vaultView(A))!;
  assert.equal(vA3.status, "settled");
  assert.equal(vA3.winningSide, "yes");
  const a0 = await usdcBal(alice.publicKey);
  await kit.send(await kit.claimBetIxs({ signer: alice.publicKey, betVault: A }), [alice]);
  const aliceWon = (await usdcBal(alice.publicKey)) - a0;
  assert.ok(aliceWon > 3, `team (YES) won more than its 3 USDC stake: ${aliceWon}`);
  await viaRelayer(bob, await kit.claimBetIxs({ signer: bob.publicKey, betVault: A, payer: relayerKey.publicKey })); // loser closes position, gets rent back
  const c0 = await usdcBal(carol.publicKey);
  await viaRelayer(carol, await kit.claimWinningsIxs({ signer: carol.publicKey, market: LA.market, payer: relayerKey.publicKey }));
  assert.ok((await usdcBal(carol.publicKey)) - c0 > 1, "outsider YES trader redeemed > 1 USDC");
  await kit.send(await kit.claimWinningsIxs({ signer: dave.publicKey, market: LA.market }), [dave]);

  // ---- void path (B)
  await expectFail(async () => kit.send(await kit.voidIxs({ signer: dave.publicKey, betVault: B }), [dave]), "VoidTooEarly");
  const vB = (await kit.vaultView(B))!;
  await waitUntil(vB.marketEndTs + GRACE, "void grace");
  assert.equal((await kit.vaultView(B))?.status, "voidable");
  await kit.send(await kit.voidIxs({ signer: dave.publicKey, betVault: B }), [dave]);
  assert.equal((await kit.vaultView(B))?.status, "voided");
  const aB = await usdcBal(alice.publicKey);
  await kit.send(await kit.claimBetIxs({ signer: alice.publicKey, betVault: B }), [alice]);
  const refund = (await usdcBal(alice.publicKey)) - aB;
  assert.ok(refund > 1.5 && refund <= 2, `void refund is pro-rata (outsider traded): ${refund}`);
  await kit.send(await kit.claimBetIxs({ signer: dave.publicKey, betVault: B }), [dave]);

  console.log(`  OK: DAO fees ${daoFees.toFixed(6)} USDC, team won ${aliceWon.toFixed(4)}, void refund ${refund.toFixed(4)}/2, relayer spent ${(5 - (await conn.getBalance(relayerKey.publicKey)) / LAMPORTS_PER_SOL).toFixed(6)} SOL`);
});
