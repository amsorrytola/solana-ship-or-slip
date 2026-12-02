import Link from "next/link";
import { listPledgeViews } from "@/lib/server/views";
import { PledgeCard } from "@/components/PledgeCard";
import { store } from "@/lib/core/store";

export const dynamic = "force-dynamic";

export default async function Home() {
  const pledges = await listPledgeViews().catch(() => []);
  const t = store.traction<{ totals: Record<string, number> | null }>({ totals: null });
  return (
    <>
      <section className="card">
        <div className="big">Ship it, or slip.</div>
        <p style={{ fontSize: 18 }}>
          Pledge a milestone anyone can verify: a tagged release with green CI, a program deployed on-chain, or real outside users.
          Put $1–5 on yourself. Doubters take the other side. When the doubt window closes the pot becomes a live{" "}
          <b>pm-AMM</b> market anyone can trade. Public data settles it, and the evidence hash is written on-chain.
        </p>
        <div className="row">
          <Link className="btn" href="/pledge/new">Pledge a milestone</Link>
          <Link className="btn ghost" href="/traction">Traction{t.totals ? ` · ${t.totals.stakers + t.totals.traders} users` : ""}</Link>
        </div>
      </section>
      <h3>Live pledges</h3>
      {pledges.length === 0 && <p className="mut">No pledges yet. Be first.</p>}
      <div className="grid">{pledges.map((p) => <PledgeCard key={p.id} p={p} />)}</div>
      <section className="card small mut">
        <b>How it works.</b> Each pledge is a pm-AMM <i>Bet Vault v2</i>: stakes are committed during the doubt window, then
        launched as a market whose starting odds are the stake ratio and whose liquidity is the pot itself (no market makers).
        Bettors are locked in; outsiders can trade in and out until the deadline. The resolver posts the outcome with the
        sha256 of the evidence JSON; if it never does, anyone can void after 24 h and every stake is refunded pro-rata.
      </section>
    </>
  );
}
