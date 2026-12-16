// ============================================================
// tickerFetch.ts — load a company's figures.
//
// READS STATIC FILES, not a live service. The figures come from quarterly
// filings and do not change between ingests, so they ship with the site as
// /data/companies/<TICKER>.json -- 1.3 KB each, cached at the edge, no
// database, no credentials, nothing that can be down. Only the 4 KB index
// loads on open; a company is fetched when you ask for it.
//
// SAME-ORIGIN ONLY. A static asset from the app's own origin: no key, no
// CORS, no third party. The "browser makes no external requests" property
// survives intact.
//
// api/company.ts still exists and produces exactly this shape -- the
// export runs THROUGH it, so the mapping has one implementation. Point
// this at the route instead if a live database is ever wanted.
//
// An API response is untrusted input, exactly like a localStorage
// payload, and gets the same treatment: a reviver that must vouch for
// the shape or reject it. A half-valid company reaching the engines and
// being confidently rated is the failure this codebase keeps hitting.
// ============================================================
import { SAMPLE_INPUT, type CompanyInput, type CompanyField } from './analysis';
import { unitDivisor } from './format';
import { PER_SHARE_FIELDS } from './units';
import { parseIsoDate } from './dates';

export type FetchedCompany = {
  ticker: string;
  name: string;
  /** SEC SIC code, used to recognise banks and insurers (financialSector.ts). */
  sic: string | null;
  input: CompanyInput;
  /** Period each figure is as of, so the UI can show provenance. */
  asOf: Partial<Record<CompanyField, string>>;
  /** Figures the server deliberately withheld, with the reason. */
  blanked: { field: CompanyField; reason: string }[];
  /** The latest price and the calendar date it was observed. Its age is
   *  NOT stored: the export's `ageDays` was frozen on the day the file was
   *  written (always 0), so the age is worked out when it is shown
   *  (dates.ts, ageOf). */
  price: { value: number; asOf: string } | null;
  priceNote?: string;
  /** The filed effective tax rate (income tax expense / pre-tax income on
   *  one period), when the export has one (Phase 3I). Offered to the user
   *  in Valuation; never applied without their choice. */
  filedTax?: { rate: number; asOf: string; basis: string } | null;
};

const FIELDS = Object.keys(SAMPLE_INPUT) as CompanyField[];
const isField = (k: string): k is CompanyField => (FIELDS as string[]).includes(k);

/** Every field present and numeric-or-null, or null to reject the lot. */
export function reviveFetched(raw: unknown): FetchedCompany | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.ticker !== 'string' || typeof r.name !== 'string') return null;
  if (!r.input || typeof r.input !== 'object') return null;

  const src = r.input as Record<string, unknown>;
  const input = {} as CompanyInput;
  for (const f of FIELDS) {
    const v = src[f];
    // Absent is treated as "not provided", never as the sample's value:
    // silently attaching sample figures to a real company is the exact
    // bug reviveNumericRecord was changed to avoid.
    if (v === null || v === undefined) input[f] = null;
    else if (typeof v === 'number' && Number.isFinite(v)) input[f] = v;
    else return null;                       // a string or NaN means broken
  }

  const meta = (r.meta ?? {}) as Record<string, unknown>;

  const asOf: Partial<Record<CompanyField, string>> = {};
  const rawAsOf = (meta.asOf ?? {}) as Record<string, unknown>;
  for (const [k, v] of Object.entries(rawAsOf)) {
    if (isField(k) && typeof v === 'string') asOf[k] = v;
  }

  const blanked: FetchedCompany['blanked'] = [];
  if (Array.isArray(meta.blanked)) {
    for (const b of meta.blanked) {
      const o = b as Record<string, unknown>;
      if (typeof o?.field === 'string' && isField(o.field)
          && typeof o.reason === 'string') {
        blanked.push({ field: o.field, reason: o.reason });
      }
    }
  }

  // A price is only shown with a real observation date. One with a missing
  // or malformed date is not presented as current: it is dropped and the
  // note says why. `ageDays` in the file is ignored (see the type above).
  let price: FetchedCompany['price'] = null;
  let priceNote = typeof meta.priceNote === 'string' ? meta.priceNote : undefined;
  const p = meta.price as Record<string, unknown> | null | undefined;
  if (p && typeof p.value === 'number' && Number.isFinite(p.value)) {
    if (parseIsoDate(p.asOf)) price = { value: p.value, asOf: p.asOf as string };
    else priceNote = 'The price has no valid observation date, so it is not shown.';
  }

  const sic = typeof r.sic === 'string' && /^\d{3,4}$/.test(r.sic) ? r.sic
    : typeof r.sic === 'number' && Number.isInteger(r.sic) ? String(r.sic) : null;

  let filedTax: FetchedCompany['filedTax'] = null;
  const tx = meta.tax as Record<string, unknown> | null | undefined;
  if (tx && typeof tx.effectiveRate === 'number' && tx.effectiveRate >= 0 && tx.effectiveRate < 1
    && parseIsoDate(tx.asOf) && (tx.basis === 'ttm' || tx.basis === 'annual')) {
    filedTax = { rate: tx.effectiveRate, asOf: tx.asOf as string, basis: tx.basis };
  }

  return { ticker: r.ticker, name: r.name, sic, input, asOf, blanked, price, priceNote, filedTax };
}

/** Where the frozen figures live. Emitted by ingest/export_static.mjs. */
const DATA_ROOT = '/data/companies';

