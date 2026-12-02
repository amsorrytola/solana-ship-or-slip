import "server-only";
import { PublicKey } from "@solana/web3.js";
import { store, type Pledge } from "../core/store";
import type { VaultView } from "../core/kit";
import { TEMPLATES } from "../core/milestones";
import { cluster, explorerAddress, explorerTx } from "../core/config";
import { server } from "./context";

export interface PledgeView extends Pledge {
  view: VaultView | null;
  templateTitle: string;
  links: { vault: string; market?: string; created: string; launch?: string; resolve?: string };
  houseSeeded: boolean;
}

export async function pledgeView(p: Pledge): Promise<PledgeView> {
  const { kit } = server();
  const view = await kit.vaultView(new PublicKey(p.vault)).catch(() => null);
  const c = cluster();
  return {
    ...p,
    view,
    templateTitle: TEMPLATES[p.spec.template].title,
    houseSeeded: !!p.houseSeedSig,
    links: {
      vault: explorerAddress(p.vault, c),
      market: p.market ? explorerAddress(p.market, c) : undefined,
      created: explorerTx(p.createdSig, c),
      launch: p.launchSig ? explorerTx(p.launchSig, c) : undefined,
      resolve: p.resolution ? explorerTx(p.resolution.resolveSig, c) : undefined,
    },
  };
}

export async function listPledgeViews(): Promise<PledgeView[]> {
  const c = cluster();
  const ps = store.pledges().filter((p) => p.cluster === c).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return Promise.all(ps.map(pledgeView));
}

/** Accountability signal: a repo's on-chain track record of pledges (for README badges, Spark/Backable DD). */
export async function repoSignal(repo: string) {
  const views = (await listPledgeViews()).filter((p) => p.spec.repo.toLowerCase() === repo.toLowerCase());
  const resolved = views.filter((p) => p.resolution);
  const shipped = resolved.filter((p) => p.resolution!.side === "yes").length;
  return {
    repo,
    cluster: cluster(),
    pledges: views.length,
    resolved: resolved.length,
    shipped,
    slipped: resolved.length - shipped,
    shipRate: resolved.length ? shipped / resolved.length : null,
    /** Market-implied odds at launch vs outcome: did the crowd believe them? */
    history: views.map((p) => ({
      id: p.id,
      milestone: p.title,
      deadline: new Date(p.spec.deadlineTs * 1000).toISOString(),
      status: p.view?.status ?? "unknown",
      launchYesOdds: p.view?.launched ? p.view.priceBps / 10_000 : null,
      liveYesPrice: p.view?.yesPrice ?? null,
      outcome: p.resolution?.side ?? null,
      evidenceSha256: p.resolution?.evidenceHash ?? null,
    })),
  };
}
