/**
 * Test-USDC faucet. If our faucet key is the collateral mint authority (localnet, or our devnet
 * mock USDC) it mints 20; on devnet with the pm-AMM mUSDC it proxies their public faucet.
 * Never available on mainnet. Gas is covered by the relayer.
 */
import { NextResponse } from "next/server";
import { PublicKey, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { server, clientIp } from "@/lib/server/context";
import { cluster, loadKeypair } from "@/lib/core/config";
import { mintToIxs } from "@/lib/core/localnet";
import { getMint } from "@solana/spl-token";
import { RateLimiter } from "@/lib/core/relayer";

export const dynamic = "force-dynamic";
const limiter = new RateLimiter(Number(process.env.FAUCET_PER_DAY || 3), 86_400_000);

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
  if (!limiter.take(wallet) || !limiter.take(`ip:${clientIp(req)}`)) return NextResponse.json({ error: "faucet limit reached for today" }, { status: 429 });
  const { kit } = server();
  let faucet;
  try {
    faucet = loadKeypair("faucet");
    const mi = await getMint(kit.connection, kit.usdcMint);
    if (!mi.mintAuthority?.equals(faucet.publicKey)) faucet = undefined;
  } catch {
    faucet = undefined;
  }
  if (!faucet && c === "devnet") {
    const r = await fetch("https://pm-amm-devnet.vercel.app/api/faucet", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet, role: "builder" }) });
    return NextResponse.json(await r.json(), { status: r.status });
  }
  if (!faucet) return NextResponse.json({ error: "faucet key is not the mint authority" }, { status: 503 });
  const sig = await sendAndConfirmTransaction(kit.connection, new Transaction().add(...mintToIxs(faucet.publicKey, kit.usdcMint, faucet.publicKey, owner, 20)), [faucet], { commitment: "confirmed" });
  return NextResponse.json({ ok: true, amount: 20, signature: sig });
}
