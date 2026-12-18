# Accounting Lab Expansion: Implementation Roadmap and Verification

**Status:** Phases 5E.2 and 5E.3 are built (ACCOUNTING_LAB_SPEC §§15–16), the D14 hierarchy pass and its corrective pass are done (§§17, 18), and Phase 5E.4 is built: 5E.4A accounting experiments (§19) and 5E.4B financial analysis (§20). No later phase has started. Each phase needs its own approval; approving this roadmap approves the order and the acceptance criteria, not the implementation of every phase. Decisions referred to as D1–D19 are listed in [ACCOUNTING_LAB_EXPANSION_SPEC.md](ACCOUNTING_LAB_EXPANSION_SPEC.md) §8.

## 1. Initial scope and long-term ambitions

| | Contents |
|---|---|
| **Recommended initial scope** | Phase 5E.2: persistence v2, line-level cash flow classification, Tier 1 transactions (accrued expenses, deferred revenue and deposits, credit losses, disposals, share repurchases), and the retail (single cost), services and software templates. Single period only |
| **Planned next, each after its own approval** | 5E.3 measurement policies; 5E.4 experiments and analysis; 5E.5 multi-period core |
| **Long-term ambitions, not commitments** | Bonds, leases and deferred taxes (5E.6); manufacturing, over-time revenue, acquisitions and goodwill; the Vantage and M&A integrations (Phase 6); the redesign (Phase 7) |

Why this order (D2): Tier 1 and the measurement policies work in one period, so they add teaching value without the biggest architectural change. The experiment framework needs policies to compare. Multi-period accounting changes how time works for every kind, so it comes once the catalogue it must carry is stable. Bonds, leases and deferred taxes are not meaningful without periods.

---

## 2. Phases

### 5E.2 Foundations and Tier 1 transactions (single period)

**Status: built.** As-built rules, deviations and verification: ACCOUNTING_LAB_SPEC §15. Every acceptance criterion below was met, with these notes: the Codification check was made against secondary sources only (Big Four guides and FASB staff materials), recorded in §15.5, not against the Codification itself; `migrateV1toV2` is the identity because the `mode` and policy fields belong to 5E.3 and 5E.5; the "300 oracle sequences" criterion is met by the engine fingerprint (those sequences are engine histories, not stored Lab documents), and the stored-document corpus is the v1 fixture corpus plus 900 seeded corruptions.

- **Implements:**
  - Persistence v2 with the permanent v1 reader, `migrateV1toV2`, the one-time backup key, scenario migration (PERIODS_SPEC §8). Documents stay `undated`.
  - Line-level cash flow classification with indirect groups (ACCOUNTS_SPEC §3.2), proven to give identical reports for everything that exists.
  - Accounts and cash flow lines of Tier 1 (ACCOUNTS_SPEC §3); kinds of §§4.1–4.5 with forms, record choices, suggestions, change summaries, "Why did it change?" explainers and Concepts entries; Assumptions entries for each simplification.
  - The replace confirmation extended to the sample business, templates and scenarios (D15).
  - Templates: retail (single cost), services, software (EXPANSION_SPEC §5), each a tested fixture.
  - Phase 5D-style prefill experiments for credit losses and revenue timing (the slider framework comes in 5E.4).
- **Depends on:** approval of D1, D2, D8, D12, D15, D16, D19. Codification check of ASC 606 deposits and contract liabilities, ASC 326 write-offs and ASC 360 disposal presentation, recorded with the as-built section.
- **Acceptance criteria:**
  - Every existing assertion passes unchanged; `MIN_ASSERTIONS` rises in `verify:accounting` and `verify:accounting-lab`.
  - With no overrides, line-level classification reproduces every report of every existing benchmark, the integrated year and all 300 oracle sequences exactly.
  - Every v1 fixture, scenario and seeded corruption revived through the v2 reader gives an identical report or the same rejection.
  - The oracle predicts every new kind's balances, records and rejections independently, over seeded sequences including the new kinds.
  - Hand benchmarks of ACCOUNTS_SPEC §§4.1–4.5 asserted with their derivations.
  - Write-offs and the allowance never move cash or the indirect operating total; disposals put proceeds only in investing.
  - Browser checks cover each new form, a template load with confirmation, and a migrated v1 document from storage; they run in the CI `browser` job.
  - ACCOUNTING_LAB_SPEC gains a "Phase 5E.2 as built" section; this roadmap marks 5E.2 built.

### 5E.3 Measurement policies (single period)

