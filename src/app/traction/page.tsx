import { store } from "@/lib/core/store";
import type { Traction } from "@/lib/core/indexer";
import { explorerTx, explorerAddress } from "@/lib/core/config";

export const dynamic = "force-dynamic";

export default function TractionPage() {
  const t = store.traction<Traction | null>(null);
  if (!t) return <p className="mut">The indexer has not run yet (<code>pnpm indexer</code>).</p>;
  const rows: [string, string | number][] = [
    ["Stakers (distinct wallets that staked)", t.totals.stakers],
    ["Stake volume (USDC)", t.totals.stakeUsdc],
    ["Outside traders (distinct wallets that swapped)", t.totals.traders],
    ["Swaps / swap volume (USDC)", `${t.totals.swaps} / ${t.totals.swapUsdc}`],
    ["Fees to the PREDICT DAO (USDC)", t.totals.daoFeesUsdc],
    ["Pledges / launched markets", `${t.totals.pledges} / ${t.totals.launched}`],
  ];
  return (
    <>
      <h2>Traction <span className="pill">{t.cluster}</span></h2>
      {t.cluster !== "mainnet-beta" && (
        <div className="card" style={{ borderColor: "#6b5a12" }}>
          <b>{t.cluster} is test money.</b> Every wallet on this page belongs to us: the scripted devnet run and the browser demo&apos;s burner wallets.
          These numbers show the indexer working end to end. They are <b>not</b> traction.
        </div>
      )}
      <p className="mut small">Indexed from chain at {t.generatedAt} by parsing pm-AMM instructions on every Ship-or-Slip vault and market. House, keeper, relayer and team wallets are excluded from user counts and listed below.</p>
      <div className="card"><table><tbody>{rows.map(([k, v]) => <tr key={k}><td>{k}</td><td><b>{v}</b></td></tr>)}</tbody></table>
        <p className="small mut">Including excluded wallets: {t.totalsIncludingExcluded.wallets} wallets, {t.totalsIncludingExcluded.stakeUsdc} USDC staked, {t.totalsIncludingExcluded.swapUsdc} USDC swapped.</p></div>
      <h3>Excluded wallets</h3>
      <div className="card small">{t.excludedWallets.map((w) => <div key={w}><a href={explorerAddress(w)} target="_blank" rel="noreferrer"><code>{w}</code></a></div>)}</div>
      <h3>Every transaction</h3>
      <div className="card"><table>
        <thead><tr><th>time</th><th>pledge</th><th>kind</th><th>wallet</th><th>USDC</th><th>tx</th></tr></thead>
        <tbody>{t.txs.map((x) => (
          <tr key={x.sig + x.kind} style={{ opacity: x.excluded ? 0.45 : 1 }}>
            <td>{x.ts ? new Date(x.ts * 1000).toISOString().slice(5, 16) : ""}</td><td>{x.pledge}</td><td>{x.kind}{x.side ? ` ${x.side}` : ""}</td>
            <td><code>{x.wallet.slice(0, 6)}…</code>{x.excluded ? " (excluded)" : ""}</td><td>{x.usdc ? x.usdc.toFixed(2) : ""}</td>
            <td><a href={explorerTx(x.sig)} target="_blank" rel="noreferrer">{x.sig.slice(0, 8)}…</a></td>
          </tr>))}</tbody>
      </table></div>
    </>
  );
}
