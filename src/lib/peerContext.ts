// ============================================================
// peerContext.ts — published growth and sector statistics for one
// company, using the shared peer rules (peers.ts). The company's own
// margin is the one on screen, so it replaces its stored value in the
// peer set; everyone else's comes from the published dataset.
// ============================================================
import { peerStats, percentileIn } from './peers';
import type { ScreenerRow } from './screener';
import type { PeerContext } from './learn/types';

export function peerContext(rows: ScreenerRow[], ticker: string | null, netMargin: number | null): PeerContext | null {
  const own = ticker ? rows.find((r) => r.ticker === ticker) : undefined;
  if (!own) return null;
  const others = own.sector ? rows.filter((r) => r.sector === own.sector && r.ticker !== own.ticker).map((r) => r.net_margin) : [];
  // Peers are counted without this company, so the median is not its own.
  const stats = peerStats(others);
  return {
    sector: own.sector, yoy: own.yoy_growth, cagr3y: own.cagr_3y,
    netMargin: stats ? { median: stats.median, n: stats.n, smallSample: stats.smallSample,
      percentile: percentileIn(netMargin, [...others, netMargin]) } : null,
  };
}
