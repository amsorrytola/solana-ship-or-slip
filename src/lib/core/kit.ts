/**
 * Ship-or-Slip core: a thin, instruction-level wrapper over @pm-amm/sdk for the
 * 8 Bet Vault v2 instructions plus swap / claim_winnings on the launched market.
 *
 * Everything returns TransactionInstruction[] (never signs), so the same builders
 * serve three signers: the keeper (server key), the gas relayer (fee payer) and a
 * browser wallet. `send()` is a small helper for server-held keys.
 */
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { PmAmmClient, PROTOCOL_DAO, randomU48, decodeName } from "@pm-amm/sdk";
import type { BetVaultAccount, MarketAccount, Side, SwapDirection } from "@pm-amm/sdk";
import { PM_AMM_PROGRAM_ID } from "./config";
import { priceFromMarket } from "./price";

export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export const CU_DEFAULT = 400_000;
export const CU_HEAVY = 1_400_000;
/** BetPosition rent (0.001622 SOL measured); the relayer may top this up for a first commit. */
export const BET_POSITION_RENT_LAMPORTS = 1_621_680;

export type VaultStatus =
  | "open" // commit (doubt) window running
  | "launchable" // window closed, two-sided, >= min_total
  | "refundable" // window closed, cannot launch (one-sided or below min): refund_bet
  | "trading" // market live
  | "resolvable" // market ended, resolver may resolve
  | "voidable" // market ended + void grace elapsed, anyone may void
  | "settleable" // market resolved, settle_bet_vault pending (permissionless)
  | "settled" // winners claim_bet; outsiders claim_winnings
  | "voided"; // everyone claim_bet for a pro-rata refund

export interface VaultView {
  address: string;
  name: string;
  authority: string;
  resolver: string;
  collateralMint: string;
  commitEndTs: number;
  marketEndTs: number;
  yesUsdc: number;
  noUsdc: number;
  commitCount: number;
  minTotalUsdc: number;
  lpBps: number;
  launched: boolean;
  priceBps: number;
  market: string | null;
  settled: boolean;
  voided: boolean;
  winningSide: "yes" | "no" | null;
  payoutPoolUsdc: number;
  voidGraceSecs: number;
  status: VaultStatus;
  /** Live YES price 0..1 once launched (from reserves), else implied by stakes. */
  yesPrice: number;
  marketResolved: boolean;
}

const usd = (raw: { toString(): string } | bigint | number) => Number(raw.toString()) / 1e6;
const raw = (human: number) => Math.round(human * 1e6);

export class ShipOrSlipKit {
  readonly client: PmAmmClient;

  constructor(readonly connection: Connection, readonly usdcMint: PublicKey, readonly programId: PublicKey = PM_AMM_PROGRAM_ID) {
    this.client = PmAmmClient.readOnly(connection, programId, usdcMint);
  }

  // ---------------------------------------------------------------- reads
  async fetchVault(vault: PublicKey): Promise<BetVaultAccount | null> {
    return this.client.fetchBetVault(vault);
  }

  async fetchMarket(market: PublicKey): Promise<MarketAccount | null> {
    return this.client.fetchMarket(market);
  }

  async vaultView(vault: PublicKey, now = Math.floor(Date.now() / 1000)): Promise<VaultView | null> {
    const v = await this.fetchVault(vault);
    if (!v) return null;
    const launched = v.launched;
    const market = launched ? await this.fetchMarket(v.market) : null;
    return toVaultView(vault, v, market, now);
  }

  async position(vault: PublicKey, owner: PublicKey) {
    const p = await this.client.fetchBetPosition(vault, owner);
    return p ? { yesUsdc: usd(p.yesAmount), noUsdc: usd(p.noAmount) } : null;
  }

  async usdcBalance(owner: PublicKey): Promise<number> {
    try {
      const r = await this.connection.getTokenAccountBalance(getAssociatedTokenAddressSync(this.usdcMint, owner, true));
      return Number(r.value.amount) / 1e6;
    } catch {
      return 0;
    }
  }

