/**
 * Builds an unsigned transaction for a user action. With the relayer enabled the relayer is
 * the fee payer (and pays ATA rent / a first-position rent top-up); the wallet only signs.
 * Product guardrails are enforced here: stake/pot/trade caps, team may only take YES.
 */
import { NextResponse } from "next/server";
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import type { Side, SwapDirection } from "@pm-amm/sdk";
import { server } from "@/lib/server/context";
import { store } from "@/lib/core/store";
import { LIMITS } from "@/lib/core/config";
import { BET_POSITION_RENT_LAMPORTS, topUpIx } from "@/lib/core/kit";

export const dynamic = "force-dynamic";

type Body = { action: "commit" | "swap" | "claimBet" | "refundBet" | "claimWinnings"; wallet: string; pledgeId: string; side?: Side; amountUsdc?: number; direction?: SwapDirection; amountIn?: number; minOutput?: number };

const DIRECTIONS: SwapDirection[] = ["usdcToYes", "usdcToNo", "yesToUsdc", "noToUsdc", "yesToNo", "noToYes"];

export async function POST(req: Request) {
  const b = (await req.json()) as Body;
  const { kit, relayer } = server();
  const p = store.get(b.pledgeId);
  if (!p) return NextResponse.json({ error: "unknown pledge" }, { status: 404 });
  let wallet: PublicKey;
  try {
    wallet = new PublicKey(b.wallet);
  } catch {
    return NextResponse.json({ error: "bad wallet" }, { status: 400 });
  }
  const payer = relayer ? relayer.key.publicKey : wallet;
  const vault = new PublicKey(p.vault);
  let ixs: TransactionInstruction[];
  try {
    switch (b.action) {
      case "commit": {
        const side = b.side === "no" ? "no" : "yes";
        const amt = Number(b.amountUsdc);
        if (!(amt >= LIMITS.minStakeUsdc && amt <= LIMITS.maxStakeUsdc)) throw new Error(`stake must be ${LIMITS.minStakeUsdc}-${LIMITS.maxStakeUsdc} USDC`);
        if (p.teamWallet && p.teamWallet === wallet.toBase58() && side === "no") throw new Error("the team can only take YES on its own pledge");
        const v = await kit.vaultView(vault);
        if (!v || v.status !== "open") throw new Error("the doubt window is closed");
        if (v.yesUsdc + v.noUsdc + amt > LIMITS.maxPotUsdc) throw new Error(`pot cap is ${LIMITS.maxPotUsdc} USDC`);
        ixs = await kit.commitIxs({ signer: wallet, betVault: vault, side, amountUsdc: amt, payer });
        if (relayer && !(await kit.position(vault, wallet))) {
          const sol = await kit.connection.getBalance(wallet);
          if (sol < BET_POSITION_RENT_LAMPORTS + 5000) ixs = [topUpIx(payer, wallet, BET_POSITION_RENT_LAMPORTS), ...ixs];
        }
        break;
      }
      case "swap": {
        if (!p.market) throw new Error("not launched yet");
        if (!DIRECTIONS.includes(b.direction!)) throw new Error("bad direction");
        const amountIn = Math.floor(Number(b.amountIn));
        if (!(amountIn > 0)) throw new Error("bad amount");
        if (b.direction!.startsWith("usdcTo") && amountIn > LIMITS.maxTradeUsdc * 1e6) throw new Error(`trade cap is ${LIMITS.maxTradeUsdc} USDC`);
        ixs = await kit.swapIxs({ signer: wallet, market: new PublicKey(p.market), direction: b.direction!, amountIn, minOutput: Math.max(0, Math.floor(Number(b.minOutput || 0))), payer });
        break;
      }
      case "claimBet":
        ixs = await kit.claimBetIxs({ signer: wallet, betVault: vault, payer });
        break;
      case "refundBet":
        ixs = await kit.refundBetIxs({ signer: wallet, betVault: vault, payer });
        break;
      case "claimWinnings":
        if (!p.market) throw new Error("not launched");
        ixs = await kit.claimWinningsIxs({ signer: wallet, market: new PublicKey(p.market), payer });
        break;
      default:
        throw new Error("unknown action");
    }
  } catch (e) {
    return NextResponse.json({ error: String((e as Error).message || e) }, { status: 400 });
  }
  return NextResponse.json({ tx: await kit.buildUnsigned(ixs, payer), relayed: !!relayer, feePayer: payer.toBase58() });
}
