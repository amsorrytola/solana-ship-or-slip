/**
 * Gas relayer policy. The relayer is the fee payer for user transactions, so it must
 * refuse anything that could spend its SOL beyond fees + bounded rent:
 *
 *  - fee payer must be the relayer; every non-relayer signer must have signed already
 *  - programs allowed: pm-AMM (user-side instructions only), Associated Token Account,
 *    Compute Budget, and System transfer (rent top-up from the relayer, capped)
 *  - the relayer key may not appear in any pm-AMM instruction, nor as a token owner
 *  - per-wallet + per-IP rate limits (in memory) and a daily lamport budget
 *
 * `checkRelayable` is pure (unit-tested); `relay` simulates, co-signs and sends.
 */
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, SystemInstruction, SystemProgram, Transaction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID } from "@solana/spl-token";
import idl from "@pm-amm/sdk/idl/pm_amm.json";
import { PM_AMM_PROGRAM_ID } from "./config";
import { BET_POSITION_RENT_LAMPORTS } from "./kit";

/** pm-AMM instructions a user may run through the relayer. Keeper-only ones (init/launch/resolve) are excluded. */
export const RELAYABLE_PM_AMM_IXS = ["bet_commit", "claim_bet", "refund_bet", "swap", "claim_winnings", "settle_bet_vault", "void_bet_vault"] as const;

const IX_BY_DISC = new Map<string, string>(
  (idl as { instructions: { name: string; discriminator: number[] }[] }).instructions.map((i) => [Buffer.from(i.discriminator).toString("hex"), i.name]),
);

export function pmAmmIxName(data: Buffer | Uint8Array): string {
  return IX_BY_DISC.get(Buffer.from(data).subarray(0, 8).toString("hex")) || "unknown";
}

export interface RelayPolicy {
  relayer: PublicKey;
  programId?: PublicKey;
  maxInstructions?: number;
  maxCuLimit?: number;
  maxCuPriceMicroLamports?: number;
  /** Max lamports the relayer may transfer to the user in one tx (rent for a first bet position). */
  maxTopUpLamports?: number;
}

export interface RelayCheck {
  ok: boolean;
  reason?: string;
  /** The user wallet (first non-relayer signer) — the rate-limit key. */
  wallet?: string;
  pmAmmIxs: string[];
  topUpLamports: number;
}

export function checkRelayable(tx: Transaction, policy: RelayPolicy): RelayCheck {
  const programId = policy.programId ?? PM_AMM_PROGRAM_ID;
  const relayer = policy.relayer;
  const out: RelayCheck = { ok: false, pmAmmIxs: [], topUpLamports: 0 };
  const fail = (reason: string) => ({ ...out, ok: false, reason });

  if (!tx.feePayer || !tx.feePayer.equals(relayer)) return fail("fee payer must be the relayer");
  if (tx.instructions.length === 0) return fail("empty transaction");
  if (tx.instructions.length > (policy.maxInstructions ?? 10)) return fail("too many instructions");

  // Signers other than the relayer must have signed; there must be exactly one user signer.
  const userSigners = tx.signatures.filter((s) => !s.publicKey.equals(relayer));
  if (userSigners.length !== 1) return fail("exactly one user signer required");
  if (!userSigners[0].signature) return fail("user signature missing");
  const wallet = userSigners[0].publicKey;
  out.wallet = wallet.toBase58();

  let topUps = 0;
  for (const ix of tx.instructions) {
    const pid = ix.programId;
    if (pid.equals(ComputeBudgetProgram.programId)) {
      const kind = ix.data[0];
      if (kind === 2) {
        const units = ix.data.readUInt32LE(1);
        if (units > (policy.maxCuLimit ?? 1_400_000)) return fail("compute limit too high");
      } else if (kind === 3) {
        const price = Number(ix.data.readBigUInt64LE(1));
        if (price > (policy.maxCuPriceMicroLamports ?? 50_000)) return fail("priority fee too high");
      } else return fail("compute budget instruction not allowed");
      continue;
    }
    if (pid.equals(ASSOCIATED_TOKEN_PROGRAM_ID)) {
      // create (no data) or create_idempotent (data = [1]); keys: payer, ata, owner, mint, system, token
      if (!(ix.data.length === 0 || (ix.data.length === 1 && (ix.data[0] === 0 || ix.data[0] === 1)))) return fail("only ATA create allowed");
      if (ix.keys[2]?.pubkey.equals(relayer)) return fail("relayer may not own token accounts here");
      continue;
    }
    if (pid.equals(SystemProgram.programId)) {
      let decoded;
      try {
        if (SystemInstruction.decodeInstructionType(ix) !== "Transfer") return fail("only system transfer allowed");
        decoded = SystemInstruction.decodeTransfer(ix);
      } catch {
        return fail("bad system instruction");
      }
      if (!decoded.fromPubkey.equals(relayer) || !decoded.toPubkey.equals(wallet)) return fail("transfer must be relayer -> user");
      topUps += Number(decoded.lamports);
      continue;
    }
    if (pid.equals(programId)) {
      const name = pmAmmIxName(ix.data);
      if (!(RELAYABLE_PM_AMM_IXS as readonly string[]).includes(name)) return fail(`pm-AMM instruction ${name} not relayable`);
      if (ix.keys.some((k) => k.pubkey.equals(relayer))) return fail("relayer may not be a pm-AMM account");
      out.pmAmmIxs.push(name);
      continue;
    }
    return fail(`program ${pid.toBase58()} not allowed`);
  }
  if (out.pmAmmIxs.length === 0) return fail("no pm-AMM instruction");
  if (topUps > 0 && !out.pmAmmIxs.includes("bet_commit")) return fail("rent top-up only allowed with bet_commit");
  if (topUps > (policy.maxTopUpLamports ?? BET_POSITION_RENT_LAMPORTS + 100_000)) return fail("top-up too large");
  out.topUpLamports = topUps;
  out.ok = true;
  return out;
}

