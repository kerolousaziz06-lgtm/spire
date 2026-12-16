-- ingest/schema.sql
--
-- Run once against the target Postgres:
--   psql "$DATABASE_URL" -f ingest/schema.sql
--
-- Four deviations from the original spec in CLAUDE.md. Each was measured
-- against Apple's real companyfacts payload, not reasoned about; the
-- evidence is quoted where it matters. Read the notes before changing
-- anything back.

BEGIN;

CREATE TABLE IF NOT EXISTS company (
  cik        CHAR(10)     PRIMARY KEY,
  ticker     VARCHAR(10)  NOT NULL,
  name       TEXT         NOT NULL,
  sic        CHAR(4),

  -- Sector and industry come from yfinance, NOT from SIC. SIC does not
  -- group peers usably at this scale: of 76 SIC codes across 189
  -- companies, 43 contain exactly one company, so a "peer median" by SIC
  -- is a median of one. It also files Palo Alto Networks under 3577,
  -- Computer Peripherals. yfinance returns "Technology" /
  -- "Software - Infrastructure", which is what a comp set actually needs.
  sector     TEXT,
  industry   TEXT,

  -- Other listed common-share classes of the same company (GOOG beside
  -- GOOGL), from the registry (Phase 3I). The company has one set of
  -- statements; these are securities, not companies.
  other_tickers TEXT[]    NOT NULL DEFAULT '{}',

  updated_at TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
ALTER TABLE company ADD COLUMN IF NOT EXISTS other_tickers TEXT[] NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS company_sector_idx ON company (sector);

CREATE INDEX IF NOT EXISTS company_ticker_idx ON company (ticker);
CREATE INDEX IF NOT EXISTS company_sic_idx    ON company (sic);


-- What the run did with each company in ingest/universe.csv (Phase 3B).
-- One row per registry entry; the company table holds only the processed
-- ones. outcome: processed | quarantined | inactive | investigate. A
-- quarantined company is left out of the dataset with its reason
-- (universe.py); inactive and investigate are registry decisions, kept
-- with their evidence. cik is NULL only for an unmapped ad-hoc ticker.
CREATE TABLE IF NOT EXISTS universe_status (
    cik             CHAR(10),
    ticker          TEXT NOT NULL,
    registry_status TEXT NOT NULL CHECK (registry_status IN ('active','inactive','investigate')),
    outcome         TEXT NOT NULL CHECK (outcome IN ('processed','quarantined','inactive','investigate')),
    reason          TEXT,
    detail          TEXT,
    since           DATE,
    evidence        TEXT,
    former_tickers  TEXT,
    other_tickers   TEXT,
    sources         TEXT,
    checked_at      DATE NOT NULL
);
ALTER TABLE universe_status ADD COLUMN IF NOT EXISTS other_tickers TEXT;
ALTER TABLE universe_status ADD COLUMN IF NOT EXISTS sources TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS universe_status_cik ON universe_status (cik) WHERE cik IS NOT NULL;

-- How each concept was resolved for each company (ingest/resolver.py),
-- rewritten with the company's facts on every ingest. Keeps the evidence
-- for any figure that is not simply the filer's first-priority tag (an
-- EPS-verified ProfitLoss, a compatible replacement, a component sum) and
-- the reason a concept is missing, so exports can state both.
--   method: priority | replacement | component_sum | eps_verified |
--           derived_parent | incomplete | unresolved
CREATE TABLE IF NOT EXISTS concept_resolution (
  cik      CHAR(10) NOT NULL,
  concept  TEXT     NOT NULL,
  raw_tag  TEXT,                       -- NULL when unresolved
  method   TEXT     NOT NULL,
  note     TEXT     NOT NULL,
  PRIMARY KEY (cik, concept)
);

-- DEVIATION 1 -- the spec's PRIMARY KEY cannot be created.
--
--   PRIMARY KEY (cik, concept, period_end, period_start, form)
--
-- Two independent failures, both measured on Apple:
--
--   a) Postgres PK columns are implicitly NOT NULL, but period_start is
--      NULL for every point-in-time concept: Assets 146/146 rows,
--      Liabilities 144/144, StockholdersEquity 264/264, Cash 228/228.
--      Every balance-sheet insert would be rejected.
--
--   b) It is not unique even for flow concepts. The FY2019 revenue period
--      (2018-09-30..2019-09-28) appears in three separate 10-K filings
--      with identical period_start/period_end/form, differing only by
--      accn and filed_date.
--
-- So: a surrogate key, plus a natural-key UNIQUE that includes accn and
-- uses NULLS NOT DISTINCT (Postgres 15+) so two NULL period_starts
-- collide as intended rather than silently allowing duplicate rows.

