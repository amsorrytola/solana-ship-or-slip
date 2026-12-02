import { NextResponse } from "next/server";
import { store } from "@/lib/core/store";
import { canonicalJson, evidenceHash } from "@/lib/core/milestones";

export const dynamic = "force-dynamic";

/** The exact evidence JSON a resolution used; sha256(canonicalJson(evidence)) is in the resolve tx memo. */
export async function GET(_req: Request, { params }: { params: Promise<{ vault: string }> }) {
  const { vault } = await params;
  const e = store.evidence(vault);
  if (!e) return NextResponse.json({ error: "no evidence for this vault yet" }, { status: 404 });
  return NextResponse.json({ sha256: e.sha256, recomputedSha256: evidenceHash(e.evidence), canonical: canonicalJson(e.evidence), evidence: e.evidence });
}
