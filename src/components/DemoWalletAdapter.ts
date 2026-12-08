"use client";
/**
 * Devnet demo wallet: a burner keypair kept in this browser's localStorage. Only offered when the
 * server runs DEMO_MODE=1 on devnet (see src/lib/core/demo.ts). It signs real devnet transactions
 * that the relayer then fee-pays; it never holds SOL. Not for real funds.
 */
import { BaseSignerWalletAdapter, WalletNotConnectedError, WalletReadyState, type WalletName, type TransactionOrVersionedTransaction } from "@solana/wallet-adapter-base";
import { Keypair, Transaction, VersionedTransaction, type PublicKey } from "@solana/web3.js";

const STORAGE_KEY = "sos-devnet-demo-wallet";
export const DemoWalletName = "Devnet demo wallet" as WalletName<"Devnet demo wallet">;

const ICON =
  "data:image/svg+xml;base64," +
  (typeof btoa === "function"
    ? btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#facc15"/><text x="16" y="22" font-size="16" text-anchor="middle" font-family="sans-serif" font-weight="700" fill="#111">D</text></svg>')
    : "");

export class DemoWalletAdapter extends BaseSignerWalletAdapter {
  name = DemoWalletName;
  url = "https://explorer.solana.com/?cluster=devnet";
  icon = ICON;
  supportedTransactionVersions = new Set(["legacy", 0] as const);
  private _keypair: Keypair | null = null;
  private _connecting = false;

  get publicKey(): PublicKey | null {
    return this._keypair?.publicKey ?? null;
  }
  get connecting() {
    return this._connecting;
  }
  get readyState() {
    return typeof window === "undefined" ? WalletReadyState.Unsupported : WalletReadyState.Loadable;
  }

  async connect(): Promise<void> {
    this._connecting = true;
    try {
      let secret = window.localStorage.getItem(STORAGE_KEY);
      if (!secret) {
        secret = JSON.stringify(Array.from(Keypair.generate().secretKey));
        window.localStorage.setItem(STORAGE_KEY, secret);
      }
      this._keypair = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(secret)));
      this.emit("connect", this._keypair.publicKey);
    } finally {
      this._connecting = false;
    }
  }

  async disconnect(): Promise<void> {
    this._keypair = null;
    this.emit("disconnect");
  }

  async signTransaction<T extends TransactionOrVersionedTransaction<this["supportedTransactionVersions"]>>(tx: T): Promise<T> {
    if (!this._keypair) throw new WalletNotConnectedError();
    if (tx instanceof VersionedTransaction) tx.sign([this._keypair]);
    else (tx as Transaction).partialSign(this._keypair);
    return tx;
  }
}
