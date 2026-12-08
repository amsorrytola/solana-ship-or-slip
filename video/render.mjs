/**
 * Renders the demo videos from the raw Playwright recordings (video/raw/*.webm + marks.json).
 *
 *   node video/render.mjs            # both
 *   node video/render.mjs long       # video/ship-or-slip-demo-16x9.mp4 (silent, captioned)
 *   node video/render.mjs short      # video/ship-or-slip-short-9x16.mp4 (result first, <= 30 s)
 *
 * Title cards and caption overlays are HTML rendered to PNG with Chrome (Playwright); everything else
 * is ffmpeg (-threads 2). Only cuts, speed-ups (labelled "sped up") and overlays are applied to the
 * recordings: every UI state shown is what the app displayed during the devnet run.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { LONG, SHORT } from "./scenes.mjs";

const HERE = path.dirname(new URL(import.meta.url).pathname);
const RAW = path.join(HERE, "raw");
const BUILD = path.join(RAW, "build");
fs.mkdirSync(BUILD, { recursive: true });
const marks = JSON.parse(fs.readFileSync(path.join(RAW, "marks.json"), "utf8"));
const NIX_CHROME = "/etc/profiles/per-user/juswasif/bin/google-chrome";
const FPS = 30;

const ff = (args) => execFileSync("ffmpeg", ["-hide_banner", "-v", "error", "-y", "-threads", "2", ...args], { stdio: "inherit" });
const probeDur = (f) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString().trim());

/**
 * Marks are seconds since the browser context opened, but a clip starts at the first paint, so they
 * are shifted by (clip duration - "_end" mark). Clips recorded before "_end" existed use MANUAL_OFFSET,
 * measured from contact sheets (the first page load of 01-pledge was not painted for ~6.6 s).
 */
const MANUAL_OFFSET = { "01-pledge": -6.6 };
const offsets = {};
function offsetOf(clip) {
  if (clip in offsets) return offsets[clip];
  const end = marks[clip]?.marks.find((x) => x.label === "_end");
  const dur = probeDur(path.join(RAW, `${clip}.webm`));
  offsets[clip] = end ? Math.min(0, dur - end.t) : MANUAL_OFFSET[clip] ?? 0;
  return offsets[clip];
}
/** Seconds into the clip: a number (clip time) or "label", "label+2.5", "label-1". */
function markT(clip, at) {
  if (typeof at === "number") return at;
  const [label, off] = String(at).split(/(?=[+-])/);
  const m = marks[clip]?.marks.find((x) => x.label === label);
  if (!m) throw new Error(`mark ${clip}:${label} missing`);
  return Math.max(0, m.t + offsetOf(clip) + (off ? Number(off) : 0));
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
// Single quotes only: this string goes inside style="…" attributes.
const FONT = `font-family: Inter, 'DejaVu Sans', system-ui, sans-serif;`;

function cardHtml(c, w, h) {
  const big = h > w ? 92 : 64;
  return `<html><body style="margin:0;width:${w}px;height:${h}px;background:radial-gradient(ellipse at 30% 20%,#1a2230,#0b0f14 70%);color:#e5e7eb;${FONT}display:flex;flex-direction:column;justify-content:center;padding:0 ${h > w ? 70 : 110}px;box-sizing:border-box">
  ${c.kicker ? `<div style="color:#facc15;font-weight:700;font-size:${big * 0.36}px;letter-spacing:.08em;text-transform:uppercase;margin-bottom:22px">${esc(c.kicker)}</div>` : ""}
  <div style="font-weight:800;font-size:${big}px;line-height:1.08">${c.title}</div>
  ${c.sub ? `<div style="color:#9ca3af;font-size:${big * 0.4}px;line-height:1.4;margin-top:26px">${c.sub}</div>` : ""}
  ${c.bullets ? `<div style="margin-top:30px;font-size:${big * 0.36}px;line-height:1.55">${c.bullets.map((b) => `<div><span style="color:#facc15">▸</span> ${b}</div>`).join("")}</div>` : ""}
  </body></html>`;
}

function captionHtml(text, w, h, opts = {}) {
  const vertical = h > w;
  const size = vertical ? 46 : 27;
  const pos = opts.top ? `top:${vertical ? 120 : 26}px` : `bottom:${vertical ? 150 : 26}px`;
  return `<html><body style="margin:0;width:${w}px;height:${h}px;background:transparent;${FONT}">
  <div style="position:absolute;left:0;right:0;${pos};display:flex;justify-content:center">
    <div style="max-width:${vertical ? 640 : 1100}px;background:rgba(10,12,16,.95);border:1px solid rgba(250,204,21,.55);color:#fff;font-weight:700;font-size:${size}px;line-height:1.3;padding:${vertical ? "18px 26px" : "11px 22px"};border-radius:14px;text-align:center">${text}</div>
  </div>
  ${opts.badge ? `<div style="position:absolute;${vertical ? "top:40px" : "top:84px"};right:${vertical ? 30 : 22}px;background:#facc15;color:#111;font-weight:800;font-size:${vertical ? 30 : 17}px;padding:5px 12px;border-radius:8px">${esc(opts.badge)}</div>` : ""}
  </body></html>`;
}

async function renderPngs(browser, items, w, h) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  for (const it of items) {
    await page.setContent(it.html, { waitUntil: "load" });
    await page.screenshot({ path: it.out, omitBackground: true });
  }
  await page.close();
}

