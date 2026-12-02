"use client";
import dynamic from "next/dynamic";

export const NavWallet = dynamic(async () => (await import("@solana/wallet-adapter-react-ui")).WalletMultiButton, { ssr: false });
