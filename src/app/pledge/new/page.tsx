"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { signIn, signOut, useSession } from "next-auth/react";
import { useAction } from "@/components/useAction";

const TEMPLATES = [
  { id: "release_ci", label: "Tagged release with every CI check green" },
  { id: "program_deployed", label: "Program deployed on-chain (and named in README)" },
  { id: "program_users", label: "N+ distinct outside wallets use our program" },
];

export default function NewPledge() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const { run, busy, msg, wallet } = useAction();
  const [repo, setRepo] = useState("");
  const [template, setTemplate] = useState("release_ci");
  const [programId, setProgramId] = useState("");
  const [cluster, setCluster] = useState("mainnet-beta");
  const [minWallets, setMinWallets] = useState(10);
  const [tagPrefix, setTagPrefix] = useState("");
  const [days, setDays] = useState(3);
  const [doubtHours, setDoubtHours] = useState(6);
  const [stake, setStake] = useState(2);
  const [err, setErr] = useState("");
  const [creating, setCreating] = useState(false);
  const login = (session as { login?: string } | null)?.login;

  async function submit() {
    setErr("");
    if (!wallet) return setErr("Connect the team wallet first (top right).");
    setCreating(true);
    try {
      const params = template === "release_ci" ? { tagPrefix: tagPrefix || undefined } : template === "program_deployed" ? { programId, cluster } : { programId, cluster, minWallets, teamWallets: [wallet] };
      const r = await fetch("/api/pledges", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ repo: repo.trim(), template, params, deadlineTs: Math.floor(Date.now() / 1000) + days * 86_400, commitSecs: Math.round(doubtHours * 3600), teamWallet: wallet }),
      }).then((r) => r.json());
      if (r.error) throw new Error(r.error);
      // Stake YES right away, then land on the share page.
      const sig = await run({ action: "commit", pledgeId: r.id, side: "yes", amountUsdc: stake });
      router.push(`/p/${r.id}${sig ? "?pledged=1" : ""}`);
    } catch (e) {
      setErr(String((e as Error).message || e));
    } finally {
      setCreating(false);
    }
  }

  if (status === "loading") return <p className="mut">Loading…</p>;
  if (!login)
    return (
      <div className="card">
        <h2>Pledge a milestone</h2>
        <p>Sign in with GitHub. You must be an admin of the (public) repo you pledge on. Opt-in only: nobody can open a market on your repo but you.</p>
        <button className="btn" onClick={() => signIn()}>Sign in with GitHub</button>
      </div>
    );

  return (
    <div className="card">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 style={{ margin: 0 }}>Pledge a milestone</h2>
        <span className="small mut">signed in as {login} · <a href="#" onClick={() => signOut()}>sign out</a></span>
      </div>
      <label>Repo (owner/name, public, you are admin)</label>
      <input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="acme/rocket" />
      <label>Milestone</label>
      <select value={template} onChange={(e) => setTemplate(e.target.value)}>{TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select>
      {template === "release_ci" && (<><label>Tag prefix (optional)</label><input value={tagPrefix} onChange={(e) => setTagPrefix(e.target.value)} placeholder="v1." /></>)}
      {template !== "release_ci" && (
        <>
          <label>Program ID</label>
          <input value={programId} onChange={(e) => setProgramId(e.target.value)} placeholder="Base58 program address" />
          <label>Cluster</label>
          <select value={cluster} onChange={(e) => setCluster(e.target.value)}><option>mainnet-beta</option><option>devnet</option><option>localnet</option></select>
        </>
      )}
      {template === "program_users" && (<><label>Distinct outside wallets needed (your connected wallet is excluded)</label><input type="number" min={3} value={minWallets} onChange={(e) => setMinWallets(Number(e.target.value))} /></>)}
      <div className="grid">
        <div><label>Deadline (days from now)</label><input type="number" min={0.1} step={0.5} value={days} onChange={(e) => setDays(Number(e.target.value))} /></div>
        <div><label>Doubt window (hours)</label><input type="number" min={0.05} step={1} value={doubtHours} onChange={(e) => setDoubtHours(Number(e.target.value))} /></div>
        <div><label>Your YES stake (USDC, 1–5)</label><input type="number" min={1} max={5} value={stake} onChange={(e) => setStake(Number(e.target.value))} /></div>
      </div>
      <p className="small mut">Gas and account rent are sponsored. Your stake is locked until resolution; if nobody resolves, anyone can void 24 h after the deadline and you are refunded.</p>
      <button className="btn" disabled={creating || busy || !repo} onClick={submit}>{creating || busy ? "Working…" : `Pledge + stake ${stake} USDC on YES`}</button>
      {err && <p className="err">{err}</p>}
      {msg && <p className={msg.ok ? "ok" : "err"}>{msg.text}</p>}
    </div>
  );
}
