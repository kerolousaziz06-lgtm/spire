# ingest — the EDGAR data layer

Python batch job that loads SEC EDGAR filings and yfinance market data into
Postgres. The frontend never talks to either: it calls `/api/company` on its
own origin and gets pre-normalized JSON. EDGAR being down is invisible to Spire.

Nothing here runs in the browser, and nothing here ships to the client.

## Why a batch job and not a fetch

EDGAR requires a `User-Agent` carrying a real contact address. Browsers strip
custom headers on cross-origin requests, which is what killed the original
in-browser attempt. Python has no such restriction, so ingestion is a plain
server-to-server call and the data lands in Postgres once instead of being
re-fetched on every page load.

**Rate limit: 10 req/sec.** Every outbound request goes through one `_get()`
that sleeps 0.11s and sets the header, so a new call site cannot forget.

## Local setup

Requires Postgres 15+ (`UNIQUE NULLS NOT DISTINCT` and generated columns).

```bash
python3 -m venv ingest/.venv
ingest/.venv/bin/pip install -r ingest/requirements.txt
```

A throwaway cluster, no system service:

```bash
export PATH="/opt/homebrew/opt/postgresql@16/bin:$PATH"
export LC_ALL="en_US.UTF-8"          # macOS: without this the postmaster
                                     # dies with "became multithreaded"
initdb -D /tmp/spire-pg -U spire --auth=trust -E UTF8
pg_ctl -D /tmp/spire-pg -l /tmp/spire-pg.log \
  -o "-p 55432 -c listen_addresses=127.0.0.1 -c unix_socket_directories=/tmp" start
createdb -h 127.0.0.1 -p 55432 -U spire spire
```

> The socket path matters: Postgres caps it at 103 bytes, so a deep temp
> directory fails with "Unix-domain socket path is too long". Keeping the
> socket in `/tmp` and connecting over TCP avoids it.

Then:

```bash
export DATABASE_URL="postgres://spire@127.0.0.1:55432/spire"
export SEC_CONTACT="you@example.com"   # required; SEC blocks a fake one

psql "$DATABASE_URL" -f ingest/schema.sql
ingest/.venv/bin/python ingest/ingest.py --universe ingest/universe.csv   # the whole universe, ~3 min
ingest/.venv/bin/python ingest.py AAPL MSFT NVDA AMZN     # or a few tickers, ~1s per company
ingest/.venv/bin/python market.py --sql AAPL MSFT | psql "$DATABASE_URL"
```

In zsh, expand a ticker variable with `${=TICKERS}` — zsh does **not**
word-split an unquoted `$TICKERS`, so all of them arrive as one argument and
every ticker reports as unknown.

## Freezing it into the site

The shipped app does not query a database. Filings change quarterly, so the
finished figures are exported to static files that deploy with the site:

```bash
npm run dev:api            # must be running, with DATABASE_URL
npm run data:export        # -> public/data/companies/*.json
```

99 companies is ~130 KB, 1.3 KB each, plus a 4 KB index. Only the index
loads on open. No database in production, no credentials, nothing to be
down, and the browser still makes no external request.

The export runs **through** `/api/company` rather than re-reading the
database, so the payload shape has one implementation — `mapCompany.ts`.
Re-run it after any ingest, and commit the result.

## Running the app against it

```bash
npm run dev:api    # serves api/ on :3001 using DATABASE_URL
npm run dev        # vite proxies /api -> :3001
```

With `dev:api` not running the app still works: the fetch fails and Vantage
says "enter the figures by hand", which is the same path a failed deploy takes.

## The files

