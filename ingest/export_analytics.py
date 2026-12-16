"""
export_analytics.py — freeze the analytical views into static JSON.

    DATABASE_URL=... ./.venv/bin/python ingest/export_analytics.py

Same reasoning as the per-company export: the figures change weekly, so
paying for a database connection on every page load buys nothing and adds
something that can be down.

Unlike the company export, this one queries the VIEWS directly rather
than going through an API route. The view is the shared definition -- the
shape lives in analytics.sql and nowhere else -- so there is no second
implementation to drift from it.
"""
from __future__ import annotations

import json
import os
import shutil
import sys
from decimal import Decimal
from datetime import date, datetime, timezone

import psycopg2
import psycopg2.extras

import universe as U


def utc_today() -> str:
    """The export date in UTC, the same calendar the database uses for
    market_latest.age_days (schema.sql). date.today() is local: an export
    run in the evening west of Greenwich stamped `generated` a day behind
    the ages, and every price age failed the gate by one (Phase 3I)."""
    return datetime.now(timezone.utc).date().isoformat()

# DATA_OUT redirects the export, so a candidate dataset can be produced and
# validated without touching the committed files (Phase 3B).
OUT = os.environ.get("DATA_OUT", "public/data")
# The previously published dataset, read (never written) to archive the last
# file of a company the registry now marks inactive. Defaults to OUT, which
# still holds last week's company files when this runs: export_static.mjs
# replaces them afterwards.
PREVIOUS = os.environ.get("PREVIOUS_DATA", OUT)


def archive_bodies(universe: list[dict]) -> dict[str, dict]:
    """archive/<CIK>.json for each inactive company: its last published file,
    unchanged and with its own dates, plus the lifecycle record. Carried
    forward from an earlier archive when there is one; never invented."""
    today = utc_today()
    out = {}
    for u in universe:
        if u["outcome"] != "inactive" or not u["cik"]:
            continue
        life = {k: u[k] for k in ("since", "reason", "evidence")}
        prev = f"{PREVIOUS}/archive/{u['cik']}.json"
        if os.path.exists(prev):
            body = json.load(open(prev))
            body.update({"ticker": u["ticker"], "status": "inactive", **life})
            out[u["cik"]] = body
            continue
        for t in [u["ticker"], *(u["former_tickers"] or "").split(";")]:
            src = f"{PREVIOUS}/companies/{t}.json" if t else ""
            if src and os.path.exists(src):
                out[u["cik"]] = {"cik": u["cik"], "ticker": u["ticker"], "status": "inactive", **life,
                                 "archived_on": today, "archived_from": f"companies/{t}.json",
                                 "last_published": json.load(open(src))}
                break
    return out


def jsonable(v):
    # NUMERIC arrives as Decimal, which json cannot encode. float() is
    # right here: these are ratios and percentages for display, not money
    # being summed, so binary rounding cannot accumulate into a wrong
    # total the way it would in the ledger engine.
    if isinstance(v, Decimal):
        f = float(v)
        return f if f == f and abs(f) != float("inf") else None
    if isinstance(v, date):
        return v.isoformat()
    if isinstance(v, float) and (v != v or abs(v) == float("inf")):
        return None          # NaN/Infinity are not JSON and never useful
    return v


def fetch(cur, sql: str) -> list[dict]:
    cur.execute(sql)
    return [{k: jsonable(v) for k, v in dict(r).items()} for r in cur.fetchall()]


