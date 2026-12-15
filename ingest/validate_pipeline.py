"""Database-level integrity checks, run after analytics.sql and before export.

    DATABASE_URL=... python ingest/validate_pipeline.py [--universe ingest/universe.csv]

The export validator (scripts/validate-data.ts) can only see what the JSON
files say. This checks what they cannot show: that every trailing-twelve-
month figure the Screener uses is the sum of four distinct, consecutive,
non-overlapping quarters of ONE concept, and that nothing stale, duplicated
or from a non-statement filing reached the metrics.

Each check is written independently of the view it checks (schema.sql
`ttm`, `ttm_current`): it rebuilds the quarters from fact_current with its
own query and compares. A check that reused the view's logic would agree
with any bug in it.

Exit 0 when every check passes, 1 when any fails, 2 when the checks could
not run. Failures list the offending rows. There is no warning level: a
confirmed integrity failure stops the workflow before anything is exported.
"""
from __future__ import annotations

import os
import sys

import psycopg2

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import universe as U  # noqa: E402

STALE_DAYS = 400                 # resolver.py, schema.sql, mapCompany.ts
STATEMENT_FORMS = ("10-K", "10-K/A", "10-Q", "10-Q/A",
                   "10-KT", "10-KT/A", "10-QT", "10-QT/A")
REL_TOL = 1e-9

# Market data (prices.py, market.py) comes from Yahoo and can fail without
# warning. Publishing requires, for at least MARKET_MIN_COVERAGE of the
# ingested companies: a price observed within MARKET_MAX_AGE_DAYS of the run
# date, a price history reaching that window (volatility, beta) and a
# sector. A few tickers missing is ordinary partial coverage and is listed;
# more than that is a failed fetch, and the run stops before export, so the
# previous dataset stays published with its own dates. 7 days covers a
# Monday run after a holiday-shortened week.
MARKET_MIN_COVERAGE = 0.95
MARKET_MAX_AGE_DAYS = 7


def market_offenders(cur, today=None) -> tuple[list[tuple], list[str]]:
    """(failures, partial-coverage notes). `today` defaults to the UTC date."""
    cur.execute("""
        SELECT c.ticker,
               m.as_of                                   AS price_as_of,
               (SELECT max(day) FROM price_history p WHERE p.ticker = c.ticker) AS history_to,
               c.sector
        FROM company c LEFT JOIN market_latest m ON m.ticker = c.ticker""")
    rows = cur.fetchall()
    cur.execute("SELECT COALESCE(%s::date, (now() AT TIME ZONE 'UTC')::date)", (today,))
    today = cur.fetchone()[0]
    if not rows:
        return [("no companies loaded",)], []
    fails, notes = [], []
    for ticker, price_as_of, history_to, _ in rows:
        for what, d in (("price", price_as_of), ("price history", history_to)):
            if d is not None and d > today:
                fails.append((ticker, f"{what} dated {d}, after the run date {today}"))
    tests = (
        ("a price observed within %d days" % MARKET_MAX_AGE_DAYS,
         lambda r: r[1] is not None and 0 <= (today - r[1]).days <= MARKET_MAX_AGE_DAYS),
        ("a price history reaching the last %d days" % MARKET_MAX_AGE_DAYS,
         lambda r: r[2] is not None and 0 <= (today - r[2]).days <= MARKET_MAX_AGE_DAYS),
        ("a sector", lambda r: r[3] is not None),
    )
    for what, ok in tests:
        missing = sorted(r[0] for r in rows if not ok(r))
        share = 1 - len(missing) / len(rows)
        if share < MARKET_MIN_COVERAGE:
            fails.append((f"{len(rows) - len(missing)}/{len(rows)} companies ({share:.1%}) have {what}; "
                          f"publishing needs {MARKET_MIN_COVERAGE:.0%}", ", ".join(missing[:15])))
        elif missing:
            notes.append(f"partial coverage, within tolerance: {len(missing)} without {what}: {', '.join(missing)}")
    return fails, notes


