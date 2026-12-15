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

| # | Decision |
|---|---|
| C1 | Constituent source for S&P 500 and later stages, and its licence |
| C2 | Whether IFRS filers (20-F/40-F) are in scope |
| C3 | Hosting for published data at scale (object storage/CDN vs repository) |
| C4 | Quarantine ceiling (proposed 2%) |
| C5 | Cash definition for EV (§9.5 of CALCULATION_SPEC), which decides R5 |
| C6 | Market cap across share classes (R6) |
| C7 | Who reviews proposed mappings, and the evidence threshold (proposed: two independent pieces) |
