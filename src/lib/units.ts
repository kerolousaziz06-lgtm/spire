// ============================================================
// units.ts — converting statement figures between display units
// (CALCULATION_SPEC §8.2).
//
// Company figures are stored in the unit the user works in (billions by
// default), because that is what they type. So the unit is part of each
// figure's meaning, and changing it must convert the stored figures:
// 391.035 billions becomes 391,035 millions, not "391.035 millions".
// Before Phase 3C the unit was a label only and a change silently made
// every company 1,000x smaller or larger.
//
// Three kinds of figure, never mixed up:
//   - aggregate money (revenue, net income, synergies): converted;
//   - share counts: converted by the same factor, so shares x price stays
//     in the money unit and every per-share result is unchanged;
//   - per-share money (share price, offer per share): never converted.
// ============================================================
import type { CompanyField, CompanyInput } from './analysis';
import { UNIT_DIVISOR, type Units } from './settings';

/** Fields expressed per share. Never rescaled. */
export const PER_SHARE_FIELDS: ReadonlySet<CompanyField> = new Set(['sharePrice']);

/**
 * Re-express a figure in another unit. The factor is an exact power of
 * 1,000, and the product is rounded to 15 significant digits, so binary
 * noise (0.1 x 1000 = 100.00000000000001) does not accumulate across
 * changes; 15 digits is beyond what anyone types or a filing reports.
 */
export function convertUnits(value: number, from: Units, to: Units): number {
  if (from === to || !Number.isFinite(value)) return value;
  const a = UNIT_DIVISOR[from], b = UNIT_DIVISOR[to];
  const out = a > b ? value * (a / b) : value / (b / a);
  return Number(out.toPrecision(15));
}

export function convertCompanyInput(input: CompanyInput, from: Units, to: Units): CompanyInput {
  if (from === to) return input;
  const out = { ...input };
  for (const key of Object.keys(out) as CompanyField[]) {
    const v = out[key];
    if (v === null || PER_SHARE_FIELDS.has(key)) continue;
    out[key] = convertUnits(v, from, to);
  }
  return out;
}

/** The deal-model figures that are aggregates (everything else in a deal
 *  is a rate, a mix share or a per-share price). */
type MnaSideLike = { label: string; company: { netIncome: number | null; sharesOutstanding: number | null; sharePrice: number | null } };
type MnaLike = { acquirer: MnaSideLike; target: MnaSideLike; deal: { synergies: number } };

export function convertMnaState<T extends MnaLike>(s: T, from: Units, to: Units): T {
  if (from === to) return s;
  // A blank figure stays blank.
  const conv = (n: number | null) => (n === null ? null : convertUnits(n, from, to));
  const side = (x: MnaSideLike) => ({
    ...x,
    company: {
      ...x.company,
      netIncome: conv(x.company.netIncome),
      sharesOutstanding: conv(x.company.sharesOutstanding),
    },
  });
  return {
    ...s,
    acquirer: side(s.acquirer),
    target: side(s.target),
    deal: { ...s.deal, synergies: convertUnits(s.deal.synergies, from, to) },
  };
}