/** Fixed-window rate limiter (in memory; good enough for a single relayer instance). */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(readonly max: number, readonly windowMs: number) {}
  take(key: string, now = Date.now()): boolean {
    const arr = (this.hits.get(key) || []).filter((t) => now - t < this.windowMs);
    if (arr.length >= this.max) {
      this.hits.set(key, arr);
      return false;
    }
    arr.push(now);
    this.hits.set(key, arr);
    return true;
  }
}

export class Relayer {
  readonly perWallet = new RateLimiter(Number(process.env.RELAY_PER_WALLET_PER_HOUR || 20), 3600_000);
  readonly perIp = new RateLimiter(Number(process.env.RELAY_PER_IP_PER_HOUR || 60), 3600_000);
  private spentToday = 0;
  private day = new Date().toISOString().slice(0, 10);
  readonly dailyBudgetLamports = Number(process.env.RELAY_DAILY_BUDGET_LAMPORTS || 0.5e9);

  constructor(readonly connection: Connection, readonly key: Keypair, readonly programId: PublicKey = PM_AMM_PROGRAM_ID) {}

  async relay(serialized: Buffer, ip = "unknown"): Promise<{ signature: string; check: RelayCheck }> {
    const tx = Transaction.from(serialized);
    const check = checkRelayable(tx, { relayer: this.key.publicKey, programId: this.programId });
    if (!check.ok) throw new RelayError(400, check.reason || "rejected", check);
    if (!tx.verifySignatures(false)) throw new RelayError(400, "invalid user signature", check);
    if (!this.perWallet.take(check.wallet!)) throw new RelayError(429, "wallet rate limit", check);
    if (!this.perIp.take(ip)) throw new RelayError(429, "ip rate limit", check);
    const today = new Date().toISOString().slice(0, 10);
    if (today !== this.day) {
      this.day = today;
      this.spentToday = 0;
    }
    // Worst case cost: fee + top-up + up to 5 ATAs of rent.
    const worst = 10_000 + check.topUpLamports + 5 * 2_039_280;
    if (this.spentToday + worst > this.dailyBudgetLamports) throw new RelayError(503, "relayer daily budget exhausted", check);

    tx.partialSign(this.key);
    const sim = await this.connection.simulateTransaction(tx);
    if (sim.value.err) {
      const logs = (sim.value.logs || []).filter((l) => /Error|failed/i.test(l)).slice(-3).join(" | ");
      throw new RelayError(422, `simulation failed: ${JSON.stringify(sim.value.err)} ${logs}`, check);
    }
    const before = await this.connection.getBalance(this.key.publicKey);
    const signature = await this.connection.sendRawTransaction(tx.serialize(), { skipPreflight: true });
    await this.connection.confirmTransaction({ signature, blockhash: tx.recentBlockhash!, lastValidBlockHeight: (await this.connection.getLatestBlockhash()).lastValidBlockHeight }, "confirmed");
    const after = await this.connection.getBalance(this.key.publicKey);
    this.spentToday += Math.max(0, before - after);
    return { signature, check };
  }
}

export class RelayError extends Error {
  constructor(readonly status: number, message: string, readonly check?: RelayCheck) {
    super(message);
  }
}
