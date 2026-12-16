# Accounting Lab Expansion: Product Requirements

**Status:** Phase 5E.1 proposal for approval. Nothing here is implemented. What has been built is recorded only in [ACCOUNTING_LAB_SPEC.md](ACCOUNTING_LAB_SPEC.md) §§10–13. When a phase below is approved and built, its as-built rules go there, and the proposal here is marked as superseded for that part.

Companion specifications (all proposals, Phase 5E.1):

| Document | Covers |
|---|---|
| This document | Vision, research, architecture assessment, templates, design direction, decisions for approval |
| [ACCOUNTING_LAB_ACCOUNTS_SPEC.md](../finance/ACCOUNTING_LAB_ACCOUNTS_SPEC.md) | Expanded chart of accounts, transaction mechanics, concept classification |
| [ACCOUNTING_LAB_PERIODS_SPEC.md](../finance/ACCOUNTING_LAB_PERIODS_SPEC.md) | Multi-period architecture, persistence migration, compatibility |
| [ACCOUNTING_LAB_ANALYSIS_SPEC.md](ACCOUNTING_LAB_ANALYSIS_SPEC.md) | Experiment framework and financial analysis |
| [ACCOUNTING_LAB_ROADMAP.md](ACCOUNTING_LAB_ROADMAP.md) | Phases, dependencies, acceptance criteria, verification |

---

## 1. Vision

"Spire should teach through curiosity, not curriculum."

The Accounting Lab grows around three pillars that share one engine and one document:

| Pillar | The student… | Built on |
|---|---|---|
| **Business Sandbox** | runs a fictional business and sees what each decision does to the statements | The document, transaction forms, replay (exists) |
| **Accounting Experiments** | changes an assumption or a measurement policy and compares results against a named baseline | Policies as settings, non-destructive evaluation ([ANALYSIS_SPEC](ACCOUNTING_LAB_ANALYSIS_SPEC.md) §2) |
| **Financial Analysis** | reads what happened, traces it to transactions and compares alternatives | Metrics, attribution and bridges computed from the engine's report ([ANALYSIS_SPEC](ACCOUNTING_LAB_ANALYSIS_SPEC.md) §3) |

Principles carried forward unchanged:

1. **The engine is the only source of figures.** Every number on screen is a field of an engine report or a documented, tested function of one. No component sums amounts.
2. **Exploration is unrestricted.** No level, lesson, quiz, score, streak or unlock. Templates and experiments are optional starting points.
3. **Guidance is optional.** Explanations stay closed until opened (EDUCATIONAL_CONTENT_SPEC §11).
4. **Calculations are transparent.** Every derived amount can be traced to journal lines, records, policies and stated assumptions.
5. **Sandbox simplifications are labelled.** Where the Lab is simpler than US GAAP, the screen says so (ACCOUNTING_LAB_SPEC §12.3 pattern).
6. **Nothing posts by accident.** Previews, sliders and comparisons never change the document. Only an explicit "Record" or "Apply" does.

Not a goal: bookkeeping software (no invoices, bank feeds, payroll or tax filing), a game with win conditions, or a course with an order of topics.

---

## 2. Research

### 2.1 Method and limitations

- Twelve web searches in December 2026 (standard mode). Findings below come from search-result summaries of the pages listed, not from using the products. No product was signed up for or tried; pricing and access were not checked.
- Authoritative standards were read through firm and publisher summaries (Deloitte DART, PwC Viewpoint, KPMG, BDO, EY, RSM, Journal of Accountancy). The FASB Codification itself was not opened. Where a statement below comes from general accounting knowledge rather than a retrieved source, it is marked **(general knowledge, to verify against the Codification)**.
- Vendor pages describe their own products and are marketing.
- **Verified** below means "stated in a retrieved source". **Proposed** means a product idea for Spire.

### 2.2 Accounting education products (verified)