export type FetchResult =
  | { ok: true; company: FetchedCompany }
  | { ok: false; error: string };

export async function fetchTicker(ticker: string): Promise<FetchResult> {
  const typed = ticker.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(typed)) {
    return { ok: false, error: 'That does not look like a ticker.' };
  }
  // Another share class of a loaded company (GOOG for Alphabet, filed as
  // GOOGL) loads that company's one file: share classes are securities,
  // not companies, and never get statements of their own (Phase 3I).
  const owner = (await loadIndex()).alias.get(typed);
  const t = owner ?? typed;
  let res: Response;
  try {
    res = await fetch(`${DATA_ROOT}/${encodeURIComponent(t)}.json`);
  } catch {
    // Offline. Say so plainly rather than leaving a spinner running --
    // the app still works by hand.
    return { ok: false, error: 'Could not load company data. Enter the figures by hand.' };
  }
  if (res.status === 404) {
    return { ok: false, error: `${t} is not in the data set.` };
  }
  if (!res.ok) {
    return { ok: false, error: `Lookup failed (${res.status}).` };
  }
  // A static host answers 200 with an HTML fallback for an unknown path,
  // so a bad ticker can arrive looking like a success. The reviver below
  // rejects it, but check the type first for a clearer message.
  if (!(res.headers.get('content-type') ?? '').includes('json')) {
    return { ok: false, error: `${t} is not in the data set.` };
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { ok: false, error: 'The data service returned something unreadable.' };
  }
  const company = reviveFetched(body);
  if (!company) {
    return { ok: false, error: 'The data service returned an unexpected shape.' };
  }
  if (owner && company.price) {
    company.priceNote = `${typed} is another share class of ${company.name}; the price shown is ${owner}'s, and market cap is not computed for a company with several listed classes.`;
  }
  return { ok: true, company };
}

// sharePrice is per SHARE and already in actual currency, so it is the one
// figure that must never be rescaled. Everything else is a statement-scale
// quantity: dividing them all by the same divisor keeps every ratio, every
// product (shares x price) and every per-share result identical, while the
// figures land in the unit the user is actually working in.
const NEVER_SCALED: ReadonlySet<CompanyField> = PER_SHARE_FIELDS;

/**
 * EDGAR reports in actual dollars; the app displays in billions by default.
 * Without this a filled company reads 331839000000 where the sample reads
 * 391, and the unit suffix elsewhere would label raw dollars as "B".
 *
 * This is a conversion FROM a known unit (actual dollars) into the active
 * display unit; units.ts converts between display units.
 */
export function scaleToDisplayUnits(input: CompanyInput): CompanyInput {
  const d = unitDivisor();
  if (!Number.isFinite(d) || d <= 0) return input;
  const out = { ...input };
  for (const key of Object.keys(out) as CompanyField[]) {
    const v = out[key];
    if (v === null || NEVER_SCALED.has(key)) continue;
    out[key] = v / d;
  }
  return out;
}

export type LoadedTicker = { ticker: string; name: string; /** set for another share class */ aliasOf?: string };

type Index = { list: LoadedTicker[]; alias: Map<string, string> };
let indexOnce: Promise<Index> | null = null;

/** companies/index.json, fetched once. A failed fetch is not remembered,
 *  so the next lookup tries again. */
function loadIndex(): Promise<Index> {
  indexOnce ??= (async (): Promise<Index> => {
    const empty: Index = { list: [], alias: new Map() };
    try {
      const res = await fetch(`${DATA_ROOT}/index.json`);
      if (!res.ok) { indexOnce = null; return empty; }
      const body = (await res.json()) as unknown;
      const raw = body && typeof body === 'object' ? (body as { tickers?: unknown }).tickers : null;
      if (!Array.isArray(raw)) { indexOnce = null; return empty; }
      const list: LoadedTicker[] = [];
      const alias = new Map<string, string>();
      const primaries = new Set(raw.map((r) => (r as Record<string, unknown>)?.ticker));
      for (const r of raw) {
        const o = r as Record<string, unknown>;
        if (typeof o?.ticker !== 'string' || typeof o?.name !== 'string') continue;
        list.push({ ticker: o.ticker, name: o.name });
        for (const a of Array.isArray(o.aliases) ? o.aliases : []) {
          // An alias that is someone's primary ticker, or claimed twice, is
          // ambiguous: it resolves to nothing rather than to a guess.
          if (typeof a !== 'string' || primaries.has(a)) continue;
          if (alias.has(a)) { alias.set(a, ''); continue; }
          alias.set(a, o.ticker);
          list.push({ ticker: a, name: `${o.name} (another share class of ${o.ticker})`, aliasOf: o.ticker });
        }
      }
      for (const [a, owner] of alias) if (!owner) alias.delete(a);
      return { list: list.filter((l) => !l.aliasOf || alias.get(l.ticker) === l.aliasOf), alias };
    } catch {
      indexOnce = null;
      return empty;
    }
  })();
  return indexOnce;
}

/**
 * What the database actually holds. Used to populate the field's
 * suggestions, so the control advertises its own coverage instead of
 * letting the user discover it one 404 at a time.
 *
 * Failure is silent on purpose: no suggestions is a smaller problem than
 * an error banner about a list nobody asked for, and typing still works.
 */
export async function fetchLoadedTickers(): Promise<LoadedTicker[]> {
  return (await loadIndex()).list;
}
