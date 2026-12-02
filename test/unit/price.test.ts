import { test } from "node:test";
import assert from "node:assert/strict";
import { capitalPhi, priceFromMarket } from "../../src/lib/core/price";

test("capitalPhi is a CDF", () => {
  assert.ok(Math.abs(capitalPhi(0) - 0.5) < 1e-7);
  assert.ok(Math.abs(capitalPhi(1.96) - 0.975) < 1e-3);
  assert.equal(capitalPhi(-9), 0);
});

test("price is scale-free and moves toward the scarcer reserve", () => {
  const S = 2n ** 64n;
  const m = (x: bigint, y: bigint, l: bigint) => ({ reserveYes: (x * S).toString(), reserveNo: (y * S).toString(), lZero: (l * S).toString(), endTs: 1000 });
  assert.ok(Math.abs(priceFromMarket(m(5n, 5n, 1n), 900).price - 0.5) < 1e-9);
  assert.ok(priceFromMarket(m(4n, 6n, 1n), 900).price > 0.5, "fewer YES in the pool => YES is pricier");
  const a = priceFromMarket(m(4n, 6n, 1n), 900).price;
  const b = priceFromMarket(m(40n, 60n, 10n), 900).price;
  assert.ok(Math.abs(a - b) < 1e-9);
});
