/**
 * Traction indexer. pm-AMM emits no events for bet vaults, so this parses instructions:
 * for every Ship-or-Slip vault and its market it walks getSignaturesForAddress, decodes the
 * pm-AMM instruction by IDL discriminator and reads token-balance deltas.
 *
 * Reported as four honest rows: stakers / stake volume / outside traders / swap volume + DAO
 * fees. House, keeper, relayer and team wallets are listed and excluded from user counts.
 */
import { Connection, PublicKey } from "@solana/web3.js";
import { PROTOCOL_DAO } from "@pm-amm/sdk";
import { pmAmmIxName } from "./relayer";
import { PM_AMM_PROGRAM_ID } from "./config";

export interface IndexedTx {
  sig: string;
  ts: number;
  kind: string; // bet_commit | swap | claim_bet | ...
  wallet: string;
  usdc: number; // stake for bet_commit, |USDC moved| for swap
  side?: "yes" | "no";
  daoFee: number;
  excluded: boolean;
  pledge: string;
}

export interface Traction {
  generatedAt: string;
  cluster: string;
  excludedWallets: string[];
  totals: { stakers: number; stakeUsdc: number; traders: number; swaps: number; swapUsdc: number; daoFeesUsdc: number; pledges: number; launched: number };
  /** Same numbers including house/team wallets, for transparency. */
  totalsIncludingExcluded: { wallets: number; stakeUsdc: number; swapUsdc: number };
  txs: IndexedTx[];
}

export async function indexPledges(
  conn: Connection,
  clusterName: string,
  pledges: { id: string; vault: string; market?: string; teamWallet?: string }[],
  excluded: string[],
  programId: PublicKey = PM_AMM_PROGRAM_ID,
): Promise<Traction> {
  const ex = new Set([...excluded, ...pledges.map((p) => p.teamWallet).filter(Boolean) as string[]]);
  const txs: IndexedTx[] = [];
  const seen = new Set<string>();
  for (const p of pledges) {
    for (const addr of [p.vault, p.market].filter(Boolean) as string[]) {
      const sigs = await conn.getSignaturesForAddress(new PublicKey(addr), { limit: 1000 });
      for (const s of sigs) {
        if (s.err || seen.has(s.signature)) continue;
        seen.add(s.signature);
        const tx = await conn.getTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
        if (!tx?.meta) continue;
        const keys = tx.transaction.message.staticAccountKeys;
        const daoDelta = tokenDelta(tx.meta.preTokenBalances, tx.meta.postTokenBalances, (b) => b.owner === PROTOCOL_DAO.toBase58());
        for (const ix of tx.transaction.message.compiledInstructions) {
          if (!keys[ix.programIdIndex]?.equals(programId)) continue;
          const data = Buffer.from(ix.data);
          const kind = pmAmmIxName(data);
          const wallet = keys[ix.accountKeyIndexes[0]].toBase58();
          let usdc = 0;
          let side: "yes" | "no" | undefined;
          if (kind === "bet_commit") {
            side = data[8] === 0 ? "yes" : "no";
            usdc = Number(data.readBigUInt64LE(9)) / 1e6;
          } else if (kind === "swap") {
            usdc = Math.abs(tokenDelta(tx.meta.preTokenBalances, tx.meta.postTokenBalances, (b) => b.owner === wallet && !isOutcomeMint(b.mint, tx.meta!.postTokenBalances, wallet)));
          }
          txs.push({ sig: s.signature, ts: s.blockTime ?? 0, kind, wallet, usdc, side, daoFee: kind === "swap" ? daoDelta : 0, excluded: ex.has(wallet), pledge: p.id });
        }
      }
    }
  }
  txs.sort((a, b) => b.ts - a.ts);
  const user = txs.filter((t) => !t.excluded);
  const commits = user.filter((t) => t.kind === "bet_commit");
  const swaps = user.filter((t) => t.kind === "swap");
  const allSwaps = txs.filter((t) => t.kind === "swap");
  return {
    generatedAt: new Date().toISOString(),
    cluster: clusterName,
    excludedWallets: [...ex].sort(),
    totals: {
      stakers: new Set(commits.map((t) => t.wallet)).size,
      stakeUsdc: round(commits.reduce((s, t) => s + t.usdc, 0)),
      traders: new Set(swaps.map((t) => t.wallet)).size,
      swaps: swaps.length,
      swapUsdc: round(swaps.reduce((s, t) => s + t.usdc, 0)),
      daoFeesUsdc: round(allSwaps.reduce((s, t) => s + t.daoFee, 0)),
      pledges: pledges.length,
      launched: pledges.filter((p) => p.market).length,
    },
    totalsIncludingExcluded: {
      wallets: new Set(txs.filter((t) => t.kind === "bet_commit" || t.kind === "swap").map((t) => t.wallet)).size,
      stakeUsdc: round(txs.filter((t) => t.kind === "bet_commit").reduce((s, t) => s + t.usdc, 0)),
      swapUsdc: round(allSwaps.reduce((s, t) => s + t.usdc, 0)),
    },
    txs,
  };
}

type Bal = { accountIndex: number; mint: string; owner?: string; uiTokenAmount: { amount: string } };

function tokenDelta(pre: Bal[] | null | undefined, post: Bal[] | null | undefined, pick: (b: Bal) => boolean): number {
  const before = new Map((pre || []).filter(pick).map((b) => [b.accountIndex, Number(b.uiTokenAmount.amount)]));
  let d = 0;
  for (const b of (post || []).filter(pick)) d += Number(b.uiTokenAmount.amount) - (before.get(b.accountIndex) || 0);
  for (const [i, amt] of before) if (!(post || []).some((b) => b.accountIndex === i)) d -= amt;
  return d / 1e6;
}

/** Outcome mints are the ones the wallet holds that aren't the collateral. We approximate: the
 *  collateral is the mint whose balance also changes on the DAO side, so treat the DAO's mint as collateral. */
function isOutcomeMint(mint: string, post: Bal[] | null | undefined, _wallet: string): boolean {
  const daoMint = (post || []).find((b) => b.owner === PROTOCOL_DAO.toBase58())?.mint;
  return daoMint ? mint !== daoMint : false;
}

function round(n: number) {
  return Math.round(n * 1e6) / 1e6;
}

