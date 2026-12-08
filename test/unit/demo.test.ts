import { test } from "node:test";
import assert from "node:assert/strict";
import { demoModeEnabled, demoRepoAllowed } from "../../src/lib/core/demo";

function withEnv(env: Record<string, string | undefined>, fn: () => void) {
  const keys = ["CLUSTER", "NEXT_PUBLIC_CLUSTER", "DEMO_MODE", "DEMO_REPOS"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];
  Object.assign(process.env, env);
  try { fn(); } finally {
    for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}

test("demo mode is devnet-only and opt-in", () => {
  withEnv({ CLUSTER: "devnet", DEMO_MODE: "1" }, () => assert.equal(demoModeEnabled(), true));
  withEnv({ CLUSTER: "devnet" }, () => assert.equal(demoModeEnabled(), false));
  withEnv({ CLUSTER: "localnet", DEMO_MODE: "1" }, () => assert.equal(demoModeEnabled(), false));
  withEnv({ CLUSTER: "mainnet-beta", DEMO_MODE: "1" }, () => assert.equal(demoModeEnabled(), false));
});

test("demo user may only pledge on operator-listed repos", () => {
  withEnv({ CLUSTER: "devnet", DEMO_MODE: "1", DEMO_REPOS: "justwasif/drift, acme/Rocket" }, () => {
    assert.equal(demoRepoAllowed("justwasif/drift"), true);
    assert.equal(demoRepoAllowed("acme/rocket"), true);
    assert.equal(demoRepoAllowed("someone/else"), false);
  });
  withEnv({ CLUSTER: "mainnet-beta", DEMO_MODE: "1", DEMO_REPOS: "justwasif/drift" }, () => assert.equal(demoRepoAllowed("justwasif/drift"), false));
});
