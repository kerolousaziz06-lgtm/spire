"""
ingest.py — fetch EDGAR facts for a list of tickers and load them into Postgres.

Run:
    SEC_CONTACT="you@example.com" DATABASE_URL="postgres://..." \
        ./.venv/bin/python ingest.py --universe ingest/universe.csv
    # or, for development, a few tickers resolved through SEC's map:
        ./.venv/bin/python ingest.py AAPL JPM MSFT

Companies are identified by CIK (universe.py). A company-level failure --
a ticker missing from SEC's map, a ticker that now points elsewhere, a
fetch that fails, a shell-like history -- quarantines that company: it is
left out of the dataset and recorded in universe_status with the reason.
Systemic failures exit 1 and stop the refresh: the map cannot be fetched
or is broadly missing the universe, the registry is malformed, the
database fails, or more than 2% of the expected universe is held back.

Order matters and is enforced: facts land first, then derive_quarters.sql
runs, then market.py. Deriving before the facts exist produces nothing;
deriving twice is harmless because the pass is idempotent.

RATE LIMIT. SEC allows 10 req/sec and asks for a real contact in the
User-Agent. Every request goes through _get(), which sleeps 0.11s and
sets the header -- there is no other way out of this module, so the limit
cannot be bypassed by adding a call site later.
"""
from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path
from dataclasses import dataclass

import psycopg2
import psycopg2.extras
import requests

from resolver import CONCEPT_SPECS, _d, _newest, report, STALE_VS_FILING_DAYS
import universe as U

SEC_RATE_LIMIT_SECONDS = 0.11

# A ticker can resolve most concepts and still be useless. SEC's own
# ticker->CIK map points XOM at CIK 0002115436 "ExxonMobil Holdings Corp",
# a reorganisation shell with 100 tags and 274 facts, while the operating
# history sits at CIK 0000034088 with 447 tags and 20,629 facts. The shell
# resolved 14/17 concepts and reported as a clean ingest.
#
# That is the failure this codebase most distrusts: not an error, a
# confident-looking success carrying nothing. TTM needs four consecutive
# quarters and MonteVue wants years of them, so a company whose history is
# this thin is reported as INCOMPLETE rather than quietly accepted.
MIN_HISTORY_YEARS = 3
MIN_FACTS = 250
TICKER_MAP_URL = "https://www.sec.gov/files/company_tickers.json"

_contact = os.environ.get("SEC_CONTACT")
if not _contact:
    sys.exit('SEC_CONTACT is not set. SEC requires a real contact address.\n'
             '  SEC_CONTACT="you@example.com" ./.venv/bin/python ingest.py AAPL')

_HEADERS = {"User-Agent": f"Spire {_contact}", "Accept-Encoding": "gzip, deflate"}
_last_call = 0.0


def _get(url: str) -> requests.Response | None:
    """The only outbound path. Sleeps to honour the rate limit, always."""
    global _last_call
    wait = SEC_RATE_LIMIT_SECONDS - (time.monotonic() - _last_call)
    if wait > 0:
        time.sleep(wait)
    try:
        r = requests.get(url, headers=_HEADERS, timeout=30)
    except requests.RequestException as e:
        print(f"    ! request failed: {type(e).__name__}: {e}", file=sys.stderr)
        return None
    finally:
        _last_call = time.monotonic()
    if r.status_code != 200:
        print(f"    ! HTTP {r.status_code} for {url}", file=sys.stderr)
        return None
    return r


@dataclass
class Company:
    cik: str
    ticker: str
    name: str
    sic: str | None
    other_tickers: tuple[str, ...] = ()


def ticker_map() -> dict[str, Company] | None:
    """SEC's ticker -> CIK map, or None if it could not be fetched (systemic)."""
    r = _get(TICKER_MAP_URL)
    if r is None:
        return None
    out = {}
    for row in r.json().values():
        out[row["ticker"].upper()] = Company(
            f"{row['cik_str']:010d}", row["ticker"].upper(), row["title"], None)
    return out


def submissions(cik: str) -> dict | None:
    r = _get(f"https://data.sec.gov/submissions/CIK{cik}.json")
    try:
        return r.json() if r is not None else None
    except ValueError:
        return None