| Product | What the sources say it does | Source |
|---|---|---|
| The Accounting Game (1983) | Students pretend to run a lemonade stand, then build on it to learn how statements are structured and related | [SlideShare summary of a study](https://www.slideshare.net/SteveSmalt/the-impact-of-an-accounting-simulation-on-performance-and-perception) |
| Monopoly as a simulation | Game transactions feed the accounting cycle in an introductory course (2007 article) | [ProQuest](https://proquest.com/docview/210911653) |
| Capsim Capstone / CapsimCore | Team tournament running a simulated corporation across functions; added pro forma statements and ratios in 2023; used by 1,500+ institutions (vendor claim) | [Capsim blog](https://capsim.com/blog/new-proformas-for-capsimcore), [Capstone](https://www.capsim.com/product-catalog/business-simulations/capstone?hsLang=en), [BGSU](https://www.bgsu.edu/business/about/news/2019/12/business-simulations-improve-learning-and-assessment.html) |
| Knowledge Matters Virtual Business: Accounting | Students use statements and ratio analysis on business problems; can run a whole business, including multiplayer competition | [Knowledge Matters](https://www.knowledgematters.com/high-school/accounting/) |
| Stukent Simternship | Transaction analysis, accounting equation effects, journal entries, income statement | [Stukent](https://www.stukent.com/high-school/accounting-simternship-high-school) |
| Yale Learning Accounting | Records transactions and builds statements automatically or by hand; a presentation mode reveals effects one step at a time | [Yale](https://learning-accounting.yale.edu/node/48) |
| NYU Stern Learning Science Lab | A Financial Statements Simulator where students predict how a coffee cart's transactions affect its statements | [NYU Stern](https://www.stern.nyu.edu/portal-partners/faculty-staff/learning-science-lab/projects/accounting-apps.md) |
| Finsimco | Bookkeeping, accrual accounting and financial reporting simulations | [Bookkeeping](https://finsimco.com/simulations/bookkeeping), [Accrual](https://finsimco.com/product/accrual-accounting-simulation) |
| MonsoonSIM | Business simulation with journal entries and statements, real-time feedback | [MonsoonSIM](https://www.monsoonsim.com/news/1088980/boost-financial-skills-with-hands-on-business-simulations) |
| OpenStax Principles of Accounting | Free textbook (CC BY-NC-SA) covering the accounting cycle, adjustments, merchandising, long-term liabilities and the effective interest method | [OpenStax](https://openstax.org/books/principles-financial-accounting/pages/preface), [Open Textbook Library](https://open.umn.edu/opentextbooks/textbooks/694), [Effective interest](https://openstax.org/books/principles-financial-accounting/pages/13-2-compute-amortization-of-long-term-liabilities-using-the-effective-interest-method) |

Evidence on learning outcomes was thin in what was retrieved: the sources are mostly descriptive, and one small study (16 students) could not show that its business game improved statement reading.

### 2.3 What the research suggests (proposed, not verified)

Patterns seen across these products, and where Spire can differ without copying:

| Common pattern | Spire's opportunity |
|---|---|
| Competitions, scores and rounds (Capsim, Virtual Business) | No winning. The reward is seeing why the numbers moved |
| Fixed sequences of tasks and assessment (Simternship, courseware) | Optional experiments that can be edited, skipped or abandoned |
| Statements as an end-of-round output | Statements recalculated after every transaction, with the change itself as the object of study (exists) |
| One accounting policy, fixed by the simulation | Policy comparison: the same activity measured two ways, side by side |
| Prediction exercises (NYU) | Optional "predict, then record" is compatible with the Lab, without grading (a candidate idea, not in the initial scope) |
| Closed calculation | Every figure traceable to journal lines and stated assumptions |

### 2.4 Authoritative references (US GAAP)

| Topic | What was verified | Source |
|---|---|---|
| Codification access | Basic View is free without an account | [NCSU Libraries](https://www.lib.ncsu.edu/node/58019), [FASB FAQ](https://storage.fasb.org/FASB%20ASC%20FAQ.pdf) |
| ASC 230 cash flows | Direct method encouraged; a reconciliation of net income to operating cash flow is required either way; nearly all issuers use the indirect method | [Deloitte DART 3.1](https://dart.deloitte.com/USDART/home/codification/presentation/asc230-10/roadmap-statement-cash-flow/chapter-3-format-presentation/3-1-form-content-statement-cash), [SEC statement](https://www.sec.gov/news/statement/munter-statement-cash-flows-120423) |
| ASC 606 revenue | Consideration received before a contract meets Step 1 is generally a deposit liability; over-time recognition for qualifying construction | [KPMG](https://kpmg.com/kpmg-us/content/dam/kpmg/frv/pdf/2024/exec-summary-revenue-recognition-1224.pdf), [Deloitte DART](https://dart.deloitte.com/USDART/home/codification/revenue/asc606-10/roadmap-revenue-recognition/chapter-1-overview?combine), [RSM](https://rsmus.com/content/dam/rsm/insights/financial-reporting/1pdf/changes-to-revenue-recognition-in-the-construction-industry.pdf) |
| ASC 326 credit losses | Trade receivables are in scope; effective for private companies and smaller reporting companies for fiscal years beginning after 15 December 2022 | [Deloitte Spotlight](https://dart.deloitte.com/USDART/home/publications/deloitte/accounting-spotlight/2023/cecl-commercial-entities), [Forvis Mazars](https://www.forvismazars.us/forsights/2022/12/cecl-standard-for-non-financial-institutions) |
| ASC 330 inventory | Since ASU 2015-11, inventory other than LIFO and retail method is measured at lower of cost and net realizable value; LIFO and retail keep lower of cost or market | [PwC Viewpoint](https://viewpoint.pwc.com/dt/us/en/fasb_financial_accou/asus_fulltext/2015/asu_201511inventory_/asu_201511inventory__US/asu_201511inventory__US.html), [Journal of Accountancy](https://www.journalofaccountancy.com/issues/2015/oct/fasb-simplifies-inventory-measurement-guidance/) |
| LIFO | US GAAP permits LIFO; IAS 2 prohibits it; IRC §472(c) requires a LIFO taxpayer to use LIFO in reports to owners and creditors (the conformity rule) | [KPMG IFRS vs US GAAP](https://kpmg.com/us/en/articles/2026/inventory-accounting-ifrs-accounting-standards-vs-us-gaap.html), [Tax Adviser](https://www.thetaxadviser.com/issues/2009/mar/mustlifogotomakewayforifrs.html), [Journal of Accountancy](https://www.journalofaccountancy.com/issues/2012/aug/20125571.html) |
| ASC 360 impairment | Two steps: recoverability against undiscounted cash flows, then loss = carrying amount − fair value. No reversal for assets held and used **(general knowledge, to verify: ASC 360-10-35-20)** | [Deloitte DART 2.4](https://dart.deloitte.com/USDART/home/codification/presentation/asc205-20/roadmap-disposals-long-lived-assets-discontinued-operations/chapter-2-long-lived-assets-classified/2-4-testing-long-lived-assets), [2.5](https://dart.deloitte.com/USDART/home/codification/presentation/asc205-20/roadmap-disposals-long-lived-assets-discontinued-operations/chapter-2-long-lived-assets-classified/2-5-measurement-an-impairment-loss) |
| ASC 350 goodwill | ASU 2017-04 removed Step 2: impairment = carrying amount of the reporting unit over its fair value (limited to goodwill **(general knowledge, to verify)**). Private companies may elect to amortize goodwill over up to 10 years (ASU 2014-02) | [Deloitte Heads Up](https://dart.deloitte.com/USDART/home/publications/archive/deloitte-publications/heads-up/2017/fasb-eliminates-step-2-from-goodwill), [Deloitte DART 1.2](https://dart.deloitte.com/USDART/home/codification/assets/asc350-20/goodwill/chapter-1-overview-scope/1-2-history-goodwill-impairment-model) |
| ASC 805 business combinations | Goodwill is a residual: consideration (plus NCI and previously held interest) over identifiable net assets at fair value; a shortfall is a bargain purchase gain after reassessment | [Deloitte DART 5.1](https://dart.deloitte.com/USDART/home/codification/broad-transactions/asc805-10/roadmap-business-combinations/chapter-5-measurement-goodwill-or-gain/5-1-measuring-goodwill), [5.2](https://dart.deloitte.com/USDART/home/codification/broad-transactions/asc805-10/roadmap-business-combinations/chapter-5-measurement-goodwill-or-gain/5-2-measuring-a-bargain-purchase) |
| ASC 835-30 interest method | The interest method is required; other methods only if results are not materially different | [Deloitte DART 6.2](https://dart.deloitte.com/USDART/home/codification/liabilities/asc470-10/roadmap-debt/chapter-6-subsequent-accounting-for-debt/6-2-interest-method) |
| ASC 842 leases (lessee) | Operating lease: single straight-line cost; ROU amortization is the plug against liability accretion. Finance lease: amortization plus interest, front-loaded; principal paid is financing, interest operating; operating lease payments are operating | [KPMG](https://kpmg.com/kpmg-us/content/dam/kpmg/frv/pdf/2021/asc-842-for-lessees.pdf), [Deloitte DART 7.6](https://dart.deloitte.com/USDART/home/codification/presentation/asc230-10/roadmap-statement-cash-flow/chapter-7-common-issues-related-cash/7-6-leases), [8.9](https://dart.deloitte.com/USDART/home/codification/broad-transactions/asc842-10/roadmap-leasing/chapter-8-lessee-accounting/8-9-codification-examples) |
| ASC 740 income taxes | Accelerated tax depreciation against straight-line book depreciation creates a deferred tax liability; since ASU 2015-17 deferred taxes are presented as noncurrent. Measured at the enacted rate expected to apply **(general knowledge, to verify: ASC 740-10-30)** | [Deloitte DART 13.2](https://dart.deloitte.com/USDART/home/codification/expenses/asc740-10/deloitte-s-roadmap-income-taxes/chapter-13-presentation-income-taxes/13-2-statement-financial-position-classification), [CPA Journal](https://www.cpajournal.com/2016/06/06/fasbs-new-standard-classifying-deferred-taxes/) |

Before any phase implements one of these topics, its rule must be checked against the Codification text (Basic View) and the reference recorded in ACCOUNTING_LAB_SPEC with the as-built section.

---

## 3. Existing architecture assessment

### 3.1 What exists and can be reused

| Piece | File | Reusable for |
|---|---|---|
| Chart metadata drives every statement (classification, normal side, cash flow role, income statement group, section, subledger, raw) | `src/lib/accounting/chart.ts` | New accounts are mostly data. Statements, trial balance and invariants iterate over `ACCOUNTS` |
| Cash flow line catalogue with direction and counterpart rules | `chart.ts` | New lines (asset sale proceeds, share repurchases, lease principal) |
| Integer cents, rates in parts per million, one rounding per derived line, cumulative rounding for schedules | `money.ts`, `records.ts` | Effective interest, lease schedules, inventory layers |
| Pure `postTransaction` that rejects without side effects; deterministic `replay` | `ledger.ts` | Every new kind; previews and comparisons (replay is already side-effect free) |
| 12 invariants after every accepted step, including subledger reconciliation | `statements.ts` | Extended with new record types and period invariants |
| Linked records (assets, loans, prepayments, dividends) with opening records | `records.ts` | Pattern for contracts (deferred revenue), inventory layers, intangibles, leases, bonds |
| Lab document = opening + settings + accepted transactions; every action replays first | `src/lib/accountingLab/document.ts` | Policies become settings; branches become documents |
| Strict revival from a whitelist, then replay; scenarios in an envelope with `schemaVersion` | `document.ts`, `src/lib/persist.ts` | Migration (needs a migration step, §3.3) |
| Forms, suggestions, record choices | `forms.ts`, `view.ts` | New kinds follow the same `kindSpec` pattern |
| Before/after figures by key (`figures`, `changes`) | `view.ts` | Attribution of linear quantities is already exact per step |
| Learn framework, Lab concepts, contextual explainers, experiments that only prefill | `src/lib/learn/`, `experiments.ts` | Experiments v2 and analysis explanations |
| Vantage ratio formulas and value states (available, not available, not meaningful, not defined) | `src/lib/analysis.ts`, CALCULATION_SPEC §1.1, §3 | Analysis metrics, without the health ratings ([ANALYSIS_SPEC](ACCOUNTING_LAB_ANALYSIS_SPEC.md) §3.2) |
| Verification: `verify:accounting` (388, with an independent oracle over 300 seeded sequences), `verify:accounting-lab` (241), browser checks (72) in CI | `scripts/` | Every phase extends the oracle before acceptance |

### 3.2 Constraints

1. **One period, no dates.** Elapsed time is a month count per record, bounded at 12 per record (policy C6). Tax is a year-to-date system entry rebuilt with every report. There is no carry-forward.
2. **Closed type unions.** `AccountId`, `CashFlowLineId`, `TransactionKind`, `InvariantId` and `Subledger` are closed unions. Each addition touches revivers, forms, the oracle, `conceptFor` and view keys. That is intended (exhaustiveness checks), but it makes each new kind a cross-file change.
3. **Cash flow classification is per account, not per journal line.** The indirect method is derived from balance changes with one role per account. Disposals, acquisitions and closing entries cannot be classified correctly that way; line-level activity tags are a required extension before disposals (ACCOUNTS_SPEC §3.2).
4. **Retained earnings carries `cashFlowRole: 'financing'`** because a dividend declaration is the only direct posting to it. Closing entries, prior-period adjustments or treasury stock retirement would break that assumption (PERIODS_SPEC §4).
5. **Inventory cost is typed by the student** on each sale (limitation L7). No quantities or unit costs exist, so FIFO, LIFO and weighted average need a new inventory subledger and a changed `sale` input.
6. **Interest is simple interest on a principal the student states** (ACCOUNTING_LAB_SPEC §12.3). Bonds and leases need schedules computed by the engine.
7. **Straight-line depreciation only; no disposals, impairments or changes of estimate.**
8. **Replay cost.** Every edit replays the whole document, and every step builds a full report to check invariants. Acceptable at the 200-transaction cap; recurring transactions over several years could multiply postings by 10 or more (PERIODS_SPEC §7).
9. **Persistence versioning is global.** `persist.ts` discards every payload whose envelope version differs from `SCHEMA_VERSION`, for every module. Bumping it to change the Lab would wipe portfolios, companies and budgets. Lab migrations must use `LAB_SCHEMA_VERSION` inside the payload with an explicit migration function (PERIODS_SPEC §8).
10. **Scenarios refuse any other `schemaVersion`** today (`document.ts`). A v2 writer must ship with a v1 reader in the same release, or saved scenarios become unreadable.
11. **Revival limits** (20 records of each kind, 12 lines per manual entry, 200 transactions) will need review for multi-period documents.
12. **Screen density.** The user reported not knowing where to look next. Each new feature adds controls to a screen that already lacks hierarchy (§7, decision D14).

### 3.3 Dependencies between proposed features

```
Schema v2 + migration infrastructure ──┐
Line-level cash flow classification ───┼─> Tier 1 transactions (single period)
                                       ├─> Measurement policies as settings ──> Inventory layers, depreciation methods
                                       │                                      └─> Policy comparison experiments
                                       └─> Dated documents and periods ──┬─> Closing, comparatives, trends
                                                                          ├─> Schedules (interest, bonds, leases)
                                                                          ├─> Recurring transactions, aging
                                                                          └─> Deferred taxes (needs a tax basis per asset)
Analysis metrics (single period) ──> Trends (needs periods)
Inventory layers ──> Manufacturing (needs raw materials, WIP, finished goods)
Intangibles + impairment ──> Goodwill and acquisitions ──> M&A integration (Phase 6)
```

### 3.4 Risks of expanding the single-period architecture

| Risk | Consequence | Mitigation |
|---|---|---|
| Per-account cash flow roles cannot classify disposals, acquisitions or closing entries | Misstated operating and investing cash | Line-level activity tags, proven identical on every existing benchmark first (ACCOUNTS_SPEC §3.2) |
| Retrofitting dates onto month-count transactions | Two meanings of time in one document | Keep v1 kinds valid in an explicit "single year, stated months" mode; dated documents use dated kinds (PERIODS_SPEC §3) |
| Tax recomputed year-to-date over several years | Wrong tax once a second year exists | Tax computed per fiscal year with its own system entry (PERIODS_SPEC §5) |
| Generated entries (schedules, recurrences) stored and then stale after an earlier edit | Books that disagree with their own records | Store rules, not their outputs; generate deterministically at replay (PERIODS_SPEC §6) |
| Global storage version bump | Every module's data lost | Never bump `SCHEMA_VERSION` for the Lab (constraint 9) |
| Replay time | Slow edits and previews | Period checkpoints, a posting budget, measured performance tests (PERIODS_SPEC §7) |
| Feature growth on a dense screen | Students lose their place | Decision D14 |
| Oracle not extended with the engine | Untested mechanics | Acceptance criterion in every phase (ROADMAP §3) |

---

## 4. Concept priorities

The full classification (educational value, complexity, dependencies, priority) is in [ACCOUNTS_SPEC §2](../finance/ACCOUNTING_LAB_ACCOUNTS_SPEC.md). Summary:

| Tier | Concepts | Why |
|---|---|---|
| **1: initial expansion, single period** | Accrued wages and expenses; deferred revenue and customer deposits; allowance for credit losses and write-offs; asset disposals with gains and losses; share issuance (exists) and repurchases | High teaching value, each a small extension of an existing pattern, no dates needed |
| **2: measurement policies** | Inventory quantities with FIFO, LIFO and weighted average; sales returns and discounts; depreciation methods (declining balance, units of production); intangibles and amortization; asset impairment; land | The basis for policy-comparison experiments |
| **3: needs periods** | Period-end adjustments and closing; bonds with premiums and discounts; leases; deferred taxes | Meaningless or misleading without dates and schedules |
| **4: long-term** | Manufacturing costs; over-time revenue for construction; acquisitions and goodwill | Large new subledgers, cross-module (M&A) |

---

## 5. Business templates

Optional starting points, not levels. Every amount is a round illustrative figure chosen so the opening balances balance; **none is an industry benchmark or a claim about typical performance**, and the screen says so. Names are fictional. Each lists the earliest phase whose mechanics it needs (ROADMAP §2).

| Template | Opening balance sheet (dollars) | Activities it invites | Disclosed assumptions | Earliest phase |
|---|---|---|---|---|
| **Retail: "Lantern Books"** (bookshop) | Cash 40,000; inventory 60,000 (in 5E.3: 300 units at 95 and 300 at 105); shop fittings cost 30,000, accumulated depreciation 12,000. = AP 15,000; note payable noncurrent 40,000; paid-in capital 50,000; retained earnings 13,000. Assets 118,000 = 55,000 + 63,000 | Inventory purchases at changing prices, cash and credit sales, returns, rent, wages accrued, loan interest | Two cost layers; rising purchase prices are the student's choice; no sales tax | 5E.2 (single cost), 5E.3 (layers) |
| **Services: "Ridgeline Consulting"** | Cash 35,000; receivables 45,000, allowance 2,000; prepaid insurance 6,000 (6 months left); computers cost 12,000, accumulated depreciation 4,000. = Accrued wages 8,000; AP 4,000; paid-in capital 20,000; retained earnings 60,000. Assets 92,000 = 12,000 + 80,000 | Billing on credit, slow collections, credit losses, accrued wages | Expected-loss rate entered by the student; no unbilled work | 5E.2 |
| **Software: "Tidepool Software"** (subscriptions) | Cash 250,000; receivables 30,000; computers cost 24,000, accumulated depreciation 8,000. = Deferred revenue 60,000 (annual plans billed in advance, opening contract records); accrued wages 10,000; paid-in capital 300,000; accumulated deficit −74,000. Assets 296,000 = 70,000 + 226,000 | Annual billing recognized monthly, wages, development costs expensed | Ratable recognition over each plan; development costs expensed (internal-use software capitalization under ASC 350-40 is out of scope and disclosed) | 5E.2 (deferred revenue), periods for monthly recognition by date |
| **Real estate: "Larkspur Properties"** (owns and lets a building) | Cash 20,000; land 100,000; building cost 400,000, accumulated depreciation 50,000. = Mortgage current 10,000, noncurrent 290,000; tenant deposits 6,000; paid-in capital 150,000; retained earnings 14,000. Assets 470,000 = 306,000 + 164,000 | Rent received, deposits, building depreciation (land not depreciated), mortgage interest and principal, impairment experiment | The company is a lessor with operating leases, recorded as plain rental revenue (lessor accounting under ASC 842 is not modeled); deposits held in ordinary cash | 5E.3 (land), periods for the mortgage schedule |
| **Manufacturing: "Alder Furniture Works"** | Cash 30,000; raw materials 20,000; work in process 10,000; finished goods 25,000; machinery cost 120,000, accumulated depreciation 40,000. = AP 15,000; note payable noncurrent 60,000; paid-in capital 70,000; retained earnings 20,000. Assets 165,000 = 75,000 + 90,000 | Materials issued, labour and overhead applied, completion, sales | Normal costing with a student-set overhead rate; variances closed to cost of goods sold | Tier 4 |
| **Construction: "Keystone Builders"** | Cash 50,000; billed receivables 40,000; contract assets 15,000; equipment cost 90,000, accumulated depreciation 30,000. = AP 25,000; contract liabilities 20,000; note payable noncurrent 50,000; paid-in capital 40,000; retained earnings 30,000. Assets 165,000 = 95,000 + 70,000 | Contracts recognized over time by cost incurred, billing ahead of or behind work | Cost-to-cost input method; no loss contracts, retention or variable consideration | Tier 4 |

Every template ships as a document fixture with a test that replays it with all invariants holding and every disclosed figure asserted (ROADMAP §3).

---

## 6. Experience requirements for the expansion

- Every new transaction kind gets a plain-language form, the change summary, an optional "Why did it change?" explanation and a Concepts entry, as in Phase 5D.
- Every sandbox simplification is listed in the Assumptions tab when the document uses it.
- Previews are labelled as previews and show their baseline by name ("compared with: your business as recorded").
- Experiments and templates that replace work ask first (the Phase 5D rule). Decision D15 extends this to the sample business and scenarios.

---

## 7. Design direction for Phase 7 (recorded, not implemented)

Approved direction, to be applied in the Phase 7 redesign (REMEDIATION_PLAN, Phase 7):

- Guide attention without restricting exploration.
- Keep the financial depth while reducing visual overload.
- A clear visual hierarchy and a natural reading order.
- Progressive disclosure and meaningful feedback after each interaction.
- **Financial Motion:** animated numbers, directional highlights, explicit comparison baselines and connected transitions between statements (REMEDIATION_PLAN, Phase 7).
- Direction of a change shown separately from whether it is good.
- Accessibility, including reduced motion.

Recorded user feedback: the current Lab has substantial useful content but too little hierarchy; the user had difficulty knowing where to look next. No redesign happens in Phase 5E.

---

## 8. Decisions requiring approval

| # | Decision | Recommendation | Where |
|---|---|---|---|
| D1 | Initial scope | Tier 1 (§4) in Phase 5E.2, single period, with schema v2 | ROADMAP §1 |
| D2 | Order of work | Single-period expansions and policies (5E.2–5E.4) before multi-period (5E.5) | ROADMAP §2 |
| D3 | Calendar | Relative periods ("Year 1, March"), not real dates | PERIODS_SPEC §2 |
| D4 | Period-end adjustments | The engine proposes them; the student records them (one by one or all); nothing is generated silently | PERIODS_SPEC §6 |
| D5 | Editing closed periods | Allowed, with every later period recalculated and a visible notice; optional lock per document | PERIODS_SPEC §4.4 |
| D6 | Inventory system | Perpetual records; FIFO, LIFO and moving weighted average; periodic variants only inside comparison experiments | ACCOUNTS_SPEC §4.6 |
| D7 | LIFO | Included, labelled: allowed under US GAAP, prohibited under IFRS, tied to tax by the conformity rule | ACCOUNTS_SPEC §4.6 |
| D8 | Credit losses | Allowance method with a student-entered expected-loss rate on receivables (simplified CECL); direct write-off only as a labelled non-GAAP comparison | ACCOUNTS_SPEC §4.3 |
| D9 | Policies vs activity | Measurement policies are document settings (with an optional per-record override); transactions record economic activity | ANALYSIS_SPEC §2.2 |
| D10 | Reuse of Vantage | Reuse formulas and value states; do not show Vantage's good/average/bad health ratings or guideline thresholds in the Lab | ANALYSIS_SPEC §3.2 |
| D11 | Ratio attribution | Numerator/denominator decomposition with a stated formula; no Shapley or regression attribution | ANALYSIS_SPEC §3.4 |
| D12 | Persistence | `LAB_SCHEMA_VERSION` 2 with a permanent v1 reader; never bump the global `SCHEMA_VERSION` | PERIODS_SPEC §8 |
| D13 | Size limits | 200 stored transactions; at most 36 months; at most 2,000 postings after expansion | PERIODS_SPEC §7 |
| D14 | Hierarchy before features | A narrow "where to look next" hierarchy pass on the existing screen before Experiments v2 (5E.4) adds controls, or accept the growth until Phase 7 | ROADMAP §2 |
| D15 | Replace confirmation | Extend the Phase 5D confirmation to loading the sample business, a template and a scenario | ROADMAP 5E.2 |
| D16 | Gains and losses | Gains and losses on disposals inside operating income, one "other operating income (expense)" line | ACCOUNTS_SPEC §4.4 |
| D17 | Goodwill model | Public-company model (no amortization, impairment test), with the private-company alternative explained but not modeled | ACCOUNTS_SPEC §4.15 |
| D18 | Multi-period tax | Statutory rate on year-to-date pretax income per fiscal year; no loss carryforward until the deferred tax phase | PERIODS_SPEC §5 |
| D19 | Templates in the initial scope | Retail (single cost) and services in 5E.2; software with 5E.2 deferred revenue | §5 |

Recommended initial scope (D1, D2, D19): Phase 5E.2 only, as specified in ROADMAP §2. Everything in Tiers 3 and 4, the manufacturing and construction templates, and the Vantage and M&A integrations are long-term ambitions, not commitments.
