/**
 * Tiny JSON-file store for off-chain pledge metadata and the resolution log.
 * On-chain state (stakes, prices, outcome) is always read from the chain; this only
 * maps a bet vault to its repo + milestone. Swap for Postgres/KV when hosting.
 */
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./config";
import type { MilestoneSpec, Evidence, Verdict } from "./milestones";

export interface Pledge {
  id: string;
  cluster: string;
  vault: string;
  market?: string;
  spec: MilestoneSpec;
  title: string;
  githubLogin: string;
  teamWallet?: string;
  commitEndTs: number;
  createdAt: string;
  createdSig: string;
  launchSig?: string;
  houseSeedSig?: string;
  resolution?: ResolutionRecord;
  settleSig?: string;
  voidSig?: string;
  /** Created by the devnet demo user (DEMO_MODE), labelled in the UI. */
  demo?: boolean;
}

export interface ResolutionRecord {
  side: Verdict["side"];
  reason: string;
  evidenceHash: string;
  evidenceFile: string;
  resolveSig: string;
  resolvedAt: string;
}

function file(name: string) {
  fs.mkdirSync(dataDir(), { recursive: true });
  return path.join(dataDir(), name);
}

function readJson<T>(name: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file(name), "utf8")) as T;
  } catch {
    return fallback;
  }
}

function writeJson(name: string, v: unknown) {
  const f = file(name);
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(v, null, 2));
  fs.renameSync(tmp, f);
}

export const store = {
  pledges(): Pledge[] {
    return readJson<Pledge[]>("pledges.json", []);
  },
  get(id: string): Pledge | undefined {
    return this.pledges().find((p) => p.id === id || p.vault === id);
  },
  upsert(p: Pledge) {
    const all = this.pledges().filter((x) => x.id !== p.id);
    all.push(p);
    writeJson("pledges.json", all);
  },
  update(id: string, patch: Partial<Pledge>) {
    const p = this.get(id);
    if (!p) throw new Error(`pledge ${id} not found`);
    this.upsert({ ...p, ...patch });
  },
  saveEvidence(vault: string, evidence: Evidence, hash: string): string {
    const name = `resolutions/${vault}.json`;
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    writeJson(name, { sha256: hash, evidence });
    return name;
  },
  evidence(vault: string): { sha256: string; evidence: Evidence } | null {
    return readJson(`resolutions/${vault}.json`, null);
  },
  traction<T>(fallback: T): T {
    return readJson("traction.json", fallback);
  },
  saveTraction(v: unknown) {
    writeJson("traction.json", v);
  },
};

export function newPledgeId(repo: string): string {
  const slug = repo.split("/")[1]?.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 24) || "pledge";
  return `${slug}-${Math.random().toString(36).slice(2, 7)}`;
}