  /** YES/NO outcome-token + USDC balances of `owner` on a launched market. */
  async marketBalances(market: PublicKey, owner: PublicKey) {
    const bal = async (mint: PublicKey) => {
      try {
        const r = await this.connection.getTokenAccountBalance(getAssociatedTokenAddressSync(mint, owner, true));
        return Number(r.value.amount);
      } catch {
        return 0;
      }
    };
    return {
      yes: await bal(this.client.yesMint(market)),
      no: await bal(this.client.noMint(market)),
      usdc: await bal(this.usdcMint),
    };
  }

  // ---------------------------------------------------------------- builders
  /** initialize_bet_vault. `authority` signs and pays the vault rent (~0.0072 SOL). */
  async initializeIxs(p: {
    authority: PublicKey;
    name: string;
    commitDurationSecs: number;
    marketDurationSecs: number;
    minTotalUsdc: number;
    lpBps?: number;
    resolver?: PublicKey;
    allowlist?: PublicKey[];
    voidGraceSecs?: number;
    vaultId?: number;
  }): Promise<{ ixs: TransactionInstruction[]; vaultId: number; betVault: PublicKey }> {
    const vaultId = p.vaultId ?? randomU48();
    const ix = await this.client.ix.initializeBetVault({
      authority: p.authority,
      vaultId,
      name: truncateUtf8(p.name, 64),
      commitDurationSecs: p.commitDurationSecs,
      marketDurationSecs: p.marketDurationSecs,
      minTotal: raw(p.minTotalUsdc),
      lpBps: p.lpBps ?? 5000,
      resolver: p.resolver,
      allowlist: p.allowlist,
      voidGraceSecs: p.voidGraceSecs,
      collateralMint: this.usdcMint,
    });
    return { ixs: [cu(CU_DEFAULT), ix], vaultId, betVault: this.client.betVaultPda(vaultId) };
  }

  /** bet_commit. `payer` (relayer or the signer) funds the USDC ATA if missing. */
  async commitIxs(p: { signer: PublicKey; betVault: PublicKey; side: Side; amountUsdc: number; payer?: PublicKey }) {
    const payer = p.payer ?? p.signer;
    return [
      cu(CU_DEFAULT),
      ata(payer, p.signer, this.usdcMint),
      await this.client.ix.betCommit({ signer: p.signer, betVault: p.betVault, side: p.side, amount: raw(p.amountUsdc), collateralMint: this.usdcMint }),
    ];
  }

  /** launch_bet_vault (authority or resolver only). Payer funds ~0.041 SOL of market rent. */
  async launchIxs(p: { payer: PublicKey; betVault: PublicKey; marketId?: number }) {
    const marketId = p.marketId ?? randomU48();
    const ix = await this.client.ix.launchBetVault({ payer: p.payer, betVault: p.betVault, marketId, collateralMint: this.usdcMint });
    return { ixs: [cu(CU_HEAVY), ix], marketId, market: this.client.marketPda(marketId) };
  }

  /** resolve_bet_vault (resolver only, after market end). Optional memo commits the evidence hash on-chain. */
  async resolveIxs(p: { resolver: PublicKey; betVault: PublicKey; side: Side; memo?: string }) {
    const v = await this.mustVault(p.betVault);
    const ixs = [cu(CU_DEFAULT), await this.client.ix.resolveBetVault({ resolver: p.resolver, betVault: p.betVault, market: v.market, side: p.side })];
    if (p.memo) ixs.push(memo(p.memo, p.resolver));
    return ixs;
  }

  /** settle_bet_vault (permissionless, after resolve). */
  async settleIxs(p: { signer: PublicKey; betVault: PublicKey }) {
    const v = await this.mustVault(p.betVault);
    return [cu(CU_DEFAULT), await this.client.ix.settleBetVault({ signer: p.signer, betVault: p.betVault, market: v.market, collateralMint: this.usdcMint })];
  }

  /** void_bet_vault (permissionless, after market end + void grace, if never resolved). */
  async voidIxs(p: { signer: PublicKey; betVault: PublicKey }) {
    const v = await this.mustVault(p.betVault);
    return [cu(CU_DEFAULT), await this.client.ix.voidBetVault({ signer: p.signer, betVault: p.betVault, market: v.market, collateralMint: this.usdcMint })];
  }

