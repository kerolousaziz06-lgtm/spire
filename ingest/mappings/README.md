# Concept mappings (Phase 3I)

`registry.csv` is the versioned list of every XBRL source concept the
resolver (`ingest/resolver.py`, `CONCEPT_SPECS`) may map to a standardized
metric, plus the near-misses that have been rejected for a metric.
`ingest/test_pipeline.py` fails if the two disagree, so a tag cannot be
added to the resolver without a registry row, or the other way round.

## Columns

| column | meaning |
|---|---|
| `source_concept` | `<namespace>:<Element>`, e.g. `us-gaap:IncomeTaxExpenseBenefit` |
| `standardized_metric` | the resolver concept, e.g. `income_tax_expense` |
| `role` | `priority N` (Nth tag tried), `component` (summed only when all present for one period in one filing), or `rejected` |
| `scope` | `global`, or a 10-digit CIK for a company-specific mapping |
| `evidence` | what establishes the mapping (see the evidence rules) |
| `rationale` | why this concept is that metric, or why it is not |
| `effective_from` / `effective_to` | the periods the mapping applies to; empty `effective_to` is open |
| `status` | `filing_verified`, `automated_only`, `rejected`, `unresolved` |
| `version` | incremented when a row's meaning changes; old meaning stays in git history |

## Statuses

- **automated_only**: a standard US-GAAP or DEI element whose taxonomy
  definition is the metric, applied to every company by the resolver, with
  the automated safeguards: statement forms only (10-K/10-Q and amendments),
  units, period length, staleness, and the compatibility test before one tag
  replaces another (values within 0.5% on at least two shared periods). Not
  reconciled against a rendered filing for every company.
- **filing_verified**: in addition, checked against the company's filed
  statements (the rendered 10-K/10-Q and, for extensions, its presentation
  and calculation linkbases) by a named reviewer, with the accession number
  recorded in `evidence`. Required for every company-specific mapping.
- **rejected**: a near-miss that looks like the metric and is not (net
  interest, taxes paid, a domestic subtotal, accumulated D&A). Kept so the
  mistake is not made again.
- **unresolved**: a candidate under review. Never applied.

## Evidence rules for an extension or company-specific mapping

The two-independent-evidence rule of DATA_COVERAGE_SPEC §6.3 applies. Label
wording never counts as evidence on its own, and companyfacts alone is not
enough, because it drops the presentation and calculation context.

1. **Taxonomy and statement placement**: the element's balance type and
   period type match the metric, and the Financial Statement Data Sets
   (`pre.txt`) or the filing's presentation linkbase place it on the right
   statement and line (for example, the income statement's pre-tax line).
2. **Calculation relationship**: the calculation linkbase places it where
   the metric belongs (for example, revenue minus costs equals operating
   income, or noncurrent plus current debt equals total debt).
3. **Period, unit and scope**: duration or instant as required, USD,
   consolidated (no dimension members), continuing operations where the
   metric says so, parent and not NCI for net income.
4. **Reconciliation**: the value reconciles with related filed totals on at
   least two periods (for example, it equals revenue minus the filed cost
   lines, or it ties to the segment total).
5. **History**: the mapping holds across the filer's history, or carries
   `effective_from`/`effective_to` for the periods it does hold.

Revenue components are never summed into revenue without a filed
calculation relationship that makes them the total. Annual, quarterly and
year-to-date figures are never mixed (resolver and `derive_quarters.sql`).
A mapping that fails any rule stays `unresolved`, and the metric stays blank
with its reason. One company's label is never promoted to a global mapping.

## Review process

1. **Queue**: the coverage report (`npm run coverage:report -- <dataset>`)
   and the candidate measurement list the companies with an unresolved or
   stale metric. Each becomes an `unresolved` row with the candidate element.
2. **Prioritize** by impact: metrics that gate DCF or LBO eligibility
   (operating cash flow, capex, interest, debt, cash, operating income, D&A)
   before descriptive ones (gross profit), then by how many companies one
   element would fix. A standard element missing from `CONCEPT_SPECS` and
   used by several filers is reviewed as a global mapping; an extension
   (`<prefix>:<Element>`) only ever as a company-specific one.
3. **Evidence**: collect rules 1 to 5 from FSDS (`num.txt`, `pre.txt`,
   `tag.txt`) or the filing's linkbases, with accession numbers.
4. **Decide**: `filing_verified` (add to the resolver with a test fixture
   from the filing), `rejected` (record why), or keep `unresolved`.
5. **Regression**: every accepted mapping gets a fixture in
   `test_pipeline.py` taken from the filing, and the candidate dataset is
   rebuilt and compared with the previous one before it is published.

The current queue is in `docs/finance/DATA_COVERAGE_SPEC.md` §9.5.