| file | does |
|---|---|
| `schema.sql` | tables, `fact_current` (restatement resolution), `ttm`, `market_latest` |
| `resolver.py` | normalized concept -> the XBRL tag a filer actually used |
| `universe.csv` | the company universe, keyed by CIK, with lifecycle status and evidence |
| `universe.py` | registry rules, quarantine reasons, the 2% ceiling, lifecycle leads |
| `ingest.py` | plan from the registry and SEC's ticker map, fetch, resolve, load (or quarantine), record `universe_status`, then derive quarters |
| `derive_quarters.sql` | discrete quarters from cumulative year-to-date periods |
| `market.py` | price, market cap, beta via yfinance |
| `explore_companyfacts.py` | prints a raw payload; read this before changing the resolver |
| `build_universe.py` | builds a **candidate** registry from `universe.csv` plus dated source lists (Phase 3I); never edits `universe.csv` |
| `fetch_sec.py` | rate-limited SEC download (companyfacts, submissions) into a gzip cache outside the repository |
| `universe_sources/` | dated, sourced constituent lists (the S&P 500 snapshot, with its revision and licence in the header) |
| `mappings/` | the concept mapping registry and its review process |

## The universe and company lifecycle

`universe.csv` is the universe. Each company is identified by its permanent
SEC CIK; the ticker is only how SEC's map finds it.

- **A company leaves the market** (acquired, delisted, deregistered): set
  `status` to `inactive` with `since`, `reason` and `evidence` (accession
  numbers of the 8-K, Form 25, Form 15). Never delete the row. The next
  export archives its last published file as `archive/<CIK>.json`.
- **A ticker changes** (same CIK): put the new ticker in `ticker` and the
  old one in `former_tickers`, with `since`, `reason` and `evidence`.
- **Identity unclear**: `status` `investigate`, with what is known. It counts
  against the quarantine ceiling until resolved.

A run never edits the registry. When a ticker vanishes from SEC's map, points
at another CIK, or a fetch fails, `ingest.py` quarantines that one company,
lists it in `universe.json` with the reason (and, for a vanished ticker, any
recent Form 25 or 15 or 8-K item 2.01/3.01 as leads), and carries on. More
than 2% of the expected universe held back, an unavailable or broadly failing
ticker map, or a malformed registry stops the run before export.
DATA_COVERAGE_SPEC §2.4 has the full policy.

- **Several share classes** (GOOGL and GOOG): one row for the company. The
  primary ticker goes in `ticker`, the others in `other_tickers`
  (`;`-separated). They become search aliases. The company has one statement
  file, and no market cap from one class's price.

### Building a larger candidate universe (Phase 3I)

Everything below writes outside the repository. Nothing here publishes.

```bash
export SEC_CONTACT='Your Name you@example.com'   # SEC fair access; never committed or logged
./.venv/bin/python fetch_sec.py "$CACHE" ciks.txt --kinds sub,facts
./.venv/bin/python build_universe.py --registry universe.csv \
    --source sp500=universe_sources/sp500_wikipedia_r1390039731.csv \
    --ticker-map company_tickers.json --submissions "$CACHE" --today 2026-12-15 \
    --out "$SCRATCH/universe_candidate.csv" --exclusions "$SCRATCH/exclusions.csv"
```

Existing rows are kept unchanged. A new company must pass `universe.eligibility`:
- a 10-K or 10-Q filed within 550 days;
- not a foreign private issuer, a fund, a blank-check company or an investment vehicle.

An ineligible company goes to the exclusions file with its reason. A CIK that SEC's map contradicts is marked `investigate`. Then:
1. Run the pipeline into a scratch database, with `DATA_OUT` pointing outside `public/`.
2. Run `npm run validate:data -- <dir> --universe <candidate.csv>`.
3. Run `npm run coverage:report -- <dir>`.

Results and the gate status are in DATA_COVERAGE_SPEC §9.

## Integrity checks (Phase 3B)

Run after a pipeline run, in this order. Each exits non-zero on any failure;
the weekly workflow runs both before it commits anything.

```bash
# after analytics.sql, before export: TTM windows, staleness, forms, tags,
# source evidence, and market data (>= 95% of companies with a price observed
# within 7 days, a price history and a sector)
python ingest/validate_pipeline.py

# after export: compares against a copy of the previously published files
cp -R public/data /tmp/previous-data      # before exporting
npm run validate:data -- public/data --baseline /tmp/previous-data
```