CREATE TABLE IF NOT EXISTS financial_fact (
  id           BIGSERIAL   PRIMARY KEY,
  cik          CHAR(10)    NOT NULL REFERENCES company(cik) ON DELETE CASCADE,
  concept      TEXT        NOT NULL,   -- normalized name, e.g. "revenue"
  raw_tag      TEXT        NOT NULL,   -- the XBRL tag it actually came from
  period_start DATE,                   -- NULL for point-in-time concepts
  period_end   DATE        NOT NULL,
  value        NUMERIC     NOT NULL,
  form         VARCHAR(10) NOT NULL,   -- '10-K' '10-Q' '10-K/A' ...
  accn         VARCHAR(25) NOT NULL,   -- accession number of the filing
  filed_date   DATE        NOT NULL,

  -- US filers file 10-Qs for Q1-Q3 only; Q4 exists solely inside the 10-K,
  -- folded into the annual figure. Measured on Apple: every fiscal year
  -- carries exactly three quarters, never four, with no September period
  -- in any year. So Q4 has to be synthesised, and a synthesised figure is
  -- NOT a reported fact -- it is arithmetic over four of them. This flag
  -- and a raw_tag of 'DERIVED: FY-(Q1+Q2+Q3)' keep that visible, because
  -- a derived number that cannot be told apart from a filed one is how a
  -- wrong figure survives review.
  is_derived   BOOLEAN     NOT NULL DEFAULT FALSE,

  -- DEVIATION 2 -- fy/fp describe the FILING, not the fact. Renamed so the
  -- trap cannot be walked into again. Measured: the same FY2019 revenue
  -- fact carries fy=2019, fy=2020 and fy=2021 in three successive 10-Ks,
  -- and Revenues entries covering CY2016Q4 and CY2017Q1 are both stamped
  -- fp='FY' because they appeared inside a 10-K.
  --
  -- The spec's TTM view filtered on `fiscal_qtr IN ('Q1'..'Q4')`. Built
  -- from fp, that filter drops real quarters and admits annual figures --
  -- the HAVING COUNT(*)=4 guard meant to prevent a silently-25%-wrong TTM
  -- would have produced one. Never derive a period from these columns.
  filing_fy    INT,
  filing_fp    CHAR(2),

  -- Undocumented in the spec: SEC also returns `frame`, a calendar-aligned
  -- label ('CY2019', 'CY2018Q1'). Useful for cross-company alignment when
  -- fiscal calendars differ, but only 39/117 entries carry it on Apple's
  -- main revenue tag, so it is stored and never relied upon.
  frame        TEXT,

  -- DEVIATION 3 -- period type is DERIVED from the dates, never read off
  -- a label.
  --
  -- The first bands were measured on APPLE ALONE and were too narrow.
  -- Retailers run a 12-week fiscal calendar, so Costco's cumulative
  -- periods are 84 / 168 / 252 / 364 days against Apple's 90 / 181 / 272
  -- / 363. Its half and nine-month figures landed in 'other', which broke
  -- the cumulative ladder, so Q4 was never derived and TTM produced
  -- NOTHING -- despite 56 quarters of net income being present and
  -- current. It exported at 9/18 fields and looked like a filer problem.
  --
  -- Re-measured across all 99 companies. Observed lengths:
  --     83 88 89 90 91 92 97 98 111 118 121   -> quarter (111+ = a
  --                                              16-week retail Q4)
  --     165 167 179 180 181 182 183 188       -> half
  --     251 270 271 272 273 274 279           -> ninemonth
  --     363 364 365 370                       -> year
  --
  -- Bands are set with headroom to the observed edges and cannot overlap:
  -- nothing legitimate falls in 126-159, 196-244 or 291-349.
  --
  -- DEVIATION 4 -- 'half' and 'ninemonth' are CUMULATIVE year-to-date
  -- figures, 230 of them in that sample. The spec does not mention them.
  -- Summing anything that merely has a start date double-counts badly;
  -- only period_kind='quarter' is additive.
  period_kind  TEXT GENERATED ALWAYS AS (
    CASE
      WHEN period_start IS NULL                        THEN 'instant'
      WHEN period_end - period_start BETWEEN  80 AND 125 THEN 'quarter'
      WHEN period_end - period_start BETWEEN 160 AND 195 THEN 'half'
      WHEN period_end - period_start BETWEEN 245 AND 290 THEN 'ninemonth'
      WHEN period_end - period_start BETWEEN 350 AND 380 THEN 'year'
      ELSE 'other'
    END
  ) STORED,

  CONSTRAINT financial_fact_natural_key
    UNIQUE NULLS NOT DISTINCT (cik, concept, period_start, period_end, accn)
);