  /** claim_bet: winners after settle, everyone pro-rata after void. Closes the position. */
  async claimBetIxs(p: { signer: PublicKey; betVault: PublicKey; payer?: PublicKey }) {
    return [
      cu(CU_DEFAULT),
      ata(p.payer ?? p.signer, p.signer, this.usdcMint),
      await this.client.ix.claimBet({ signer: p.signer, betVault: p.betVault, collateralMint: this.usdcMint }),
    ];
  }

  /** refund_bet: full refund when the vault cannot launch (one-sided / below min). */
  async refundBetIxs(p: { signer: PublicKey; betVault: PublicKey; payer?: PublicKey }) {
    return [
      cu(CU_DEFAULT),
      ata(p.payer ?? p.signer, p.signer, this.usdcMint),
      await this.client.ix.refundBet({ signer: p.signer, betVault: p.betVault, collateralMint: this.usdcMint }),
    ];
  }

  /** swap on the launched market. Amounts are raw 6-dp units. Creates YES/NO/USDC + fee ATAs with `payer`. */
  async swapIxs(p: { signer: PublicKey; market: PublicKey; direction: SwapDirection; amountIn: number; minOutput: number; payer?: PublicKey }) {
    const payer = p.payer ?? p.signer;
    const m = await this.mustMarket(p.market);
    const ixs = [
      cu(CU_HEAVY),
      ata(payer, p.signer, this.usdcMint),
      ata(payer, p.signer, this.client.yesMint(p.market)),
      ata(payer, p.signer, this.client.noMint(p.market)),
      ata(payer, PROTOCOL_DAO, m.collateralMint, true),
    ];
    if (!m.authority.equals(p.signer)) ixs.push(ata(payer, m.authority, m.collateralMint, true));
    ixs.push(
      await this.client.ix.swap({
        signer: p.signer,
        market: p.market,
        direction: p.direction,
        amountIn: p.amountIn,
        minOutput: p.minOutput,
        creatorAuthority: m.authority,
        collateralMint: m.collateralMint,
      }),
    );
    return ixs;
  }

  /** claim_winnings for outside traders after the market resolves. */
  async claimWinningsIxs(p: { signer: PublicKey; market: PublicKey; payer?: PublicKey }) {
    const payer = p.payer ?? p.signer;
    return [
      cu(CU_DEFAULT),
      ata(payer, p.signer, this.usdcMint),
      ata(payer, p.signer, this.client.yesMint(p.market)),
      ata(payer, p.signer, this.client.noMint(p.market)),
      await this.client.ix.claimWinnings({ signer: p.signer, market: p.market }),
    ];
  }

  /** Fee-aware quote for a USDC buy (2% fee off the input), using the live curve. */
  async quoteBuy(market: PublicKey, side: Side, usdcIn: number, now = Math.floor(Date.now() / 1000)) {
    const m = await this.mustMarket(market);
    const { estimateSwapOutput } = await import("@pm-amm/sdk/math");
    const st = marketCurve(m, now);
    const est = estimateSwapOutput(st.x, st.y, st.lEff, usdcIn * 0.98, side);
    return { tokensOut: est.output, priceAfter: est.priceAfter, priceBefore: st.price, priceImpact: est.priceImpact };
  }

  // ---------------------------------------------------------------- send (server keys)
  async send(ixs: TransactionInstruction[], signers: Keypair[], feePayer: Keypair = signers[0]): Promise<string> {
    const uniq = [feePayer, ...signers.filter((s) => !s.publicKey.equals(feePayer.publicKey))];
    for (let i = 1; ; i++) {
      try {
        const tx = new Transaction().add(...ixs);
        tx.feePayer = feePayer.publicKey;
        return await sendAndConfirmTransaction(this.connection, tx, uniq, { commitment: "confirmed" });
      } catch (e) {
        const msg = String((e as Error)?.message || e);
        if (i >= 5 || !/429|Too Many Requests|rate limit|block height exceeded|Blockhash not found/i.test(msg)) throw e;
        await new Promise((r) => setTimeout(r, 1500 * i));
      }
    }
  }

