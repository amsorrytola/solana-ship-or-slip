import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { Providers } from "./providers";
import { NavWallet } from "@/components/NavWallet";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXTAUTH_URL || "http://localhost:3000"),
  title: "Ship-or-Slip: bet on builders",
  description: "Pledge a verifiable milestone. Doubters take the other side. The pot becomes a live pm-AMM market. Public data decides.",
};

const CLUSTER = process.env.CLUSTER || "localnet";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  // The browser talks to the chain only for wallet balances; reads go through our API.
  const rpc = process.env.NEXT_PUBLIC_RPC_URL || (CLUSTER === "localnet" ? "http://127.0.0.1:8999" : "https://api.devnet.solana.com");
  return (
    <html lang="en">
      <body>
        <Providers rpc={rpc}>
          <nav>
            <Link href="/" className="brand">Ship-or-Slip</Link>
            <Link href="/pledge/new">Pledge</Link>
            <Link href="/traction">Traction</Link>
            <Link href="/resolutions">Resolutions</Link>
            <span className="sp" />
            <span className="pill">{CLUSTER === "mainnet-beta" ? "mainnet" : `${CLUSTER} · test money`}</span>
            <NavWallet />
          </nav>
          <div className="wrap">{children}</div>
        </Providers>
      </body>
    </html>
  );
}
