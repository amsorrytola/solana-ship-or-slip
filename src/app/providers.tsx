"use client";
import { Buffer } from "buffer";
import { useMemo, type ReactNode } from "react";
import { SessionProvider } from "next-auth/react";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import "@solana/wallet-adapter-react-ui/styles.css";
import { DemoWalletAdapter } from "@/components/DemoWalletAdapter";

if (typeof window !== "undefined") (window as unknown as { Buffer: typeof Buffer }).Buffer ??= Buffer;

export function Providers({ children, rpc, demo }: { children: ReactNode; rpc: string; demo?: boolean }) {
  // Wallet Standard auto-detects Phantom, Solflare, Backpack...; no adapter packages needed.
  // The burner "Devnet demo wallet" is only added when the server runs DEMO_MODE on devnet.
  const wallets = useMemo(() => (demo ? [new DemoWalletAdapter()] : []), [demo]);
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
