/**
 * Pledge service + keeper.
 *  createPledge: the keeper key creates the bet vault (authority + resolver), pays its rent.
 *  keeperTick:   house NO seed (disclosed, only if nobody doubted) -> launch -> resolve from a
 *                published evidence snapshot (sha256 in the resolve tx memo) -> settle; void
 *                after the 24 h grace if resolution never happened.
 */
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { ShipOrSlipKit } from "./kit";
import { LIMITS, readRpcUrl, type Cluster } from "./config";
import { TEMPLATES, evaluate, evidenceHash, fetchEvidence, validateSpec, type FetchDeps, type MilestoneSpec, type SolCluster } from "./milestones";
import { newPledgeId, store, type Pledge } from "./store";

export interface ServiceCtx {
  kit: ShipOrSlipKit;
  cluster: Cluster;
  keeper: Keypair;
  house?: Keypair;
  /** Seconds before commit end at which the house seeds $1 NO if nobody doubted (0 = never). */
  houseSeedLeadSecs?: number;
  fetchDeps?: FetchDeps;
  minMarketSecs?: number;
  voidGraceSecs?: number;
  log?: (msg: string) => void;
  /** Extra infra wallets (e.g. the relayer) excluded from on-chain milestone counts. */
  excludeWallets?: string[];
}

export function defaultFetchDeps(): FetchDeps {
  const conns = new Map<SolCluster, Connection>();
  return {
    githubToken: process.env.GITHUB_TOKEN || undefined,
    connectionFor: (c) => {
      if (!conns.has(c)) conns.set(c, new Connection(readRpcUrl(c), "confirmed"));
      return conns.get(c)!;
    },
  };
}

export async function createPledge(
  ctx: ServiceCtx,
  input: { spec: Omit<MilestoneSpec, "windowStartTs">; githubLogin: string; teamWallet?: string; commitSecs: number; demo?: boolean },
): Promise<Pledge> {
  const now = Math.floor(Date.now() / 1000);
  const spec: MilestoneSpec = { ...input.spec, windowStartTs: now };
  const err = validateSpec(spec);
  if (err) throw new Error(err);
  const minMarket = ctx.minMarketSecs ?? 3600;
  const marketSecs = spec.deadlineTs - (now + input.commitSecs);
  if (input.commitSecs < 60) throw new Error("doubt window must be >= 60 s");
  if (marketSecs < minMarket) throw new Error(`deadline must leave >= ${minMarket}s of trading after the doubt window`);
  if (input.teamWallet) new PublicKey(input.teamWallet);
  const id = newPledgeId(spec.repo);
  const name = `SoS ${spec.repo} ${spec.template}`;
  const r = await ctx.kit.initializeIxs({
    authority: ctx.keeper.publicKey,
    resolver: ctx.keeper.publicKey,
    name,
    commitDurationSecs: input.commitSecs,
    marketDurationSecs: marketSecs,
    minTotalUsdc: 2,
    lpBps: LIMITS.lpBps,
    voidGraceSecs: ctx.voidGraceSecs ?? LIMITS.voidGraceSecs,
  });
  const sig = await ctx.kit.send(r.ixs, [ctx.keeper]);
  const v = await ctx.kit.vaultView(r.betVault);
  const pledge: Pledge = {
    id,
    cluster: ctx.cluster,
    vault: r.betVault.toBase58(),
    spec: { ...spec, deadlineTs: v?.marketEndTs ?? spec.deadlineTs },
    title: TEMPLATES[spec.template].describe(spec),
    githubLogin: input.githubLogin,
    teamWallet: input.teamWallet,
    commitEndTs: v?.commitEndTs ?? now + input.commitSecs,
    createdAt: new Date().toISOString(),
    createdSig: sig,
    ...(input.demo ? { demo: true } : {}),
  };
  store.upsert(pledge);
  return pledge;
}

export type KeeperAction = { pledge: string; action: string; sig?: string; detail?: string; error?: string };

export async function keeperTick(ctx: ServiceCtx, now = Math.floor(Date.now() / 1000)): Promise<KeeperAction[]> {
  const out: KeeperAction[] = [];
  const log = ctx.log ?? (() => {});
  for (const p of store.pledges().filter((x) => x.cluster === ctx.cluster)) {
    const vault = new PublicKey(p.vault);
    try {
      const v = await ctx.kit.vaultView(vault, now);
      if (!v) continue;
      if (v.status === "open") {
        const lead = ctx.houseSeedLeadSecs ?? 0;
        if (ctx.house && lead > 0 && !p.houseSeedSig && v.noUsdc === 0 && v.yesUsdc > 0 && now >= v.commitEndTs - lead) {
          const sig = await ctx.kit.send(await ctx.kit.commitIxs({ signer: ctx.house.publicKey, betVault: vault, side: "no", amountUsdc: LIMITS.houseSeedUsdc }), [ctx.house]);
          store.update(p.id, { houseSeedSig: sig });
          out.push({ pledge: p.id, action: "house_seed_no", sig });
        }
      } else if (v.status === "launchable") {
        const l = await ctx.kit.launchIxs({ payer: ctx.keeper.publicKey, betVault: vault });
        const sig = await ctx.kit.send(l.ixs, [ctx.keeper]);
        store.update(p.id, { market: l.market.toBase58(), launchSig: sig });
        out.push({ pledge: p.id, action: "launch", sig, detail: l.market.toBase58() });
      } else if (v.status === "resolvable" && !p.resolution) {
        const deps = ctx.fetchDeps ?? defaultFetchDeps();
        const infra = [ctx.keeper.publicKey.toBase58(), ...(ctx.house ? [ctx.house.publicKey.toBase58()] : []), ...(ctx.excludeWallets || [])];
        const evidence = await fetchEvidence(p.spec, { ...deps, excludeWallets: [...(deps.excludeWallets || []), ...infra] });
        const verdict = evaluate(evidence);
        const hash = evidenceHash(evidence);
        const evidenceFile = store.saveEvidence(p.vault, evidence, hash);
        const sig = await ctx.kit.send(await ctx.kit.resolveIxs({ resolver: ctx.keeper.publicKey, betVault: vault, side: verdict.side, memo: `sos:resolve:${verdict.side}:sha256=${hash}` }), [ctx.keeper]);
        store.update(p.id, { resolution: { side: verdict.side, reason: verdict.reason, evidenceHash: hash, evidenceFile, resolveSig: sig, resolvedAt: new Date().toISOString() } });
        out.push({ pledge: p.id, action: `resolve_${verdict.side}`, sig, detail: verdict.reason });
      } else if (v.status === "settleable") {
        const sig = await ctx.kit.send(await ctx.kit.settleIxs({ signer: ctx.keeper.publicKey, betVault: vault }), [ctx.keeper]);
        store.update(p.id, { settleSig: sig });
        out.push({ pledge: p.id, action: "settle", sig });
      } else if (v.status === "voidable") {
        const sig = await ctx.kit.send(await ctx.kit.voidIxs({ signer: ctx.keeper.publicKey, betVault: vault }), [ctx.keeper]);
        store.update(p.id, { voidSig: sig });
        out.push({ pledge: p.id, action: "void", sig });
      }
    } catch (e) {
      out.push({ pledge: p.id, action: "error", error: String((e as Error)?.message || e).slice(0, 300) });
    }
  }
  for (const a of out) log(`${a.pledge} ${a.action} ${a.sig ?? ""} ${a.detail ?? ""} ${a.error ?? ""}`);
  return out;
}
