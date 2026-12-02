/**
 * Localnet / devnet-mode helpers: our own mock USDC mint (6 dp) with a faucet key we
 * control, SOL airdrops (local validator only) and the PREDICT DAO fee ATA.
 */
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction } from "@solana/web3.js";
import {
  MINT_SIZE,
  TOKEN_PROGRAM_ID,
  createInitializeMint2Instruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
  getMinimumBalanceForRentExemptMint,
} from "@solana/spl-token";
import { SystemProgram, sendAndConfirmTransaction } from "@solana/web3.js";
import { PROTOCOL_DAO } from "@pm-amm/sdk";
import { ata } from "./kit";

export async function airdrop(conn: Connection, to: PublicKey, sol: number) {
  const sig = await conn.requestAirdrop(to, Math.round(sol * LAMPORTS_PER_SOL));
  const bh = await conn.getLatestBlockhash("confirmed");
  await conn.confirmTransaction({ signature: sig, ...bh }, "confirmed");
}

/** Create the mock USDC mint at `mint` (idempotent). `authority` is the faucet key. */
export async function ensureMockUsdc(conn: Connection, payer: Keypair, mint: Keypair, authority: PublicKey) {
  if (await conn.getAccountInfo(mint.publicKey)) return mint.publicKey;
  const lamports = await getMinimumBalanceForRentExemptMint(conn);
  const tx = new Transaction().add(
    SystemProgram.createAccount({ fromPubkey: payer.publicKey, newAccountPubkey: mint.publicKey, space: MINT_SIZE, lamports, programId: TOKEN_PROGRAM_ID }),
    createInitializeMint2Instruction(mint.publicKey, 6, authority, null),
  );
  await sendAndConfirmTransaction(conn, tx, [payer, mint], { commitment: "confirmed" });
  return mint.publicKey;
}

/** Create the DAO fee ATA for the mint (swap needs it to exist). */
export async function ensureDaoAta(conn: Connection, payer: Keypair, mint: PublicKey) {
  const daoAta = getAssociatedTokenAddressSync(mint, PROTOCOL_DAO, true);
  if (!(await conn.getAccountInfo(daoAta))) {
    await sendAndConfirmTransaction(conn, new Transaction().add(ata(payer.publicKey, PROTOCOL_DAO, mint, true)), [payer], { commitment: "confirmed" });
  }
  return daoAta;
}

/** Mint `usdc` mock USDC to `to` (creates the ATA; payer funds it). */
export function mintToIxs(payer: PublicKey, mint: PublicKey, authority: PublicKey, to: PublicKey, usdc: number) {
  return [ata(payer, to, mint), createMintToInstruction(mint, getAssociatedTokenAddressSync(mint, to), authority, Math.round(usdc * 1e6))];
}

export async function mintTo(conn: Connection, payer: Keypair, mint: PublicKey, authority: Keypair, to: PublicKey, usdc: number) {
  const tx = new Transaction().add(...mintToIxs(payer.publicKey, mint, authority.publicKey, to, usdc));
  const signers = payer.publicKey.equals(authority.publicKey) ? [payer] : [payer, authority];
  return sendAndConfirmTransaction(conn, tx, signers, { commitment: "confirmed" });
}
