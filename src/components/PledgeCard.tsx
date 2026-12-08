import Link from "next/link";
import type { PledgeView } from "@/lib/server/views";

export const STATUS_LABEL: Record<string, string> = {
  open: "Doubt window open", launchable: "Launching", refundable: "Refunds open", trading: "Trade this pot",
  resolvable: "Resolving", voidable: "Void open", settleable: "Settling", settled: "Settled", voided: "Voided",
};

export function PledgeCard({ p }: { p: PledgeView }) {
  const v = p.view;
  const yes = v ? Math.round(v.yesPrice * 100) : 50;
  return (
    <Link href={`/p/${p.id}`} className="card" style={{ display: "block", color: "inherit", textDecoration: "none" }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <b>{p.spec.repo}</b>
        <span className="row" style={{ gap: 6 }}>{p.demo && <span className="pill demo">devnet demo</span>}<span className="pill">{v ? STATUS_LABEL[v.status] : "?"}</span></span>
      </div>
      <div style={{ margin: "8px 0" }}>{p.title}</div>
      <div className="row small mut" style={{ justifyContent: "space-between" }}>
        <span>SHIP {yes}%</span>
        <span>by {new Date(p.spec.deadlineTs * 1000).toUTCString().slice(0, 22)}</span>
        <span>SLIP {100 - yes}%</span>
      </div>
      <div className="bar"><div style={{ width: `${yes}%` }} /></div>
      <div className="small mut" style={{ marginTop: 6 }}>
        pot {((v?.yesUsdc ?? 0) + (v?.noUsdc ?? 0)).toFixed(2)} USDC · {v?.commitCount ?? 0} stakes{p.houseSeeded ? " · house-seeded" : ""}
        {p.resolution ? ` · ${p.resolution.side === "yes" ? "SHIPPED" : "SLIPPED"}` : ""}
      </div>
    </Link>
  );
}