**Status: built.** As-built rules, deviations and verification: ACCOUNTING_LAB_SPEC §16. Every acceptance criterion below was met, with these notes:
- The Codification check was made against secondary sources only, as approved, and is recorded with its sources in §16.5. ASC 606 variable consideration is disclosed, not modelled.
- Per-record overrides (D9) exist as the per-asset depreciation method. With one inventory item there is no cost flow override.
- Write-downs apply lower of cost and net realizable value under FIFO and moving average, and lower of cost or market under LIFO (ASC 330-10-35-1B, 1C), rather than one rule for all flows.
- Pre-tax cash flows are identical across cost flows in the hand benchmarks, the Lantern Books checks and the browser check. Income tax can differ, because tax is accrued on pre-tax income; tax paid is whatever the student enters.

- **Implements:** policies as document settings with per-record overrides (D9); inventory layers with FIFO, moving average and LIFO, lower of cost and net realizable value, sales returns and discounts (ACCOUNTS_SPEC §§4.6–4.7); declining balance and units-of-production depreciation and prospective changes of estimate (§4.8); land and intangibles (§4.9); impairment (§4.10); the retail template with cost layers.
- **Depends on:** 5E.2; D6, D7, D9; Codification check of ASC 330, 350, 360 and ASC 606 variable consideration (for the disclosure).
- **Acceptance criteria:** the inventory, depreciation and impairment benchmarks of ACCOUNTS_SPEC; under each cost flow, cost of goods plus ending inventory equals purchases, and pre-tax cash flows are identical across policies; v1 documents with stated cost of goods unchanged; oracle extended with layers and methods; LIFO's labels present.

### 5E.4 Experiments and analysis (single period)

Split at approval into two phases:

- **5E.4A Accounting experiments: built** (ACCOUNTING_LAB_SPEC §19). The framework of ANALYSIS_SPEC §2 (variables, variants, previews, explicit baselines, side-by-side comparison with differences, branches from recorded activity, reset, cancel, Apply as one undo step) and six experiments: inventory cost flow, depreciation methods, credit losses, revenue timing, financing choices and tax timing; plus your own inventory under another cost flow, "what if from here" and comparison with a saved scenario. Not built: periodic inventory variants; tax depreciation (Tier 3).
- **5E.4B Financial analysis: built** (ACCOUNTING_LAB_SPEC §20). Metrics through the Vantage adapter without ratings, attribution with engine tax parts, numerator-first ratio decomposition, six reconciling bridges, deterministic interpretation rules with evidence prompts (ANALYSIS_SPEC §3), and analysis of experiment columns and saved scenarios. Not built: days measures (need dates), return on invested capital, trends.

Original scope, for reference:


- **Implements:** the experiment framework, previews, apply, side-by-side comparisons and branches (ANALYSIS_SPEC §2); the experiments of ANALYSIS_SPEC §2.5 that do not need periods; metrics through the Vantage adapter without ratings, attribution, ratio decomposition, bridges, interpretation rules and evidence prompts (§3).
- **Depends on:** 5E.3; D10, D11, **D14** (whether a narrow hierarchy pass on the existing screen comes first, because this phase adds the most controls).
- **Acceptance criteria:** ANALYSIS_SPEC §5 in full, including the preview non-mutation property test and the slider-never-posts browser check; every experiment's expected values at three settings; no rating, score or banned word anywhere in analysis output.

> **Deferred (decided at the start of Phase 6A).** 5E.5, 5E.6 and the Tier 4 work below (multi-period accounting, bonds, leases, deferred taxes, manufacturing, acquisitions and goodwill) are deferred. They remain future ambitions, are not release prerequisites, and their specifications stay as written. The roadmap now continues with Phases 6A–8 (PRODUCT_SPEC §2.12).

### 5E.5 Multi-period core (deferred)

- **Implements:** dated mode, horizon and conversion; range reports and comparatives; the virtual close and retained earnings roll-forward; period invariants; tax per fiscal year; period-end adjustment proposals; recurrences; interest from the principal timeline; debt repayment plans; aging; checkpoints and limits; trends (PERIODS_SPEC; ANALYSIS_SPEC §3.7).
- **Depends on:** 5E.4 (or 5E.3 if analysis is deferred); D3, D4, D5, D13, D18.
- **Acceptance criteria:** every invariant of PERIODS_SPEC §4.5 over seeded multi-year sequences; conversion gives an identical Year 1; monthly flows add up to annual flows line by line; an edit in Year 1 re-flows later years deterministically; locks refuse edits inside a locked year; the performance budget measured and reported; migration tests of PERIODS_SPEC §8.3.

### 5E.6 Tier 3 mechanics (one sub-phase each; deferred)

- **Bonds** (ACCOUNTS_SPEC §4.11), **leases** (§4.12), **deferred taxes** (§4.13), with the real estate template once leases or the mortgage schedule exist and the tax depreciation experiment.
- **Depends on:** 5E.5.
- **Acceptance criteria:** the bond, lease and deferred tax benchmarks; schedules close to zero at maturity or term; effective interest true-up exact; deferred tax = rate × temporary difference at every step.

### Later: Tier 4 and integrations (deferred)