# (name, SQL returning one row per offender). Every query must return zero
# rows for the check to pass.
CHECKS: list[tuple[str, str]] = [
    ("only financial-statement filings are loaded", f"""
        SELECT c.ticker, f.form, count(*)
        FROM financial_fact f JOIN company c USING (cik)
        WHERE NOT f.is_derived AND f.form NOT IN {STATEMENT_FORMS!r}
        GROUP BY 1, 2"""),

    ("one XBRL tag per company and concept (no mixed concepts)", """
        SELECT c.ticker, f.concept, array_agg(DISTINCT f.raw_tag)
        FROM financial_fact f JOIN company c USING (cik)
        WHERE NOT f.is_derived
        GROUP BY 1, 2 HAVING count(DISTINCT f.raw_tag) > 1"""),

    # Rebuild every current TTM from scratch: the four latest quarter ends,
    # one figure per end (filed before derived, latest filing), and require
    # exactly what the view promises.
    ("every TTM is four distinct, consecutive, non-overlapping quarters", """
        WITH t AS (SELECT * FROM ttm_current),
        q AS (
          SELECT DISTINCT ON (f.cik, f.concept, f.period_end)
                 f.cik, f.concept, f.period_start, f.period_end, f.value
          FROM fact_current f
          JOIN t ON t.cik = f.cik AND t.concept = f.concept
          WHERE f.period_kind = 'quarter'
            AND f.period_end <= t.as_of AND f.period_end > t.as_of - 380
          ORDER BY f.cik, f.concept, f.period_end, f.is_derived, f.filed_date DESC
        ),
        w AS (
          SELECT q.*, LAG(period_end) OVER (PARTITION BY cik, concept ORDER BY period_end) AS prev_end,
                 ROW_NUMBER() OVER (PARTITION BY cik, concept ORDER BY period_end DESC) AS rn
          FROM q
        ),
        four AS (SELECT * FROM w WHERE rn <= 4)
        SELECT c.ticker, t.concept, t.as_of,
               count(f.*) AS quarters,
               min(f.period_start) AS first_start,
               t.period_start AS view_start,
               sum(f.value) AS rebuilt, t.ttm_value AS view_value
        FROM t
        JOIN company c USING (cik)
        LEFT JOIN four f ON f.cik = t.cik AND f.concept = t.concept
        GROUP BY c.ticker, t.concept, t.as_of, t.period_start, t.ttm_value
        HAVING count(f.*) <> 4
            OR min(f.period_start) <> t.period_start
            OR abs(sum(f.value) - t.ttm_value) > 1e-9 * greatest(abs(t.ttm_value), 1)
            OR bool_or(f.rn < 4 AND NOT (f.period_start - f.prev_end BETWEEN 1 AND 8))
            OR max(f.period_end) - min(f.period_start) NOT BETWEEN 350 AND 380"""),

    ("no current TTM is older than the reference date allows", f"""
        SELECT c.ticker, t.concept, t.as_of, r.reference_date
        FROM ttm_current t JOIN company_reference r USING (cik) JOIN company c USING (cik)
        WHERE r.reference_date - t.as_of > {STALE_DAYS} OR NOT r.reference_current"""),

    ("Screener flows come only from current TTM figures", f"""
        SELECT m.ticker, m.flows_as_of, m.reference_date
        FROM company_metrics m
        WHERE (m.flows_as_of IS NOT NULL
               AND (m.reference_date - m.flows_as_of > {STALE_DAYS}
                    OR m.flows_from IS NULL
                    OR m.flows_as_of - m.flows_from NOT BETWEEN 350 AND 380))
           OR m.reference_date - m.net_income_as_of > {STALE_DAYS}
           OR m.reference_date - m.cash_flow_as_of > {STALE_DAYS}
           OR m.reference_date - m.ebitda_as_of > {STALE_DAYS}
           OR (m.roe IS NOT NULL AND abs(m.net_income_as_of - m.balance_as_of) > 100)"""),

    ("balance figures are current, and each ratio's pair shares a date", f"""
        SELECT m.ticker, m.balance_as_of, m.debt_equity_as_of, m.ev_balance_as_of, m.reference_date
        FROM company_metrics m
        WHERE m.reference_date - m.balance_as_of > {STALE_DAYS}
           OR m.reference_date - m.debt_equity_as_of > {STALE_DAYS}
           OR m.reference_date - m.ev_balance_as_of > {STALE_DAYS}
           OR (m.debt_to_equity IS NOT NULL AND m.debt_equity_as_of IS NULL)
           OR (m.enterprise_value IS NOT NULL AND m.ev_balance_as_of IS NULL)"""),

    ("equity <= 0 has no D/E or ROE, and is flagged", """
        SELECT ticker, equity, debt_to_equity, roe, negative_equity
        FROM company_metrics
        WHERE equity <= 0
          AND (debt_to_equity IS NOT NULL OR roe IS NOT NULL OR NOT negative_equity)
           OR debt_to_equity < 0"""),

    ("growth compares fiscal years one and three years apart", """
        SELECT ticker, period_end, prev_period_end, revenue_3y_ago_end
        FROM revenue_growth
        WHERE (yoy_growth IS NOT NULL AND period_end - prev_period_end NOT BETWEEN 335 AND 395)
           OR (cagr_3y IS NOT NULL AND period_end - revenue_3y_ago_end NOT BETWEEN 1050 AND 1140)"""),

    ("one annual revenue figure per fiscal year end in growth", """
        SELECT ticker, period_end, count(*)
        FROM revenue_growth GROUP BY 1, 2 HAVING count(*) > 1"""),

    ("every substituted source records its method and evidence", """
        SELECT c.ticker, f.concept, f.raw_tag, r.raw_tag, r.method
        FROM (SELECT DISTINCT cik, concept, raw_tag FROM financial_fact WHERE NOT is_derived) f
        JOIN company c USING (cik)
        LEFT JOIN concept_resolution r ON r.cik = f.cik AND r.concept = f.concept
        WHERE r.cik IS NULL OR r.raw_tag IS DISTINCT FROM f.raw_tag
           OR r.method IN ('unresolved', 'incomplete') OR coalesce(r.note, '') = ''"""),
]

