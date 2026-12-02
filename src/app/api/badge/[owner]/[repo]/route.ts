import { repoSignal } from "@/lib/server/views";

export const dynamic = "force-dynamic";

/** README badge: "ship-or-slip | 3/4 shipped". */
export async function GET(_req: Request, { params }: { params: Promise<{ owner: string; repo: string }> }) {
  const { owner, repo } = await params;
  const s = await repoSignal(`${owner}/${repo.replace(/\.svg$/, "")}`);
  const right = s.resolved ? `${s.shipped}/${s.resolved} shipped` : s.pledges ? `${s.pledges} live pledge${s.pledges > 1 ? "s" : ""}` : "no pledges";
  const color = !s.resolved ? "#6b7280" : s.shipRate! >= 0.5 ? "#16a34a" : "#dc2626";
  const lw = 92, rw = 8 + right.length * 7;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${lw + rw}" height="20" role="img" aria-label="ship-or-slip: ${right}"><rect width="${lw}" height="20" fill="#111827"/><rect x="${lw}" width="${rw}" height="20" fill="${color}"/><g fill="#fff" font-family="Verdana,DejaVu Sans,sans-serif" font-size="11"><text x="6" y="14">ship-or-slip</text><text x="${lw + 4}" y="14">${right}</text></g></svg>`;
  return new Response(svg, { headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=300" } });
}
