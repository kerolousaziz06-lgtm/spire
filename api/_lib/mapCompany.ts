// api/_lib/mapCompany.ts
//
// Turns rows from the ingest database into the CompanyInput shape Vantage
// already collects by hand. Pure: no database, no HTTP, no Vercel. That is
// deliberate -- it is the half worth testing, and it is testable only if it
// does not need a serverless runtime to run.
//
// The type is imported TYPE-ONLY, so it is erased at compile time and adds
// no runtime dependency in either direction. It also means the contract is
// checked by the compiler rather than by two lists kept in sync by hand,
// which was the main argument for keeping ingest in this repo at all.
import type { CompanyInput } from '../../src/lib/analysis';

/** One concept as stored: a value and the date it is "as of". */
export type FactRow = {
  concept: string;
  value: string | number;
  as_of: string;
  /** 'ttm' | 'annual' | 'instant' -- which source answered. */
  basis?: string;
};

export type MarketRow = {
  price: string | number | null;
  as_of: string;
  age_days: number;
} | null;

// concept name in the database -> field name in CompanyInput.
// Every CompanyInput field except sharePrice, which is in no filing.
const CONCEPT_TO_FIELD: Record<string, keyof CompanyInput> = {
  revenue: 'revenue',
  gross_profit: 'grossProfit',
  operating_income: 'operatingIncome',
  net_income: 'netIncome',
  interest_expense: 'interestExpense',
  total_assets: 'totalAssets',
  current_assets: 'currentAssets',
  inventory: 'inventory',
  cash: 'cash',
  total_liabilities: 'totalLiabilities',
  current_liabilities: 'currentLiabilities',
  total_debt: 'totalDebt',
  shareholders_equity: 'shareholdersEquity',
  operating_cash_flow: 'operatingCashFlow',
  capex: 'capex',
  depreciation_amortization: 'depreciationAmortization',
  shares_outstanding: 'sharesOutstanding',
};

// A figure this far behind the company's reference date is left BLANK
// rather than returned. The same 400 days, measured from the same reference
// date (schema.sql company_reference), governs the Screener's SQL and the
// resolver (ingest/resolver.py STALE_DAYS); change all three together. Measured cause: Apple stopped tagging
// interest expense after FY2023 while everything else runs to 2026, and
// ROIC derives its effective tax rate from it -- so returning the 2023
// figure beside 2026 income yields a confidently wrong ROIC. Blank makes
// Vantage skip the metric and name the missing field, which is the
// behaviour it already implements.
export const STALE_DAYS = 400;

export type Blanked = { field: keyof CompanyInput; reason: string };

/** schema.sql concept_resolution: how ingest/resolver.py chose each tag. */
export type ResolutionRow = {
  concept: string;
  tag: string | null;
  method: string;
  note: string;
};
export type SourceNote = { tag: string; method: string; note: string };

export type CompanyPayload = {
  ticker: string;
  name: string;
  cik: string;
  sic: string | null;
  /** Other listed common-share classes of the same company (Phase 3I).
   *  Absent for a single-class company. The price is the primary class's. */
  otherTickers?: string[];
  input: CompanyInput;
  meta: {
    asOf: Partial<Record<keyof CompanyInput, string>>;
    blanked: Blanked[];
    /** Figures computed from an accounting identity rather than filed. */
    derived: { field: keyof CompanyInput; from: string }[];
    /** Fields answered by a full year rather than the last twelve months. */
    annualBasis: (keyof CompanyInput)[];
    /** End of the latest period the company reported financial statements
     *  for; every staleness decision above is measured from it. */
    referenceDate: string | null;
    /** Figures not taken from the filer's first-priority tag, with the
     *  evidence that they are the same quantity (resolver.py rules 4-6). */
    sourceNotes: Partial<Record<keyof CompanyInput, SourceNote>>;
    /** Price is scraped, not filed. Its age travels with it, always. */
    price: { value: number; asOf: string; ageDays: number } | null;
    priceNote?: string;
    /** The filed effective tax rate (Phase 3I): income tax expense over
     *  pre-tax income from continuing operations, both for the SAME period
     *  and basis. null when either is missing, stale or on a different
     *  period; effectiveRate null (with a note) on a pre-tax loss or a rate
     *  outside 0-100%. Not used by the DCF yet (REMEDIATION_PLAN backlog). */
    tax?: TaxInfo | null;
  };
};

