/**
 * Milestone templates. Each one is checked from public data only (GitHub REST API or
 * Solana RPC), so anyone can re-run the check from the published snapshot and its hash.
 *
 * The templates are chosen so a team cannot satisfy them trivially (judge feedback:
 * "20 commits by Sunday" is self-dealing):
 *   - release_ci        a non-draft GitHub release published in the window whose tagged
 *                       commit has >= 1 check run and every check run passed
 *   - program_deployed  a Solana program deployed or upgraded in the window, executable at
 *                       the deadline, and named in the repo README
 *   - program_users     the program got >= N distinct *external* signer wallets in the window
 *                       (team wallets, upgrade authority and Ship-or-Slip infra excluded).
 *                       Signers, not fee payers: sponsored-gas apps (like ours) pay fees for users.
 */
import { createHash } from "node:crypto";
import { Connection, PublicKey } from "@solana/web3.js";

export type TemplateId = "release_ci" | "program_deployed" | "program_users";
export type SolCluster = "mainnet-beta" | "devnet" | "localnet";

export interface ReleaseCiParams { tagPrefix?: string }
export interface ProgramDeployedParams { programId: string; cluster: SolCluster }
export interface ProgramUsersParams { programId: string; cluster: SolCluster; minWallets: number; teamWallets?: string[] }
export type TemplateParams = ReleaseCiParams | ProgramDeployedParams | ProgramUsersParams;

export interface MilestoneSpec {
  template: TemplateId;
  repo: string; // owner/name
  params: TemplateParams;
  windowStartTs: number; // pledge creation
  deadlineTs: number; // = market end
}

export interface TemplateInfo {
  id: TemplateId;
  title: string;
  describe: (spec: MilestoneSpec) => string;
  objective: string;
}

export const TEMPLATES: Record<TemplateId, TemplateInfo> = {
  release_ci: {
    id: "release_ci",
    title: "Tagged release with green CI",
    describe: (s) => `${s.repo} publishes a GitHub release${(s.params as ReleaseCiParams).tagPrefix ? ` (tag ${(s.params as ReleaseCiParams).tagPrefix}*)` : ""} with every CI check passing`,
    objective: "GitHub releases + check-runs API on the tagged commit",
  },
  program_deployed: {
    id: "program_deployed",
    title: "Program deployed on-chain",
    describe: (s) => {
      const p = s.params as ProgramDeployedParams;
      return `${s.repo} deploys program ${short(p.programId)} to ${p.cluster} (and names it in the README)`;
    },
    objective: "Solana RPC: program account executable, ProgramData deploy slot inside the window",
  },
  program_users: {
    id: "program_users",
    title: "Real users on-chain",
    describe: (s) => {
      const p = s.params as ProgramUsersParams;
      return `${s.repo}'s program ${short(p.programId)} gets ${p.minWallets}+ distinct outside wallets on ${p.cluster}`;
    },
    objective: "Solana RPC: distinct signers of successful txs, team + infra wallets excluded",
  },
};

export function short(a: string) {
  return a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a;
}

export function validateSpec(spec: MilestoneSpec): string | null {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(spec.repo)) return "repo must be owner/name";
  if (!(spec.template in TEMPLATES)) return "unknown template";
  if (spec.deadlineTs <= spec.windowStartTs) return "deadline must be after start";
  if (spec.template === "program_deployed" || spec.template === "program_users") {
    const p = spec.params as ProgramDeployedParams;
    try {
      new PublicKey(p.programId);
    } catch {
      return "programId is not a valid address";
    }
    if (!["mainnet-beta", "devnet", "localnet"].includes(p.cluster)) return "bad cluster";
    if (spec.template === "program_users") {
      const n = (spec.params as ProgramUsersParams).minWallets;
      if (!Number.isInteger(n) || n < 3 || n > 10_000) return "minWallets must be an integer >= 3";
    }
  }
  return null;
}

// ------------------------------------------------------------------ evidence
export interface Evidence {
  spec: MilestoneSpec;
  fetchedAt: string;
  sources: string[];
  data: Record<string, unknown>;
}

export interface Verdict {
  side: "yes" | "no";
  reason: string;
}

