-- ingest/analytics.sql
--
-- The analytical layer: everything the raw tables cannot answer on their
-- own. Run AFTER schema.sql. Views only -- no data, so re-running is free
-- and a view can be corrected without touching what was ingested.
--
-- These exist because the pipeline could previously answer only "what are
-- this one company's figures". Ranking a universe, finding a peer median,
-- or measuring how volatile a stock ACTUALLY was are all set problems, and
-- set problems belong in SQL rather than in a loop in application code.


-- ---------------------------------------------------------------------
-- 1. Daily returns.  LAG() over a per-ticker window.
--
-- A return needs the PREVIOUS close, which is the textbook case for a
-- window function: self-joining prices to themselves on "the day before"
-- is wrong the moment a market holiday moves it, and correct only if you
-- rank rows first -- which is what LAG already does.
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW daily_return AS
SELECT
  ticker,
  day,
  close,
  LAG(close) OVER w                        AS prev_close,
  close / LAG(close) OVER w - 1            AS ret
FROM price_history
WINDOW w AS (PARTITION BY ticker ORDER BY day);


-- ---------------------------------------------------------------------
-- 2. Realised volatility and beta, MEASURED.
--
-- MonteVue has always taken volatility as an assumption from assets.ts.
-- With a return series it can be observed instead. Annualised by sqrt(252)
-- -- the convention, and stated rather than buried, because it is an
-- assumption of its own (it presumes returns are serially uncorrelated).
--
-- STDDEV_SAMP, not POP: this is a sample of history, not the population
-- of all days that will ever exist.
--
-- Beta is covariance with the market over the market's variance. SPY is
-- not in the universe, so the equal-weighted mean of every company's
-- daily return stands in for the market. That is a real deviation from
-- a cap-weighted index and is why the column is named beta_vs_universe.
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW market_return AS
SELECT day, AVG(ret) AS mkt_ret
FROM daily_return
WHERE ret IS NOT NULL
GROUP BY day
HAVING COUNT(*) >= 20;          -- a "market" of three stocks is not one


-- The first and last day of each ticker's series are window aggregates,
-- computed once. They were correlated subqueries over daily_return (itself
-- a window over price_history) evaluated for every row: quadratic in the
-- number of price rows. Measured on the Phase 3I candidate (502 tickers,
-- 251,463 rows) the old form ran for minutes; this one gives identical
-- results (DATA_COVERAGE_SPEC §10.6).
CREATE OR REPLACE VIEW company_risk AS
WITH x AS (
  SELECT ticker, day, close, ret,
         MAX(day) OVER (PARTITION BY ticker)                                AS last_day,
         MIN(day) FILTER (WHERE ret IS NOT NULL) OVER (PARTITION BY ticker) AS first_ret_day
  FROM daily_return
)
SELECT
  x.ticker,
  COUNT(*)                                        AS trading_days,
  MIN(x.day)                                      AS since,
  MAX(x.day)                                      AS through,
  STDDEV_SAMP(x.ret) * SQRT(252)                  AS annual_volatility,
  -- Total return over the window, annualised by its actual length rather
  -- than an assumed 252 days, so a short series is not overstated.
  (MAX(x.close) FILTER (WHERE x.day = x.last_day)
   / MIN(x.close) FILTER (WHERE x.day = x.first_ret_day))
    ^ (365.0 / NULLIF(MAX(x.day) - MIN(x.day), 0)) - 1   AS annual_return,
  COVAR_SAMP(x.ret, m.mkt_ret) / NULLIF(VAR_SAMP(m.mkt_ret), 0) AS beta_vs_universe
FROM x
JOIN market_return m USING (day)
WHERE x.ret IS NOT NULL
GROUP BY x.ticker
HAVING COUNT(*) >= 120;         -- under ~6 months, vol is noise


