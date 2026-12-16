// ============================================================
// peers.ts — descriptive statistics over a peer group (Phase 3I).
//
// The same rules as the sector statistics in ingest/analytics.sql
// (sector_comps), so an industry median and a sector median mean the same
// kind of thing:
//
//   * only companies WITH the value are peers: n is the eligible count, not
//     the size of the group. A bank's blank EV/EBITDA is not a peer value.
//   * fewer than MIN_PEERS (3) eligible: no statistic at all.
//   * MIN_PEERS to SMALL_SAMPLE_BELOW - 1 (3 to 9): the statistic is shown
//     as a small sample, descriptive only, never used to rate a company
//     (CALCULATION_SPEC §9.9).
//   * quartiles by linear interpolation between closest ranks, exactly
//     PostgreSQL's PERCENTILE_CONT (and numpy's default 'linear').
//
// Nothing here is a benchmark or a health score: it says where a number
// sits among the companies the dataset holds, and how many there are.
// ============================================================

export const MIN_PEERS = 3;
export const SMALL_SAMPLE_BELOW = 10;

export type PeerStats = { n: number; q1: number; median: number; q3: number; smallSample: boolean };

const eligible = (values: readonly (number | null | undefined)[]): number[] =>
  values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);

/** PERCENTILE_CONT(p) over sorted values. */
function cont(sorted: number[], p: number): number {
  const pos = p * (sorted.length - 1);
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function peerStats(values: readonly (number | null | undefined)[]): PeerStats | null {
  const v = eligible(values);
  if (v.length < MIN_PEERS) return null;
  return { n: v.length, q1: cont(v, 0.25), median: cont(v, 0.5), q3: cont(v, 0.75), smallSample: v.length < SMALL_SAMPLE_BELOW };
}

/** Where `x` sits among the peers, 0 to 100: the share of OTHER peer values
 *  below it, as PERCENT_RANK does. null without a value or enough peers. */
export function percentileIn(x: number | null, values: readonly (number | null | undefined)[]): number | null {
  if (x === null || !Number.isFinite(x)) return null;
  const v = eligible(values);
  if (v.length < MIN_PEERS) return null;
  const below = v.filter((y) => y < x).length;
  return Math.round((100 * below) / (v.length - 1));
}
