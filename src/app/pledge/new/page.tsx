"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getProviders, signIn, signOut, useSession } from "next-auth/react";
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
  const [hours, setHours] = useState(72);
  const [doubtMins, setDoubtMins] = useState(360);
  const [stake, setStake] = useState(2);
  const [providers, setProviders] = useState<string[]>([]);
  useEffect(() => { getProviders().then((p) => setProviders(Object.keys(p || {}))); }, []);
  const [err, setErr] = useState("");
  const [faucetMsg, setFaucetMsg] = useState("");
  const testNet = providers.includes("demo") || providers.includes("dev");
  async function faucet() {
    if (!wallet) return setErr("Connect a wallet first (top right).");
    const r = await fetch("/api/faucet", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet }) }).then((r) => r.json());
    setFaucetMsg(r.error || `+${r.amount ?? ""} test USDC (devnet faucet)`);
  }
  const [creating, setCreating] = useState(false);
  const login = (session as { login?: string } | null)?.login;
  const isDemo = !!(session as { demo?: boolean } | null)?.demo;


  async function submit() {
    setErr("");
    if (!wallet) return setErr("Connect the team wallet first (top right).");
    setCreating(true);
    try {
      const params = template === "release_ci" ? { tagPrefix: tagPrefix || undefined } : template === "program_deployed" ? { programId, cluster } : { programId, cluster, minWallets, teamWallets: [wallet] };
      const r = await fetch("/api/pledges", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ repo: repo.trim(), template, params, deadlineTs: Math.floor(Date.now() / 1000) + Math.round(hours * 3600), commitSecs: Math.round(doubtMins * 60), teamWallet: wallet }),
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
        <div className="row">
          {providers.includes("github") && <button className="btn" onClick={() => signIn("github")}>Sign in with GitHub</button>}
          {providers.includes("dev") && <button className="btn ghost" onClick={() => signIn()}>Dev login (localnet)</button>}
          {providers.includes("demo") && <button className="btn ghost" onClick={() => signIn("demo", { callbackUrl: "/pledge/new" })}>Continue as devnet demo user</button>}
        </div>
        {providers.includes("demo") && <p className="small mut">The demo user is devnet-only and can pledge only on repos the operator has listed (DEMO_REPOS). It skips the GitHub admin check, so its pledges are labelled &quot;devnet demo&quot;.</p>}
      </div>
    );

  return (
    <div className="card">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 style={{ margin: 0 }}>Pledge a milestone</h2>
        <span className="small mut">signed in as {login}{isDemo ? " (devnet demo)" : ""} · <a href="#" onClick={() => signOut()}>sign out</a></span>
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
        <div><label>Deadline (hours from now)</label><input name="hours" type="number" min={0.2} step={1} value={hours} onChange={(e) => setHours(Number(e.target.value))} /></div>
        <div><label>Doubt window (minutes)</label><input name="doubtMins" type="number" min={1} step={1} value={doubtMins} onChange={(e) => setDoubtMins(Number(e.target.value))} /></div>
        <div><label>Your YES stake (USDC, 1–5)</label><input type="number" min={1} max={5} value={stake} onChange={(e) => setStake(Number(e.target.value))} /></div>
      </div>
      <p className="small mut">Gas and account rent are sponsored. Your stake is locked until resolution; if nobody resolves, anyone can void 24 h after the deadline and you are refunded.</p>
      {testNet && <p className="small"><button className="btn ghost" onClick={faucet}>Get test USDC</button> <span className="mut">{faucetMsg}</span></p>}
      <button className="btn" disabled={creating || busy || !repo} onClick={submit}>{creating || busy ? "Working…" : `Pledge + stake ${stake} USDC on YES`}</button>
      {err && <p className="err">{err}</p>}
      {msg && <p className={msg.ok ? "ok" : "err"}>{msg.text}</p>}
    </div>
  );
}
