import { NextResponse } from "next/server";
import { server, clientIp } from "@/lib/server/context";
import { RelayError } from "@/lib/core/relayer";
import { explorerTx } from "@/lib/core/config";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const { relayer } = server();
  if (!relayer) return NextResponse.json({ error: "relayer disabled" }, { status: 503 });
  const { tx } = (await req.json()) as { tx: string };
  try {
    const { signature, check } = await relayer.relay(Buffer.from(tx, "base64"), clientIp(req));
    return NextResponse.json({ signature, explorer: explorerTx(signature), ixs: check.pmAmmIxs });
  } catch (e) {
    const status = e instanceof RelayError ? e.status : 500;
    return NextResponse.json({ error: String((e as Error).message || e) }, { status });
  }
}

export async function GET() {
  const { relayer } = server();
  return NextResponse.json({ enabled: !!relayer, feePayer: relayer?.key.publicKey.toBase58() ?? null, allowed: ["pm-AMM user instructions", "ATA create", "compute budget", "first-position rent top-up"] });
}
