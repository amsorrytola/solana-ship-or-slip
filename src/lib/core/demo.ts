/**
 * Devnet demo mode, for judges and the recorded demo. It exists because GitHub OAuth can't be
 * completed headlessly with a real account. Turned on with DEMO_MODE=1 and refused on any other
 * cluster than devnet:
 *   - a "devnet demo user" login that may pledge only on the operator's own DEMO_REPOS
 *     (the operator opts those repos in; it is not a GitHub admin check),
 *   - an in-browser burner wallet (a keypair kept in localStorage) so a browser with no
 *     extension can sign. Gas is still paid by the relayer and every transaction is real devnet.
 * Pledges created this way are flagged `demo` and labelled in the UI.
 */
export const DEMO_LOGIN = "devnet-demo-user";

export function demoModeEnabled(): boolean {
  const c = process.env.CLUSTER || process.env.NEXT_PUBLIC_CLUSTER || "localnet";
  return process.env.DEMO_MODE === "1" && c === "devnet";
}

export function demoRepos(): string[] {
  return (process.env.DEMO_REPOS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}

export function demoRepoAllowed(repo: string): boolean {
  return demoModeEnabled() && demoRepos().includes(repo.trim().toLowerCase());
}
