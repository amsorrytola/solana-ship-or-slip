/**
 * End to end through the product layer: createPledge (keeper creates the vault) -> team stakes
 * YES -> nobody doubts, so the keeper's house wallet seeds $1 NO (disclosed) -> keeper launches ->
 * 3 outside traders swap -> indexer counts users with team/house excluded -> keeper resolves a
 * `program_users` milestone from on-chain evidence (hash in memo) -> keeper settles.
 * Run:  bash scripts/local-validator.sh --bg && pnpm test:integration   (~9 min)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { ShipOrSlipKit } from "../../src/lib/core/kit";
import { airdrop, ensureDaoAta, ensureMockUsdc, mintTo } from "../../src/lib/core/localnet";
import { createPledge, keeperTick, type ServiceCtx } from "../../src/lib/core/service";
import { indexPledges } from "../../src/lib/core/indexer";
import { store } from "../../src/lib/core/store";
import { evidenceHash } from "../../src/lib/core/milestones";
import { PM_AMM_PROGRAM_ID } from "../../src/lib/core/config";

const RPC = process.env.LOCALNET_RPC_URL || "http://127.0.0.1:8999";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);
const waitUntil = async (ts: number, label: string) => {
  const ms = Math.max(0, (ts - now() + 3) * 1000);
  console.log(`  ... waiting ${Math.round(ms / 1000)}s for ${label}`);
  await sleep(ms);
};

test("pledge -> house seed -> keeper launch -> trades -> indexer -> keeper resolve + settle", { timeout: 20 * 60_000 }, async () => {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "sos-keeper-"));
  const conn = new Connection(RPC, "confirmed");
  await conn.getVersion();
  const [keeper, house, faucet, mintKp, team, carol, dave, erin] = Array.from({ length: 8 }, () => Keypair.generate());
  for (const k of [keeper, house, faucet, team, carol, dave, erin]) await airdrop(conn, k.publicKey, 3);
  const mint = await ensureMockUsdc(conn, faucet, mintKp, faucet.publicKey);
  await ensureDaoAta(conn, faucet, mint);
  for (const u of [house, team, carol, dave, erin]) await mintTo(conn, faucet, mint, faucet, u.publicKey, 50);
  const kit = new ShipOrSlipKit(conn, mint);
  const ctx: ServiceCtx = {
    kit, cluster: "localnet", keeper, house, houseSeedLeadSecs: 120, minMarketSecs: 400, voidGraceSecs: 300,
    fetchDeps: { connectionFor: () => conn, maxSignatures: 400 },
    log: (m) => console.log(`  keeper: ${m}`),
  };

  const pledge = await createPledge(ctx, {
    spec: { repo: "acme/rocket", template: "program_users", params: { programId: PM_AMM_PROGRAM_ID.toBase58(), cluster: "localnet", minWallets: 3, teamWallets: [team.publicKey.toBase58()] }, deadlineTs: now() + 60 + 420 },
    githubLogin: "acme-admin",
    teamWallet: team.publicKey.toBase58(),
    commitSecs: 60,
  });
  assert.match(pledge.title, /3\+ distinct outside wallets/);
  const vault = new PublicKey(pledge.vault);
  await kit.send(await kit.commitIxs({ signer: team.publicKey, betVault: vault, side: "yes", amountUsdc: 2 }), [team]);

  // nobody doubted -> house seeds $1 NO inside the lead window, exactly once
  let acts = await keeperTick(ctx);
  assert.deepEqual(acts.map((a) => a.action), ["house_seed_no"]);
  assert.deepEqual(await kit.position(vault, house.publicKey), { yesUsdc: 0, noUsdc: 1 });
  assert.deepEqual((await keeperTick(ctx)).map((a) => a.action), []);

  await waitUntil(pledge.commitEndTs, "doubt window");
  acts = await keeperTick(ctx);
  assert.equal(acts[0]?.action, "launch", JSON.stringify(acts));
  const p1 = store.get(pledge.id)!;
  assert.ok(p1.market);
  const market = new PublicKey(p1.market!);
  for (const [u, dir] of [[carol, "usdcToYes"], [dave, "usdcToNo"], [erin, "usdcToYes"]] as const) {
    await kit.send(await kit.swapIxs({ signer: u.publicKey, market, direction: dir, amountIn: 1_000_000, minOutput: 0 }), [u]);
  }

  const t = await indexPledges(conn, "localnet", store.pledges(), [keeper.publicKey.toBase58(), house.publicKey.toBase58()]);
  assert.equal(t.totals.traders, 3);
  assert.equal(t.totals.swaps, 3);
  assert.ok(Math.abs(t.totals.swapUsdc - 3) < 0.01, `swap volume ${t.totals.swapUsdc}`);
  assert.ok(t.totals.daoFeesUsdc > 0.02 && t.totals.daoFeesUsdc < 0.04, `DAO fees ${t.totals.daoFeesUsdc}`);
  assert.equal(t.totals.stakers, 0, "team and house stakes are excluded");
  assert.equal(t.totalsIncludingExcluded.wallets, 5);
  assert.equal(t.totalsIncludingExcluded.stakeUsdc, 3);

  await waitUntil(store.get(pledge.id)!.spec.deadlineTs, "deadline");
  acts = await keeperTick(ctx);
  assert.equal(acts[0]?.action, "resolve_yes", JSON.stringify(acts));
  const p2 = store.get(pledge.id)!;
  const saved = store.evidence(pledge.vault)!;
  assert.equal(saved.sha256, p2.resolution!.evidenceHash);
  assert.equal(evidenceHash(saved.evidence), saved.sha256, "published evidence re-hashes to the on-chain memo");
  assert.ok(!(saved.evidence.data.externalFeePayers as string[]).includes(team.publicKey.toBase58()), "team wallet excluded from the milestone count");
  const rtx = await conn.getTransaction(p2.resolution!.resolveSig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
  assert.ok(rtx?.meta?.logMessages?.some((l) => l.includes(saved.sha256)));

  acts = await keeperTick(ctx);
  assert.equal(acts[0]?.action, "settle");
  const v = (await kit.vaultView(vault))!;
  assert.equal(v.status, "settled");
  assert.equal(v.winningSide, "yes");
  const before = await kit.usdcBalance(team.publicKey);
  await kit.send(await kit.claimBetIxs({ signer: team.publicKey, betVault: vault }), [team]);
  assert.ok((await kit.usdcBalance(team.publicKey)) - before > 2, "team shipped and won the house's dollar plus fees");
});