export type TaxInfo = {
  pretaxIncome: number; incomeTaxExpense: number; asOf: string; basis: string;
  effectiveRate: number | null; note: string | null;
};

/** Pair pre-tax income with income tax expense on one period and basis.
 *  `rows` are the API's candidate rows (at most one per concept and basis). */
export function effectiveTax(rows: FactRow[], lagOf: (f: FactRow) => number): TaxInfo | null {
  const num = (v: number | string) => (typeof v === 'string' ? Number(v) : v);
  for (const basis of ['ttm', 'annual']) {
    const pre = rows.find((f) => f.concept === 'pretax_income' && f.basis === basis);
    const tax = rows.find((f) => f.concept === 'income_tax_expense' && f.basis === basis);
    if (!pre || !tax || pre.as_of !== tax.as_of) continue;
    if (lagOf(pre) > STALE_DAYS) continue;
    const p = num(pre.value), t = num(tax.value);
    if (!Number.isFinite(p) || !Number.isFinite(t)) continue;
    const base = { pretaxIncome: p, incomeTaxExpense: t, asOf: pre.as_of, basis };
    if (!(p > 0)) return { ...base, effectiveRate: null, note: 'Pre-tax result is a loss or zero, so an effective rate has no normal reading.' };
    const r = t / p;
    if (!(r >= 0 && r < 1)) {
      return { ...base, effectiveRate: null, note: `Tax over pre-tax income is ${(r * 100).toFixed(1)}%, outside 0–100%: a tax benefit or one-off item, not a usable rate.` };
    }
    return { ...base, effectiveRate: r, note: null };
  }
  return null;
}

const EMPTY: CompanyInput = {
  revenue: null, grossProfit: null, operatingIncome: null, netIncome: null,
  interestExpense: null, totalAssets: null, currentAssets: null, inventory: null,
  cash: null, totalLiabilities: null, currentLiabilities: null, totalDebt: null,
  shareholdersEquity: null, operatingCashFlow: null, capex: null,
  depreciationAmortization: null, sharesOutstanding: null, sharePrice: null,
};

const days = (a: string, b: string) =>
  Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000);

