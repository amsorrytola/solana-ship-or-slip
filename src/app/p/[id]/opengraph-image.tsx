import { ImageResponse } from "next/og";
import { store } from "@/lib/core/store";
import { server } from "@/lib/server/context";
import { PublicKey } from "@solana/web3.js";

export const runtime = "nodejs";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function OG({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = store.get(id);
  const v = p ? await server().kit.vaultView(new PublicKey(p.vault)).catch(() => null) : null;
  const yes = Math.round((v?.yesPrice ?? 0.5) * 100);
  const deadline = p ? new Date(p.spec.deadlineTs * 1000).toUTCString().slice(0, 16) : "";
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#0b0f14", color: "#e5e7eb", padding: 60, fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", fontSize: 30, color: "#facc15", fontWeight: 800 }}>SHIP-OR-SLIP</div>
        <div style={{ display: "flex", fontSize: 44, marginTop: 20 }}>{p?.spec.repo ?? "unknown pledge"}</div>
        <div style={{ display: "flex", fontSize: 34, marginTop: 14, color: "#9ca3af" }}>{p?.title ?? ""}</div>
        <div style={{ display: "flex", marginTop: "auto", justifyContent: "space-between", alignItems: "flex-end" }}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", fontSize: 110, fontWeight: 800, color: "#22c55e" }}>{yes}% SHIP</div>
            <div style={{ display: "flex", fontSize: 28, color: "#9ca3af" }}>by {deadline} · pot {((v?.yesUsdc ?? 0) + (v?.noUsdc ?? 0)).toFixed(0)} USDC · {v?.launched ? "live pm-AMM market" : "doubt window open"}</div>
          </div>
          <div style={{ display: "flex", fontSize: 64, fontWeight: 800, color: "#f43f5e" }}>{100 - yes}% SLIP</div>
        </div>
        <div style={{ display: "flex", height: 18, marginTop: 24, background: "#f43f5e", borderRadius: 9 }}>
          <div style={{ display: "flex", width: `${yes}%`, background: "#22c55e", borderRadius: 9 }} />
        </div>
      </div>
    ),
    size,
  );
}
