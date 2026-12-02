import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { store } from "@/lib/core/store";
import { pledgeView } from "@/lib/server/views";
import { server } from "@/lib/server/context";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = store.get(id);
  if (!p) return NextResponse.json({ error: "not found" }, { status: 404 });
  const view = await pledgeView(p);
  const wallet = new URL(req.url).searchParams.get("wallet");
  let me = null;
  if (wallet) {
    const { kit } = server();
    const owner = new PublicKey(wallet);
    me = {
      position: await kit.position(new PublicKey(p.vault), owner),
      market: p.market ? await kit.marketBalances(new PublicKey(p.market), owner) : null,
      usdc: await kit.usdcBalance(owner),
      sol: (await kit.connection.getBalance(owner)) / 1e9,
    };
  }
  return NextResponse.json({ ...view, me });
}