def fetch_company(c: Company) -> tuple[Company, dict, dict | None] | None:
    """Submissions gives SIC, the canonical name and the filing list the
    history guard checks (C8); companyfacts gives facts."""
    sub = _get(f"https://data.sec.gov/submissions/CIK{c.cik}.json")
    j = None
    if sub is not None:
        j = sub.json()
        c = Company(c.cik, c.ticker, j.get("name") or c.name, (j.get("sic") or None), c.other_tickers)

    facts = _get(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{c.cik}.json")
    if facts is None:
        return None
    try:
        return c, facts.json()["facts"], j
    except (ValueError, KeyError):
        print(f"    ! {c.ticker}: companyfacts had no 'facts' key", file=sys.stderr)
        return None


def load(conn, c: Company, facts: dict) -> tuple[int, list[str], list[str], list[str]]:
    rows, unresolved, stale, resolutions = [], [], [], []
    oldest = newest = None
    for concept, res, lag in report(facts):
        resolutions.append((c.cik, concept, res.tag if res.ok else None, res.method, res.note))
        if not res.ok:
            unresolved.append(concept)
            continue
        if lag is not None and lag > STALE_VS_FILING_DAYS:
            stale.append(f"{concept}({lag}d)")
        for e in res.entries:
            end = _d(e["end"])
            oldest = end if oldest is None or end < oldest else oldest
            newest = end if newest is None or end > newest else newest
            rows.append((c.cik, concept, res.tag, e.get("start"), e["end"],
                         e["val"], e.get("form") or "NA", e.get("accn") or "NA",
                         e.get("filed") or e["end"], e.get("fy"),
                         e.get("fp"), e.get("frame")))

    with conn.cursor() as cur:
        cur.execute(
            "INSERT INTO company (cik, ticker, name, sic, other_tickers) VALUES (%s,%s,%s,%s,%s) "
            "ON CONFLICT (cik) DO UPDATE SET ticker=EXCLUDED.ticker, "
            "name=EXCLUDED.name, sic=EXCLUDED.sic, other_tickers=EXCLUDED.other_tickers, "
            "updated_at=NOW()",
            (c.cik, c.ticker, c.name, c.sic, list(c.other_tickers)))
        # Replace, never merge. If the resolver now maps a concept to a
        # different tag than last run, the old tag's rows must not stay
        # beside the new ones: fact_current would then combine two XBRL
        # concepts in one series (Phase 3B). Derived quarters go too and
        # are rebuilt from the new rows by derive_quarters.sql. One
        # transaction per company, so a failure leaves the old rows intact.
        cur.execute("DELETE FROM financial_fact WHERE cik = %s", (c.cik,))
        cur.execute("DELETE FROM concept_resolution WHERE cik = %s", (c.cik,))
        psycopg2.extras.execute_values(
            cur,
            "INSERT INTO concept_resolution (cik,concept,raw_tag,method,note) VALUES %s",
            resolutions)
        psycopg2.extras.execute_values(
            cur,
            "INSERT INTO financial_fact (cik,concept,raw_tag,period_start,"
            "period_end,value,form,accn,filed_date,filing_fy,filing_fp,frame) "
            "VALUES %s ON CONFLICT ON CONSTRAINT financial_fact_natural_key "
            "DO NOTHING", rows, page_size=1000)

    coverage = []
    span_years = ((newest - oldest).days / 365.25) if oldest and newest else 0
    if len(rows) < MIN_FACTS:
        coverage.append(f"only {len(rows)} facts (expected >{MIN_FACTS})")
    if span_years < MIN_HISTORY_YEARS:
        coverage.append(f"only {span_years:.1f}y of history "
                        f"(expected >{MIN_HISTORY_YEARS}y)")
    return len(rows), unresolved, stale, coverage


def write_status(conn, outcomes: list[U.Outcome], checked_at: str) -> None:
    """One row per registry entry: what this run did with it, and why."""
    with conn.cursor() as cur:
        cur.execute("DELETE FROM universe_status")
        psycopg2.extras.execute_values(
            cur,
            "INSERT INTO universe_status (cik, ticker, registry_status, outcome, reason, detail, "
            "since, evidence, former_tickers, other_tickers, sources, checked_at) VALUES %s",
            [(o.entry.cik or o.cik, o.entry.ticker, o.entry.status, o.outcome, o.reason or None,
              o.detail or None, o.entry.since or None, o.entry.evidence or None,
              ";".join(o.entry.former_tickers) or None, ";".join(o.entry.other_tickers) or None,
              ";".join(o.entry.sources) or None, checked_at) for o in outcomes])
    conn.commit()


def main(entries: list[U.Entry]) -> int:
    """Exit code: 0 the universe reconciled (quarantine within the ceiling),
    1 a systemic failure."""
    dsn = os.environ.get("DATABASE_URL")
    if not dsn:
        sys.exit("DATABASE_URL is not set.")
    checked_at = time.strftime("%Y-%m-%d")

    tmap = ticker_map()
    p = U.plan(entries, {t: c.cik for t, c in tmap.items()} if tmap else None)
    outcomes: list[U.Outcome] = list(p.settled)
    for o in p.settled:
        if o.outcome == "quarantined":
            print(f"  quarantined {o.entry.ticker}: {o.reason} -- {o.detail}", file=sys.stderr)
    if p.systemic:
        for m in p.systemic:
            print(f"SYSTEMIC: {m}", file=sys.stderr)
        print("nothing fetched; the refresh stops here", file=sys.stderr)
        return 1

    conn = psycopg2.connect(dsn)
    try:
        for o in p.fetch:
            e = o.entry
            print(f"\n{e.ticker}  CIK {o.cik}")
            got = fetch_company(Company(o.cik, e.ticker, tmap[e.ticker].name, None, e.other_tickers))
            if got is None:
                o.outcome, o.reason = "quarantined", "retrieval_failed"
                o.detail = f"SEC returned no usable companyfacts for CIK {o.cik} this run"
                print(f"    QUARANTINED -- {o.detail}")
                outcomes.append(o)
                continue
            c, facts, sub = got
            n, unresolved, stale, coverage = load(conn, c, facts)
            # The history guard (shell-CIK guard, C8): a confident-looking
            # ingest carrying almost nothing is rolled back, not published,
            # unless a documented corporate event explains a short history
            # and the company's own filings confirm it (universe.py).
            core_ok = "total_assets" not in unresolved and not {"revenue", "net_income"} <= set(unresolved)
            v = U.history_verdict(e, sub, U.fact_accessions(facts), coverage, core_ok, checked_at)
            if v.reason:
                conn.rollback()
                o.outcome, o.reason, o.detail = "quarantined", v.reason, v.detail
                print(f"    QUARANTINED -- {o.detail}")
                outcomes.append(o)
                continue
            if v.detail:
                o.detail = v.detail
                print(f"    {v.detail}")
            conn.commit()
            outcomes.append(o)
            print(f"    {c.name}  SIC {c.sic or '-'}")
            print(f"    {n:,} facts, "
                  f"{len(CONCEPT_SPECS) - len(unresolved)}/{len(CONCEPT_SPECS)} concepts")
            if unresolved:
                print(f"    unresolved: {', '.join(unresolved)}")
            if stale:
                print(f"    stale (left blank downstream): {', '.join(stale)}")

        # Leads for a person to review, never a reclassification: a missing
        # mapping is not taken to mean a delisting.
        year_ago = time.strftime("%Y-%m-%d", time.gmtime(time.time() - 365 * 86400))
        for o in outcomes:
            if o.outcome == "quarantined" and o.reason != "retrieval_failed" and o.cik:
                leads = U.lifecycle_signals(submissions(o.cik), since=year_ago)
                if leads:
                    o.detail += "; lifecycle filings to review: " + ", ".join(leads)

        write_status(conn, outcomes, checked_at)

        held = [o for o in outcomes if o.outcome in ("quarantined", "investigate")]
        expected = U.expected_count(entries)
        print(f"\nuniverse: {len(entries)} registered, {expected} expected; "
              f"processed {sum(o.outcome == 'processed' for o in outcomes)}, "
              f"held back {len(held)} (allowed {U.allowed_quarantine(expected)}), "
              f"inactive {sum(o.outcome == 'inactive' for o in outcomes)}")
        for o in held:
            print(f"  held back {o.entry.ticker} ({o.outcome}: {o.reason}): {o.detail}")
        breach = U.ceiling_breach(outcomes, entries)
        if breach:
            print(f"SYSTEMIC: {breach}", file=sys.stderr)
            return 1

        print("\nderiving quarters ...")
        # Relative to THIS FILE, not the working directory: CI runs
        # `python ingest/ingest.py` from the repo root, where a bare
        # "derive_quarters.sql" does not exist.
        sql_path = Path(__file__).resolve().parent / "derive_quarters.sql"
        with conn.cursor() as cur, open(sql_path) as f:
            cur.execute(f.read())
            conn.commit()
            cur.execute("SELECT count(*) FROM financial_fact WHERE is_derived")
            print(f"    {cur.fetchone()[0]:,} derived quarters in table")
    finally:
        conn.close()
    return 0


if __name__ == "__main__":
    # Unknown flags are an ERROR, never silently dropped. The first
    # version filtered anything starting with "--" and an earlier
    # docstring advertised a --sic flag that was never implemented: the
    # flag vanished and its VALUE was then treated as a ticker, so
    # `ingest.py --sic 6021` looked like it worked and quietly ingested
    # nothing while reporting 6021 as an unknown ticker.
    args = sys.argv[1:]
    if args[:1] == ["--universe"] and len(args) == 2:
        try:
            entries = U.read_registry(args[1])
        except (OSError, U.RegistryError) as e:
            sys.exit(f"SYSTEMIC: the universe registry cannot be used: {e}")
    elif args and not any(a.startswith("-") for a in args):
        entries = U.adhoc(args)
    else:
        sys.exit("usage: ingest.py --universe ingest/universe.csv | ingest.py TICKER [TICKER ...]")
    sys.exit(main(entries))
