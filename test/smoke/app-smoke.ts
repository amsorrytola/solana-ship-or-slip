/**
 * HTTP smoke test of the running app (localnet, DEV_LOGIN=1):
 * dev sign-in -> create pledge -> team stakes YES via /api/tx + /api/relay (0 SOL wallet)
 * -> doubter faucet + stake NO -> pages, OG card, signal, badge respond.
 *   DEV_LOGIN=1 MIN_MARKET_SECS=400 pnpm start  &&  npx tsx test/smoke/app-smoke.ts
 */
import assert from "node:assert/strict";
import { Keypair, Transaction } from "@solana/web3.js";

const BASE = process.env.APP_URL || "http://localhost:3000";
let cookies: Record<string, string> = {};
const cookieHeader = () => Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ");
async function req(path: string, init: RequestInit = {}) {
  const r = await fetch(BASE + path, { ...init, redirect: "manual", headers: { ...(init.headers || {}), cookie: cookieHeader() } });
  for (const c of r.headers.getSetCookie()) { const [kv] = c.split(";"); const i = kv.indexOf("="); cookies[kv.slice(0, i)] = kv.slice(i + 1); }
  return r;
}
const json = async (path: string, body?: unknown) => {
  const r = await req(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  return { status: r.status, body: await r.json() };
};

async function signAndRelay(kp: Keypair, build: Record<string, unknown>) {
  const b = await json("/api/tx", { ...build, wallet: kp.publicKey.toBase58() });
  assert.ok(!b.body.error, `build: ${b.body.error}`);
  assert.equal(b.body.relayed, true);
  const tx = Transaction.from(Buffer.from(b.body.tx, "base64"));
  tx.partialSign(kp);
  const r = await json("/api/relay", { tx: tx.serialize({ requireAllSignatures: false }).toString("base64") });
  assert.ok(r.body.signature, `relay: ${r.body.error}`);
  return r.body.signature as string;
}

(async () => {
  // dev sign-in (credentials provider "dev", localnet only)
  const csrf = (await json("/api/auth/csrf")).body.csrfToken;
  const login = await req("/api/auth/callback/dev", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ csrfToken: csrf, login: "acme-admin", json: "true" }).toString() });
  assert.ok([200, 302].includes(login.status), `login ${login.status}`);
  const session = (await json("/api/auth/session")).body;
  assert.equal(session.login, "acme-admin");

  const team = Keypair.generate(), doubter = Keypair.generate();
  const t0 = Date.now();
  assert.equal((await json("/api/faucet", { wallet: team.publicKey.toBase58() })).body.ok, true);
  const created = await json("/api/pledges", { repo: "acme/rocket", template: "release_ci", params: {}, deadlineTs: Math.floor(Date.now() / 1000) + 3 * 3600, commitSecs: 3600, teamWallet: team.publicKey.toBase58() });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const id = created.body.id;
  await signAndRelay(team, { action: "commit", pledgeId: id, side: "yes", amountUsdc: 2 });
  console.log(`pledge ${id}: created + YES staked in ${((Date.now() - t0) / 1000).toFixed(1)}s (wallet had 0 SOL)`);

  const teamNo = await json("/api/tx", { action: "commit", pledgeId: id, side: "no", amountUsdc: 1, wallet: team.publicKey.toBase58() });
  assert.match(teamNo.body.error, /only take YES/);
  const tooBig = await json("/api/tx", { action: "commit", pledgeId: id, side: "no", amountUsdc: 50, wallet: doubter.publicKey.toBase58() });
  assert.match(tooBig.body.error, /stake must be/);

  await json("/api/faucet", { wallet: doubter.publicKey.toBase58() });
  await signAndRelay(doubter, { action: "commit", pledgeId: id, side: "no", amountUsdc: 3 });
  const p = (await json(`/api/pledges/${id}?wallet=${doubter.publicKey.toBase58()}`)).body;
  assert.equal(p.view.yesUsdc, 2);
  assert.equal(p.view.noUsdc, 3);
  assert.deepEqual(p.me.position, { yesUsdc: 0, noUsdc: 3 });
  assert.equal(p.me.sol < 0.0001, true);

  for (const path of ["/", `/p/${id}`, "/traction", "/resolutions", "/pledge/new", "/api/signal/acme/rocket", "/api/badge/acme/rocket", "/api/relay"]) {
    const r = await req(path);
    assert.equal(r.status, 200, path);
  }
  const og = await req(`/p/${id}/opengraph-image`);
  assert.equal(og.headers.get("content-type"), "image/png");
  const png = Buffer.from(await og.arrayBuffer());
  assert.ok(png.length > 5000);
  const sig = (await json("/api/signal/acme/rocket")).body;
  assert.equal(sig.pledges >= 1, true);
  const unauth = await fetch(BASE + "/api/pledges", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(unauth.status, 401);
  console.log("app smoke OK", JSON.stringify({ id, og: png.length, yesPrice: p.view.yesPrice }));
  if (process.env.OG_OUT) (await import("node:fs")).writeFileSync(process.env.OG_OUT, png);
})().catch((e) => { console.error("SMOKE FAILED", e); process.exit(1); });
