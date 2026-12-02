/** Server-side singletons (route handlers only — never imported by client components). */
import "server-only";
import { Connection, Keypair } from "@solana/web3.js";
import { cluster, loadKeypair, rpcUrl, usdcMint } from "../core/config";
import { ShipOrSlipKit } from "../core/kit";
import { Relayer } from "../core/relayer";
import type { ServiceCtx } from "../core/service";

const g = globalThis as unknown as { __sos?: { kit: ShipOrSlipKit; relayer: Relayer | null; ctx: ServiceCtx } };

function tryKey(name: string): Keypair | undefined {
  try {
    return loadKeypair(name);
  } catch {
    return undefined;
  }
}

export function server() {
  if (!g.__sos) {
    const c = cluster();
    const conn = new Connection(rpcUrl(c), "confirmed");
    const kit = new ShipOrSlipKit(conn, usdcMint(c));
    const relayerKey = process.env.RELAYER_DISABLED === "1" ? undefined : tryKey("relayer");
    const keeper = tryKey("keeper");
    if (!keeper) throw new Error("keys/keeper.json missing: run pnpm setup:local (localnet) or add a funded keeper key");
    g.__sos = {
      kit,
      relayer: relayerKey ? new Relayer(conn, relayerKey) : null,
      ctx: { kit, cluster: c, keeper, house: tryKey("house"), houseSeedLeadSecs: Number(process.env.HOUSE_SEED_LEAD_SECS ?? 600), minMarketSecs: Number(process.env.MIN_MARKET_SECS || 3600) },
    };
  }
  return g.__sos;
}

export function clientIp(req: Request): string {
  return (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
}