def main() -> int:
    dsn = os.environ.get("DATABASE_URL")
    if not dsn:
        sys.exit("DATABASE_URL is not set.")

    conn = psycopg2.connect(dsn)
    try:
        with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            screener = fetch(cur, """
                SELECT ticker, name, sector, industry,
                       revenue, net_income, market_cap,
                       gross_margin, operating_margin, net_margin, roe, roa,
                       debt_to_equity, free_cash_flow,
                       yoy_growth, cagr_3y,
                       pe, ps, ev_ebitda, ev_revenue,
                       annual_volatility, beta_vs_universe,
                       net_margin_pct_in_sector, growth_pct_in_sector,
                       cheapness_pct_in_sector, roe_pct_in_sector,
                       sector_size,
                       -- provenance: what each ratio was computed from,
                       -- over which period, and why an input is missing.
                       -- Lets scripts/validate-data.ts recompute every
                       -- ratio from the file alone.
                       reference_date, flows_from, flows_as_of,
                       net_income_as_of, cash_flow_as_of, ebitda_as_of,
                       balance_as_of, assets_as_of, debt_as_of, cash_as_of,
                       debt_equity_as_of, ev_balance_as_of,
                       price_as_of, growth_as_of,
                       gross_profit, gross_profit_basis, operating_income,
                       d_and_a, ebitda, ocf, capex, total_assets, equity,
                       cash, total_debt, enterprise_value,
                       negative_equity, input_status, source_notes,
                       sic
                FROM screener
                -- A row with no revenue and no market cap can be filtered
                -- and sorted but says nothing; it pads the table and makes
                -- the screen look broken rather than empty.
                WHERE revenue IS NOT NULL OR market_cap IS NOT NULL
                ORDER BY market_cap DESC NULLS LAST""")

            sectors = fetch(cur, """
                SELECT sector, companies, with_ev_ebitda,
                       with_pe, with_ps, with_ev_revenue,
                       with_net_margin, with_roe, with_yoy_growth,
                       ev_ebitda_q1, ev_ebitda_median, ev_ebitda_q3,
                       pe_median, ps_median, ev_revenue_median,
                       small_sample
                FROM sector_comps ORDER BY companies DESC""")

            risk = fetch(cur, """
                SELECT ticker, trading_days, since, through,
                       annual_volatility, annual_return, beta_vs_universe
                FROM company_risk ORDER BY ticker""")

            growth = fetch(cur, """
                SELECT ticker, period_end, revenue, yoy_growth, cagr_3y,
                       prev_period_end, revenue_3y_ago_end
                FROM revenue_growth
                WHERE recency <= 5
                ORDER BY ticker, period_end DESC""")

            universe = fetch(cur, """
                SELECT cik, ticker, registry_status, outcome, reason, detail,
                       since, evidence, former_tickers, other_tickers, sources, checked_at
                FROM universe_status ORDER BY ticker, cik""")
    finally:
        conn.close()

    if not universe:
        sys.exit("universe_status is empty: the ingest did not record the universe")
    archives = archive_bodies(universe)
    for u in universe:
        u["archive"] = f"archive/{u['cik']}.json" if u["cik"] in archives else None
    expected = sum(u["registry_status"] != "inactive" for u in universe)
    counts = {k: sum(u["outcome"] == k for u in universe)
              for k in ("processed", "quarantined", "inactive", "investigate")}

    payload = {
        "screener.json": {"generated": utc_today(),
                          "count": len(screener), "rows": screener},
        # Statistics need MIN_PEERS eligible companies; below
        # SMALL_SAMPLE_BELOW they are listed in each row's small_sample.
        "sectors.json":  {"generated": utc_today(),
                          "count": len(sectors), "min_peers": 3,
                          "small_sample_below": 10, "sectors": sectors},
        "risk.json":     {"generated": utc_today(),
                          "count": len(risk), "rows": risk},
        "growth.json":   {"generated": utc_today(),
                          "count": len({r["ticker"] for r in growth}),
                          "rows": growth},
        # Every registry company and what this run did with it. Quarantined
        # and under-investigation companies are held back (at most
        # QUARANTINE_CEILING of the expected universe); inactive ones are
        # verified lifecycle changes with their evidence.
        "universe.json": {"generated": utc_today(),
                          "count": len(universe), "expected": expected,
                          "ceiling": U.QUARANTINE_CEILING,
                          "allowed_held_back": U.allowed_quarantine(expected),
                          "counts": counts, "companies": universe},
    }

    os.makedirs(OUT, exist_ok=True)
    for name, body in payload.items():
        text = json.dumps(body, separators=(",", ":"))
        open(f"{OUT}/{name}", "w").write(text)
        n = body.get("count")
        print(f"  {name:<16} {len(text)/1024:>7.1f} KB  ({n} rows)")

    shutil.rmtree(f"{OUT}/archive", ignore_errors=True)
    if archives:
        os.makedirs(f"{OUT}/archive")
        for cik, body in archives.items():
            open(f"{OUT}/archive/{cik}.json", "w").write(json.dumps(body, separators=(",", ":")))
        print(f"  archive/         {len(archives)} inactive compan{'y' if len(archives) == 1 else 'ies'}")
    held = [u for u in universe if u["outcome"] in ("quarantined", "investigate")]
    for u in held:
        print(f"  held back {u['ticker']}: {u['outcome']} ({u['reason']})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
