import { test } from "node:test";
import assert from "node:assert/strict";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { ShipOrSlipKit, cu, ata, topUpIx, BET_POSITION_RENT_LAMPORTS } from "../../src/lib/core/kit";
import { checkRelayable, pmAmmIxName, RateLimiter } from "../../src/lib/core/relayer";

const conn = new Connection("http://127.0.0.1:1"); // never contacted: builders below need no RPC
const mint = Keypair.generate().publicKey;
const kit = new ShipOrSlipKit(conn, mint);
const relayer = Keypair.generate();
const user = Keypair.generate();
const vault = Keypair.generate().publicKey;

function signed(ixs: TransactionInstruction[], feePayer = relayer.publicKey, signer = user) {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = feePayer;
  tx.recentBlockhash = "11111111111111111111111111111111";
  tx.partialSign(signer);
  return tx;
}

test("a bet_commit with ATA + rent top-up paid by the relayer is relayable", async () => {
  const ixs = await kit.commitIxs({ signer: user.publicKey, betVault: vault, side: "no", amountUsdc: 1, payer: relayer.publicKey });
  assert.equal(pmAmmIxName(ixs[2].data), "bet_commit");
  const r = checkRelayable(signed([topUpIx(relayer.publicKey, user.publicKey, BET_POSITION_RENT_LAMPORTS), ...ixs]), { relayer: relayer.publicKey });
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.wallet, user.publicKey.toBase58());
  assert.deepEqual(r.pmAmmIxs, ["bet_commit"]);
});

test("rejects: wrong fee payer, unsigned, foreign programs, keeper-only ixs, big top-ups, relayer as pm-AMM account", async () => {
  const commit = await kit.commitIxs({ signer: user.publicKey, betVault: vault, side: "yes", amountUsdc: 1, payer: relayer.publicKey });
  assert.match(checkRelayable(signed(commit, user.publicKey), { relayer: relayer.publicKey }).reason!, /fee payer/);

  const unsigned = new Transaction().add(...commit);
  unsigned.feePayer = relayer.publicKey;
  unsigned.recentBlockhash = "11111111111111111111111111111111";
  unsigned.setSigners(relayer.publicKey, user.publicKey);
  assert.match(checkRelayable(unsigned, { relayer: relayer.publicKey }).reason!, /signature missing/);

  const drain = SystemProgram.transfer({ fromPubkey: relayer.publicKey, toPubkey: user.publicKey, lamports: 1e9 });
  assert.match(checkRelayable(signed([drain, ...commit]), { relayer: relayer.publicKey }).reason!, /top-up too large/);
  const other = SystemProgram.transfer({ fromPubkey: relayer.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1000 });
  assert.match(checkRelayable(signed([other, ...commit]), { relayer: relayer.publicKey }).reason!, /relayer -> user/);

  const foreign = new TransactionInstruction({ programId: Keypair.generate().publicKey, keys: [], data: Buffer.alloc(0) });
  assert.match(checkRelayable(signed([foreign, ...commit]), { relayer: relayer.publicKey }).reason!, /not allowed/);

  const init = await kit.initializeIxs({ authority: user.publicKey, name: "x", commitDurationSecs: 60, marketDurationSecs: 3600, minTotalUsdc: 2 });
  assert.match(checkRelayable(signed(init.ixs), { relayer: relayer.publicKey }).reason!, /initialize_bet_vault not relayable/);

  const asRelayer = await kit.commitIxs({ signer: relayer.publicKey, betVault: vault, side: "yes", amountUsdc: 1 });
  const t = new Transaction().add(...asRelayer);
  t.feePayer = relayer.publicKey;
  t.recentBlockhash = "11111111111111111111111111111111";
  assert.equal(checkRelayable(t, { relayer: relayer.publicKey }).ok, false);

  const greedy = signed([cu(1_400_000), (await import("@solana/web3.js")).ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 10_000_000 }), ...commit]);
  assert.match(checkRelayable(greedy, { relayer: relayer.publicKey }).reason!, /priority fee/);

  const ownedByRelayer = signed([ata(relayer.publicKey, relayer.publicKey, mint), ...commit]);
  assert.match(checkRelayable(ownedByRelayer, { relayer: relayer.publicKey }).reason!, /own token/);
});

test("top-ups are only allowed alongside bet_commit", async () => {
  const claim = await kit.claimBetIxs({ signer: user.publicKey, betVault: vault, payer: relayer.publicKey });
  assert.equal(checkRelayable(signed(claim), { relayer: relayer.publicKey }).ok, true);
  assert.match(checkRelayable(signed([topUpIx(relayer.publicKey, user.publicKey, 1000), ...claim]), { relayer: relayer.publicKey }).reason!, /only allowed with bet_commit/);
});

test("rate limiter", () => {
  const rl = new RateLimiter(2, 1000);
  assert.equal(rl.take("w", 0), true);
  assert.equal(rl.take("w", 1), true);
  assert.equal(rl.take("w", 2), false);
  assert.equal(rl.take("x", 2), true);
  assert.equal(rl.take("w", 1500), true);
});

void PublicKey;