/** Deterministic JSON (sorted keys) so the hash is reproducible. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as object)
      .sort()
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

export function evidenceHash(e: Evidence): string {
  return createHash("sha256").update(canonicalJson(e)).digest("hex");
}

// ------------------------------------------------------------------ evaluation (pure)
const OK_CONCLUSIONS = new Set(["success", "skipped", "neutral"]);

export function evaluate(e: Evidence): Verdict {
  const { spec, data } = e;
  const inWindow = (ts: number) => ts >= spec.windowStartTs && ts <= spec.deadlineTs;
  switch (spec.template) {
    case "release_ci": {
      const releases = (data.releases as { tag: string; publishedTs: number; draft: boolean; checks: { name: string; status: string; conclusion: string | null }[] }[]) || [];
      const prefix = (spec.params as ReleaseCiParams).tagPrefix || "";
      for (const r of releases) {
        if (r.draft || !inWindow(r.publishedTs) || !r.tag.startsWith(prefix)) continue;
        if (r.checks.length === 0) continue;
        if (r.checks.every((c) => c.status === "completed" && OK_CONCLUSIONS.has(c.conclusion || ""))) {
          return { side: "yes", reason: `release ${r.tag} published ${iso(r.publishedTs)} with ${r.checks.length} passing check(s)` };
        }
      }
      const n = releases.filter((r) => !r.draft && inWindow(r.publishedTs)).length;
      return { side: "no", reason: n ? `${n} release(s) in window but none with all checks green` : "no release published in the window" };
    }
    case "program_deployed": {
      const d = data as { executable: boolean; deploySlotTs: number | null; readmeMentions: boolean };
      if (!d.executable) return { side: "no", reason: "program account not executable at the deadline" };
      if (d.deploySlotTs == null || !inWindow(d.deploySlotTs)) return { side: "no", reason: "no deploy/upgrade inside the window" };
      if (!d.readmeMentions) return { side: "no", reason: "README does not name the program ID" };
      return { side: "yes", reason: `deployed ${iso(d.deploySlotTs)}, executable, named in README` };
    }
    case "program_users": {
      const p = spec.params as ProgramUsersParams;
      const payers = (data.externalFeePayers as string[]) || [];
      return payers.length >= p.minWallets
        ? { side: "yes", reason: `${payers.length} distinct outside wallets (needed ${p.minWallets})` }
        : { side: "no", reason: `${payers.length} distinct outside wallets (needed ${p.minWallets})` };
    }
  }
}

const iso = (ts: number) => new Date(ts * 1000).toISOString();

// ------------------------------------------------------------------ snapshot fetchers
export interface FetchDeps {
  fetch?: typeof fetch;
  githubToken?: string;
  connectionFor?: (cluster: SolCluster) => Connection;
  maxSignatures?: number;
  /** Infra wallets (keeper, relayer, house) never counted as outside users. */
  excludeWallets?: string[];
}

async function gh<T>(deps: FetchDeps, path: string, accept = "application/vnd.github+json"): Promise<T> {
  const f = deps.fetch ?? fetch;
  const headers: Record<string, string> = { accept, "user-agent": "ship-or-slip-keeper", "x-github-api-version": "2022-11-28" };
  if (deps.githubToken) headers.authorization = `Bearer ${deps.githubToken}`;
  const r = await f(`https://api.github.com${path}`, { headers });
  if (!r.ok) throw new Error(`GitHub ${path} -> ${r.status}`);
  return (accept.includes("raw") ? await r.text() : await r.json()) as T;
}

