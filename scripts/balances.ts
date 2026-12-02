/** Print SOL (and mock-USDC) balances of the service keys on the configured cluster. */
import { Connection } from "@solana/web3.js";
import { cluster, loadEnvLocal, loadKeypair, rpcUrl, usdcMint } from "../src/lib/core/config";
import { ShipOrSlipKit } from "../src/lib/core/kit";

loadEnvLocal();
(async () => {
  const c = cluster();
  const conn = new Connection(rpcUrl(c), "confirmed");
  let kit: ShipOrSlipKit | null = null;
  try { kit = new ShipOrSlipKit(conn, usdcMint(c)); } catch { /* no mint configured */ }
  for (const n of ["keeper", "relayer", "house", "faucet"]) {
    try {
      const pk = loadKeypair(n).publicKey;
      console.log(n.padEnd(8), pk.toBase58(), ((await conn.getBalance(pk)) / 1e9).toFixed(6), "SOL", kit ? `${await kit.usdcBalance(pk)} USDC` : "");
    } catch { console.log(n, "missing"); }
  }
})().then(() => process.exit(0));