/** One segment -> an mp4 with identical codec params, so the concat demuxer can join them. */
function buildSegment(seg, i, fmt, tag) {
  const { w, h } = fmt;
  const out = path.join(BUILD, `${tag}-${String(i).padStart(2, "0")}.mp4`);
  const enc = ["-r", String(FPS), "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p", "-an"];
  if (seg.card) {
    ff(["-loop", "1", "-t", String(seg.dur), "-i", seg.cardPng, "-vf", `scale=${w}:${h},fade=t=in:st=0:d=0.35,fade=t=out:st=${seg.dur - 0.35}:d=0.35`, ...enc, out]);
    return out;
  }
  const src = path.join(RAW, `${seg.clip}.webm`);
  const from = markT(seg.clip, seg.from), to = markT(seg.clip, seg.to);
  const speed = seg.speed || 1;
  let chain = `trim=start=${from.toFixed(2)}:end=${to.toFixed(2)},setpts=(PTS-STARTPTS)/${speed}`;
  if (fmt.vertical) {
    // Center column of the app (x 170..1110) scaled to the phone width, on the dark background.
    const crop = seg.crop || { x: 170, y: seg.cropY ?? 0, w: 940, h: 760 };
    chain += `,crop=${crop.w}:${crop.h}:${crop.x}:${crop.y},scale=${w}:-2,pad=${w}:${h}:0:(oh-ih)/2:color=0x0b0f14`;
  } else if (seg.zoom) {
    const z = seg.zoom; // {x,y,w,h} region of the 1280x720 frame to fill the screen
    chain += `,crop=${z.w}:${z.h}:${z.x}:${z.y},scale=${w}:${h}`;
  } else {
    chain += `,scale=${w}:${h}`;
  }
  chain += `,fps=${FPS}`;
  const inputs = ["-i", src];
  let filter = `[0:v]${chain}[v]`;
  if (seg.capPng) {
    inputs.push("-i", seg.capPng);
    filter += `;[v][1:v]overlay=0:0[v2]`;
  }
  const outLabel = seg.capPng ? "[v2]" : "[v]";
  const dur = (to - from) / speed;
  ff([...inputs, "-filter_complex", `${filter};${outLabel}fade=t=in:st=0:d=0.25,fade=t=out:st=${Math.max(0, dur - 0.25).toFixed(2)}:d=0.25[o]`, "-map", "[o]", ...enc, out]);
  return out;
}

async function render(kind) {
  const plan = kind === "long" ? LONG : SHORT;
  const fmt = kind === "long" ? { w: 1280, h: 720, vertical: false } : { w: 720, h: 1280, vertical: true };
  const tag = kind;
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || (fs.existsSync(NIX_CHROME) ? NIX_CHROME : undefined) });
  const pngs = [];
  plan.forEach((s, i) => {
    if (s.card) { s.cardPng = path.join(BUILD, `${tag}-card-${i}.png`); pngs.push({ html: cardHtml(s.card, fmt.w, fmt.h), out: s.cardPng }); }
    if (s.caption) { s.capPng = path.join(BUILD, `${tag}-cap-${i}.png`); pngs.push({ html: captionHtml(s.caption, fmt.w, fmt.h, { top: s.captionTop, badge: s.speed && s.speed > 1 ? `sped up ${s.speed}×` : s.badge }), out: s.capPng }); }
  });
  await renderPngs(browser, pngs, fmt.w, fmt.h);
  await browser.close();
  const parts = plan.map((s, i) => buildSegment(s, i, fmt, tag));
  const list = path.join(BUILD, `${tag}-list.txt`);
  fs.writeFileSync(list, parts.map((p) => `file '${p}'`).join("\n"));
  const out = path.join(HERE, kind === "long" ? "ship-or-slip-demo-16x9.mp4" : "ship-or-slip-short-9x16.mp4");
  ff(["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", out]);
  const d = probeDur(out);
  console.log(`${out}  ${d.toFixed(1)} s  ${(fs.statSync(out).size / 1e6).toFixed(1)} MB`);
  // Print the scene timeline so SCRIPT.md timestamps can be checked against the render.
  let t = 0;
  for (const p of parts) { const pd = probeDur(p); console.log(`  ${fmtT(t)}-${fmtT(t + pd)}  ${path.basename(p)}`); t += pd; }
}
const fmtT = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

const which = process.argv[2];
if (!which || which === "long") await render("long");
if (!which || which === "short") await render("short");
