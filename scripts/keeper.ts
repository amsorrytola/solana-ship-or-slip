/**
 * Keeper loop: house seed (disclosed) -> launch -> resolve from evidence -> settle / void.
 *   pnpm keeper            # loop every KEEPER_INTERVAL_SECS (default 30)
 *   pnpm keeper --once     # single tick
 */
import { Connection } from "@solana/web3.js";
import { cluster, loadEnvLocal, loadKeypair, rpcUrl, usdcMint } from "../src/lib/core/config";
import { ShipOrSlipKit } from "../src/lib/core/kit";
import { keeperTick } from "../src/lib/core/service";

loadEnvLocal();

(async () => {
  const c = cluster();
  const kit = new ShipOrSlipKit(new Connection(rpcUrl(c), "confirmed"), usdcMint(c));
  let house;
  try { house = loadKeypair("house"); } catch { /* no house key: never seed */ }
  const ctx = {
    kit, cluster: c, keeper: loadKeypair("keeper"), house,
    houseSeedLeadSecs: Number(process.env.HOUSE_SEED_LEAD_SECS ?? 600),
    log: (m: string) => console.log(new Date().toISOString(), m),
  };
  const once = process.argv.includes("--once");
  const interval = Number(process.env.KEEPER_INTERVAL_SECS || 30) * 1000;
  console.log(`keeper on ${c} as ${ctx.keeper.publicKey.toBase58()}`);
  for (;;) {
    await keeperTick(ctx);
    if (once) break;
    await new Promise((r) => setTimeout(r, interval));
  }
})().catch((e) => { console.error(e); process.exit(1); });
