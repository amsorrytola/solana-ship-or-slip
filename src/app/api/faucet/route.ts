/**
 * Devnet-mode faucet. localnet: mints our mock USDC (and the relayer covers gas).
 * devnet: proxies the pm-AMM team's public mUSDC faucet. Never available on mainnet.
 */
import { NextResponse } from "next/server";
import { PublicKey, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { server, clientIp } from "@/lib/server/context";
import { cluster, loadKeypair } from "@/lib/core/config";
import { mintToIxs } from "@/lib/core/localnet";
import { RateLimiter } from "@/lib/core/relayer";

export const dynamic = "force-dynamic";
const limiter = new RateLimiter(3, 86_400_000);

export async function POST(req: Request) {
  const c = cluster();
  if (c === "mainnet-beta") return NextResponse.json({ error: "no faucet on mainnet" }, { status: 404 });
  const { wallet } = (await req.json()) as { wallet: string };
  let owner: PublicKey;
  try {
    owner = new PublicKey(wallet);
  } catch {
    return NextResponse.json({ error: "bad wallet" }, { status: 400 });
  }
  if (!limiter.take(wallet) || !limiter.take(`ip:${clientIp(req)}`)) return NextResponse.json({ error: "faucet limit: 3 per day" }, { status: 429 });
  if (c === "devnet") {
    const r = await fetch("https://pm-amm-devnet.vercel.app/api/faucet", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet, role: "builder" }) });
    return NextResponse.json(await r.json(), { status: r.status });
  }
  const { kit } = server();
  const faucet = loadKeypair("faucet");
  const sig = await sendAndConfirmTransaction(kit.connection, new Transaction().add(...mintToIxs(faucet.publicKey, kit.usdcMint, faucet.publicKey, owner, 20)), [faucet], { commitment: "confirmed" });
  return NextResponse.json({ ok: true, amount: 20, signature: sig });
}
