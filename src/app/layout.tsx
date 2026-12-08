import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { Providers } from "./providers";
import { NavWallet } from "@/components/NavWallet";
import { demoModeEnabled } from "@/lib/core/demo";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXTAUTH_URL || "http://localhost:3000"),
  title: "Ship-or-Slip: bet on builders",
  description: "Pledge a verifiable milestone. Doubters take the other side. The pot becomes a live pm-AMM market. Public data decides.",
};

const CLUSTER = process.env.CLUSTER || "localnet";
// Render at request time so the cluster pill and the demo banner follow the server's env, not the build's.
export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  // The browser talks to the chain only for wallet balances; reads go through our API.
  const rpc = process.env.NEXT_PUBLIC_RPC_URL || (CLUSTER === "localnet" ? "http://127.0.0.1:8999" : "https://api.devnet.solana.com");
  const demo = demoModeEnabled();
  return (
    <html lang="en">
      <body>
        <Providers rpc={rpc} demo={demo}>
          <nav>
            <Link href="/" className="brand">Ship-or-Slip</Link>
            <Link href="/pledge/new">Pledge</Link>
            <Link href="/traction">Traction</Link>
            <Link href="/resolutions">Resolutions</Link>
            <span className="sp" />
            <span className="pill">{CLUSTER === "mainnet-beta" ? "mainnet" : `${CLUSTER} · test money`}</span>
            <NavWallet />
          </nav>
          {demo && (
            <div className="demo-banner">
              <b>Devnet demo mode.</b> Demo login and in-browser burner wallets, test USDC, gas paid by our relayer.
              Every stake, trade, resolution and claim is a real devnet transaction. Nothing here is mainnet or real money.
            </div>
          )}
          <div className="wrap">{children}</div>
        </Providers>
      </body>
    </html>
  );
}
