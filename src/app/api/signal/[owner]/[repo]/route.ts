import { NextResponse } from "next/server";
import { repoSignal } from "@/lib/server/views";

export const dynamic = "force-dynamic";

/** Public accountability signal for a repo: pledges, ship rate, market odds vs outcome. */
export async function GET(_req: Request, { params }: { params: Promise<{ owner: string; repo: string }> }) {
  const { owner, repo } = await params;
  return NextResponse.json(await repoSignal(`${owner}/${repo}`), { headers: { "access-control-allow-origin": "*", "cache-control": "public, max-age=60" } });
}