CREATE INDEX IF NOT EXISTS fact_lookup_idx
  ON financial_fact (cik, concept, period_kind, period_end DESC);


-- Restatement resolution. The spec described this as a query-time rule, so
-- every observation is stored and the winner is chosen here -- discarding
-- restatements at ingest would be irreversible and unauditable.
--
-- NOTE a contradiction in the spec: it lists 10-K=1, 10-K/A=2 and says
-- "prefer the lowest priority number", but also says "a 10-K/A beats a
-- 10-K because it is an authoritative correction". Those disagree. The
-- prose is right -- an amendment supersedes what it amends -- so the
-- amended forms sort first here.
CREATE OR REPLACE VIEW fact_current AS
SELECT DISTINCT ON (cik, concept, period_start, period_end) *
FROM financial_fact
ORDER BY
  cik, concept, period_start, period_end,
  CASE form
    WHEN '10-K/A' THEN 1
    WHEN '10-K'   THEN 2
    WHEN '10-Q/A' THEN 3
    WHEN '10-Q'   THEN 4
    ELSE 9
  END,
  filed_date DESC;


-- TTM: the four most recent QUARTERS, per (cik, concept).
--
-- Rewritten from the spec's version, which anchored the 12-month window on
-- the company's overall max period_end. Concepts do not share a latest
-- quarter, so that anchor silently truncates the slower ones.
--
-- Phase 3B (CALCULATION_SPEC section 9.1) tightened it. Every guard refuses
-- to emit rather than emitting a wrong number:
--
--   one row per quarter END   -- a filed quarter and a derived one can
--                                share an end with starts a few days apart
--                                (389 such pairs in 55 companies, measured
--                                2026-12-15). Ranking by end alone summed
--                                both and dropped the oldest quarter. The
--                                filed figure wins; a derived one is used
--                                only where nothing was filed.
--   COUNT(*) = 4             -- three quarters is wrong by ~25%
--   contiguous, no overlap   -- each quarter starts 1-8 days after the
--                                previous one ends. 1 is the normal case;
--                                up to a week absorbs a filed quarter that
--                                follows a derived one on a 52/53-week
--                                calendar. 0 or less is an overlap.
--   covers one year          -- first start to last end is 350-380 days,
--                                the same band schema.sql uses for 'year'
--                                (364 on a 52-week calendar, 371 on 53).
--
-- Staleness is NOT decided here: a valid four-quarter window that ended in
-- 2014 is still a valid window. ttm_current (below) applies the staleness
-- rule against the company's reference date.
CREATE OR REPLACE VIEW ttm AS
WITH q AS (
  SELECT DISTINCT ON (cik, concept, period_end)
         cik, concept, period_start, period_end, value, is_derived
  FROM fact_current
  WHERE period_kind = 'quarter'
  ORDER BY cik, concept, period_end, is_derived, filed_date DESC
),
ranked AS (
  SELECT q.*,
         ROW_NUMBER() OVER w_desc AS rn,
         LAG(period_end) OVER w_asc AS prev_end
  FROM q
  WINDOW w_desc AS (PARTITION BY cik, concept ORDER BY period_end DESC),
         w_asc  AS (PARTITION BY cik, concept ORDER BY period_end)
)
SELECT
  cik,
  concept,
  MAX(period_end)                         AS as_of,
  SUM(value)                              AS ttm_value,
  -- appended after the original columns so CREATE OR REPLACE works on a
  -- database built with the earlier definition
  MIN(period_start)                       AS period_start,
  COUNT(*) FILTER (WHERE is_derived)::int AS derived_quarters
FROM ranked
WHERE rn <= 4
GROUP BY cik, concept
HAVING COUNT(*) = 4
   AND MAX(period_end) - MIN(period_start) BETWEEN 350 AND 380
   AND BOOL_AND(rn = 4 OR period_start - prev_end BETWEEN 1 AND 8);