export async function fetchEvidence(spec: MilestoneSpec, deps: FetchDeps = {}): Promise<Evidence> {
  const ev: Evidence = { spec, fetchedAt: new Date().toISOString(), sources: [], data: {} };
  if (spec.template === "release_ci") {
    const src = `/repos/${spec.repo}/releases?per_page=30`;
    const rel = await gh<{ tag_name: string; published_at: string | null; draft: boolean; prerelease: boolean }[]>(deps, src);
    ev.sources.push(`https://api.github.com${src}`);
    const releases = [];
    for (const r of rel) {
      const publishedTs = r.published_at ? Math.floor(Date.parse(r.published_at) / 1000) : 0;
      let checks: { name: string; status: string; conclusion: string | null }[] = [];
      if (!r.draft && publishedTs >= spec.windowStartTs && publishedTs <= spec.deadlineTs) {
        const cpath = `/repos/${spec.repo}/commits/${encodeURIComponent(r.tag_name)}/check-runs?per_page=100`;
        const cr = await gh<{ check_runs: { name: string; status: string; conclusion: string | null }[] }>(deps, cpath);
        ev.sources.push(`https://api.github.com${cpath}`);
        checks = cr.check_runs.map((c) => ({ name: c.name, status: c.status, conclusion: c.conclusion }));
      }
      releases.push({ tag: r.tag_name, publishedTs, draft: r.draft, checks });
    }
    ev.data = { releases };
    return ev;
  }

  const p = spec.params as ProgramDeployedParams | ProgramUsersParams;
  const conn = deps.connectionFor?.(p.cluster);
  if (!conn) throw new Error(`no RPC connection for ${p.cluster}`);
  const programId = new PublicKey(p.programId);
  const acct = await conn.getAccountInfo(programId);
  const programData = upgradeableProgramData(acct?.data);
  let upgradeAuthority: string | null = null;
  let deploySlot: number | null = null;
  if (programData) {
    const pd = await conn.getAccountInfo(programData);
    if (pd && pd.data.length >= 13 && pd.data.readUInt32LE(0) === 3) {
      deploySlot = Number(pd.data.readBigUInt64LE(4));
      upgradeAuthority = pd.data[12] === 1 ? new PublicKey(pd.data.subarray(13, 45)).toBase58() : null;
    }
  }
  ev.sources.push(`rpc:${p.cluster}:getAccountInfo:${programId.toBase58()}`);

  if (spec.template === "program_deployed") {
    let deploySlotTs: number | null = null;
    if (deploySlot != null) deploySlotTs = (await conn.getBlockTime(deploySlot)) ?? null;
    let readme = "";
    try {
      readme = await gh<string>(deps, `/repos/${spec.repo}/readme`, "application/vnd.github.raw+json");
      ev.sources.push(`https://api.github.com/repos/${spec.repo}/readme`);
    } catch {
      /* no README */
    }
    ev.data = { executable: !!acct?.executable, deploySlot, deploySlotTs, upgradeAuthority, readmeMentions: readme.includes(programId.toBase58()) };
    return ev;
  }

  // program_users
  const up = spec.params as ProgramUsersParams;
  const excluded = new Set([...(up.teamWallets || []), ...(deps.excludeWallets || []), ...(upgradeAuthority ? [upgradeAuthority] : [])]);
  const max = deps.maxSignatures ?? 1000;
  const sigs: string[] = [];
  let before: string | undefined;
  while (sigs.length < max) {
    const page = await conn.getSignaturesForAddress(programId, { before, limit: 1000 });
    if (page.length === 0) break;
    for (const s of page) {
      if (s.blockTime && s.blockTime < spec.windowStartTs) { before = undefined; break; }
      if (!s.err && s.blockTime && s.blockTime <= spec.deadlineTs) sigs.push(s.signature);
    }
    if (page[page.length - 1].blockTime! < spec.windowStartTs || page.length < 1000) break;
    before = page[page.length - 1].signature;
  }
  const payers = new Set<string>();
  for (const sig of sigs.slice(0, max)) {
    const tx = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
    const msg = tx?.transaction.message;
    if (!msg) continue;
    const nSigners = msg.header.numRequiredSignatures;
    msg.staticAccountKeys.slice(0, nSigners).forEach((k) => payers.add(k.toBase58()));
  }
  ev.sources.push(`rpc:${up.cluster}:getSignaturesForAddress:${programId.toBase58()}`);
  ev.data = {
    signaturesScanned: sigs.length,
    upgradeAuthority,
    excluded: [...excluded].sort(),
    externalFeePayers: [...payers].filter((w) => !excluded.has(w)).sort(),
  };
  return ev;
}

/** For BPF upgradeable programs the Program account is [u32 tag=2][programdata pubkey]. */
function upgradeableProgramData(data?: Buffer): PublicKey | null {
  if (!data || data.length < 36 || data.readUInt32LE(0) !== 2) return null;
  return new PublicKey(data.subarray(4, 36));
}
