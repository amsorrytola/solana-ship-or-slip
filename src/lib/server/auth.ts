/**
 * GitHub sign-in (NextAuth v4). Teams sign in so we can check they are an admin of the repo
 * they pledge on. The GitHub access token stays in the encrypted JWT (server-side only).
 * Without GITHUB_ID on localnet, a "dev" login is offered so the flow can be tested.
 */
import type { NextAuthOptions } from "next-auth";
import GitHubProvider from "next-auth/providers/github";
import CredentialsProvider from "next-auth/providers/credentials";
import { DEMO_LOGIN, demoModeEnabled, demoRepoAllowed, demoRepos } from "../core/demo";

/** Dev login: localnet only, and only when no OAuth app is configured or DEV_LOGIN=1. */
export const devAuthEnabled = () => (process.env.CLUSTER || "localnet") === "localnet" && (!process.env.GITHUB_ID || process.env.DEV_LOGIN === "1");

export const authOptions: NextAuthOptions = {
  secret: process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET || (devAuthEnabled() ? "dev-only-secret-not-for-production" : undefined),
  session: { strategy: "jwt" },
  providers: [
    ...(process.env.GITHUB_ID
      ? [GitHubProvider({ clientId: process.env.GITHUB_ID, clientSecret: process.env.GITHUB_SECRET || "", authorization: { params: { scope: "read:user" } } })]
      : []),
    ...(devAuthEnabled()
      ? [CredentialsProvider({
          id: "dev",
          name: "Dev login (localnet only)",
          credentials: { login: { label: "GitHub login", type: "text" } },
          async authorize(c) {
            const login = String(c?.login || "").trim();
            return /^[A-Za-z0-9-]{1,39}$/.test(login) ? { id: login, name: login } : null;
          },
        })]
      : []),
    ...(demoModeEnabled()
      ? [CredentialsProvider({
          id: "demo",
          name: "Devnet demo user",
          credentials: {},
          async authorize() {
            return { id: DEMO_LOGIN, name: DEMO_LOGIN };
          },
        })]
      : []),
  ],
  callbacks: {
    async jwt({ token, account, profile }) {
      if (account?.provider === "github") {
        token.accessToken = account.access_token;
        token.login = (profile as { login?: string })?.login;
        token.dev = false;
      } else if (account?.provider === "dev") {
        token.login = token.name ?? undefined;
        token.dev = true;
      } else if (account?.provider === "demo") {
        token.login = DEMO_LOGIN;
        token.demo = true;
      }
      return token;
    },
    async session({ session, token }) {
      (session as { login?: string; dev?: boolean }).login = token.login as string | undefined;
      (session as { login?: string; dev?: boolean }).dev = !!token.dev;
      (session as { demo?: boolean }).demo = !!token.demo;
      return session;
    },
  },
};

/** Is `login` (via its token) an admin of `repo`? Dev logins are trusted on localnet only. */
export async function isRepoAdmin(repo: string, token: { accessToken?: string; dev?: boolean; demo?: boolean; login?: string }): Promise<{ ok: boolean; reason?: string }> {
  if (token.demo) {
    if (!demoModeEnabled()) return { ok: false, reason: "demo login is devnet-only and DEMO_MODE is off" };
    return demoRepoAllowed(repo) ? { ok: true, reason: "devnet demo repo" } : { ok: false, reason: `the devnet demo user may only pledge on: ${demoRepos().join(", ") || "(none configured)"}` };
  }
  if (token.dev) return devAuthEnabled() ? { ok: true, reason: "dev login (localnet)" } : { ok: false, reason: "dev login disabled" };
  if (!token.accessToken) return { ok: false, reason: "not signed in with GitHub" };
  const r = await fetch(`https://api.github.com/repos/${repo}`, {
    headers: { authorization: `Bearer ${token.accessToken}`, accept: "application/vnd.github+json", "user-agent": "ship-or-slip" },
  });
  if (r.status === 404) return { ok: false, reason: "repo not found (must be public)" };
  if (!r.ok) return { ok: false, reason: `GitHub ${r.status}` };
  const j = (await r.json()) as { private?: boolean; permissions?: { admin?: boolean } };
  if (j.private) return { ok: false, reason: "repo must be public so anyone can verify the milestone" };
  return j.permissions?.admin ? { ok: true } : { ok: false, reason: "you must be an admin of this repo (opt-in only)" };
}