# Market data last: it is the one check whose inputs come from outside the
# filings, and its failure says "the fetch broke", not "the SQL is wrong".
CHECKS.append((f"market data present for at least {MARKET_MIN_COVERAGE:.0%} of companies "
               f"and observed within {MARKET_MAX_AGE_DAYS} days", market_offenders))


def universe_offenders(cur, entries: list) -> tuple[list, list]:
    """Expected universe = processed + quarantined + verified lifecycle changes.

    Every registry company has exactly one recorded outcome that matches its
    registry status; the company table holds exactly the processed ones,
    under their registry ticker; every held-back company has a reason.
    """
    fails, notes = [], []
    cur.execute("SELECT cik, ticker, registry_status, outcome, reason, detail FROM universe_status")
    status = cur.fetchall()
    cur.execute("SELECT cik, ticker FROM company")
    loaded = {c: t for c, t in cur.fetchall()}
    by_cik = {}
    for cik, ticker, reg, outcome, reason, detail in status:
        if cik in by_cik:
            fails.append((ticker, "recorded twice"))
        by_cik[cik] = (ticker, reg, outcome, reason, detail)
    allowed_outcome = {"active": ("processed", "quarantined"),
                       "inactive": ("inactive",), "investigate": ("investigate",)}
    for e in entries:
        got = by_cik.pop(e.cik, None)
        if got is None:
            fails.append((e.ticker, f"CIK {e.cik} has no recorded outcome this run"))
            continue
        ticker, reg, outcome, reason, detail = got
        if ticker != e.ticker or reg != e.status:
            fails.append((e.ticker, f"recorded as {ticker}/{reg}, registry says {e.ticker}/{e.status}"))
        if outcome not in allowed_outcome[e.status]:
            fails.append((e.ticker, f"{e.status} company recorded as {outcome}"))
        if outcome == "processed":
            if loaded.get(e.cik) != e.ticker:
                fails.append((e.ticker, f"processed but the company table has {loaded.get(e.cik)!r}"))
        elif e.cik in loaded:
            fails.append((e.ticker, f"{outcome} company is in the active dataset"))
        if outcome != "processed" and not (reason and detail):
            fails.append((e.ticker, f"{outcome} without a reason and detail"))
        if outcome in ("quarantined", "investigate"):
            notes.append(f"held back {e.ticker} ({outcome}: {reason}): {detail}")
    for cik, (ticker, *_rest) in by_cik.items():
        fails.append((ticker, f"CIK {cik} recorded but not in the registry"))
    for cik, ticker in loaded.items():
        if cik not in {e.cik for e in entries}:
            fails.append((ticker, f"CIK {cik} in the company table but not in the registry"))
    return fails, notes


