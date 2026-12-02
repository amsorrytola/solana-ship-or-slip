import { store } from "@/lib/core/store";
import { explorerTx } from "@/lib/core/config";

export const dynamic = "force-dynamic";

export default function Resolutions() {
  const done = store.pledges().filter((p) => p.resolution).sort((a, b) => b.resolution!.resolvedAt.localeCompare(a.resolution!.resolvedAt));
  return (
    <>
      <h2>Resolution log</h2>
      <p className="mut small">
        Every outcome is decided from a public snapshot (GitHub API / Solana RPC). We publish the snapshot JSON and write
        <code>sha256(canonical JSON)</code> into the memo of the <code>resolve_bet_vault</code> transaction, so anyone can re-check
        both the data and the verdict. Unresolved vaults can be voided by anyone 24 h after the deadline.
      </p>
      {done.length === 0 && <p className="mut">Nothing resolved yet.</p>}
      {done.map((p) => (
        <div className="card" key={p.id}>
          <b>{p.resolution!.side === "yes" ? "SHIPPED" : "SLIPPED"}</b> · <a href={`/p/${p.id}`}>{p.title}</a>
          <div className="small">{p.resolution!.reason}</div>
          <div className="small mut">sha256 <code>{p.resolution!.evidenceHash}</code> · <a href={`/api/evidence/${p.vault}`}>evidence</a> · <a href={explorerTx(p.resolution!.resolveSig)} target="_blank" rel="noreferrer">resolve tx</a> · {p.resolution!.resolvedAt}</div>
        </div>
      ))}
    </>
  );
}
