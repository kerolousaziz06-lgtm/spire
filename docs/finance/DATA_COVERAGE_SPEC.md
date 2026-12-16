# Spire data coverage specification

**Status:** Phase 3B finalisation. Sections 1–4 describe the pipeline as implemented. Sections 5–8 are the specification for **Phase 3I: Company Universe Expansion and Financial Data Coverage**, which is not started. The universe stays at 189 companies until then.

Related: [CALCULATION_SPEC.md §9](CALCULATION_SPEC.md#9-data-pipeline) (rules for each figure), [TESTING_STRATEGY.md §4.5](TESTING_STRATEGY.md#45-data-pipeline-validation) (checks), [PRODUCT_SPEC.md §2.6](../product/PRODUCT_SPEC.md#26-company-universe) (universe decision), [ingest/README.md](../../ingest/README.md) (how to run it).

Measurements are from the isolated Phase 3B candidate run (SEC data fetched 2026-12-15, market data the same day). Where a figure is an estimate or has not been measured, it says so.

---

## 1. Principles

1. **A figure is used for what it economically is.** Concepts are matched by meaning, reporting context, unit, period type and source evidence, never by keyword. A tag containing "Debt" may be an investment the company owns (`AvailableForSaleSecuritiesDebtSecurities`) or a cash flow (`ProceedsFromIssuanceOfLongTermDebt`).
2. **Similar is not the same.** Two concepts are treated as one only with evidence that they measure the same quantity for that filer (identical values on shared periods, an identity with the filer's own EPS, or a calculation relationship in the filing). Similarity in other years is not evidence.
3. **Missing stays missing.** No zero, no estimate and no figure from another period stands in for an absent value. Every blank carries a reason.
4. **The source is kept.** The reported tag, filing form, accession number, filing date and period are stored with every fact (`financial_fact`), and how each concept was chosen is stored per company (`concept_resolution`).
5. **Derivations are explicit.** A figure computed from others (gross profit = revenue − cost of revenue; parent income = consolidated income − non-controlling interests; a component sum) states the rule and its inputs.
6. **Coverage never outranks integrity.** A coverage gain that needs a weaker check is not taken.

## 2. Current pipeline (189 companies)

| Stage | What it does | Source |
|---|---|---|
| Identify | Registry keyed by permanent CIK (`ingest/universe.csv`), checked against SEC's ticker map each run; lifecycle status; per-company quarantine within a 2% ceiling; shell-CIK guard (§2.4) | `ingest/universe.py`, `ingest/ingest.py` |
| Fetch | One `companyfacts` JSON per company (us-gaap, dei); one `submissions` call for SIC (exported in each company file and, from Phase 3D, in each `screener.json` row; it selects the financial-sector rules, CALCULATION_SPEC §3.6) | SEC, 10 requests/s |
| Resolve | 17 concepts; priority tag lists; compatibility-tested replacements; component sums; EPS-verified net income | `ingest/resolver.py` |
| Store | Every resolved fact with tag, form, accession, filing date; resolution method and note per concept | `financial_fact`, `concept_resolution` |
| Normalise periods | Restatements (latest filing wins), Q4 and cash-flow quarters derived from year-to-date ladders | `schema.sql`, `derive_quarters.sql` |
| Market | Price, market cap, beta, sector (Yahoo); two years of daily closes | `ingest/market.py`, `ingest/prices.py` |
| Analyse | TTM (four contiguous quarters), staleness, date alignment, ratios, growth, sector statistics | `schema.sql`, `analytics.sql` |
| Validate | 13 database checks, 46 export checks (47 with a baseline) | `validate_pipeline.py`, `scripts/validate-data.ts` |
| Publish | Static JSON committed to `public/data` weekly | `.github/workflows/refresh-data.yml` |

### 2.1 Resolution methods recorded in `concept_resolution`

| Method | Meaning | Count in candidate |
|---|---|---|
| `priority` | First current tag in the concept's priority list | 2,959 |
| `replacement` | A stale tag replaced by one that agrees on at least 2 identical periods within 0.5% | 4 |
| `component_sum` | Components summed per period and filing | 31 |
| `eps_verified` | `ProfitLoss` used as net income because it equals basic EPS × weighted basic shares on every period of the last two years | 3 (MA, AVGO, ITW) |
| `derived_parent` | `ProfitLoss` − income attributable to non-controlling interests, verified the same way | 0 |
| `incomplete` | Components reported, never all for one period in one filing | 3 total-debt cases (NEE, REGN, ZTS) |
| `unresolved` | No usable tag | 402 (in 155 companies; many are concepts a filer legitimately does not have, such as inventory for a bank) |

Every method other than `priority`, `unresolved` and `incomplete` is exported with its evidence: `source_notes` on Screener rows, `meta.sourceNotes` in company files.

### 2.2 Net income definition

Every downstream metric uses **net income attributable to the parent's common shareholders**:

| Metric | Why that definition |
|---|---|
| P/E | Market capitalisation is the common equity's value; the earnings must be the common shareholders'. Consistent with the filer's reported EPS. |
| ROE | Denominator is parent shareholders' equity (`StockholdersEquity`); numerator must match it. |
| Net margin | Convention: income attributable to the parent over revenue. |
| ROA | Uses the same figure for consistency. A consolidated-income ROA would differ by the NCI share; not offered. |

`ProfitLoss` (consolidated, including non-controlling interests) is never a plain candidate. It is admitted only through the EPS identity (CALCULATION_SPEC §9.1, rule 6). Measured on the 189 companies, periods 2024–2026: where `ProfitLoss` differs from `NetIncomeLoss` by more than the rounding tolerance, it reconciled to EPS in 55 of 1,837 periods, and in no company on every period.

| Company | Evidence | Outcome |
|---|---|---|
| MA | `NetIncomeLoss` last used in 2014 (a proxy statement kept it looking current). `ProfitLoss` equals basic EPS × shares on 14 of 14 periods since 2024-09-30. NCI income is reported (21M in FY2025, 0.14%), but `ProfitLoss` − NCI fails the EPS identity on 9 of 14 periods (FY2020: 6,484 vs EPS-implied 6,413). So Mastercard's own EPS is computed on the `ProfitLoss` figure. | `ProfitLoss`, `eps_verified`, noted |
| AVGO | `NetIncomeLoss` last in FY2024. `ProfitLoss` equals `NetIncomeLoss` on every shared period since FY2020; no NCI income since FY2020; NCI balance 0 since 2018; preferred dividends ended FY2022. `ProfitLoss` equals EPS × shares on 14 of 14 periods. | `ProfitLoss`, `eps_verified` |
| ITW | Never reports `NetIncomeLoss`; NCI balance $1M on $3,142M equity; `ProfitLoss` equals EPS × shares on 14 of 14 periods. | `ProfitLoss`, `eps_verified` |

Not verified: the face-statement labels in the filings. `www.sec.gov/Archives` refuses a User-Agent without contact details, and this verification did not send the user's. The evidence above is from the XBRL facts (`data.sec.gov`).

### 2.3 Debt: what zero means

| Status | Evidence | Shown as | Companies (candidate) |
|---|---|---|---|
| Reported | A total, or a complete component sum, at a current balance date | the figure | 156 company files |
| Reported zero | A debt tag reported as 0 at a current balance date | 0 | none in the candidate |
| Disclosed zero | The filer states it has no debt, reviewed against the balance-sheet date | 0 with the citation | not built (§6.4) |
| Incomplete | Debt components reported, never together for one period in one filing | blank, `incomplete` | NEE, REGN, ZTS |
| Missing | No debt balance under any accepted tag | blank, `not_reported` | ISRG, ALGN, AES, TROW, TW, and others |

Zero is never inferred from an absent tag, from small interest expense, or from both together.

| Company | What the filings show (XBRL facts; full-text search of 2025-2026 10-K/10-Q) | Status |
|---|---|---|
| ALGN | Only `LineOfCredit` = 0, last tagged 2024-12-31; 10-Qs contain "no outstanding borrowings", which the search ties to the credit facility. Facility-level, not total debt. | Missing |
| ISRG | No debt balance tag; no full-text hits for "long-term debt" or "no debt". Absence of text is not evidence. | Missing |
| TROW | No debt balance tag, but `ProceedsFromIssuanceOfLongTermDebt` of $404M in 2026 (likely consolidated investment products). Zero would be wrong. | Missing |
| TW | Interest expense ~$0.5M a quarter (credit-facility fees); filings mention "no borrowings" with the Credit Agreement. Facility-level. Its former 0 came from the rule now removed. | Missing |

### 2.4 Company identity and lifecycle (implemented)

**Why.** The scheduled refresh on `main` failed on 2026-12-15: AES had left SEC's ticker map, the old `ingest.py` counted the unknown ticker as a failure and exited 1, and one company stopped the whole universe. Nothing was published, which was safe, but it would have repeated every week.

**What AES is.** Verified from SEC's submissions record for its permanent CIK 0000874761 (data.sec.gov, read 2026-12-15):

| Date | Filing | Meaning |
|---|---|---|
| 2026-03-02 | 8-K items 1.01, 5.02, 7.01; DEFA14A | Merger agreement signed |
| 2026-05-15 | DEFM14A | Merger proxy |
| 2026-06-26 | 8-K item 5.07 | Shareholder vote |
| 2026-12-02 | 8-K items 2.01, 3.01, 3.03, 5.01 (0001140361-26-046489) | Merger completed; notice of delisting; rights of holders modified; change in control |
| 2026-12-02 | Form 25-NSE filed by the New York Stock Exchange (CIK 0000876661; 0000876661-26-000979) | Removal from NYSE listing |
| 2026-12-02 / 12-07 | POS AM, POSASR (12); EFFECT notices (5) | Post-effective amendments to its registration statements, and SEC's notices that they took effect (content not read) |
| 2026-12-14 | Forms 15-12G and 15-15D (0001140361-26-047885 …) | SEC registration terminated, reporting suspended |

- **Cause:** acquired and delisted. It is not a ticker change, a new identifier, or a temporary omission from SEC's map. It is also not a retrieval error: the CIK and its records are intact.
- **Last periodic report:** the 10-Q for the quarter ended 2026-09-30.
- **Not verified:** the acquirer's name and the merger consideration. The filing documents are on `www.sec.gov/Archives`, which needs a contact User-Agent, and this check did not use one.
- **Classification:** `inactive`, effective 2026-12-02, recorded in `ingest/universe.csv` with the accession numbers above.
- **Previously published file:** archived unchanged as `archive/0000874761.json`.

**Registry.** `ingest/universe.csv` replaces `ingest/tickers.txt` and is keyed by CIK.
- Each of the 189 CIKs was checked against SEC's submissions record, which lists its ticker.
- A person sets the status, with evidence:

| Status | Meaning | In the dataset |
|---|---|---|
| `active` | Expected to publish | yes, unless quarantined this run |
| `active` + `former_tickers` | Verified ticker change, same CIK (needs `since`, `reason`, `evidence`) | under the new ticker |
| `inactive` | Verified delisted, acquired or deregistered (needs `since`, `reason`, `evidence`) | no; last published file archived unchanged |
| `investigate` | Identity unresolved | no; counts against the quarantine ceiling |

Nothing is deleted from the registry.

**Run outcomes.** These are recorded in `universe_status` and exported as `universe.json`.
- A run never changes the registry.
- An active company whose run fails at company level is **quarantined**: left out of this dataset, not presented as current, and listed with its reason and detail.

| Reason | Trigger |
|---|---|
| `unmapped` | Neither the ticker nor the CIK is in SEC's ticker map. The run records recent Forms 25 and 15 and 8-K items 2.01 and 3.01 as leads for review; it does not conclude a delisting. |
| `ticker_change_unverified` | The CIK is in the map under another ticker; the new ticker is named in the detail |
| `identity_conflict` | The ticker now maps to a different CIK; that CIK is not fetched |
| `retrieval_failed` | SEC returned nothing usable this run |
| `incomplete_history` | Fewer than 250 facts or less than 3 years of history (the shell-CIK guard); its rows are rolled back |

**What still blocks publication (systemic):**
- the ticker map cannot be fetched, or is missing or conflicting for more companies than the ceiling allows;
- the registry fails to parse or lacks evidence for a lifecycle claim;
- a database error;
- quarantined plus under-investigation companies exceeding **2% of the expected universe** (active + investigate; 3 of 188 today).

All market, integrity, sector and export checks apply unchanged to the companies that are published.

**Reconciliation** (database gate and export gate):
- registry = processed + quarantined + investigate + inactive, by CIK;
- the company table, Screener, company files and index hold exactly the processed companies;
- a company may leave the published set against the previous dataset only with a recorded outcome;
- an inactive company's archive equals its last published file.

**Behaviour on the 2026-12-15 situation:**

| | Old code (`main`, `ad8fc3c`) | Now, AES still `active` | Now, AES `inactive` (committed) |
|---|---|---|---|
| Ingest | exit 1, refresh stops | AES quarantined `unmapped`, with Forms 15-15D, 15-12G, 25-NSE and 8-K 2.01/3.01 as leads; exit 0 | AES not fetched; exit 0 |
| Published | nothing (last week's data stays) | 188 companies, AES listed as held back (1 of 3 allowed) | 188 companies, AES inactive and archived |
| Each later week | fails again | publishes; AES stays held back until a person decides | publishes |

## 3. Coverage of the candidate dataset, and why figures are missing

Final candidate (189 companies). Classification from each row's `input_status`, negative-equity flag, dates and sector:

- **Source:** the filer reports no accepted tag.
- **Resolver:** the filer reports something the resolver does not or cannot use. This covers a tag that went stale with the current figure under another tag, and components that are never reported together.
- **Period:** the figures exist but do not align: no valid TTM, or no common date.
- **Sector:** a financial company, for which the metric is usually not meaningful (CALCULATION_SPEC §3.6).
- **Legitimate:** the value is withheld by rule: equity ≤ 0, EBITDA ≤ 0, or a market cap that cannot be reconciled.

| Metric | Available | Missing | Main causes (count) |
|---|---|---|---|
| D/E | 146 | 43 | resolver: debt tag stale 22 · legitimate: equity ≤ 0, 11 · resolver: debt incomplete 3 · source 3 · sector 4 |
| EV/EBITDA | 89 | 100 | resolver: stale tag 44 (debt 23, D&A 9, cash 7, operating income 5) · sector 22 · source 12 (operating income 9, debt 3) · market cap withheld 9 · period: no TTM 8 · resolver: debt incomplete 3 · period: date pairing 1 · EBITDA ≤ 0, 1 |
| EV/revenue | 125 | 64 | resolver: stale tag 31 · sector 13 · market cap withheld 9 · period 5 · resolver: incomplete 3 · source 3 |
| Gross margin | 101 | 88 | source: no gross profit and no cost of revenue 46 · sector 29 · resolver: stale 10 · period 3 |
| Operating margin | 140 | 49 | sector 18 · source 15 · resolver: stale 10 · period: no TTM 6 |
| Free cash flow | 140 | 49 | source 17 (capex 16, operating cash flow 1) · period: no TTM 13 · sector 11 · resolver: stale 7 · period: windows differ 1 |
| ROE | 175 | 14 | legitimate: equity ≤ 0, 11 · period: no TTM 3 |

Against the committed dataset (2026-12-07): D/E 184 → 146 and EV/EBITDA 127 → 89. The removed values were computed from stale debt, from debt and equity of different dates, or from negative equity. None of the drop is a check being too strict for a correct value: every removed value fails CALCULATION_SPEC §9.1–9.3.

## 4. Recovery backlog for Phase 3I

None of these may weaken a Phase 3B check. Each needs evidence per filer and a regression fixture.

| # | Opportunity | Affected (candidate) | Approach | Risk to manage |
|---|---|---|---|---|
| R1 | Debt from current components | 22 D/E, 23 EV/EBITDA (COST, PG, PANW, NFLX, AMAT, DE, ADI, PFE, TJX, …). 21 of 25 report `LongTermDebtNoncurrent` currently; 13 `LongTermDebtCurrent`; 7 `DebtCurrent`; 5 `CommercialPaper`; 8 finance-lease liabilities | Sum the components the filing itself presents in its balance sheet. Today a component the filer stopped using blocks the sum for later periods. | Double counting (`DebtCurrent` includes `LongTermDebtCurrent` for many filers); omitted lines. Needs the filing's calculation or presentation linkbase (§6.3). |
| R2 | Debt for NEE, REGN, ZTS | 3 | Components exist but never in one filing together; per-filing sum from the balance-sheet presentation | As R1 |
| R3 | Operating income where only extension tags exist | 9 (LLY, MRK, IBM, COP, HCA, PSX, SRE, OXY, MTD) | Many present operating income as a company-specific subtotal or not at all; use the calculation linkbase only where the filer's own statement defines it | Do not construct "operating income" a filer does not present |
| R4 | D&A from current tags | 9 (TSLA, AMD, INTC, TMO, ACN, MCK, ITW, PEG, FE) | Compatible-replacement test already refuses the alternatives found (e.g. ACN sum differs 62%); needs the filer's cash-flow statement line | A partial sum understates EBITDA |
| R5 | Cash tag changes | 7 (CVX, GE, GILD, DHR, SBUX, WMB, BKR) | Many moved to `CashCashEquivalentsRestrictedCash…`; that includes restricted cash, a different quantity | Decide the cash definition first (CALCULATION_SPEC §9.5) |
| R6 | Market cap for dual-class companies | 9 (GOOGL, META, V, NKE, UPS, UHS, PLD, TW, VIRT) | Market cap from all share classes (dei cover-page shares per class × class prices) | Class prices for unlisted classes; documented method needed |
| R7 | Gross profit where cost of revenue is not tagged | 46 non-financial | Only where the filer presents a cost line; never impute | Many service companies have no cost-of-revenue concept: blank is correct |
| R8 | Quarters that do not form a TTM | 6–13 per metric | Fiscal calendars with 52/53-week years and changed year-ends; check the 1–8 day gap rule against them | The contiguity rule must not be loosened to accept real gaps |
| R9 | Capex | 16 | `PaymentsToAcquireProductiveAssets` includes intangibles; needs its own evidence | Different quantity |
| R10 | Equity for ITW | 1 | `StockholdersEquity` last tagged 2009; current figure under the including-NCI tag ($1M NCI) | Needs the same evidence standard as rule 6 |
| R11 | Financial companies | 29–33 per metric | Not recovery: suppress EV/EBITDA, gross margin, D/E for banks with a reason (Phase 3D, CALCULATION_SPEC §3.6) | n/a |
| R12 | Disclosed zero debt | ISRG and similar | Evidence registry, §6.4 | A facility-level "no borrowings" is not total debt |

---

## 5. Phase 3I scope

**Goal.** Broad S&P 500 coverage first, then a staged expansion towards the wider US-listed universe, without lowering any Phase 3B integrity rule.

**In scope:** universe definition and identification; bulk and incremental retrieval; extension-tag resolution; evidence-based concept mapping with review; per-company quarantine; dataset distribution at scale; the recovery backlog (§4).

**Out of scope:** new UI (table virtualisation and per-company loading are UI work, scheduled separately); new metrics; non-US filers reporting under IFRS (20-F, 40-F) unless separately approved.

### 5.1 Stages

| Stage | Universe | Gate to the next stage |
|---|---|---|
| 3I-1 | Current 189 plus the backlog (§4) | Coverage gains with all Phase 3B checks passing |
| 3I-2 | S&P 500 constituents (~500) | Per-concept coverage report, quarantine below 2%, validation and build time within CI limits |
| 3I-3 | Russell 1000 / large and mid caps (~1,000) | Incremental refresh in place (§6.2) |
| 3I-4 | US-listed operating companies filing 10-K/10-Q (several thousand) | Persistent store and off-repository distribution (§6.6) |

Constituent lists come from a documented source with its date. No list is hand-built from memory.

## 6. Scalability assessment and design

Estimates scale the measured 189-company figures linearly. They are not measurements at scale.

| Area | 189 (measured) | ~500 | ~3,000 | Several thousand (~6,000) | Limit and response |
|---|---|---|---|---|---|
| SEC retrieval | 2 requests/company; 4.8 MB mean companyfacts (max 10.3 MB); ~0.9 GB a refresh | ~2.4 GB | ~14 GB | ~29 GB | 10 requests/s is not the limit; bandwidth and CI time are. Use the nightly bulk `companyfacts.zip` and the submissions feed for changes (§6.2). |
| Identification | `company_tickers.json` + shell-CIK guard | share classes, ticker changes | + delistings, SPACs, trusts, funds | + foreign filers | §6.1 |
| Storage | 460,476 facts, 170 MB with indexes | ~0.45 GB | ~2.7 GB | ~5.4 GB | Fine for Postgres; a weekly rebuild in a CI service container is not. Persistent database, partition by CIK range if needed. |
| Ingestion | ~0.04 s parse and resolve per company; full rebuild each run | minutes | 30–60 min (estimate) | hours | The 30-minute refresh job and full rebuild stop working between ~500 and ~3,000. Incremental (§6.2). |
| Concept resolution | Priority lists, reviewed per case | long tail of tags | manual review infeasible | — | Evidence-scored candidates and a review queue (§6.3) |
| Validation | 13 + 46 checks; an integrity failure blocks publishing; identity and retrieval failures quarantine one company (§2.4) | as now | one bad filer's integrity failure blocks everyone | — | Extend quarantine to company-level integrity failures (§6.5) |
| Distribution | `screener.json` 292 KB (~1.55 KB/row); company files 1.4 KB; `growth.json` 176 KB; all in git | ~0.8 MB screener | ~4.6 MB raw, ~0.9 MB gzip (estimate) | ~9 MB raw | Weekly commits of thousands of files bloat git history. Move data to object storage or CDN, split by sector or letter (§6.6). |
| Frontend | Loads all of `screener.json`; filters in memory | fine | filtering fine; rendering thousands of rows needs virtualisation | load cost matters | Column subsets, paged or sector-split files; UI phase |

### 6.1 Company and ticker identification

- Key everything on CIK, not ticker. Keep a ticker history: changes and reused tickers. **Implemented for the current universe (§2.4).** At scale, the registry grows from a documented constituent source (C1), and lifecycle leads from the submissions feed become a review queue.
- Share classes: one CIK, several tickers (GOOGL and GOOG). One company row; market cap across classes (R6).
- Exclude by entity type and form history: funds, ETFs, trusts, SPACs before a business combination, and filers without 10-K/10-Q. Record every exclusion with its reason.
- Keep the shell-CIK guard (minimum facts and history), reported rather than silently dropped.
- A ticker that disappears from SEC's map is quarantined, not dropped and not assumed delisted, until a person records the lifecycle change with evidence (§2.4; AES, December 2026).
- Foreign private issuers file 20-F/40-F under `ifrs-full`. The current `STATEMENT_FORMS` and us-gaap concept lists exclude them by design; supporting them is a separate decision.

### 6.2 Retrieval and incremental updates

- Initial load from SEC's bulk `companyfacts.zip` (one download) instead of one request per company. Its current size is not measured here.
- Weekly: read each company's `submissions` feed; re-ingest only companies with a new 10-K, 10-Q or amendment since the last run. Prices still refresh for all.
- Keep the Phase 3B rule that a company's facts are replaced, not merged, on re-ingest.
- Respect SEC fair access: declared User-Agent with contact (the `SEC_CONTACT` secret), at most 10 requests/s, back-off on 429/403.

### 6.3 Concept resolution at scale, including extension tags

`companyfacts` contains standard-taxonomy facts only. A company-specific (extension) element never appears there, which is why some figures look "not reported" when the filer reports them under its own element. Two sources expose extensions with their context:

1. **SEC Financial Statement Data Sets** (quarterly): `num` (all facts, including custom tags), `pre` (where each tag appears: statement, line order, the filer's label), `tag` (custom tag definitions: label, documentation, data type, debit or credit, custom flag).
2. **The filing's own XBRL**: the presentation linkbase (statement and line), calculation linkbase (which elements sum to which total), label linkbase (the filer's wording), and definition linkbase. Where the filer anchors an extension to a standard element there, that anchor is evidence of meaning, not of equality.

Proposed mapping rule. An extension or alternative tag maps to a Spire concept only with **two independent pieces of evidence**, for example:
- its statement and position (balance sheet, a line between total current liabilities and total liabilities);
- its calculation relationships (it is the sum of `LongTermDebtNoncurrent` and `LongTermDebtCurrent` in that filing);
- an anchor to the standard element;
- numeric agreement on shared periods with an already accepted tag (the Phase 3B compatibility test);
- an identity with a reported figure (the EPS rule).

Label wording alone never counts. Every accepted mapping is stored per filer with:
- the evidence (accession, statement, line, relationships);
- the date reviewed;
- a regression fixture.

The original tag and label stay with each fact. A review queue lists proposed mappings by economic impact. Nothing is auto-accepted on one piece of evidence.

Industry conventions get their own concept sets rather than forced mappings:
- banks: net interest income, provisions, deposits, regulatory capital;
- insurers: premiums earned, combined ratio inputs;
- REITs: FFO is a non-GAAP measure and is not derived;
- utilities: regulated assets.

### 6.4 Disclosed-zero evidence (debt and similar)

A reviewed registry (`ingest/evidence/zero_balances.csv`, proposed) with:
- CIK and concept;
- the balance-sheet date it covers;
- the accession and the exact sentence quoted;
- the reviewer and date.

It applies only while the company's latest balance date equals the registry date, and expires on the next filing. A facility-level statement ("no borrowings under the credit facility") does not qualify. Retrieving the sentence requires access to the filing documents with a declared SEC contact.

### 6.5 Validation at scale: quarantine, not silence

**Implemented (Phase 3B):** quarantine for company-level identity and retrieval failures, with the 2% ceiling, systemic-failure blocking and reconciliation (§2.4).

**Not yet:** a company that fails a financial integrity check (TTM, staleness, forms, ratios) still blocks the whole run. At 189 companies that is the stricter choice and is kept. At thousands, one malformed filer would stop every weekly refresh. Proposed for Phase 3I:
- A company that fails a company-level integrity check is **quarantined**: excluded from the published dataset, listed with the check it failed and the date, and kept in the previous published state only if that state carries its own dates and passes the checks.
- Publication fails outright if the quarantine exceeds the ceiling (2% of the expected universe, already enforced), if any dataset-level check fails (universe, market coverage, sector statistics), or if a company would be published with a failed check.
- Partial market coverage keeps the Phase 3B threshold (95% with a price observed within 7 days).

### 6.6 Distribution

- Publish data to versioned object storage or a CDN path per refresh. The app reads a manifest naming the current version, so a refresh is atomic and can be rolled back without git history.
- Split the Screener into a light index (ticker, name, sector, a few columns) plus per-sector or per-metric files; company files stay per company.
- Keep validation before publication exactly as now: the manifest moves only after every check passes.

## 7. Phase 3I acceptance criteria

- Every Phase 3B check passes on every published dataset; no check weakened.
- Each stage's coverage report states, per metric:
  - availability;
  - missing by cause (source, resolver, period, sector, legitimate);
  - quarantined companies.
- Every non-priority mapping has stored evidence and a fixture.
- The refresh completes within CI limits or runs on infrastructure sized for it, incrementally.
- The published size and frontend load time are measured and recorded per stage.

## 8. Open decisions for Phase 3I

Status after Phase 3I is in §9.9.

| # | Decision |
|---|---|
| C1 | Constituent source for S&P 500 and later stages, and its licence |
| C2 | Whether IFRS filers (20-F/40-F) are in scope |
| C3 | Hosting for published data at scale (object storage/CDN vs repository) |
| C4 | Quarantine ceiling (proposed 2%) |
| C5 | Cash definition for EV (§9.5 of CALCULATION_SPEC), which decides R5 |
| C6 | Market cap across share classes (R6) |
| C7 | Who reviews proposed mappings, and the evidence threshold (proposed: two independent pieces) |

---

## 9. Phase 3I results (December 2026)

Measured with `npm run coverage:report` on two isolated builds from the same SEC caches, report date 2026-12-15. Neither build was published, and nothing under `public/data` changed.

- **Baseline:** the 189-company registry on the pre-3I code.
- **Candidate (Stage A):** the S&P 500 registry on the Phase 3I code.

Denominators are the companies for which a field is meaningful. Banks and insurers are "not applicable" for operating-company fields, never "missing".

### 9.1 Sources and licences

| Source | Use | Licence / terms | Stored in git |
|---|---|---|---|
| S&P 500 constituents: Wikipedia "List of S&P 500 companies", revision 1390039731 (2026-12-07T04:48:17Z), retrieved 2026-12-15 | Symbols, names, CIKs, date added | CC BY-SA 4.0; GICS classifications are S&P/MSCI's and were **not** copied | `ingest/universe_sources/sp500_wikipedia_r1390039731.csv` (503 symbols, 500 CIKs), with its revision in the header |
| SEC `company_tickers.json`, `company_tickers_exchange.json` | Ticker ↔ CIK check, Stage B sizing | Public; SEC fair-access policy | No (scratch) |
| SEC `companyfacts`, `submissions` | Statements, eligibility, lifecycle | Public; declared User-Agent with contact (`SEC_CONTACT`), at most 8 requests/s here | No (gzip cache outside the repo) |
| Yahoo Finance via `yfinance` | Price, market cap, sector/industry | Unofficial, no licence for redistribution (C1/C3) | No |

The source CSV records its revision and retrieval date. Every CIK in it was checked against SEC's map, and none disagreed. Every registry row added from it carries the source tag in `sources`.

### 9.2 Stages: executed or prepared

| Stage | Universe | Status |
|---|---|---|
| A | S&P 500 + the 9 existing non-members (LNG, LPLA, MKTX, SF, TFX, THC, TW, VIRT, XRAY), AES kept inactive | **Executed** as an isolated candidate; **passes the publication gate** after C9, C8 and resolver rule 7 (§9.7): 508 processed, SN held back. Not published (not authorised). Revenue is withheld for the 64 companies whose own filing contradicts the chosen tag (Q1); restoring their totals is C11. |
| B | ~3,000 US-listed operating companies | **Prepared only:** sizing, eligibility rules and tooling exist, nothing was ingested. The disk budget was set to S&P 500 only, and Stage A has not passed its gate. |
| C | ~6,000 companies, international | **Requirements only** (§9.8) |

**Stage A registry:** 510 companies, 509 active.
- 512 listed securities: 3 companies have two classes (GOOGL/GOOG, FOXA/FOX, NWSA/NWS).
- 500 from the source: 179 already in the registry, 321 new.
- 0 excluded by eligibility, 0 sent to investigate.

**SEC retrieval:** 642 documents (companyfacts and submissions) for 321 new CIKs.
- 211 s at 8 requests/s, no failures.
- 1.2 GB raw, 85 MB gzip, kept outside git.

### 9.3 Identity: share classes, aliases and eligibility

- **One company per CIK.** Additional classes are `other_tickers` on the company's registry row, never rows of their own. `parse_registry` refuses:
  - a malformed class ticker;
  - a class equal to the company's primary;
  - a class listed twice;
  - a class that is another company's primary.
- **A class SEC maps to a different CIK** is quarantined as `identity_conflict`.
- **One statement file per company.** The index lists other classes as `aliases`, and search resolves an alias to its company. An alias claimed by two companies, or one that is another company's primary, resolves to nothing.
- **No market cap from one class's price.**
  - The database withholds `market_cap` (`market_latest`) for every multi-class company.
  - Vantage leaves the share price blank, naming the classes, but shows the observed price.
  - The validation gate checks both.
- **Eligibility** (`universe.eligibility`, from submissions). A company must have filed a 10-K or 10-Q within 550 days. Excluded, with the reason recorded:
  - foreign private issuers (20-F/40-F);
  - funds (N-CSR, N-PORT, …);
  - blank-check companies (SIC 6770);
  - investment vehicles (SIC 6221, 6189, 6726).

  Every exclusion is written to an exclusions CSV with its evidence. No S&P member was excluded.
- **Lifecycle.** Existing rows are never rewritten; a CIK that SEC's map contradicts goes to `investigate`.

### 9.4 Coverage: baseline against candidate

The tables were measured on the 500 company files before decision C9. After C9 the candidate publishes 502 companies: CLX and FERG are added with their flows blank. That gives DCF 146 of 456, LBO 349 of 456 and market caps 449 of 502, and leaves the field percentages within 0.4 points. After C8 and rule 7 the candidate has 508 companies: revenue is available for 429 of 508 (84.4%), with 64 withheld as `unresolved`, and the DCF runs for 146 of 462 (`coverage_v5`, §9.7). "Available" means a current figure exists, not that it is right: the revenue counts include the 32 wrong-tag values of Q1 (§9.5).

| Field | Baseline (188) | Candidate (500) |
|---|---|---|
| Revenue | 97.3% | 97.6% |
| Gross profit | 56.3% | 62.8% |
| Operating income | 81.0% | 82.6% |
| Net income | 99.5% | 98.2% |
| Interest expense | 80.9% | 75.2% |
| Cash | 88.8% | 86.0% |
| Total debt | 82.7% | 82.2% |
| Operating cash flow | 98.4% | 98.0% |
| Capex | 81.0% | 74.3% |
| D&A | 90.8% | 92.7% |
| Shares outstanding | 93.6% | 91.4% |
| Share price | 100% | 99.4% (3 withheld: multi-class) |
| Filed effective tax rate | not in pipeline | 428 of 500 |

| Model or ratio | Baseline | Candidate |
|---|---|---|
| DCF runs at default assumptions | 63 / 174 (36.2%) | 146 / 454 (32.2%) |
| DCF stops for a tax rate | 32 | 65 (a filed rate exists for 45 of them) |
| LBO entry EBITDA from statements | 128 / 174 (73.6%) | 349 / 454 (76.9%) |
| EV/EBITDA | 48.9% | 48.1% |
| EV/revenue | 69.8% | 63.6% |
| Gross margin | 55.2% | 61.1% |
| Operating margin | 77.6% | 79.6% |
| D/E | 77.1% | 75.6% |
| Free cash flow | 76.0% | 69.2% |
| P/E | 89.4% | 82.4% |
| Market cap | 179 / 188 | 449 / 501 |

**Same companies, same values.** All 188 baseline companies are in the candidate, and every one of their input fields is identical except GOOGL's share price (withheld by the share-class rule). The changes above come from the companies added, not from any loss on existing ones.

**Why figures are missing in the candidate.** These causes come from the report's per-ratio breakdown.
- **Interest expense** (85 stale, 39 not reported) and **capex** (52 stale, 72 not reported) are the largest gaps.
- **Split-tag filers.** For 26 interest series, 13 capex and 18 net-income series, the chosen tag has current quarters but no current annual figure. The fourth quarter therefore cannot be derived, and the TTM breaks off at the last year that had one.
  - PPG files quarterly interest as `InterestExpense` and annual interest as `InterestExpenseNonoperating` (2024: $241M). Its TTM stops at 2023-12-31.
  - This is queued (§9.5, Q2), not solved: joining two tags needs evidence that they are one quantity.
- **Market cap withheld or missing** blocks P/E and P/S for 50–52 companies. All 52 Screener rows without a cap are quotes whose Yahoo cap and share count disagree by more than 2%, so both were dropped. 3 of them are multi-class companies, whose cap is withheld in any case.
- **Legitimate:** equity ≤ 0 (33 companies) and earnings ≤ 0 (19).

**Market data.**
- 509 of 509 quotes, observed 2026-12-15, in 1 min 48 s.
- The observation date is now the quote's own `regularMarketTime` when it is not in the future, rather than the fetch date.
- Reporting freshness (reference date age): 462 within 120 days, 18 within 121–200, 20 within 201–400, none older.

**Effective tax rate.** New resolver concepts:
- `pretax_income`: `IncomeLossFromContinuingOperationsBeforeIncomeTaxes…NoncontrollingInterest`, then `…MinorityInterestAndIncomeLossFromEquityMethodInvestments`.
- `income_tax_expense`: `IncomeTaxExpenseBenefit`.

The exporter pairs them on one period, TTM first, then annual. Where both are current it writes the rate with its period and basis. A loss, or a rate outside 0–100%, gives no rate with a note, never zero.

Comparison with the DCF's derived rate `(OI − I − NI)/(OI − I)`, on the 203 companies that have both:
- the median gap is 3.3 percentage points;
- the gap exceeds 5 points for 81.

The DCF's rule is unchanged (no method change this phase). Valuation now offers the filed rate beside the optional tax field, with its period; it is applied only if the user chooses it. Making the filed rate the default is a DCF method change, recorded in the backlog.

**Sectors and peers.**
- 12 sectors and 53 SIC major groups (baseline 32). Communication Services now has 17 companies (baseline 6), Real Estate 30 (baseline 1).
- Valuation adds an industry table (same sector and industry) when at least 3 eligible peers exist. It shows the median and quartiles by linear interpolation and a percentile rank, flagged as a small sample below 10 peers (`src/lib/peers.ts`).

### 9.5 Mapping registry and review queue

`ingest/mappings/registry.csv` (69 rows, version 1) records every tag the resolver accepts, with its role, scope, evidence and status, plus 17 rejected near-misses with the reason. `ingest/mappings/README.md` defines the columns, statuses and the review process. A test checks that the registry and `CONCEPT_SPECS` agree, so the code cannot accept a tag the registry does not list.

Review queue, by impact on the candidate. None of these is mapped; each needs two independent pieces of evidence (§6.3) and a fixture.

| # | Item | Affected | Evidence seen | Proposed evidence |
|---|---|---|---|---|
| Q1 | **Revenue: a contract-revenue subset chosen over the total.** Highest priority; also affects the committed dataset | 44 companies whose chosen tag and `Revenues` differ by more than 10% in the same 10-K, for the latest fiscal year both report. **32 candidate company files** show a revenue more than 10% off the filed total. In the **committed `public/data`**: BLK, HUM, NTRS, SF, VIRT, WMB and DHR (DHR's comparison year is 2018). | CHTR FY2025: `RevenueFromContractWithCustomerIncludingAssessedTax` $0.889B, `Revenues` $54.774B (accession 0001091667-26-000017). HUM $5.8B vs $129.7B; MET $2.4B vs $77.1B; AMT $0.9B vs $10.6B. The resolver puts the ASC 606 tags first, and the compatibility test only runs when the chosen tag is stale, so a current subset is never questioned. Some differences run the other way (BLK, WMB, GIS: chosen > `Revenues`). | Per filer: which element is the income statement's top line (presentation linkbase), plus the same-filing comparison. A rule preferring the total wherever both are filed for one period is a resolver method change (C11) and needs this evidence and a fixture per pattern. **Interim (rule 7, implemented):** where both are filed in one filing for one period and differ by more than 0.5%, revenue is withheld as `unresolved`: 64 candidate companies. |
| Q2 | Split-tag series (annual figure under a sibling tag) | interest 26, net income 18, pre-tax 16, D&A 15, capex 13, revenue 12, cost of revenue 11 | PPG, IFF interest: quarters under `InterestExpense`, years under `InterestExpenseNonoperating` | Agreement of the sibling's annual figure with the sum of four filed quarters, plus the filing's statement line |
| Q3 | Interest expense: operating and nonoperating variants | `InterestExpenseOperating` 27, `InterestExpenseNonoperating` 18 among companies missing interest | Current filings | Statement line; banks excluded (interest is their cost of goods) |
| Q4 | Capex | 134 companies without capex; 72 of them file `PaymentsToAcquireProductiveAssets` | Already rejected in the registry: it includes intangibles | Cash-flow statement line and a separate PP&E figure; otherwise stays rejected |
| Q5 | Total debt from `LongTermDebtNoncurrent` + current portion | 35 missing debt file `LongTermDebtNoncurrent` currently | R1 | As R1: the balance-sheet presentation, guarding against double counting |
| Q6 | Cash moved to the restricted-cash total | 68 of 70 missing cash file `CashCashEquivalentsRestrictedCash…` | A different quantity | Decision C5 first |
| Q7 | Operating income | 114 missing; 95 file only pre-tax income | Pre-tax is not operating income | Never substituted; only a filer-presented subtotal (R3) |
| Q8 | D&A | 40 missing; 30 file `Depreciation` alone | A component | The filer's cash-flow D&A line |

### 9.6 Performance and size

| | Baseline | Candidate |
|---|---|---|
| Build: SEC replay and ingest | 88 s in all | 82 s ingest |
| Prices (5 years daily) | | 101 s; 251,463 rows, 502 tickers |
| Analytics and export | | 144 s, of which most was `company_risk`; 64 s after its rewrite |
| Published files | 819 KB | 2,280 KB |
| `screener.json` | 293 KB (57 KB gzip), parse 1.6 ms | 793 KB (153 KB gzip), parse 1.7 ms |
| Company file | mean 1.4 KB | mean 1.5 KB, max 1.9 KB; 500 files |
| `companies/index.json` | 8.4 KB | 22.5 KB |
| App bundle | | JS 386 KB, CSS 96 KB, unchanged by the data |

**`company_risk` view.** It used correlated subqueries per company, which made it quadratic in the price history. It was rewritten with window aggregates and gives identical results: 502 rows, 0 differences, 0.47 s.

**Stage B extrapolation.**
- SEC listings: 6,028 CIKs with a NYSE, Nasdaq, CBOE or TXSE listing; 7,630 securities; 858 CIKs with more than one ticker.
- Retrieval at the measured 0.66 s per CIK: about 33 minutes for 3,000 companies and 66 minutes for 6,000.
- Raw SEC documents (companyfacts and submissions) at the measured 3.7 MB per CIK: ~11 GB for 3,000 and ~22 GB for 6,000; about 0.27 MB per CIK gzipped.
- The Screener at 1.6 KB per row: ~4.8 MB raw for 3,000, ~1 MB gzip.

### 9.7 Publication gate on the candidate

`validate-data` on the Stage A candidate, after decision C9: **PASS, 48 of 48 rules** (with the baseline comparison). Before C9: FAIL, not relaxed. After the final correction (C8, rule 7, `export_c3i_v5`, rebuilt from the same SEC caches and the same price history, with prices fetched only for the six newly admitted companies): **PASS, 48 of 48** with the baseline, pipeline checks 13 of 13.

**Failures fixed as bugs:**
- **ROA date for 3 companies (HII, HOOD, HSY).** The check compared ROA's period with the balance date, while ROA uses the assets date. `assets_as_of` is now exported and checked.
- **Price age, 499 rows.** `generated` used the machine's local date and the database uses UTC. The export now stamps UTC (`utc_today`, tested in a UTC+14 zone). The final candidate was exported in the local zone and stamped 2026-12-16, the UTC date.

**Failures resolved by decision C9.** All came from one inconsistency between the two exporters (pre-existing, first reached at this scale):
- **CLX and FERG:** Screener rows but no company file.
  - `export_static` skipped a company with neither current revenue nor current net income.
  - CLX: the FY2026 annual figure is missing from companyfacts, so the April–June quarter cannot be derived.
  - FERG: a fiscal-year change, with a 10-KT for 2025-08-01..2025-12-31 and no four contiguous quarters.
  - Both have market caps, so the Screener kept them.
- **CHTR:** a company file but no Screener row.
  - Its Screener revenue is blank (no TTM) and it has no market cap, so the Screener filter `revenue OR market_cap` dropped it.
  - Its company file shows the FY2025 annual figure of the wrong tag ($0.889B, Q1).
- **Consequences** of the CHTR row: the Communication Services sector count (18 vs 17), two eligibility counts, and 16 in-sector percentiles. The SQL computed these over all companies, while the export dropped the row.

**Decision C9 (approved after Phase 3I): publish with blanks.** Every processed company gets a company file and a Screener row. Each unavailable figure is blank, with its reason in `meta.blanked` and `input_status`.
- `export_static` no longer skips a company for lacking revenue and net income.
- The Screener export has no row filter (`export_analytics.SCREENER_SQL`).
- Shells and successor CIKs are still held back upstream by the history guard, with their reason in `universe.json`.
- A company with no balance sheet is still left out of `export_static`. That is a broken identity, not a blank, and the gate's published = processed rule then refuses the dataset, so it fails closed.

**CLX, FERG and CHTR after the final correction** (each blank has its reason in the company file's `meta.blanked` and the Screener's `input_status`):
- **CLX: published, flows blank (unavailable).** 9 of 18 figures. Its FY2026 annual figure (to 2026-06-30) is absent from companyfacts, so no fourth quarter and no TTM; its last annual figures end 2025-06-30, 457 days behind. Screener: market cap $13.3B, revenue, margins, P/E and growth blank (`no_ttm`). Equity is negative, so no ROE or D/E. Its dated fiscal-year history stays in `growth.json` (latest 2025-06-30).
- **FERG: published, flows blank (unavailable).** 10 of 18. Its fiscal-year change (10-KT for 2025-08-01..2025-12-31) leaves no four contiguous quarters; last annual figures end 2025-07-31. Screener: market cap $45.9B, D/E 0.71, flows blank (`no_ttm`).
- **CHTR: published, revenue withheld (unresolved mapping).** Its FY2025 10-K (0001091667-26-000017) files `RevenueFromContractWithCustomerIncludingAssessedTax` $0.889B beside `Revenues` $54.774B for the same year; rule 7 withholds revenue with that evidence instead of publishing $0.889B. Gross profit is not filed. The market cap is blank because its share count was last reported 2016-06-30 (stale). 13 of 18 figures; ROE 12.7% and D/E 9.75 stand on current net income, equity and debt. It no longer appears in `growth.json` (that series was the wrong tag).
- None of them gets a margin, P/S, EV/revenue, growth or revenue-based percentile in the company files or the Screener; Vantage shows "Not available" with the missing input, and no DCF. Tests: the Screener SQL returns a company with no revenue and no market cap (pipeline fixtures). The gate passes a blank company and refuses it when either its file or its row is missing (`verify:data`).

**What the gate does not catch.** A figure that is consistent with its own tag, dates and ratios passes, even when the tag is the wrong quantity. Before rule 7, CHTR's $0.889B passed every rule. Rule 7 removes the cases the filing itself contradicts (64 companies, 0.6% to 100% apart). A subset tag with no total beside it in the same filing would still pass.

**Publication states (C9, final).**

| State | Treatment | Where it shows |
|---|---|---|
| Unavailable (not filed, no TTM, incomplete components) | Published, blank, with a reason code | `input_status` `not_reported` / `no_ttm` / `incomplete`; `meta.blanked` |
| Reported zero | Kept as 0, never blanked | the figure; tests in `verify:universe` section C |
| Stale (over 400 days behind) | Withheld | `stale:<date>`, `not_filing`; "last reported …" |
| Unresolved mapping (rule 7) | The affected concept withheld, the rest published | `unresolved`; "unresolved: …" with both values and the accession |
| Company-level integrity failure | Quarantined, not published | `universe.json` outcome and reason; counts against the 2% ceiling |
| Systemic failure | Publication blocked | exit 1 (ticker map, market data, ceiling, gate) |

Both exporters apply one inclusion rule: every `processed` company, and only those (`SCREENER_SQL` has no filter; `export_static` skips only a company with no balance sheet, which the gate then refuses). A blank input is never rated, ranked or valued: the SQL computes ratios and sector statistics only from non-null inputs, and Vantage, DCF and LBO require each input they use.

**Count reconciliation** (`coverage:report`, which now exits 1 if these do not balance):

| Count | Value | Explanation |
|---|---|---|
| Registry companies | 510 | 500 S&P CIKs + 9 kept non-members + AES (inactive) |
| Active / inactive | 509 / 1 | AES acquired and delisted |
| Processed / quarantined | 508 / 1 | SN held back (`incomplete_history`); was 502 / 7 before C8 |
| Registered securities | 513 (512 active) | each company's ticker plus the share-class aliases FOX, GOOG, NWS |
| Published securities | 511 | 508 companies + 3 aliases, which resolve to their company's one file |
| S&P source | 503 symbols, 500 companies | the three dual-class companies list two symbols each |
| Company files = Screener rows = index entries | 508 = 508 = 508 | excluded by either exporter: 0 |
| Earlier "500" | — | the company files of the pre-C9 build (CLX and FERG skipped), and also the S&P CIK count |
| Earlier "502" | — | processed companies after C9, before C8 |
| Earlier "7" | — | held back before C8: XOM, FDXF, HONA, Q, SKYD, VYLR, SN |
| Earlier "512" | — | active registered securities (509 active companies + 3 aliases) |

Dual-class companies (GOOGL, FOXA, NWSA): one company file each (the alias has none), one set of statements, and no market cap in the Screener or input price in Vantage, so no market cap is formed from one class's price (checked by the report and the gate).

**Vantage balance check and noncontrolling interests (not investigated further).** For CLX, Vantage reports "the balance sheet does not balance". The figures: assets $7.832B − liabilities $7.711B = $0.121B, against parent equity of −$0.039B. The $0.16B gap is probably a noncontrolling interest, which the Phase 3D check does not allow for. This is a backlog item.

**Decision C8 (Phase 3I final correction): documented short histories.** The global history guard is unchanged: 250 facts and 3 years of the company's own statements (`ingest.MIN_FACTS`, `MIN_HISTORY_YEARS`). A company that fails it is held back unless its registry row documents a corporate event that its own filings confirm (`universe.history_verdict`). Histories are never combined: the verdict reads one CIK's facts and filings, and a predecessor's statements are never attached to a successor.

- **Documented event.** `ingest/universe_sources/history_events.csv` (reviewed, committed) gives the event (`spin_off`, `successor_reorganization` or `merger_successor`), the accession numbers that prove it, and `history_since`. `build_universe.py --history-events` copies it onto the company's registry row by CIK; an event for an unknown or inactive company is an error.
- **Verification at ingest, against the company's own submissions:**
  - every cited accession is one of its filings, and one of them is the form the event requires (Form 10 `10-12B`/`10-12G` for a spin-off, `8-K12B`/`8-K12G3` for a successor, `S-4` for a merger successor); otherwise `history_unverified`;
  - `history_since` equals the filing date of the earliest cited filing, so the date is checked rather than asserted; otherwise `history_unverified`;
  - it has filed at least one 10-K or 10-Q since then; otherwise `incomplete_history` (coverage is missing, not corrupt);
  - every 10-K, 10-Q and 10-KT it filed since then has facts in its companyfacts; otherwise `truncated_history`, naming the accession (the data is truncated);
  - its core statements resolve (total assets, and revenue or net income); otherwise `incomplete_history`.
  - If all hold, it is processed, and `universe.json` records "short history accepted (C8)" with the event, evidence and the guard's finding.
- **Without an event,** a company failing the guard stays held back. If its recent periodic reports are missing from its facts, the reason is `truncated_history`. If it first filed within 3 years, the reason is `incomplete_history` with "a new registrant ... missing history, not truncated". Otherwise the reason is `incomplete_history`, "probably a shell or successor CIK".
- **Why the truncation check is not global.** 40 established S&P companies (AEE, AEP, C, CAH, CMS, CNP, D, DTE, DUK, ED, ES, EVRG and others) list recent 10-Qs whose facts appear only under a co-registrant or parent CIK (combined filings). A global check would quarantine them for a normal practice, so truncation is tested only for companies the guard already flags.

**Applied to the 7 held back in Stage A** (evidence read from each company's own submissions):

| Ticker | CIK | Event | Evidence (earliest = `history_since`) | Own reports since | Outcome |
|---|---|---|---|---|---|
| XOM | 0002115436 | successor reorganisation | 8-K12B 0001193125-26-291990 (2026-07-01) | 2, all with facts | processed (C8) |
| FDXF | 0002082247 | spin-off | 10-12B 0001104659-26-004329 (2026-01-16), 10-12B/A 0001104659-26-041977 | 2 | processed (C8) |
| HONA | 0002089271 | spin-off | 10-12B 0001628280-26-013549 (2026-03-03), two 10-12B/A | 2 | processed (C8) |
| Q | 0002058873 | spin-off | 10-12B 0001193125-25-093594 (2025-04-24) | 5 | processed (C8) |
| VYLR | 0002128626 | spin-off | 10-12B 0001193125-26-288697 (2026-06-29) | 1 | processed (C8) |
| SKYD | 0002041610 | merger successor | S-4 0001193125-24-250679 (2024-11-04) | 7 | processed (C8) |
| SN | 0001957132 | none | Its earlier history is in 20-F filings, a change of reporting regime rather than a corporate event | — | held back, `incomplete_history` (needs C2) |

XOM's predecessor CIK 0000034088 keeps its own history and is not attached. Nothing in Stage A was truncated: every documented company's own reports since its event have facts.

### 9.8 Requirements before Stage B and Stage C

- **Gate:** Stage A passes `validate-data` (done after C9 and C8). Q1's contradicted figures are withheld (rule 7); publishing the filed totals for those 64 companies is C11.
- **Share-class classification** from the cover page (`dei:Security12bTitle`, `TradingSymbol` per class). The SEC exchange map alone cannot tell a class of common stock from a preferred, warrant, unit or right: about 1,126 tickers look like those by suffix, which is a heuristic and is not used.
- **Size ranking** for "~3,000 largest", which needs market data for every candidate: the licence question (C1, C3).
- **Disk:** ~11 GB raw companyfacts, or a streaming parse of the bulk `companyfacts.zip` (§6.2).
- **Quarantine policy at scale:** C8 is implemented for documented events; at Stage B the event file must be built from SEC filing searches (Form 10, 8-K12B, S-4), with review. Company-level integrity quarantine (§6.5).
- **Distribution** off the repository (C3) before the Screener passes a few MB.
- **Stage C:** IFRS filers (`ifrs-full`, 20-F/40-F) need their own concept lists and a decision (C2); non-US prices need currency handling, which is not planned.

### 9.9 Open decisions after Phase 3I

| # | Decision | Status |
|---|---|---|
| C1 | Constituent source and licence | S&P 500 from a dated Wikipedia revision (CC BY-SA), GICS not copied; the market-data licence for redistribution is still open |
| C2 | IFRS filers | Open; excluded by eligibility (`foreign_private_issuer`) |
| C3 | Hosting at scale | Open; the candidate (2.3 MB) still fits the repository |
| C4 | Quarantine ceiling | 2%, unchanged |
| C5 | Cash definition | Open; blocks Q6 |
| C6 | Market cap across classes | Withheld for multi-class companies (§9.3). Vantage computes price × the filer's total common shares for 18 single-listed companies whose Yahoo cap disagreed (REITs with operating-partnership units, HSY's convertible class B, APP, PLTR, DELL, COIN). That is the usual basis when classes have equal economic rights; the per-class check needs the Stage B cover-page work. |
| C7 | Mapping review | Registry and process in place (§9.5); reviewer to be named |
| C8 | History guard for successors and spin-offs | **Implemented:** a shorter history only with a reviewed corporate event confirmed by the company's own filings; global guard unchanged; histories never combined (§9.7) |
| C9 | Exporter inclusion rule | **Decided: publish with blanks** (§9.7); implemented and tested |
| C11 | Revenue: total (`Revenues`) against an ASC 606 subset when both are filed | Interim: contradicted values withheld (rule 7, 64 candidate companies). Open: which total to publish per filer; the committed dataset keeps its old values until a refresh is authorised (Q1) |
| C10 | Filed effective tax rate as the DCF default | New; method change, backlog |
