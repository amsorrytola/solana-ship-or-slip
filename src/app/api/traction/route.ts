import { NextResponse } from "next/server";
import { store } from "@/lib/core/store";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(store.traction({ generatedAt: null, totals: null, txs: [], note: "run pnpm indexer" }));
}