- Manufacturing (§4.16), over-time revenue (§4.17), acquisitions and goodwill (§4.15); then the Vantage and M&A integrations in roadmap Phase 6 (ANALYSIS_SPEC §4).

### Phase 7 (after 6A–6C)

The design direction and Financial Motion recorded in EXPANSION_SPEC §7 and REMEDIATION_PLAN Phase 7. Browser checks from every 5E phase must keep passing through the redesign.

### Decision status after Phase 5E.3

Approving a decision approves a design direction only; it does not authorize a later phase.

| Decision | Status |
|---|---|
| D1–D7, D10, D11, D15, D16, D19 | Approved. D1, D2, D15, D16 and D19 are implemented in 5E.2; D6 and D7 in 5E.3 (perpetual FIFO, LIFO and moving average; LIFO labelled for IFRS and the tax conformity rule); periodic variants wait for the 5E.4 comparison; the others apply to later phases |
| D8 Credit losses | Approved with corrections; implemented as corrected (ACCOUNTING_LAB_SPEC §15.4) |
| D9 Policies vs activity | Approved, provided economic activity is preserved and counterfactual comparisons are kept distinct from changes to recorded policies. Implemented for recorded policies in 5E.3 (ACCOUNTING_LAB_SPEC §16.2): the cost flow is a document setting that re-measures recorded activity without editing it, and the depreciation method is chosen per asset. Counterfactual comparisons are built in 5E.4A (ACCOUNTING_LAB_SPEC §19), labelled and never applicable |
| D12 Persistence | Approved with safeguards; implemented (§15.2) |
| D13 Size limits | Approved as provisional, configurable limits pending measured performance (5E.5); the existing 200-transaction limit is unchanged |
| D14 Hierarchy | Done (ACCOUNTING_LAB_SPEC §17), then corrected after the owner's inspection (§18: journal entry beside three statement summaries, one statement at a time, details separated by purpose, MonteVue coupling fixed). First pass: reading order, areas for the 40 kinds, the change summary as primary feedback, the 390px opening editor fixed, and an Explore group reserved for 5E.4. 5E.4 may start when approved |
| D17 Goodwill | Deferred until the acquisition and goodwill phase is approved |
| D18 Multi-period tax | Approved as a disclosed educational simplification, not full interim US GAAP tax accounting (5E.5) |

---

## 3. Verification requirements (every phase)

Carried from TESTING_STRATEGY and Phases 5A–5D, and binding for each phase above:

1. **No existing check is removed or weakened.** A changed expected value keeps the old value in a comment beside an independent derivation. `MIN_ASSERTIONS` never drops.
2. **Independent oracle.** Before a phase is accepted, the oracle in `verify:accounting` predicts every new kind from the approved rules without building journal entries, over seeded random sequences that include invalid transactions; engine and oracle must agree on every balance, record and rejection.
3. **Hand benchmarks** for every new mechanic, with the derivation in the test file.
4. **Mutation checks.** At least one deliberate fault per new mechanic (wrong rounding, a missing limit, a misclassified cash line, a skipped migration field) must make the suite fail, in a working copy restored afterwards; the list is recorded in the as-built section.
5. **Migration corpus** (PERIODS_SPEC §8.3) for every phase that changes stored shapes.
6. **Browser checks in CI** for every new form, experiment and template, with no external requests and failure artifacts.
7. **Randomness seeded**; no clock or network in tests.
8. **Codification check** of each GAAP rule implemented, recorded with its reference in the as-built section, replacing the "general knowledge, to verify" marks of EXPANSION_SPEC §2.4.
9. **Educational content** passes `verify:learn`'s content rules, with the Phase 5D additions (no claim that a noncash entry generates cash; distress kept apart from inconsistency).
10. **Full suite before each commit:** every `verify:*` script, the browser checks, `npx tsc -b`, `npm run build`; remote CI green on the pushed commit.

---

## 4. Material risks

| Risk | Phase | Response |
|---|---|---|
| Line-level classification changes an existing cash flow figure | 5E.2 | Identity on every existing benchmark and oracle sequence is the acceptance gate |
| A storage migration loses saved work | 5E.2, 5E.5 | Permanent v1 reader, backup key, corpus tests, no global version bump |
| Policy comparison is mistaken for a choice of accounting result | 5E.3–5E.4 | Labels (GAAP, Simplified, Comparison only); text states that activity is identical |
| LIFO taught without its limits | 5E.3 | US-only and conformity labels |
| Slider previews post entries | 5E.4 | Property test and browser check; apply is a separate, undoable action |
| Screen overload grows | 5E.2–5E.4 | Decision D14; progressive disclosure; Phase 7 |
| Two time semantics | 5E.5 | Explicit modes and conversion |
| Replay performance | 5E.5 | Checkpoints, limits, measured budget |
| Simplifications read as GAAP | All | Assumptions tab, labels, Codification references |
