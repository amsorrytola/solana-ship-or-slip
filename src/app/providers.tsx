"use client";
import { Buffer } from "buffer";
import { useMemo, type ReactNode } from "react";
import { SessionProvider } from "next-auth/react";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import "@solana/wallet-adapter-react-ui/styles.css";

if (typeof window !== "undefined") (window as unknown as { Buffer: typeof Buffer }).Buffer ??= Buffer;

export function Providers({ children, rpc }: { children: ReactNode; rpc: string }) {
  // Wallet Standard auto-detects Phantom, Solflare, Backpack...; no adapter packages needed.
  const wallets = useMemo(() => [], []);
  return (
    <SessionProvider>
      <ConnectionProvider endpoint={rpc}>
        <WalletProvider wallets={wallets} autoConnect>
          <WalletModalProvider>{children}</WalletModalProvider>
        </WalletProvider>
      </ConnectionProvider>
    </SessionProvider>
  );
}
