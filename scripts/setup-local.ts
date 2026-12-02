/**
 * One-time local/devnet-mode setup: generate dev keys in keys/ (gitignored), airdrop SOL on
 * the local validator, create the mock USDC mint + PREDICT DAO fee ATA, and fund the house.
 *   bash scripts/local-validator.sh --bg && pnpm setup:local
 */
import { Connection, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { cluster, loadEnvLocal, loadOrCreateKeypair, rpcUrl } from "../src/lib/core/config";
import { airdrop, ensureDaoAta, ensureMockUsdc, mintTo } from "../src/lib/core/localnet";

loadEnvLocal();

(async () => {
  const c = cluster();
  if (c !== "localnet") throw new Error("setup-local only runs against CLUSTER=localnet (devnet SOL must come from faucet.solana.com)");
  const conn = new Connection(rpcUrl(c), "confirmed");
  const keys = Object.fromEntries(["keeper", "relayer", "house", "faucet", "mock-usdc-mint"].map((n) => [n, loadOrCreateKeypair(n)]));
  for (const n of ["keeper", "relayer", "house", "faucet"]) {
    if ((await conn.getBalance(keys[n].publicKey)) < 2 * LAMPORTS_PER_SOL) await airdrop(conn, keys[n].publicKey, 20);
  }
  const mint = await ensureMockUsdc(conn, keys.faucet, keys["mock-usdc-mint"], keys.faucet.publicKey);
  await ensureDaoAta(conn, keys.faucet, mint);
  await mintTo(conn, keys.faucet, mint, keys.faucet, keys.house.publicKey, 100);
  console.log(JSON.stringify({
    rpc: rpcUrl(c),
    mockUsdcMint: mint.toBase58(),
    keeper: keys.keeper.publicKey.toBase58(),
    relayer: keys.relayer.publicKey.toBase58(),
    house: keys.house.publicKey.toBase58(),
    faucet: keys.faucet.publicKey.toBase58(),
  }, null, 2));
})().catch((e) => { console.error(e); process.exit(1); });
