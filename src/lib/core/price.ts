/**
 * Live pm-AMM price from raw Market fields, P = Phi((y - x) / L_eff), L_eff = L0 * sqrt(T - t).
 * Reserves and L0 share one fixed-point scale, so the ratio is scale-free; the integration
 * test checks this against the on-chain launch price (`price_bps`).
 * Pure: safe to import in the browser.
 */
export interface CurveInput {
  reserveYes: string | bigint;
  reserveNo: string | bigint;
  lZero: string | bigint;
  endTs: number;
}

const SCALE = 2 ** 64;

export function capitalPhi(z: number): number {
  if (z < -8) return 0;
  if (z > 8) return 1;
  const a1 = 0.254829592, a2 = -0.284496736, a3 = 1.421413741, a4 = -1.453152027, a5 = 1.061405429, p = 0.3275911;
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + p * x);
  const erf = 1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-x * x);
  return 0.5 * (1 + sign * erf);
}

export function priceFromMarket(m: CurveInput, now: number) {
  const x = Number(BigInt(m.reserveYes)) / SCALE;
  const y = Number(BigInt(m.reserveNo)) / SCALE;
  const l0 = Number(BigInt(m.lZero)) / SCALE;
  const remaining = Math.max(1, m.endTs - now);
  const lEff = l0 * Math.sqrt(remaining);
  const price = lEff > 0 ? capitalPhi((y - x) / lEff) : 0.5;
  return { x, y, lEff, price, remaining };
}
