import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { store } from "@/lib/core/store";
import { pledgeView } from "@/lib/server/views";
import { PledgeClient } from "./PledgeClient";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const p = store.get(id);
  if (!p) return {};
  const title = `Will ${p.spec.repo} ship? | Ship-or-Slip`;
  return { title, description: p.title, openGraph: { title, description: p.title }, twitter: { card: "summary_large_image", title, description: p.title } };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = store.get(id);
  if (!p) notFound();
  const initial = await pledgeView(p);
  return <PledgeClient initial={JSON.parse(JSON.stringify(initial))} cluster={process.env.CLUSTER || "localnet"} />;
}