-- The company's reference date: the end of the most recent period it has
-- reported financial statements for. Every staleness decision measures
-- against this one date, in SQL and in api/_lib/mapCompany.ts (which takes
-- it from here), so the Screener and the company files cannot disagree
-- about what is stale.
--
-- shares_outstanding is excluded: it is the cover-page count, dated about
-- a month AFTER the period, and using it moved the reference date past the
-- period every other figure describes.
--
-- reference_current is the other staleness question: is the company's
-- latest filing itself recent? A company that stopped filing has a
-- consistent but old set of figures; they are not "latest" either.
CREATE OR REPLACE VIEW company_reference AS
SELECT
  cik,
  MAX(period_end) AS reference_date,
  (now() AT TIME ZONE 'UTC')::date - MAX(period_end) <= 400 AS reference_current
FROM fact_current
WHERE concept <> 'shares_outstanding'
GROUP BY cik;


-- TTM figures that are fit to use: within STALE_DAYS (400, the constant in
-- ingest/resolver.py and api/_lib/mapCompany.ts) of the company's reference
-- date, and the company's own filings current.
CREATE OR REPLACE VIEW ttm_current AS
SELECT t.*, r.reference_date
FROM ttm t
JOIN company_reference r USING (cik)
WHERE r.reference_date - t.as_of <= 400
  AND r.reference_current;

-- Daily closes. The one thing the pipeline could not answer before: with
-- a single price per weekly run there is no return series, so MonteVue's
-- volatility and correlation were assumptions rather than measurements.
--
-- Deliberately narrow. Open/high/low and dividends are not used by
-- anything here, and storing what nothing reads is how a schema rots.
-- Close is split- and dividend-ADJUSTED (yfinance auto_adjust), because a
-- raw close series puts a fake -50% return on every split date and that
-- is precisely the kind of plausible-looking wrong number this codebase
-- spends its time avoiding.
CREATE TABLE IF NOT EXISTS price_history (
  ticker VARCHAR(10) NOT NULL,
  day    DATE        NOT NULL,
  close  NUMERIC     NOT NULL CHECK (close > 0),
  volume BIGINT,
  PRIMARY KEY (ticker, day)
);

CREATE INDEX IF NOT EXISTS price_history_day_idx ON price_history (day);


-- Market data. Not in any filing: price, market cap and beta come from
-- yfinance, which is scraping Yahoo's internal API rather than reading an
-- official feed. Yahoo has broken it without warning before.
--
-- So this table is deliberately APPEND-ONLY and every row carries its own
-- as_of. The frontend must show the last-known price WITH its date rather
-- than hiding the section -- a silently stale price is the failure mode
-- that matters, because sharePrice sets the premium in M&A and drives the
-- "offer below market price" sanity check. A stale price moves that
-- verdict without saying so.
CREATE TABLE IF NOT EXISTS market_data (
  ticker             VARCHAR(10) NOT NULL,
  as_of              DATE        NOT NULL,
  price              NUMERIC,
  market_cap         NUMERIC,
  shares_outstanding NUMERIC,
  beta               NUMERIC,
  currency           CHAR(3),
  fetched_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (ticker, as_of)
);

-- Latest row per ticker, with its age exposed so a consumer cannot read
-- the price without also being able to read how old it is.
-- A company listed in several share classes has no single price that
-- multiplies its share count: Yahoo's market cap for one class line may
-- count one class or all of them, and a class price times the company's
-- total shares is not a market cap. Until each class's price and share
-- count are reconciled (DATA_COVERAGE_SPEC R6), market cap is withheld for
-- them and every multiple built on it stays blank (Phase 3I).
CREATE OR REPLACE VIEW market_latest AS
SELECT DISTINCT ON (md.ticker)
  md.ticker, md.as_of, md.price,
  CASE WHEN cardinality(c.other_tickers) > 0 THEN NULL ELSE md.market_cap END AS market_cap,
  md.shares_outstanding, md.beta, md.currency,
  -- market.py stamps as_of with the UTC date, so age must be measured
  -- against the UTC date too. Comparing against CURRENT_DATE (server
  -- local) returned age_days = -1 whenever the server was behind UTC,
  -- and a negative age would have rendered as "-1 days old".
  ((now() AT TIME ZONE 'UTC')::date - md.as_of) AS age_days
FROM market_data md
LEFT JOIN company c ON c.ticker = md.ticker
ORDER BY md.ticker, md.as_of DESC;

COMMIT;