`DATA_OUT=/some/dir` makes `export_analytics.py` and `export_static.mjs`
write there instead of `public/data`, so a candidate dataset can be built and
validated without touching the committed files.

The SQL views and the resolver have fixture tests that need a database they
can create a scratch schema in (they never touch `public`):

```bash
TEST_DATABASE_URL="postgres://spire@127.0.0.1:55432/spire" python ingest/test_pipeline.py
```

A failed market fetch is not tolerated: `market.py` exits non-zero when every
ticker fails, and the database check above stops the run when coverage falls
below 95%, so the previous dataset stays published with its own dates.
Last week's prices are never carried into a new export.

To try the export gate without a database:

```bash
npm run fixture:dataset -- /tmp/gate-ok
npm run fixture:dataset -- /tmp/gate-bad --fault market-outage
npm run validate:data -- /tmp/gate-bad --universe /tmp/gate-bad/universe.csv --cases /tmp/gate-bad/cases.json   # exit 1
```

How each concept was resolved (priority tag, replacement, component sum,
EPS-verified consolidated income, or incomplete) is stored per company in
`concept_resolution` and exported as `source_notes` / `meta.sourceNotes`.
Coverage by cause and the scaling plan: `docs/finance/DATA_COVERAGE_SPEC.md`.

Staleness, TTM and alignment rules are in `docs/finance/CALCULATION_SPEC.md`
§9; the checks are listed in `docs/finance/TESTING_STRATEGY.md` §4.5.

## Things that are true and surprising

- **Proxy statements carry financial tags.** Since 2023 the DEF 14A
  pay-versus-performance table tags net income as `NetIncomeLoss`. Mastercard
  stopped using that tag in its 10-Qs in 2014, but the proxy kept it looking
  current, so TTM was built from 2014 quarters. Only 10-K/10-Q forms (and
  amendments) are loaded now.
- **A 10-Q reports a quarter and a year-to-date figure with the same end
  date.** Anything that groups facts by end date alone mixes three-month and
  nine-month figures. Component sums are grouped by (start, end, filing).
- **Re-ingesting replaces a company's facts.** If the resolver picks a
  different tag than last run, merging would leave both tags in one series.

- **`fy`/`fp` describe the FILING, not the fact.** The same FY2019 revenue
  carries `fy=2019`, `2020` and `2021` in successive 10-Ks. Period type is
  derived from `period_end - period_start`; the columns are named
  `filing_fy`/`filing_fp` so the trap cannot be re-entered.
- **Q4 is never filed as a quarter.** It exists only inside the 10-K, folded
  into the annual figure. Cash-flow concepts are worse: a 10-Q's cash flow
  statement covers the year to date, so only Q1 is ever discrete. Both are one
  shape — a cumulative ladder — and `derive_quarters.sql` differences it. Where
  a rung lands on a window that was also filed, the values match exactly:
  465 overlapping, 465 exact, 0 mismatches.
- **Never match XBRL tags by substring.** `AvailableForSaleSecuritiesDebtSecurities`
  is debt the company *owns as an investment*; matching "Debt" files a firm's
  portfolio as its borrowings. Likewise `AccumulatedDepreciation...` is a
  balance-sheet total, not the period expense.
- **A shell CIK can look like a success.** SEC's ticker map points `XOM` at a
  reorganisation shell with 274 facts while the operating history sits under a
  different CIK with 20,629. It resolved 14/17 concepts and reported clean, so
  there is a coverage guard.
- **SIC does not group peers cleanly.** Of 19 software companies, Workday files
  under 7374, Zscaler 7371, Palo Alto 3577 (computer peripherals).
- **Banks resolve ~11/17 and that is correct** — no gross profit, no classified
  balance sheet, no inventory. Those fields stay blank and Vantage skips them.