export function mapCompany(
  identity: { ticker: string; name: string; cik: string; sic: string | null; otherTickers?: string[] },
  facts: FactRow[],
  market: MarketRow,
  /** schema.sql company_reference. Without it (tests, older databases) the
   *  newest financial-statement date in `facts` is used, which is the same
   *  definition: shares_outstanding, a cover-page date, is excluded. */
  referenceDate: string | null = null,
  /** schema.sql concept_resolution; empty for tests and older databases. */
  resolutions: ResolutionRow[] = [],
): CompanyPayload {
  const input: CompanyInput = { ...EMPTY };
  const asOf: Partial<Record<keyof CompanyInput, string>> = {};
  const blanked: Blanked[] = [];

  const newest = referenceDate ?? facts
    .filter((f) => f.concept !== 'shares_outstanding')
    .reduce<string | null>((n, f) => (n === null || f.as_of > n ? f.as_of : n), null);
  const lagOf = (f: FactRow) => (newest ? days(newest, f.as_of) : 0);

  // One row per concept: the last twelve months if that is current, else
  // the latest full year if THAT is current, else the preferred basis
  // (which is then blanked as stale below, with its date in the reason).
  //
  // The old rule took TTM whenever a TTM row existed, current or not. For
  // Broadcom that meant a 2019 TTM net income was chosen, found stale and
  // blanked, while a current annual figure sat unused; a stale preferred
  // basis must not hide a current fallback.
  const RANK: Record<string, number> = { ttm: 0, annual: 1, instant: 2 };
  const rank = (f: FactRow) => RANK[f.basis ?? 'instant'] ?? 9;
  const tax = effectiveTax(facts, lagOf);
  const best = new Map<string, FactRow>();
  for (const f of facts) {
    const cur = best.get(f.concept);
    if (!cur) { best.set(f.concept, f); continue; }
    const fresh = lagOf(f) <= STALE_DAYS, curFresh = lagOf(cur) <= STALE_DAYS;
    if ((fresh && !curFresh) || (fresh === curFresh && rank(f) < rank(cur))) {
      best.set(f.concept, f);
    }
  }
  facts = [...best.values()];

  const usable = facts.filter((f) => f.concept in CONCEPT_TO_FIELD);

  // Concepts that are not CompanyInput fields but feed a derivation.
  const usableExtra = new Map<string, { value: number; asOf: string; basis?: string }>();
  const annualBasis: (keyof CompanyInput)[] = [];

  for (const f of facts) {
    if (f.concept !== 'cost_of_revenue') continue;
    const v = typeof f.value === 'string' ? Number(f.value) : f.value;
    if (Number.isFinite(v) && lagOf(f) <= STALE_DAYS) {
      usableExtra.set(f.concept, { value: v, asOf: f.as_of, basis: f.basis });
    }
  }

  for (const f of usable) {
    const field = CONCEPT_TO_FIELD[f.concept];
    const value = typeof f.value === 'string' ? Number(f.value) : f.value;

    // NUMERIC comes back as a string from pg to avoid precision loss, so a
    // non-finite result here means the row is unusable, not merely absent.
    if (!Number.isFinite(value)) {
      blanked.push({ field, reason: 'value was not a finite number' });
      continue;
    }
    const lag = lagOf(f);
    if (lag > STALE_DAYS) {
      blanked.push({
        field,
        reason: `last reported ${f.as_of}, ${lag} days behind the rest of the filing`,
      });
      continue;
    }
    input[field] = value;
    asOf[field] = f.as_of;
    if (f.basis === 'annual') annualBasis.push(field);
  }

  // Which fields had a row at all, as opposed to one that was rejected.
  // The distinction matters below: a STALE debt figure means the company
  // has debt and stopped tagging it, which is the opposite of having none.
  const seen = new Set(usable.map((f) => CONCEPT_TO_FIELD[f.concept]));

  // ---- identities, not estimates -------------------------------------
  // Two figures are routinely absent from filings while both of their
  // components are present, and each follows from an accounting identity
  // that holds by definition. Deriving them is not a guess:
  //
  //     gross profit      = revenue - cost of revenue
  //     total liabilities = total assets - shareholders equity
  //
  // 71% of filers never tag GrossProfit but do report the cost line, and
  // a third omit Liabilities while reporting both sides of the balance
  // sheet. Leaving these blank loses gross margin and every leverage
  // ratio for those companies.
  //
  // Both are recorded in `derived` so provenance stays visible, and both
  // require BOTH inputs to be present and fresh -- a derivation from a
  // stale input would be the era-mixing the staleness rule exists to stop.
  const derived: { field: keyof CompanyInput; from: string }[] = [];

  // Revenue and cost must cover the SAME period on the same basis, or the
  // difference is not a gross profit of anything.
  const costRow = usableExtra.get('cost_of_revenue') ?? null;
  const cost = costRow && costRow.asOf === asOf.revenue
    && (costRow.basis === 'annual') === annualBasis.includes('revenue')
    ? costRow.value : null;
  if (input.grossProfit === null && input.revenue !== null && cost !== null) {
    input.grossProfit = input.revenue - cost;
    if (annualBasis.includes('revenue')) annualBasis.push('grossProfit');
    asOf.grossProfit = asOf.revenue;
    derived.push({ field: 'grossProfit', from: 'revenue - cost of revenue' });
  }
  if (input.totalLiabilities === null
      && input.totalAssets !== null && input.shareholdersEquity !== null) {
    input.totalLiabilities = input.totalAssets - input.shareholdersEquity;
    asOf.totalLiabilities = asOf.totalAssets;
    derived.push({ field: 'totalLiabilities', from: 'total assets - equity' });
  }

  // A field filled by derivation is no longer blank. Its earlier "stale"
  // entry moves into the derivation note, so the payload never says a field
  // is both withheld and present.
  for (const d of derived) {
    const i = blanked.findIndex((x) => x.field === d.field);
    if (i >= 0) {
      d.from += ` (filed figure withheld: ${blanked[i].reason})`;
      blanked.splice(i, 1);
    }
  }

  // Total debt: absence of a tag is NOT the same as zero, and zero is never
  // inferred. A company with no debt shows 0 only where it REPORTS a debt
  // figure of 0, which arrives above like any other value.
  //
  // Until Phase 3B finalisation a 0 was derived when no debt tag existed
  // and reported interest expense was immaterial. Neither is evidence of no
  // debt: a credit facility costs commitment fees with nothing drawn
  // (Tradeweb), and debt held in consolidated investment products can be
  // tagged under names the resolver does not map (T. Rowe Price, which
  // reported $404M of long-term debt proceeds in 2026). In Phase 3B it also
  // fired for NextEra Energy, whose debt components are reported but never
  // together. A zero supported by the filer's own disclosure ("no debt
  // outstanding") needs that text reviewed against the balance-sheet date;
  // that evidence path is specified in docs/finance/DATA_COVERAGE_SPEC.md
  // and not built yet, so these companies show debt as unavailable.
  const resolutionOf = new Map(resolutions.map((r) => [CONCEPT_TO_FIELD[r.concept], r]));

  // Every blank must be accounted for. A field that simply had no row is
  // just as blank as one withheld for staleness, and reporting only the
  // latter left "16 of 18 filled / 1 withheld" unable to explain the 18th
  // -- a blank with no reason reads as the tool being broken.
  const explained = new Set(blanked.map((b) => b.field));
  for (const field of Object.keys(EMPTY) as (keyof CompanyInput)[]) {
    if (field === 'sharePrice') continue;          // handled below, not filed
    if (input[field] !== null || explained.has(field)) continue;
    const res = resolutionOf.get(field);
    blanked.push({
      field,
      reason: seen.has(field)
        ? 'reported, but no trailing-twelve-month figure could be formed'
        : res?.method === 'incomplete'
          ? `incomplete: ${res.note}`
          : res?.method === 'contradicted'
            ? `unresolved: ${res.note}`
            : 'not reported in a form this filer uses',
    });
  }

  const sourceNotes: CompanyPayload['meta']['sourceNotes'] = {};
  for (const r of resolutions) {
    const field = CONCEPT_TO_FIELD[r.concept];
    if (!field || !r.tag || ['priority', 'unresolved', 'incomplete'].includes(r.method)) continue;
    if (input[field] === null) continue;      // nothing shown, nothing to explain
    sourceNotes[field] = { tag: r.tag, method: r.method, note: r.note };
  }

  let price: CompanyPayload['meta']['price'] = null;
  let priceNote: string | undefined;
  if (market && market.price !== null) {
    const value = typeof market.price === 'string'
      ? Number(market.price) : market.price;
    if (Number.isFinite(value) && value > 0) {
      input.sharePrice = value;
      asOf.sharePrice = market.as_of;
      price = { value, asOf: market.as_of, ageDays: market.age_days };
      if (market.age_days > 7) {
        priceNote = `price is ${market.age_days} days old`;
      }
    } else {
      priceNote = 'no usable price on file';
    }
  } else {
    priceNote = 'no market data on file';
  }

  // Several listed share classes (Phase 3I): the price is one class's, the
  // share count is the company's, and their product is not a market value
  // unless the classes trade at the same price -- which nothing here
  // establishes. sharePrice is withheld from the figures (so no market cap,
  // P/E or EV is formed from it) while the observed price stays in
  // meta.price for display. DATA_COVERAGE_SPEC R6.
  if (identity.otherTickers?.length && input.sharePrice !== null) {
    input.sharePrice = null;
    delete asOf.sharePrice;
    blanked.push({ field: 'sharePrice', reason:
      `listed in several share classes (${[identity.ticker, ...identity.otherTickers].join(', ')}); ` +
      `one class's price times the company's share count is not a market value` });
  }

  return {
    ...identity, input,
    meta: { asOf, blanked, derived, annualBasis, referenceDate: newest, sourceNotes, price, priceNote, tax },
  };
}