  /** Unsigned tx (base64) with `feePayer` set, for a wallet (and optionally the relayer) to sign. */
  async buildUnsigned(ixs: TransactionInstruction[], feePayer: PublicKey): Promise<string> {
    const tx = new Transaction().add(...ixs);
    tx.feePayer = feePayer;
    tx.recentBlockhash = (await this.connection.getLatestBlockhash("confirmed")).blockhash;
    return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
  }

  private async mustVault(v: PublicKey) {
    const a = await this.fetchVault(v);
    if (!a) throw new Error(`bet vault ${v.toBase58()} not found`);
    return a;
  }

  private async mustMarket(m: PublicKey) {
    const a = await this.fetchMarket(m);
    if (!a) throw new Error(`market ${m.toBase58()} not found`);
    return a;
  }
}

// ------------------------------------------------------------------ pure helpers
export function cu(units: number) {
  return ComputeBudgetProgram.setComputeUnitLimit({ units });
}

export function ata(payer: PublicKey, owner: PublicKey, mint: PublicKey, offCurve = false) {
  return createAssociatedTokenAccountIdempotentInstruction(payer, getAssociatedTokenAddressSync(mint, owner, offCurve), owner, mint);
}

export function memo(text: string, signer?: PublicKey) {
  return new TransactionInstruction({
    programId: MEMO_PROGRAM_ID,
    keys: signer ? [{ pubkey: signer, isSigner: true, isWritable: false }] : [],
    data: Buffer.from(text, "utf8"),
  });
}

export function topUpIx(from: PublicKey, to: PublicKey, lamports: number) {
  return SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports });
}

export function truncateUtf8(s: string, maxBytes: number): string {
  let out = s;
  while (Buffer.byteLength(out, "utf8") > maxBytes) out = out.slice(0, -1);
  return out;
}

export function marketCurve(m: MarketAccount, now: number) {
  return priceFromMarket(
    { reserveYes: m.reserveYes.toString(), reserveNo: m.reserveNo.toString(), lZero: m.lZero.toString(), endTs: Number(m.endTs.toString()) },
    now,
  );
}

export function toVaultView(address: PublicKey, v: BetVaultAccount, m: MarketAccount | null, now: number): VaultView {
  const commitEndTs = Number(v.commitEndTs.toString());
  const marketEndTs = Number(v.marketEndTs.toString());
  const yes = usd(v.yesTotal);
  const no = usd(v.noTotal);
  const grace = Number(v.voidGraceSecs.toString());
  const marketResolved = !!m?.resolved;
  let status: VaultStatus;
  if (v.voided) status = "voided";
  else if (v.settled) status = "settled";
  else if (!v.launched) {
    if (now < commitEndTs) status = "open";
    else status = yes > 0 && no > 0 && yes + no >= usd(v.minTotal) ? "launchable" : "refundable";
  } else if (marketResolved) status = "settleable";
  else if (now < marketEndTs) status = "trading";
  else if (now >= marketEndTs + grace) status = "voidable";
  else status = "resolvable";
  const implied = yes + no > 0 ? yes / (yes + no) : 0.5;
  const yesPrice = m && !marketResolved ? marketCurve(m, Math.min(now, marketEndTs - 1)).price : v.launched ? v.priceBps / 10_000 : implied;
  return {
    address: address.toBase58(),
    name: decodeName(v.name),
    authority: v.authority.toBase58(),
    resolver: v.resolver.toBase58(),
    collateralMint: v.collateralMint.toBase58(),
    commitEndTs,
    marketEndTs,
    yesUsdc: yes,
    noUsdc: no,
    commitCount: v.commitCount,
    minTotalUsdc: usd(v.minTotal),
    lpBps: v.lpBps,
    launched: v.launched,
    priceBps: v.priceBps,
    market: v.launched ? v.market.toBase58() : null,
    settled: v.settled,
    voided: v.voided,
    winningSide: v.winningSide === 1 ? "yes" : v.winningSide === 2 ? "no" : null,
    payoutPoolUsdc: usd(v.payoutPool),
    voidGraceSecs: grace,
    status,
    yesPrice,
    marketResolved,
  };
}
