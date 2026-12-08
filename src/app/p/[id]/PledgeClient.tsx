"use client";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { PledgeView } from "@/lib/server/views";
import { useAction } from "@/components/useAction";
import { STATUS_LABEL } from "@/components/PledgeCard";

type Me = { position: { yesUsdc: number; noUsdc: number } | null; market: { yes: number; no: number; usdc: number } | null; usdc: number; sol: number } | null;

function countdown(ts: number) {
  const s = ts - Math.floor(Date.now() / 1000);
  if (s <= 0) return "now";
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m ${s % 60}s`;
}

export function PledgeClient({ initial, cluster }: { initial: PledgeView; cluster: string }) {
  const [p, setP] = useState<PledgeView & { me?: Me }>(initial);
  const { run, busy, msg, wallet } = useAction();
  const [amt, setAmt] = useState(1);
  const [, tick] = useState(0);
  const [faucetMsg, setFaucetMsg] = useState("");
  const justPledged = useSearchParams().get("pledged") === "1";

  const refresh = useCallback(async () => {
    const r = await fetch(`/api/pledges/${initial.id}${wallet ? `?wallet=${wallet}` : ""}`).then((r) => r.json());
    if (!r.error) setP(r);
  }, [initial.id, wallet]);
  useEffect(() => {
    refresh();
    const t = setInterval(() => { refresh(); tick((x) => x + 1); }, 5000);
    return () => clearInterval(t);
  }, [refresh]);

  const act = async (body: Record<string, unknown>) => { await run({ pledgeId: p.id, ...body }); refresh(); };
  const v = p.view;
  const yes = v ? v.yesPrice : 0.5;
  const me = p.me;
  const url = typeof window !== "undefined" ? `${window.location.origin}/p/${p.id}` : "";
  const shareText = `We pledged: ${p.title}. ${Math.round(yes * 100)}% say we ship. Think we'll slip? Take the other side 👇`;
  const faucet = async () => {
    if (!wallet) return;
    const r = await fetch("/api/faucet", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet }) }).then((r) => r.json());
    setFaucetMsg(r.error || `+${r.amount ?? ""} test USDC (devnet faucet)`);
    refresh();
  };

  return (
    <>
      {justPledged && (
        <div className="card" style={{ borderColor: "var(--acc)" }}>
          <b>You are on the hook.</b> Share it so doubters can take the other side:
          <div className="row" style={{ marginTop: 8 }}>
            <a className="btn" target="_blank" rel="noreferrer" href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(url)}`}>Post on X</a>
            <button className="btn ghost" onClick={() => navigator.clipboard.writeText(url)}>Copy link</button>
          </div>
        </div>
      )}
      <div className="card">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <a href={`https://github.com/${p.spec.repo}`} target="_blank" rel="noreferrer"><b>{p.spec.repo}</b></a>
          <span className="row" style={{ gap: 6 }}>{p.demo && <span className="pill demo">devnet demo</span>}<span className="pill">{v ? STATUS_LABEL[v.status] : "?"}</span></span>
        </div>
        <h2 style={{ margin: "8px 0" }}>{p.title}</h2>
        <div className="small mut">{p.templateTitle} · deadline {new Date(p.spec.deadlineTs * 1000).toUTCString()} · pledged by {p.demo ? `${p.githubLogin} (devnet demo login, operator-listed repo)` : `@${p.githubLogin}`}</div>
        <div className="row" style={{ justifyContent: "space-between", marginTop: 14 }}>
          <div><div className="big" style={{ color: "var(--yes)" }}>{Math.round(yes * 100)}%</div><div className="mut small">SHIP{v?.launched ? (v.status === "trading" ? " · live market price" : " · last market price") : " · implied by stakes"}</div></div>
          <div style={{ textAlign: "right" }}><div className="big" style={{ color: "var(--no)" }}>{100 - Math.round(yes * 100)}%</div><div className="mut small">SLIP</div></div>
        </div>
        <div className="bar"><div style={{ width: `${yes * 100}%` }} /></div>
        {v && (
          <div className="small mut" style={{ marginTop: 8 }}>
            Stakes: YES {v.yesUsdc} · NO {v.noUsdc} USDC ({v.commitCount}){p.houseSeeded ? " · includes a disclosed $1 house NO seed (nobody doubted)" : ""}
            {v.status === "open" && <> · doubt window closes in {countdown(v.commitEndTs)}</>}
            {v.status === "trading" && <> · trading ends in {countdown(v.marketEndTs)}</>}
          </div>
        )}
      </div>

      {v?.status === "open" && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Doubt window</h3>
          <p className="mut small">Stake 1–5 USDC. Stakes are locked until resolution; winners split the pot (plus half of all trading fees).</p>
          <div className="row">
            <input type="number" min={1} max={5} value={amt} onChange={(e) => setAmt(Number(e.target.value))} style={{ width: 90 }} />
            <button className="btn no" disabled={busy || !wallet} onClick={() => act({ action: "commit", side: "no", amountUsdc: amt })}>Doubt it (NO)</button>
            <button className="btn yes" disabled={busy || !wallet} onClick={() => act({ action: "commit", side: "yes", amountUsdc: amt })}>Back them (YES)</button>
          </div>
        </div>
      )}

      {v?.status === "trading" && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Trade this pot</h3>
          <p className="mut small">The pot is the liquidity: a pm-AMM curve whose depth decays toward the deadline. Buy or sell any time until then. 2% fee (1% PREDICT DAO, 1% to the winners).</p>
          <div className="row">
            <input type="number" min={0.1} max={5} step={0.5} value={amt} onChange={(e) => setAmt(Number(e.target.value))} style={{ width: 90 }} />
            <button className="btn yes" disabled={busy || !wallet} onClick={() => act({ action: "swap", direction: "usdcToYes", amountIn: Math.floor(amt * 1e6) })}>Buy SHIP</button>
            <button className="btn no" disabled={busy || !wallet} onClick={() => act({ action: "swap", direction: "usdcToNo", amountIn: Math.floor(amt * 1e6) })}>Buy SLIP</button>
          </div>
          {me?.market && (me.market.yes > 0 || me.market.no > 0) && (
            <div className="row" style={{ marginTop: 10 }}>
              <span className="small mut">You hold {(me.market.yes / 1e6).toFixed(3)} SHIP / {(me.market.no / 1e6).toFixed(3)} SLIP</span>
              {me.market.yes > 0 && <button className="btn ghost" disabled={busy} onClick={() => act({ action: "swap", direction: "yesToUsdc", amountIn: me.market!.yes })}>Sell SHIP</button>}
              {me.market.no > 0 && <button className="btn ghost" disabled={busy} onClick={() => act({ action: "swap", direction: "noToUsdc", amountIn: me.market!.no })}>Sell SLIP</button>}
            </div>
          )}
        </div>
      )}

      {v && wallet && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>You</h3>
          <div className="small mut">USDC {me?.usdc?.toFixed(2) ?? "…"} · stake YES {me?.position?.yesUsdc ?? 0} / NO {me?.position?.noUsdc ?? 0}</div>
          <div className="row" style={{ marginTop: 8 }}>
            {(v.status === "settled" || v.status === "voided") && me?.position && <button className="btn" disabled={busy} onClick={() => act({ action: "claimBet" })}>{v.status === "voided" ? "Claim refund" : "Claim stake payout"}</button>}
            {v.status === "refundable" && me?.position && <button className="btn" disabled={busy} onClick={() => act({ action: "refundBet" })}>Refund stake</button>}
            {v.status === "settled" && me?.market && (me.market.yes > 0 || me.market.no > 0) && <button className="btn" disabled={busy} onClick={() => act({ action: "claimWinnings" })}>Redeem SHIP/SLIP tokens</button>}
            {cluster !== "mainnet-beta" && <button className="btn ghost" onClick={faucet}>Get test USDC</button>}
          </div>
          {faucetMsg && <p className="small mut">{faucetMsg}</p>}
          {msg && <p className={msg.ok ? "ok" : "err"}>{msg.text} {msg.link && <a href={msg.link} target="_blank" rel="noreferrer">explorer</a>}</p>}
        </div>
      )}
      {!wallet && <p className="mut">Connect a wallet to stake or trade. Gas is sponsored.</p>}

      {p.resolution && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>{p.resolution.side === "yes" ? "SHIPPED" : "SLIPPED"}</h3>
          <p>{p.resolution.reason}</p>
          <div className="small">evidence sha256 <code>{p.resolution.evidenceHash}</code> · <a href={`/api/evidence/${p.vault}`}>evidence JSON</a> · <a href={p.links.resolve} target="_blank" rel="noreferrer">resolve tx (memo has the hash)</a></div>
        </div>
      )}
      <div className="small mut">
        bet vault <a href={p.links.vault} target="_blank" rel="noreferrer"><code>{p.vault}</code></a>
        {p.links.market && <> · market <a href={p.links.market} target="_blank" rel="noreferrer"><code>{p.market}</code></a></>}
        {" · "}<a href={`/api/signal/${p.spec.repo}`}>accountability signal</a>
      </div>
    </>
  );
}
