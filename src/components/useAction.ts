"use client";
/**
 * build (server) -> sign (wallet) -> relay (server pays gas) or send (wallet pays).
 * The browser never needs the pm-AMM SDK.
 */
import { useCallback, useState } from "react";
import { Transaction } from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";

export function useAction() {
  const { publicKey, signTransaction, sendTransaction } = useWallet();
  const { connection } = useConnection();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; link?: string } | null>(null);

  const run = useCallback(
    async (body: Record<string, unknown>) => {
      if (!publicKey || !signTransaction) throw new Error("connect a wallet first");
      setBusy(true);
      setMsg(null);
      try {
        const b = await fetch("/api/tx", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, wallet: publicKey.toBase58() }) }).then((r) => r.json());
        if (b.error) throw new Error(b.error);
        const tx = Transaction.from(Buffer.from(b.tx, "base64"));
        let signature: string;
        let link: string | undefined;
        if (b.relayed) {
          const signed = await signTransaction(tx);
          const r = await fetch("/api/relay", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tx: signed.serialize({ requireAllSignatures: false }).toString("base64") }) }).then((r) => r.json());
          if (r.error) throw new Error(r.error);
          signature = r.signature;
          link = r.explorer;
        } else {
          signature = await sendTransaction(tx, connection);
          await connection.confirmTransaction(signature, "confirmed");
        }
        setMsg({ ok: true, text: `Done: ${signature.slice(0, 12)}…`, link });
        return signature;
      } catch (e) {
        setMsg({ ok: false, text: String((e as Error).message || e) });
        return null;
      } finally {
        setBusy(false);
      }
    },
    [publicKey, signTransaction, sendTransaction, connection],
  );
  return { run, busy, msg, wallet: publicKey?.toBase58() ?? null };
}
