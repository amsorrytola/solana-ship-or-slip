/**
 * Cluster + key configuration shared by the app, keeper, relayer and indexer.
 * Everything is read from env (.env.local is gitignored). Mainnet is refused unless
 * ALLOW_MAINNET=1 is set explicitly.
 */
import fs from "node:fs";
import path from "node:path";
import { Keypair, PublicKey } from "@solana/web3.js";

export const PM_AMM_PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
export const DEVNET_MUSDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
export const MAINNET_USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

export type Cluster = "localnet" | "devnet" | "mainnet-beta";

export const DEFAULT_RPC: Record<Cluster, string> = {
  localnet: "http://127.0.0.1:8999",
  devnet: "https://api.devnet.solana.com",
  "mainnet-beta": "https://api.mainnet-beta.solana.com",
};

export function repoRoot(): string {
  return process.env.SOS_ROOT || process.cwd();
}

export function keysDir(): string {
  return process.env.KEYS_DIR || path.join(repoRoot(), "keys");
}

export function dataDir(): string {
  return process.env.DATA_DIR || path.join(repoRoot(), "data");
}

export function cluster(): Cluster {
  const c = (process.env.CLUSTER || process.env.NEXT_PUBLIC_CLUSTER || "localnet") as Cluster;
  if (!["localnet", "devnet", "mainnet-beta"].includes(c)) throw new Error(`unknown CLUSTER ${c}`);
  if (c === "mainnet-beta" && process.env.ALLOW_MAINNET !== "1") {
    throw new Error("CLUSTER=mainnet-beta refused: set ALLOW_MAINNET=1 only after an explicit go-ahead");
  }
  return c;
}

/**
 * RPC per cluster. .env.local may hold RPC_URL (devnet), RPC_URL_DEVNET and RPC_URL_MAINNET;
 * localnet never picks those up. The mainnet URL is used for read-only calls only.
 */
export function rpcUrl(c: Cluster = cluster()): string {
  if (c === "localnet") return process.env.LOCALNET_RPC_URL || DEFAULT_RPC.localnet;
  if (c === "devnet") return process.env.RPC_URL_DEVNET || process.env.RPC_URL || DEFAULT_RPC.devnet;
  return process.env.RPC_URL_MAINNET || DEFAULT_RPC["mainnet-beta"];
}

/** Read-only RPC for any cluster (milestone checks may read mainnet without CLUSTER=mainnet-beta). */
export function readRpcUrl(c: Cluster): string {
  if (c === "mainnet-beta") return process.env.RPC_URL_MAINNET || DEFAULT_RPC["mainnet-beta"];
  return rpcUrl(c);
}

/** Load .env.local for scripts (Next.js loads it itself). Never logs values. */
export function loadEnvLocal() {
  const file = path.join(repoRoot(), ".env.local");
  if (fs.existsSync(file) && typeof (process as { loadEnvFile?: (p: string) => void }).loadEnvFile === "function") {
    (process as unknown as { loadEnvFile: (p: string) => void }).loadEnvFile(file);
  }
}

export function loadKeypair(name: string): Keypair {
  const file = path.isAbsolute(name) ? name : path.join(keysDir(), `${name}.json`);
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))));
}

export function loadOrCreateKeypair(name: string): Keypair {
  const file = path.join(keysDir(), `${name}.json`);
  if (fs.existsSync(file)) return loadKeypair(name);
  fs.mkdirSync(keysDir(), { recursive: true, mode: 0o700 });
  const kp = Keypair.generate();
  fs.writeFileSync(file, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
  return kp;
}

/** Collateral mint per cluster. Localnet uses our own mock USDC (keys/mock-usdc-mint.json). */
export function usdcMint(c: Cluster = cluster()): PublicKey {
  if (process.env.USDC_MINT) return new PublicKey(process.env.USDC_MINT);
  if (c === "devnet") {
    // Our own devnet mock USDC (keys/mock-usdc-mint-devnet.json, faucet key = mint authority) if created
    // by scripts/devnet-setup.ts; otherwise the pm-AMM team's devnet mUSDC.
    try { return loadKeypair("mock-usdc-mint-devnet").publicKey; } catch { return DEVNET_MUSDC; }
  }
  if (c === "mainnet-beta") return MAINNET_USDC;
  return loadKeypair("mock-usdc-mint").publicKey;
}

/** Wallets that never count as users on the traction page (published on /traction). */
export function excludedWallets(): string[] {
  const list = (process.env.EXCLUDED_WALLETS || "").split(",").map((s) => s.trim()).filter(Boolean);
  for (const name of ["keeper", "relayer", "house"]) {
    try { list.push(loadKeypair(name).publicKey.toBase58()); } catch { /* key not present */ }
  }
  return [...new Set(list)];
}

export function explorerTx(sig: string, c: Cluster = cluster()): string {
  if (c === "localnet") return `https://explorer.solana.com/tx/${sig}?cluster=custom&customUrl=${encodeURIComponent(rpcUrl(c))}`;
  return `https://explorer.solana.com/tx/${sig}${c === "devnet" ? "?cluster=devnet" : ""}`;
}

export function explorerAddress(addr: string, c: Cluster = cluster()): string {
  if (c === "localnet") return `https://explorer.solana.com/address/${addr}?cluster=custom&customUrl=${encodeURIComponent(rpcUrl(c))}`;
  return `https://explorer.solana.com/address/${addr}${c === "devnet" ? "?cluster=devnet" : ""}`;
}

/** Product limits (mainnet guardrails from the design; also used on devnet/localnet). */
export const LIMITS = {
  minStakeUsdc: 1,
  maxStakeUsdc: Number(process.env.MAX_STAKE_USDC || 5),
  maxPotUsdc: Number(process.env.MAX_POT_USDC || 25),
  maxTradeUsdc: Number(process.env.MAX_TRADE_USDC || 5),
  voidGraceSecs: 24 * 3600,
  lpBps: 5000,
  houseSeedUsdc: 1,
};
