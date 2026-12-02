import { test } from "node:test";
import assert from "node:assert/strict";
import { Connection } from "@solana/web3.js";
import { canonicalJson, evaluate, evidenceHash, fetchEvidence, validateSpec, type Evidence, type MilestoneSpec } from "../../src/lib/core/milestones";

const T0 = 1_765_000_000;
const spec = (over: Partial<MilestoneSpec> = {}): MilestoneSpec => ({ template: "release_ci", repo: "acme/rocket", params: {}, windowStartTs: T0, deadlineTs: T0 + 86_400, ...over });
const ev = (s: MilestoneSpec, data: Record<string, unknown>): Evidence => ({ spec: s, fetchedAt: "2026-12-05T00:00:00Z", sources: [], data });

test("canonical JSON is key-order independent and the hash is stable", () => {
  assert.equal(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] }), '{"a":[{"c":3,"d":2}],"b":1}');
  const s = spec();
  assert.equal(evidenceHash(ev(s, { x: 1, y: 2 })), evidenceHash(ev(s, { y: 2, x: 1 })));
  assert.match(evidenceHash(ev(s, {})), /^[0-9a-f]{64}$/);
});

test("release_ci needs a release in the window with every check green", () => {
  const s = spec();
  const rel = (publishedTs: number, conclusions: (string | null)[], draft = false) => ({ tag: "v1.0.0", publishedTs, draft, checks: conclusions.map((c, i) => ({ name: `ci${i}`, status: c ? "completed" : "in_progress", conclusion: c })) });
  assert.equal(evaluate(ev(s, { releases: [rel(T0 + 10, ["success", "skipped"])] })).side, "yes");
  assert.equal(evaluate(ev(s, { releases: [rel(T0 + 10, ["success", "failure"])] })).side, "no");
  assert.equal(evaluate(ev(s, { releases: [rel(T0 + 10, [])] })).side, "no", "no CI at all does not count");
  assert.equal(evaluate(ev(s, { releases: [rel(T0 + 10, [null])] })).side, "no", "pending CI does not count");
  assert.equal(evaluate(ev(s, { releases: [rel(T0 - 10, ["success"])] })).side, "no", "release before the pledge does not count");
  assert.equal(evaluate(ev(s, { releases: [rel(T0 + 10, ["success"], true)] })).side, "no", "drafts do not count");
  assert.equal(evaluate(ev(spec({ params: { tagPrefix: "v2" } }), { releases: [rel(T0 + 10, ["success"])] })).side, "no");
});

test("program_deployed needs executable + deploy in window + README mention", () => {
  const s = spec({ template: "program_deployed", params: { programId: "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y", cluster: "mainnet-beta" } });
  assert.equal(evaluate(ev(s, { executable: true, deploySlotTs: T0 + 5, readmeMentions: true })).side, "yes");
  assert.equal(evaluate(ev(s, { executable: true, deploySlotTs: T0 - 5, readmeMentions: true })).side, "no");
  assert.equal(evaluate(ev(s, { executable: true, deploySlotTs: T0 + 5, readmeMentions: false })).side, "no");
  assert.equal(evaluate(ev(s, { executable: false, deploySlotTs: T0 + 5, readmeMentions: true })).side, "no");
});

test("program_users counts outside wallets against the threshold", () => {
  const s = spec({ template: "program_users", params: { programId: "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y", cluster: "devnet", minWallets: 3 } });
  assert.equal(evaluate(ev(s, { externalFeePayers: ["a", "b", "c"] })).side, "yes");
  assert.equal(evaluate(ev(s, { externalFeePayers: ["a", "b"] })).side, "no");
});

test("validateSpec rejects bad input", () => {
  assert.equal(validateSpec(spec()), null);
  assert.match(validateSpec(spec({ repo: "nope" }))!, /owner\/name/);
  assert.match(validateSpec(spec({ deadlineTs: T0 - 1 }))!, /deadline/);
  assert.match(validateSpec(spec({ template: "program_users", params: { programId: "x", cluster: "devnet", minWallets: 3 } }))!, /programId/);
  assert.match(validateSpec(spec({ template: "program_users", params: { programId: "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y", cluster: "devnet", minWallets: 1 } }))!, /minWallets/);
});

test("fetchEvidence(release_ci) reads releases + check runs through an injected fetch", async () => {
  const calls: string[] = [];
  const fakeFetch = (async (url: string) => {
    calls.push(url);
    const body = url.includes("/releases")
      ? [{ tag_name: "v1.0.0", published_at: new Date((T0 + 60) * 1000).toISOString(), draft: false, prerelease: false }, { tag_name: "v0.9.0", published_at: new Date((T0 - 60) * 1000).toISOString(), draft: false, prerelease: false }]
      : { check_runs: [{ name: "test", status: "completed", conclusion: "success" }] };
    return new Response(JSON.stringify(body), { status: 200 });
  }) as unknown as typeof fetch;
  const e = await fetchEvidence(spec(), { fetch: fakeFetch, connectionFor: () => new Connection("http://127.0.0.1:1") });
  assert.equal(calls.length, 2, "check runs fetched only for the in-window release");
  assert.equal(evaluate(e).side, "yes");
  assert.equal(e.sources.length, 2);
});