def ceiling_offenders(cur, entries: list) -> tuple[list, list]:
    expected = U.expected_count(entries)
    allowed = U.allowed_quarantine(expected)
    cur.execute("SELECT ticker FROM universe_status WHERE outcome IN ('quarantined','investigate') ORDER BY ticker")
    held = [r[0] for r in cur.fetchall()]
    note = [f"{len(held)} of {expected} expected companies held back (allowed {allowed})"]
    if len(held) > allowed:
        return [(f"{len(held)} held back, allowed {allowed} ({U.QUARANTINE_CEILING:.0%} of {expected})",
                 ", ".join(held[:20]))], note
    return [], note


def main() -> int:
    dsn = os.environ.get("DATABASE_URL")
    if not dsn:
        print("DATABASE_URL is not set.", file=sys.stderr)
        return 2
    args = sys.argv[1:]
    registry = args[args.index("--universe") + 1] if "--universe" in args else "ingest/universe.csv"
    try:
        entries = U.read_registry(registry)
    except (OSError, U.RegistryError) as e:
        print(f"the universe registry cannot be used: {e}", file=sys.stderr)
        return 2

    failed = 0
    conn = psycopg2.connect(dsn)
    conn.autocommit = True      # a failing check must not abort the others
    try:
        with conn.cursor() as cur:
            checks = [
                (f"the universe reconciles with {registry}: processed + quarantined + "
                 "verified lifecycle changes, each held-back company with its reason",
                 lambda c: universe_offenders(c, entries)),
                (f"no more than {U.QUARANTINE_CEILING:.0%} of the expected universe is held back",
                 lambda c: ceiling_offenders(c, entries)),
                *CHECKS]
            for name, sql in checks:
                try:
                    if callable(sql):
                        bad, notes = sql(cur)
                        for n in notes:
                            print(f"        note: {n}")
                    else:
                        cur.execute(sql)
                        bad = cur.fetchall()
                except psycopg2.Error as e:
                    # A view or column the check needs is missing: the
                    # database was not built by this version of the
                    # pipeline. That is a failure, not a skip.
                    bad = [(f"could not run: {str(e).splitlines()[0]}",)]
                print(f"  {'PASS' if not bad else 'FAIL'}  {name}" + (f"  ({len(bad)})" if bad else ""))
                for row in bad[:12]:
                    print(f"          {row}")
                if len(bad) > 12:
                    print(f"          ... and {len(bad) - 12} more")
                failed += bool(bad)
    finally:
        conn.close()
    total = len(CHECKS) + 2
    print(f"\npipeline checks  {total}   passed {total - failed}   failed {failed}")
    print("RESULT: PASS" if failed == 0 else "RESULT: FAIL")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except psycopg2.Error as e:
        print(f"pipeline checks could not run: {e}", file=sys.stderr)
        sys.exit(2)
