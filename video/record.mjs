/**
 * Records the browser demo: a real devnet pledge driven end to end through the running app.
 *
 *   # app + keeper must already be running on devnet in demo mode (see "Demo video" in README.md)
 *   node video/record.mjs                 # full run: pledge -> doubt -> launch -> trade -> resolve -> claim
 *   node video/record.mjs --resume <id>   # re-record the later phases of an existing pledge
 *
 * Every click is a real action in the app. Each persona (team / doubter / trader) is a separate
 * browser context with its own in-browser devnet demo wallet. Raw clips go to video/raw/ (gitignored);
 * the time of each step inside each clip goes to video/raw/marks.json and every signature the app
 * returned goes to video/raw/run-log.json.
 */
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL || "http://localhost:3100";
const REPO = process.env.DEMO_REPO || "justwasif/drift";
const DIR = path.join(path.dirname(new URL(import.meta.url).pathname), "raw");
const STATE = path.join(DIR, "state");
fs.mkdirSync(STATE, { recursive: true });
const W = 1280, H = 720;
const NIX_CHROME = "/etc/profiles/per-user/juswasif/bin/google-chrome";

const marksFile = path.join(DIR, "marks.json");
const logFile = path.join(DIR, "run-log.json");
const marks = fs.existsSync(marksFile) ? JSON.parse(fs.readFileSync(marksFile, "utf8")) : {};
const runLog = fs.existsSync(logFile) ? JSON.parse(fs.readFileSync(logFile, "utf8")) : { txs: [] };
const save = () => { fs.writeFileSync(marksFile, JSON.stringify(marks, null, 2)); fs.writeFileSync(logFile, JSON.stringify(runLog, null, 2)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// A visible cursor + click ripple (Playwright videos don't draw the mouse).
const CURSOR = `
(() => {
  const mk = () => {
    if (document.getElementById('__cur')) return;
    const c = document.createElement('div'); c.id='__cur';
    c.style.cssText='position:fixed;z-index:2147483647;width:22px;height:22px;margin:-3px 0 0 -3px;pointer-events:none;left:-50px;top:-50px;transition:transform .08s';
    c.innerHTML='<svg width="22" height="22" viewBox="0 0 24 24"><path d="M3 2l7 19 2.5-7.5L20 11z" fill="#fff" stroke="#111" stroke-width="1.5" stroke-linejoin="round"/></svg>';
    document.body.appendChild(c);
    addEventListener('mousemove', e => { c.style.left=e.clientX+'px'; c.style.top=e.clientY+'px'; }, true);
    addEventListener('mousedown', e => {
      c.style.transform='scale(.85)';
      const r=document.createElement('div');
      r.style.cssText='position:fixed;z-index:2147483646;pointer-events:none;border:3px solid #facc15;border-radius:50%;width:10px;height:10px;left:'+(e.clientX-5)+'px;top:'+(e.clientY-5)+'px;transition:all .45s ease-out;opacity:1';
      document.body.appendChild(r); requestAnimationFrame(()=>{r.style.transform='scale(5)';r.style.opacity='0';}); setTimeout(()=>r.remove(),500);
    }, true);
    addEventListener('mouseup', () => { c.style.transform='scale(1)'; }, true);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mk); else mk();
})();`;

class Persona {
  constructor(browser, name) { this.browser = browser; this.name = name; }
  async open(clip) {
    const statePath = path.join(STATE, `${this.name}.json`);
    this.clip = clip;
    this.ctx = await this.browser.newContext({
      viewport: { width: W, height: H },
      recordVideo: { dir: DIR, size: { width: W, height: H } },
      storageState: fs.existsSync(statePath) ? statePath : undefined,
    });
    await this.ctx.addInitScript(CURSOR);
    this.page = await this.ctx.newPage();
    this.t0 = Date.now();
    this.mouse = { x: W / 2, y: H / 2 };
    marks[clip] = { persona: this.name, marks: [] };
    this.page.on("pageerror", (e) => log(this.name, "pageerror", String(e).slice(0, 300)));
    this.page.on("requestfailed", (r) => log(this.name, "requestfailed", r.url(), r.failure()?.errorText));
    this.page.on("response", async (r) => {
      const u = r.url();
      if (/\/api\/(pledges|tx|relay|faucet)/.test(u) && r.request().method() === "POST") log(this.name, "POST", u.split("/api/")[1], r.status());
      if (!/\/api\/(relay|faucet)$/.test(u) || r.request().method() !== "POST") return;
      try {
        const j = await r.json();
        if (j.signature) { runLog.txs.push({ at: new Date().toISOString(), persona: this.name, api: u.split("/api/")[1], step: this.step || "", signature: j.signature }); save(); log(this.name, "tx", this.step, j.signature); }
        else if (j.error) log(this.name, "api error", j.error);
      } catch { /* not json */ }
    });
    return this.page;
  }
  mark(label) { marks[this.clip].marks.push({ label, t: (Date.now() - this.t0) / 1000 }); save(); log(this.name, "mark", label); }
  async moveTo(loc) {
    await loc.scrollIntoViewIfNeeded();
    const b = await loc.boundingBox();
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    await this.page.mouse.move(x, y, { steps: 18 });
    this.mouse = { x, y };
    await sleep(250);
  }
  async click(loc) { await this.moveTo(loc); await loc.click(); await sleep(400); }
  async type(loc, text) { await this.click(loc); await this.page.keyboard.press("Control+a"); await loc.pressSequentially(text, { delay: 55 }); await sleep(300); }
  async goto(url) { await this.page.goto(BASE + url, { waitUntil: "networkidle" }).catch(() => {}); await sleep(900); }
  async connectWallet() {
    const btn = this.page.locator(".wallet-adapter-button-trigger").first();
    await btn.waitFor({ timeout: 20000 });
    const txt = (await btn.textContent()) || "";
    if (/select wallet/i.test(txt)) {
      await this.click(btn);
      const opt = this.page.locator(".wallet-adapter-modal-list li", { hasText: "Devnet demo wallet" }).first();
      await opt.waitFor({ timeout: 10000 });
      await this.click(opt.locator("button"));
    }
    await this.page.waitForFunction(() => !/select wallet|connecting/i.test(document.querySelector(".wallet-adapter-button-trigger")?.textContent || ""), null, { timeout: 15000 });
    await sleep(700);
  }
  async faucet() {
    this.step = "faucet";
    await this.click(this.page.getByRole("button", { name: "Get test USDC" }));
    await this.page.getByText(/test USDC \(devnet faucet\)|faucet limit/).first().waitFor({ timeout: 60000 });
    await sleep(1200);
  }
  async waitDone(timeout = 90000) {
    await this.page.locator("p.ok, p.err").last().waitFor({ timeout });
    const t = await this.page.locator("p.ok, p.err").last().textContent();
    if (!/^Done/.test(t || "")) throw new Error(`${this.name}: ${t}`);
    await sleep(1500);
  }
  async close() {
    this.mark("_end"); // lets render.mjs align marks with the clip (the video starts at the first paint)
    await this.ctx.storageState({ path: path.join(STATE, `${this.name}.json`) });
    const v = this.page.video();
    await this.ctx.close();
    const p = await v.path();
    const dest = path.join(DIR, `${this.clip}.webm`);
    fs.renameSync(p, dest);
    marks[this.clip].file = path.basename(dest);
    save();
  }
}

async function status(id) {
  const r = await fetch(`${BASE}/api/pledges/${id}`).then((r) => r.json());
  return r.view?.status;
}
async function waitStatus(id, want, maxMin) {
  const end = Date.now() + maxMin * 60000;
  for (;;) {
    const s = await status(id).catch(() => "?");
    if (want.includes(s)) return s;
    if (Date.now() > end) throw new Error(`timeout waiting for ${want} (now ${s})`);
    log("waiting", id, s, "->", want.join("|"));
    await sleep(15000);
  }
}

(async () => {
  // NixOS: Playwright's bundled headless shell lacks system libs, so use the system Chrome.
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || (fs.existsSync(NIX_CHROME) ? NIX_CHROME : undefined), args: ["--disable-dev-shm-usage"] });
  const team = new Persona(browser, "team"), doubter = new Persona(browser, "doubter"), trader = new Persona(browser, "trader");
  let id = process.argv.includes("--resume") ? process.argv[process.argv.indexOf("--resume") + 1] : null;

  if (!id) {
    // 1. Team pledges a milestone on its repo and stakes YES, with a 0-SOL wallet.
    const p = await team.open("01-pledge");
    await team.goto("/");
    team.mark("home");
    await sleep(2500);
    await team.click(p.getByRole("link", { name: "Pledge a milestone" }).first());
    await p.getByRole("button", { name: "Continue as devnet demo user" }).waitFor();
    team.mark("signin");
    await sleep(1500);
    await team.click(p.getByRole("button", { name: "Continue as devnet demo user" }));
    await p.getByText("signed in as").waitFor({ timeout: 20000 });
    await sleep(800);
    team.mark("connect");
    await team.connectWallet();
    team.mark("faucet");
    await team.faucet();
    team.mark("form");
    await team.type(p.getByPlaceholder("acme/rocket"), REPO);
    await team.moveTo(p.locator("select").first());
    await sleep(800);
    await team.type(p.locator('input[name="hours"]'), "0.25");
    await team.type(p.locator('input[name="doubtMins"]'), "3");
    await sleep(800);
    team.mark("submit");
    team.step = "team commit YES 2";
    await team.click(p.getByRole("button", { name: /Pledge \+ stake/ }));
    await p.waitForURL(/\/p\/[^?]+\?pledged=1/, { timeout: 120000 });
    id = p.url().split("/p/")[1].split("?")[0];
    runLog.pledgeId = id; save();
    await p.getByText(/Stakes: YES 2/).waitFor({ timeout: 30000 });
    team.mark("pledged");
    await sleep(3500);
    await team.moveTo(p.getByRole("link", { name: "Post on X" }));
    await sleep(2500);
    await team.close();

    // 2. A doubter takes the other side.
    const d = await doubter.open("02-doubt");
    await doubter.goto(`/p/${id}`);
    doubter.mark("page");
    await sleep(2000);
    await doubter.connectWallet();
    await sleep(1000);
    doubter.mark("faucet");
    await doubter.faucet();
    doubter.mark("stake");
    await doubter.type(d.locator('input[type="number"]').first(), "3");
    doubter.step = "doubter commit NO 3";
    await doubter.click(d.getByRole("button", { name: "Doubt it (NO)" }));
    await doubter.waitDone();
    await d.getByText(/NO 3 USDC/).waitFor({ timeout: 30000 });
    doubter.mark("staked");
    await sleep(4000);
    await doubter.close();
  }

  // 3. Keeper launches the pot as a pm-AMM market; an outsider trades it.
  await waitStatus(id, ["trading"], 8);
  if (!marks["03-trade"]) {
    const t = await trader.open("03-trade");
    await trader.goto(`/p/${id}`);
    trader.mark("market");
    await sleep(3500);
    await trader.connectWallet();
    trader.mark("faucet");
    await trader.faucet();
    trader.mark("buy-slip");
    const amt = t.locator('input[type="number"]').first();
    await trader.type(amt, "2");
    trader.step = "trader swap usdcToNo 2";
    await trader.click(t.getByRole("button", { name: "Buy SLIP" }));
    await trader.waitDone();
    await sleep(5500); // let the 5 s refresh show the new price
    trader.mark("buy-ship");
    await trader.type(amt, "1");
    trader.step = "trader swap usdcToYes 1";
    await trader.click(t.getByRole("button", { name: "Buy SHIP" }));
    await trader.waitDone();
    await sleep(6000);
    trader.mark("traded");
    await trader.moveTo(t.getByText(/You hold/));
    await sleep(3000);
    await trader.close();
  }

  // 4. Deadline passes; the keeper resolves from the GitHub API snapshot and settles.
  await waitStatus(id, ["settled"], 20);
  await sleep(5000);
  {
    const p = await team.open("04-resolved");
    await team.goto(`/p/${id}`);
    team.mark("verdict");
    await sleep(3000);
    await team.moveTo(p.getByText(/evidence sha256/));
    await sleep(3500);
    team.mark("evidence");
    await team.goto(`/api/evidence/${(await fetch(`${BASE}/api/pledges/${id}`).then((r) => r.json())).vault}`);
    await sleep(6000);
    team.mark("resolutions");
    await team.goto("/resolutions");
    await sleep(5000);
    await team.close();
  }
  {
    const d = await doubter.open("05-claim");
    await doubter.goto(`/p/${id}`);
    doubter.mark("page");
    await sleep(2500);
    doubter.step = "doubter claim_bet (winner)";
    await doubter.click(d.getByRole("button", { name: "Claim stake payout" }));
    await doubter.waitDone();
    await sleep(6000);
    doubter.mark("claimed");
    await sleep(2500);
    await doubter.close();
  }
  {
    const t = await trader.open("06-redeem");
    await trader.goto(`/p/${id}`);
    trader.mark("page");
    await sleep(2000);
    trader.step = "trader claim_winnings";
    await trader.click(t.getByRole("button", { name: "Redeem SHIP/SLIP tokens" }));
    await trader.waitDone();
    await sleep(6000);
    trader.mark("redeemed");
    await sleep(2000);
    await trader.close();
  }
  // Refresh data/traction.json so the traction page includes this run.
  try { execSync("npx tsx scripts/indexer.ts --once", { cwd: path.join(DIR, "..", ".."), env: { ...process.env, CLUSTER: process.env.CLUSTER || "devnet" }, stdio: "inherit" }); } catch (e) { log("indexer failed", String(e).slice(0, 200)); }
  {
    const p = await team.open("07-proof");
    const v = await fetch(`${BASE}/api/pledges/${id}`).then((r) => r.json());
    await team.goto("/traction");
    team.mark("traction");
    await sleep(6000);
    await p.mouse.wheel(0, 500);
    await sleep(3500);
    team.mark("signal");
    await team.goto(`/api/signal/${REPO}`);
    await sleep(5000);
    team.mark("explorer");
    await p.goto(v.links.resolve, { waitUntil: "domcontentloaded" }).catch(() => {});
    await p.waitForTimeout(12000);
    await p.mouse.wheel(0, 900);
    await sleep(5000);
    team.mark("end");
    await team.close();
  }
  await browser.close();
  log("done", id);
})().catch((e) => { console.error(e); save(); process.exit(1); });