-- Sections 3-7 are rebuilt every run. DROP first: CREATE OR REPLACE cannot
-- add or reorder a view's columns, and these gained provenance columns in
-- Phase 3B. Views only, so nothing ingested is touched.
DROP VIEW IF EXISTS sector_comps, screener, revenue_growth,
                    company_multiples, company_metrics CASCADE;


-- ---------------------------------------------------------------------
-- 3. Per-company metrics: the screener's base table.
--
-- Joins the three data sources -- trailing-twelve-month flows, latest
-- point-in-time balances, and market data -- into one row per company.
--
-- Every ratio is NULLIF-guarded on its denominator. A margin on zero
-- revenue is not 0 and not infinity; it is unanswerable, and SQL's NULL
-- says exactly that. Multiples on negative earnings are omitted for the
-- same reason a negative P/E is omitted in the UI: it sorts as "cheap".
--
-- Phase 3B rules (docs/finance/CALCULATION_SPEC.md section 9):
--
--   * Flows come from ttm_current only: a four-quarter window within 400
--     days of the company's reference date (schema.sql). A stale window is
--     NULL here, never a ratio. This is what put Mastercard's 2014 net
--     income beside its 2026 price.
--   * A ratio of two flows needs both over the SAME four quarters (equal
--     as_of). Different windows are a NULL, not an approximation.
--   * A ratio of two balances needs both on the SAME balance-sheet date.
--     47 companies report debt only at fiscal year end; D/E and EV used to
--     pair that with the latest quarter's equity and cash. They now use
--     the latest date on which both were reported (within 400 days).
--   * A ratio of a flow to a balance (ROE, ROA) needs the balance date
--     within 100 days of the flow window's end: the ending balance of the
--     same quarter, as the convention requires.
--   * Market cap is today's, divided by trailing figures. That is the
--     normal valuation convention; both dates are exported.
--   * Equity <= 0: D/E and ROE are not meaningful and are NULL, the row
--     carries negative_equity, and the reported equity is kept as filed.
--   * Gross profit: the filed figure if current, otherwise revenue minus
--     cost of revenue over the same four quarters, exactly as
--     api/_lib/mapCompany.ts derives it for the company files. Recorded in
--     gross_profit_basis.
-- ---------------------------------------------------------------------
CREATE VIEW company_metrics AS
WITH flows AS (
  SELECT cik,
         MAX(ttm_value)    FILTER (WHERE concept = 'revenue')                   AS revenue,
         MAX(as_of)        FILTER (WHERE concept = 'revenue')                   AS revenue_as_of,
         MIN(period_start) FILTER (WHERE concept = 'revenue')                   AS revenue_from,
         MAX(ttm_value)    FILTER (WHERE concept = 'gross_profit')              AS gp_filed,
         MAX(as_of)        FILTER (WHERE concept = 'gross_profit')              AS gp_filed_as_of,
         MAX(ttm_value)    FILTER (WHERE concept = 'cost_of_revenue')           AS cost_of_revenue,
         MAX(as_of)        FILTER (WHERE concept = 'cost_of_revenue')           AS cost_as_of,
         MAX(ttm_value)    FILTER (WHERE concept = 'operating_income')          AS operating_income,
         MAX(as_of)        FILTER (WHERE concept = 'operating_income')          AS oi_as_of,
         MAX(ttm_value)    FILTER (WHERE concept = 'net_income')                AS net_income,
         MAX(as_of)        FILTER (WHERE concept = 'net_income')                AS ni_as_of,
         MAX(ttm_value)    FILTER (WHERE concept = 'depreciation_amortization') AS d_and_a,
         MAX(as_of)        FILTER (WHERE concept = 'depreciation_amortization') AS da_as_of,
         MAX(ttm_value)    FILTER (WHERE concept = 'operating_cash_flow')       AS ocf,
         MAX(as_of)        FILTER (WHERE concept = 'operating_cash_flow')       AS ocf_as_of,
         MAX(ttm_value)    FILTER (WHERE concept = 'capex')                     AS capex,
         MAX(as_of)        FILTER (WHERE concept = 'capex')                     AS capex_as_of
  FROM ttm_current GROUP BY cik
),
gp AS (
  SELECT cik,
         CASE WHEN gp_filed IS NOT NULL THEN gp_filed
              WHEN cost_as_of = revenue_as_of THEN revenue - cost_of_revenue END AS gross_profit,
         CASE WHEN gp_filed IS NOT NULL THEN gp_filed_as_of
              WHEN cost_as_of = revenue_as_of THEN revenue_as_of END           AS gp_as_of,
         CASE WHEN gp_filed IS NOT NULL THEN 'reported'
              WHEN cost_as_of = revenue_as_of THEN 'derived' END               AS gross_profit_basis
  FROM flows
),
-- Latest reading of each balance concept, kept only if within 400 days of
-- the reference date.
inst AS (
  SELECT DISTINCT ON (cik, concept) cik, concept, value, period_end
  FROM fact_current
  WHERE period_kind = 'instant'
    AND concept IN ('total_assets', 'total_liabilities', 'shareholders_equity',
                    'cash', 'total_debt')
  ORDER BY cik, concept, period_end DESC
),
stocks AS (
  SELECT i.cik,
         MAX(value)      FILTER (WHERE concept = 'total_assets')        AS total_assets,
         MAX(period_end) FILTER (WHERE concept = 'total_assets')        AS assets_as_of,
         MAX(value)      FILTER (WHERE concept = 'total_liabilities')   AS total_liabilities,
         MAX(value)      FILTER (WHERE concept = 'shareholders_equity') AS equity,
         MAX(period_end) FILTER (WHERE concept = 'shareholders_equity') AS equity_as_of,
         MAX(value)      FILTER (WHERE concept = 'cash')                AS cash,
         MAX(period_end) FILTER (WHERE concept = 'cash')                AS cash_as_of,
         MAX(value)      FILTER (WHERE concept = 'total_debt')          AS total_debt,
         MAX(period_end) FILTER (WHERE concept = 'total_debt')          AS debt_as_of
  FROM inst i JOIN company_reference r USING (cik)
  WHERE r.reference_date - i.period_end <= 400 AND r.reference_current
  GROUP BY i.cik
),
-- Two balances that enter one ratio, on one date: the latest date on which
-- the company reported both.
paired AS (
  SELECT a.cik, a.concept AS a_concept, b.concept AS b_concept,
         a.value AS a_value, b.value AS b_value, a.period_end
  FROM fact_current a
  JOIN fact_current b
    ON b.cik = a.cik AND b.period_end = a.period_end AND b.period_kind = 'instant'
  WHERE a.period_kind = 'instant'
    AND ((a.concept = 'total_debt' AND b.concept IN ('shareholders_equity', 'cash')))
),
debt_equity AS (
  SELECT DISTINCT ON (p.cik) p.cik, p.a_value AS debt, p.b_value AS equity, p.period_end AS as_of
  FROM paired p JOIN company_reference r USING (cik)
  WHERE p.b_concept = 'shareholders_equity'
    AND r.reference_date - p.period_end <= 400 AND r.reference_current
  ORDER BY p.cik, p.period_end DESC
),
debt_cash AS (
  SELECT DISTINCT ON (p.cik) p.cik, p.a_value AS debt, p.b_value AS cash, p.period_end AS as_of
  FROM paired p JOIN company_reference r USING (cik)
  WHERE p.b_concept = 'cash'
    AND r.reference_date - p.period_end <= 400 AND r.reference_current
  ORDER BY p.cik, p.period_end DESC
),
-- Why each input is unavailable, so a NULL ratio can be explained. Only
-- problems are listed; an input absent from the object is fine. Short
-- codes, because this rides on every Screener row
-- (CALCULATION_SPEC section 9.8):
--   stale:<date>  the latest valid figure ends <date>, more than 400 days
--                 before the company's reference date
--   no_ttm        reported, but the latest quarters do not form a valid
--                 four-quarter window (missing, overlapping or gapped)
--   not_filing    the company's latest statements are over 400 days old
--   incomplete    parts are reported but never together for one period in
--                 one filing (debt components), so no total can be formed
--   unresolved    the chosen tag is contradicted by the concept's total in
--                 the same filing (resolver rule 7): withheld pending review
--   not_reported  no tag the resolver accepts
flow_status AS (
  SELECT c.cik, k.concept,
         CASE WHEN tc.cik IS NOT NULL THEN NULL
              WHEN t.cik IS NOT NULL AND NOT r.reference_current THEN 'not_filing'
              WHEN t.cik IS NOT NULL THEN 'stale:' || t.as_of
              WHEN EXISTS (SELECT 1 FROM fact_current x
                           WHERE x.cik = c.cik AND x.concept = k.concept) THEN 'no_ttm'
              WHEN cr.method = 'incomplete' THEN 'incomplete'
              WHEN cr.method = 'contradicted' THEN 'unresolved'
              ELSE 'not_reported' END AS status
  FROM company c
  CROSS JOIN (VALUES ('revenue'), ('gross_profit'), ('operating_income'),
                     ('net_income'), ('depreciation_amortization'),
                     ('operating_cash_flow'), ('capex')) k(concept)
  LEFT JOIN company_reference r ON r.cik = c.cik
  LEFT JOIN ttm t          ON t.cik = c.cik  AND t.concept = k.concept
  LEFT JOIN ttm_current tc ON tc.cik = c.cik AND tc.concept = k.concept
  LEFT JOIN concept_resolution cr ON cr.cik = c.cik AND cr.concept = k.concept
),
stock_status AS (
  SELECT c.cik, k.concept,
         CASE WHEN i.cik IS NULL AND cr.method = 'incomplete' THEN 'incomplete'
              WHEN i.cik IS NULL THEN 'not_reported'
              WHEN NOT r.reference_current THEN 'not_filing'
              WHEN r.reference_date - i.period_end > 400 THEN 'stale:' || i.period_end
         END AS status
  FROM company c
  CROSS JOIN (VALUES ('total_assets'), ('shareholders_equity'),
                     ('cash'), ('total_debt')) k(concept)
  LEFT JOIN company_reference r ON r.cik = c.cik
  LEFT JOIN inst i ON i.cik = c.cik AND i.concept = k.concept
  LEFT JOIN concept_resolution cr ON cr.cik = c.cik AND cr.concept = k.concept
),
status AS (
  SELECT cik, jsonb_object_agg(concept, status) FILTER (WHERE status IS NOT NULL) AS input_status
  FROM (SELECT * FROM flow_status UNION ALL SELECT * FROM stock_status) u
  GROUP BY cik
)
SELECT
  c.cik, c.ticker, c.name, c.sector, c.industry, c.sic,
  r.reference_date,
  f.revenue_as_of  AS flows_as_of,       -- the revenue window, shared by every margin
  f.revenue_from   AS flows_from,
  f.ni_as_of       AS net_income_as_of,   -- ROE, ROA, P/E
  CASE WHEN f.ocf_as_of = f.capex_as_of THEN f.ocf_as_of END AS cash_flow_as_of,
  CASE WHEN f.oi_as_of = f.da_as_of     THEN f.oi_as_of  END AS ebitda_as_of,
  s.equity_as_of   AS balance_as_of,
  -- ROA's balance is total assets, which can be on a later date than
  -- equity (filers that tag equity only at year end). Exported so the gate
  -- recomputes ROA against the date it was actually formed on (Phase 3I).
  s.assets_as_of,
  s.debt_as_of, s.cash_as_of,
  de.as_of         AS debt_equity_as_of,
  dc.as_of         AS ev_balance_as_of,
  f.revenue, g.gross_profit, g.gross_profit_basis,
  f.operating_income, f.net_income, f.d_and_a,
  f.ocf, f.capex,
  s.total_assets, s.total_liabilities, s.equity, s.cash, s.total_debt,
  m.price, m.market_cap, m.as_of AS price_as_of,
  k.annual_volatility, k.beta_vs_universe,
  COALESCE(s.equity <= 0, FALSE) AS negative_equity,

  CASE WHEN g.gp_as_of = f.revenue_as_of
       THEN g.gross_profit     / NULLIF(f.revenue, 0) END AS gross_margin,
  CASE WHEN f.oi_as_of = f.revenue_as_of
       THEN f.operating_income / NULLIF(f.revenue, 0) END AS operating_margin,
  CASE WHEN f.ni_as_of = f.revenue_as_of
       THEN f.net_income       / NULLIF(f.revenue, 0) END AS net_margin,
  CASE WHEN s.equity > 0 AND ABS(f.ni_as_of - s.equity_as_of) <= 100
       THEN f.net_income / s.equity END                   AS roe,
  CASE WHEN s.total_assets > 0 AND ABS(f.ni_as_of - s.assets_as_of) <= 100
       THEN f.net_income / s.total_assets END             AS roa,
  CASE WHEN de.equity > 0 AND s.equity > 0
       THEN de.debt / de.equity END                       AS debt_to_equity,
  CASE WHEN f.ocf_as_of = f.capex_as_of
       THEN f.ocf - f.capex END                           AS free_cash_flow,

  -- EBITDA only where BOTH inputs exist over the same quarters. Operating
  -- income alone is not EBITDA, and the LBO tab's old "roughly 15%
  -- add-back" proxy is exactly the invented number this refuses.
  CASE WHEN f.oi_as_of = f.da_as_of
       THEN f.operating_income + f.d_and_a END            AS ebitda,

  CASE WHEN m.market_cap IS NOT NULL AND dc.as_of IS NOT NULL
       THEN m.market_cap + dc.debt - dc.cash END          AS enterprise_value,

  CASE WHEN f.net_income > 0
       THEN m.market_cap / f.net_income END               AS pe,
  CASE WHEN f.revenue > 0
       THEN m.market_cap / f.revenue END                  AS ps,
  CASE WHEN s.equity > 0
       THEN m.market_cap / s.equity END                   AS pb,
  st.input_status
