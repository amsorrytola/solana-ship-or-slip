import { NextResponse, type NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { authOptions, isRepoAdmin } from "@/lib/server/auth";
import { server } from "@/lib/server/context";
import { listPledgeViews, pledgeView } from "@/lib/server/views";
import { createPledge } from "@/lib/core/service";
import { RateLimiter } from "@/lib/core/relayer";
import type { MilestoneSpec } from "@/lib/core/milestones";

export const dynamic = "force-dynamic";
const perLogin = new RateLimiter(Number(process.env.PLEDGES_PER_LOGIN_PER_DAY || 5), 86_400_000);

export async function GET() {
  return NextResponse.json(await listPledgeViews());
}

export async function POST(req: NextRequest) {
  const token = await getToken({ req, secret: authOptions.secret });
  if (!token?.login) return NextResponse.json({ error: "sign in with GitHub first" }, { status: 401 });
  const body = (await req.json()) as { repo: string; template: MilestoneSpec["template"]; params: MilestoneSpec["params"]; deadlineTs: number; commitSecs: number; teamWallet?: string };
  const admin = await isRepoAdmin(body.repo, token as { accessToken?: string; dev?: boolean; demo?: boolean; login?: string });
  if (!admin.ok) return NextResponse.json({ error: admin.reason }, { status: 403 });
  if (!perLogin.take(String(token.login))) return NextResponse.json({ error: "pledge limit reached for today" }, { status: 429 });
  try {
    const p = await createPledge(server().ctx, {
      spec: { repo: body.repo, template: body.template, params: body.params, deadlineTs: Number(body.deadlineTs) },
      githubLogin: String(token.login),
      teamWallet: body.teamWallet,
      commitSecs: Number(body.commitSecs),
      demo: !!token.demo,
    });
    return NextResponse.json(await pledgeView(p));
  } catch (e) {
    return NextResponse.json({ error: String((e as Error).message || e) }, { status: 400 });
  }
}
