/**
 * Traction indexer: writes data/traction.json for the public /traction page.
 *   pnpm indexer           # loop every INDEXER_INTERVAL_SECS (default 120)
 *   pnpm indexer --once
 */
import { Connection } from "@solana/web3.js";
import { cluster, excludedWallets, loadEnvLocal, rpcUrl } from "../src/lib/core/config";
import { indexPledges } from "../src/lib/core/indexer";
import { store } from "../src/lib/core/store";

loadEnvLocal();

(async () => {
  const c = cluster();
  const conn = new Connection(rpcUrl(c), "confirmed");
  const once = process.argv.includes("--once");
  for (;;) {
    const pledges = store.pledges().filter((p) => p.cluster === c);
    const t = await indexPledges(conn, c, pledges, excludedWallets());
    store.saveTraction(t);
    console.log(new Date().toISOString(), JSON.stringify(t.totals));
    if (once) break;
    await new Promise((r) => setTimeout(r, Number(process.env.INDEXER_INTERVAL_SECS || 120) * 1000));
  }
})().catch((e) => { console.error(e); process.exit(1); });