FROM company c
LEFT JOIN company_reference r USING (cik)
LEFT JOIN flows  f USING (cik)
LEFT JOIN gp     g USING (cik)
LEFT JOIN stocks s USING (cik)
LEFT JOIN debt_equity de USING (cik)
LEFT JOIN debt_cash   dc USING (cik)
LEFT JOIN status      st USING (cik)
LEFT JOIN market_latest m ON m.ticker = c.ticker
LEFT JOIN company_risk  k ON k.ticker = c.ticker;


-- ---------------------------------------------------------------------
-- 4. EV/EBITDA, kept separate so the guard is visible.
--
-- A negative or near-zero EBITDA makes this multiple meaningless, not
-- large: it flips sign and sorts to the top of a "cheapest" list. Snowflake
-- runs negative EBITDA in this universe, so this is live, not theoretical.
-- ---------------------------------------------------------------------
CREATE VIEW company_multiples AS
SELECT
  cik, ticker, sector, industry, name,
  market_cap, enterprise_value, ebitda, pe, ps, pb,
  CASE WHEN ebitda > 0 THEN enterprise_value / ebitda END AS ev_ebitda,
  CASE WHEN revenue  > 0 THEN enterprise_value / revenue END AS ev_revenue
FROM company_metrics;


-- ---------------------------------------------------------------------
-- 6. Revenue growth and CAGR, by DATE rather than by row.
--
-- The old version took LAG(revenue) and LAG(revenue, 3) over the annual
-- rows. With a fiscal year missing, "one row back" is two years back and
-- "three rows back" is four, so a gap silently changed what the growth
-- rate measured (audit D3). Now:
--
--   yoy_growth  needs the fiscal year ending 365 +/- 30 days earlier
--   cagr_3y     needs the fiscal year ending 1095 +/- 45 days earlier
--               (three fiscal years; 45 days absorbs 52/53-week calendars
--               and a changed year-end month, nothing more)
--
-- Otherwise NULL. One annual figure per fiscal year end (the latest
-- filing's), annual periods only, never derived rows: a CAGR computed
-- across a reconstructed quarter would measure arithmetic, not filings.
-- ---------------------------------------------------------------------
CREATE VIEW revenue_growth AS
WITH annual AS (
  SELECT DISTINCT ON (f.cik, f.period_end)
         f.cik, c.ticker, c.sector, f.period_end, f.value AS revenue
  FROM fact_current f
  JOIN company c USING (cik)
  WHERE f.concept = 'revenue'
    AND f.period_kind = 'year'
    AND NOT f.is_derived
  ORDER BY f.cik, f.period_end, f.filed_date DESC
)
SELECT
  a.cik, a.ticker, a.sector, a.period_end, a.revenue,
  p1.revenue                                                AS prev_revenue,
  p1.period_end                                             AS prev_period_end,
  CASE WHEN p1.revenue > 0 THEN a.revenue / p1.revenue - 1 END AS yoy_growth,
  p3.revenue                                                AS revenue_3y_ago,
  p3.period_end                                             AS revenue_3y_ago_end,
  CASE WHEN p3.revenue > 0 AND a.revenue > 0
       THEN (a.revenue / p3.revenue) ^ (1.0/3.0) - 1 END    AS cagr_3y,
  ROW_NUMBER() OVER (PARTITION BY a.cik ORDER BY a.period_end DESC) AS recency
FROM annual a
LEFT JOIN LATERAL (
  SELECT revenue, period_end FROM annual b
  WHERE b.cik = a.cik AND a.period_end - b.period_end BETWEEN 335 AND 395
  ORDER BY ABS(a.period_end - b.period_end - 365) LIMIT 1
) p1 ON TRUE
LEFT JOIN LATERAL (
  SELECT revenue, period_end FROM annual b
  WHERE b.cik = a.cik AND a.period_end - b.period_end BETWEEN 1050 AND 1140
  ORDER BY ABS(a.period_end - b.period_end - 1095) LIMIT 1
) p3 ON TRUE;


-- ---------------------------------------------------------------------
-- 7. The screener.  CTEs stacked, PERCENT_RANK within sector.
--
-- The question this answers and the old pipeline could not: "which
-- companies in this universe look like X", against every company at once.
--
-- PERCENT_RANK is what makes a cross-sector comparison honest. A 22% net
-- margin is unremarkable in software and exceptional in retail, so the
-- absolute figure is shown alongside its position WITHIN its own sector.
-- Ranking the whole universe on a raw margin just sorts by industry.
--
-- Each rank is computed over the companies that HAVE the metric, and only
-- where at least 3 do. The previous version ranked over the whole sector
-- with NULLs sorting last, so a company's position depended on how many
-- peers were missing the figure, and a sector of one ranked itself.
-- Growth is used only if its fiscal year ends within 400 days of the
-- company's reference date.
-- ---------------------------------------------------------------------
CREATE VIEW screener AS
WITH latest_growth AS (
  SELECT g.cik, g.yoy_growth, g.cagr_3y, g.period_end AS growth_as_of
  FROM revenue_growth g JOIN company_reference r USING (cik)
  WHERE g.recency = 1
    AND r.reference_date - g.period_end <= 400 AND r.reference_current
),
-- Every figure that is not simply the filer's first-priority tag, with the
-- evidence for it (ingest/resolver.py rules 4-6). A withheld concept
-- (unresolved, incomplete, contradicted: rule 7) has no source to note;
-- its reason is in input_status.
sources AS (
  SELECT cik, jsonb_object_agg(concept, jsonb_build_object(
           'tag', raw_tag, 'method', method, 'note', note)) AS source_notes
  FROM concept_resolution
  WHERE method NOT IN ('priority', 'unresolved', 'incomplete', 'contradicted')
    AND raw_tag IS NOT NULL
  GROUP BY cik
),
base AS (
  SELECT m.*, g.yoy_growth, g.cagr_3y, g.growth_as_of,
         x.ev_ebitda, x.ev_revenue, so.source_notes
  FROM company_metrics m
  LEFT JOIN latest_growth g USING (cik)
  LEFT JOIN company_multiples x USING (cik)
  LEFT JOIN sources so USING (cik)
),
ranks AS (
  SELECT b.cik,
    CASE WHEN COUNT(net_margin) OVER s >= 3 AND net_margin IS NOT NULL
         THEN PERCENT_RANK() OVER (PARTITION BY sector, net_margin IS NULL ORDER BY net_margin) END AS net_margin_pct_in_sector,
    CASE WHEN COUNT(yoy_growth) OVER s >= 3 AND yoy_growth IS NOT NULL
         THEN PERCENT_RANK() OVER (PARTITION BY sector, yoy_growth IS NULL ORDER BY yoy_growth) END AS growth_pct_in_sector,
    CASE WHEN COUNT(ev_ebitda) OVER s >= 3 AND ev_ebitda IS NOT NULL
         THEN PERCENT_RANK() OVER (PARTITION BY sector, ev_ebitda IS NULL ORDER BY ev_ebitda DESC) END AS cheapness_pct_in_sector,
    CASE WHEN COUNT(roe) OVER s >= 3 AND roe IS NOT NULL
         THEN PERCENT_RANK() OVER (PARTITION BY sector, roe IS NULL ORDER BY roe) END AS roe_pct_in_sector
  FROM base b
  WHERE sector IS NOT NULL
  WINDOW s AS (PARTITION BY sector)
)
SELECT
  b.ticker, b.name, b.sector, b.industry,
  b.revenue, b.net_income, b.market_cap,
  b.gross_margin, b.operating_margin, b.net_margin, b.roe, b.roa,
  b.debt_to_equity, b.free_cash_flow,
  b.yoy_growth, b.cagr_3y,
  b.pe, b.ps, b.ev_ebitda, b.ev_revenue,
  b.annual_volatility, b.beta_vs_universe,
  rk.net_margin_pct_in_sector, rk.growth_pct_in_sector,
  rk.cheapness_pct_in_sector, rk.roe_pct_in_sector,
  COUNT(*) OVER (PARTITION BY b.sector) AS sector_size,

  -- provenance (Phase 3B): the inputs behind each ratio, their dates and
  -- basis, and why any input is unavailable
  b.reference_date, b.flows_from, b.flows_as_of, b.net_income_as_of,
  b.cash_flow_as_of, b.ebitda_as_of, b.balance_as_of, b.assets_as_of,
  b.debt_as_of, b.cash_as_of, b.debt_equity_as_of, b.ev_balance_as_of, b.price_as_of, b.growth_as_of,
  b.gross_profit, b.gross_profit_basis, b.operating_income, b.d_and_a,
  b.ebitda, b.ocf, b.capex, b.total_assets, b.equity, b.cash, b.total_debt,
  b.enterprise_value, b.negative_equity, b.input_status, b.source_notes,
  -- SEC SIC code (Phase 3D): the app recognises banks and insurers by it
  -- and marks their industrial ratios not meaningful (CALCULATION_SPEC §3.6).
  b.sic
FROM base b
LEFT JOIN ranks rk USING (cik);


-- ---------------------------------------------------------------------
-- 5. Sector comparables.  PERCENTILE_CONT for medians.
--
-- The MEDIAN, not the mean. Multiples are right-skewed -- one company on
-- 90x drags a mean far above anything in the set -- so a mean "typical
-- multiple" is a number no peer trades near. PERCENTILE_CONT interpolates
-- between the two middle rows, which is what a comp table wants.
--
-- Quartiles come along because the spread is the useful part: a median
-- EV/EBITDA of 20x means something different when the range is 18-22 than
-- when it is 8-60.
--
-- Built from the screener rows, so a stale, negative-equity or
-- period-mismatched figure that is NULL there cannot reach a median here.
-- Every statistic carries its eligible count, and is NULL unless at least
-- 3 companies are eligible for THAT metric: a sector with 11 companies and
-- 2 usable EV/EBITDA figures has no EV/EBITDA median.
-- ---------------------------------------------------------------------
CREATE VIEW sector_comps AS
SELECT
  sector,
  COUNT(*)                                                          AS companies,
  COUNT(ev_ebitda)                                                  AS with_ev_ebitda,
  COUNT(pe)                                                         AS with_pe,
  COUNT(ps)                                                         AS with_ps,
  COUNT(ev_revenue)                                                 AS with_ev_revenue,
  COUNT(net_margin)                                                 AS with_net_margin,
  COUNT(roe)                                                        AS with_roe,
  COUNT(yoy_growth)                                                 AS with_yoy_growth,
  CASE WHEN COUNT(ev_ebitda) >= 3 THEN PERCENTILE_CONT(0.25) WITHIN GROUP (ORDER BY ev_ebitda) END AS ev_ebitda_q1,
  CASE WHEN COUNT(ev_ebitda) >= 3 THEN PERCENTILE_CONT(0.50) WITHIN GROUP (ORDER BY ev_ebitda) END AS ev_ebitda_median,
  CASE WHEN COUNT(ev_ebitda) >= 3 THEN PERCENTILE_CONT(0.75) WITHIN GROUP (ORDER BY ev_ebitda) END AS ev_ebitda_q3,
  CASE WHEN COUNT(pe) >= 3         THEN PERCENTILE_CONT(0.50) WITHIN GROUP (ORDER BY pe)         END AS pe_median,
  CASE WHEN COUNT(ps) >= 3         THEN PERCENTILE_CONT(0.50) WITHIN GROUP (ORDER BY ps)         END AS ps_median,
  CASE WHEN COUNT(ev_revenue) >= 3 THEN PERCENTILE_CONT(0.50) WITHIN GROUP (ORDER BY ev_revenue) END AS ev_revenue_median,
  -- Metrics whose median or in-sector percentile rests on 3 to 9 eligible
  -- companies. Descriptive only: three or four companies are not a
  -- picture of an industry, and nothing may rate a company strong or weak
  -- from them (CALCULATION_SPEC section 9.9).
  array_remove(ARRAY[
    CASE WHEN COUNT(ev_ebitda)  BETWEEN 3 AND 9 THEN 'ev_ebitda'  END,
    CASE WHEN COUNT(pe)         BETWEEN 3 AND 9 THEN 'pe'         END,
    CASE WHEN COUNT(ps)         BETWEEN 3 AND 9 THEN 'ps'         END,
    CASE WHEN COUNT(ev_revenue) BETWEEN 3 AND 9 THEN 'ev_revenue' END,
    CASE WHEN COUNT(net_margin) BETWEEN 3 AND 9 THEN 'net_margin' END,
    CASE WHEN COUNT(roe)        BETWEEN 3 AND 9 THEN 'roe'        END,
    CASE WHEN COUNT(yoy_growth) BETWEEN 3 AND 9 THEN 'yoy_growth' END
  ]::text[], NULL)                                                  AS small_sample
FROM screener
WHERE sector IS NOT NULL
GROUP BY sector
HAVING COUNT(*) >= 3;          -- a "median" of two is just the midpoint
