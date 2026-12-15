// ============================================================
// risk.ts — portfolio risk statistics (analytic, not simulated).
//
// Phase 3G: these now describe exactly the portfolio the simulation runs
// for its first year, held at the target (starting) weights — which, with
// annual rebalancing, is every year. Under the lognormal model
// (montecarlo.ts) each asset's growth G_i = 1 + R_i has
//   E[G_i] = 1 + m_i
//   Cov(G_i, G_j) = E[G_i]·E[G_j]·(exp(ρ_ij σ_i σ_j) − 1)
// with σ the volatility of log returns and ρ the correlation of log
// returns. So the one-year portfolio return has mean Σ wᵢmᵢ and variance
// wᵀCw exactly. Before Phase 3G the panel used √(wᵀΣw) with log
// volatilities: neither the simple-return nor the log-return volatility of
// the portfolio the simulation produced.
// ============================================================
import { ASSET_BY_ID, correlationMatrix, statsFor, type Holding } from './assets';
import { DEFAULT_ASSUMPTIONS, type Assumptions } from './settings';
import { mulberry32 } from './montecarlo';

export type RiskProfile = {
  /** Expected (arithmetic) one-year return at the target weights. */
  expReturn: number;
  /** Standard deviation of the one-year simple return at target weights. */
  volatility: number;
  /** (expReturn − risk-free) / volatility: ex ante, from assumptions. */
  sharpe: number;
  volatilityLevel: number;
  sharpeLevel: number;
  /** The pre-3G figure √(wᵀΣw) on log volatilities. Kept only because the
   *  Ledger retirement projection (Phase 3H) reads it as its σ input. */
  legacyLogVolatility: number;
};

/** Exact one-year covariance of simple returns, from arithmetic means,
 *  log volatilities and log-return correlations. Positive semi-definite
 *  whenever the correlation matrix is (it is a true covariance). */
export function simpleCovariance(arithMean: number[], logVol: number[], corr: number[][]): number[][] {
  return arithMean.map((mi, i) => arithMean.map((mj, j) =>
    (1 + mi) * (1 + mj) * Math.expm1(corr[i][j] * logVol[i] * logVol[j])));
}

function moments(ids: string[], assumptions: Assumptions) {
  const stats = ids.map((id) => statsFor(ASSET_BY_ID[id], assumptions.assetOverrides));
  const m = stats.map((s) => s.expReturn);
  const s = stats.map((x) => x.volatility);
  const corr = correlationMatrix(ids);
  return { m, s, corr, cov: simpleCovariance(m, s, corr) };
}

function quad(w: number[], M: number[][]): number {
  let v = 0;
  for (let i = 0; i < w.length; i++) for (let j = 0; j < w.length; j++) v += w[i] * w[j] * M[i][j];
  return v;
}

export function computeRiskProfile(
  holdings: Holding[],
  assumptions: Assumptions = DEFAULT_ASSUMPTIONS
): RiskProfile {
  const active = holdings.filter((h) => h.dollars > 0 && ASSET_BY_ID[h.assetId]);
  const total = active.reduce((s, h) => s + h.dollars, 0);
  if (total === 0 || active.length === 0) {
    return { expReturn: 0, volatility: 0, sharpe: 0, volatilityLevel: 0, sharpeLevel: 0, legacyLogVolatility: 0 };
  }
  const ids = active.map((h) => h.assetId);
  const w = active.map((h) => h.dollars / total);
  const { m, s, corr, cov } = moments(ids, assumptions);
  const expReturn = w.reduce((acc, wi, i) => acc + wi * m[i], 0);
  // Variance cannot be negative; Math.max only absorbs rounding at zero.
  const volatility = Math.sqrt(Math.max(quad(w, cov), 0));
  // Same operations in the same order as before Phase 3G, so the Ledger
  // receives exactly the number it did (not just to rounding).
  let logVariance = 0;
  for (let i = 0; i < w.length; i++)
    for (let j = 0; j < w.length; j++) logVariance += w[i] * w[j] * s[i] * s[j] * corr[i][j];
  const legacyLogVolatility = Math.sqrt(Math.max(logVariance, 0));
  // A riskless portfolio has no Sharpe ratio; 0 here is drawn as an empty
  // bar and the interface labels it.
  const sharpe = volatility > 0 ? (expReturn - assumptions.riskFreeRate) / volatility : 0;
  return {
    expReturn, volatility, sharpe, legacyLogVolatility,
    volatilityLevel: Math.min(1, volatility / 0.25),
    sharpeLevel: Math.min(1, Math.max(0, sharpe / 1.5)),
  };
}

// ============================================================
// Risk-return frontier: an APPROXIMATION from sampled portfolios.
//
// Long-only, fully invested weights (each ≥ 0, summing to 1). The sample
// is every single-asset portfolio (the corners), every pair in 10% steps
// (the edges), and seeded random mixes. Each point uses the same exact
// one-year moments as the risk panel. The line is the non-dominated set
// of the sample (including your portfolio): no plotted point has less
// risk and more return than a point on it. It is not an optimised
// frontier: unsampled mixes can beat it slightly.
// ============================================================
export type FrontierPoint = { risk: number; ret: number };
export const FRONTIER_SEED = 20260;

export type Frontier = {
  cloud: FrontierPoint[];
  current: FrontierPoint | null;
  /** Non-dominated sampled portfolios, by rising risk. */
  envelope: FrontierPoint[];
  /** Weights of each cloud point, same order (for tests). */
  weights: number[][];
  sampleCount: number;
};

export function nonDominated(points: FrontierPoint[]): FrontierPoint[] {
  const sorted = points.slice().sort((a, b) => a.risk - b.risk || b.ret - a.ret);
  const out: FrontierPoint[] = [];
  let best = -Infinity;
  for (const p of sorted) if (p.ret > best + 1e-12) { out.push(p); best = p.ret; }
  return out;
}

export function computeFrontier(
  holdings: Holding[],
  samples = 800,
  assumptions: Assumptions = DEFAULT_ASSUMPTIONS
): Frontier {
  const active = holdings.filter((h) => h.dollars > 0 && ASSET_BY_ID[h.assetId]);
  const ids = active.map((h) => h.assetId);
  const n = ids.length;
  if (n === 0) return { cloud: [], current: null, envelope: [], weights: [], sampleCount: 0 };
  const { m, cov } = moments(ids, assumptions);
  const point = (w: number[]): FrontierPoint => ({
    risk: Math.sqrt(Math.max(quad(w, cov), 0)),
    ret: w.reduce((acc, wi, i) => acc + wi * m[i], 0),
  });
  const total = active.reduce((s, h) => s + h.dollars, 0);
  const current = point(active.map((h) => h.dollars / total));
  if (n === 1) return { cloud: [current], current, envelope: [current], weights: [[1]], sampleCount: 1 };

  const weights: number[][] = [];
  for (let i = 0; i < n; i++) weights.push(ids.map((_, k) => (k === i ? 1 : 0)));
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++)
      for (let t = 1; t <= 9; t++) weights.push(ids.map((_, k) => (k === i ? t / 10 : k === j ? 1 - t / 10 : 0)));
  const rand = mulberry32(FRONTIER_SEED);
  for (let s = 0; s < samples; s++) {
    // Uniform on the simplex: normalised exponentials (Dirichlet(1, …, 1)).
    const raw = ids.map(() => -Math.log(1 - rand()));
    const sum = raw.reduce((a, b) => a + b, 0);
    weights.push(raw.map((x) => x / sum));
  }
  const cloud = weights.map(point);
  return { cloud, current, envelope: nonDominated([...cloud, current]), weights, sampleCount: cloud.length };
}
