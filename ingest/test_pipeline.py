"""Regression fixtures for the data pipeline (Phase 3B).

    python ingest/test_pipeline.py                     # resolver + SQL
    TEST_DATABASE_URL=postgres://... python ingest/test_pipeline.py

Two parts, deterministic, no network:

  1. Resolver (ingest/resolver.py) on synthetic SEC companyfacts.
  2. The SQL views (schema.sql, analytics.sql) on synthetic facts, in a
     scratch schema created and dropped by this script. It never touches
     the `public` schema, so it is safe on any database, but it needs one:
     TEST_DATABASE_URL must be set. There is no skip -- a run without the
     database fails, because a test that silently did not run is how the
     old verification passed while broken.

Exit 0 all pass, 1 any failure, 2 could not run.
"""
from __future__ import annotations

import os
import sys
from datetime import date, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import resolver as R  # noqa: E402

# The test's own list, not the implementation's: a test that imported the
# constant it is testing would agree with any mistake in it.
STATEMENT_FORMS = {"10-K", "10-K/A", "10-Q", "10-Q/A", "10-KT", "10-KT/A", "10-QT", "10-QT/A"}

results: list[tuple[str, str, bool]] = []
section = ""


def check(name: str, ok: bool, detail: str = "") -> None:
    results.append((section, name, ok is True))
    print(f"  {'PASS' if ok is True else 'FAIL'}  {name}" + (f"   [{detail}]" if ok is not True and detail else ""))


# ---------------------------------------------------------------------------
# 1. Resolver
# ---------------------------------------------------------------------------
def fact(start, end, val, form="10-Q", filed=None, accn=None):
    return {"start": start, "end": end, "val": val, "form": form,
            "filed": filed or end, "accn": accn or f"{form}-{end}"}


def facts(**tags):
    """facts(NetIncomeLoss=[...], ...) -> companyfacts 'facts' dict, USD."""
    out: dict = {"us-gaap": {}}
    for tag, entries in tags.items():
        unit = "EUR" if tag.endswith("_EUR") else "USD"
        out["us-gaap"].setdefault(tag.removesuffix("_EUR"), {"units": {}})["units"][unit] = entries
    return out


def quarters(year_from: int, year_to: int, scale=1.0, form="10-Q", off=0.0, with_annual=True):
    """Calendar quarters Q1-Q3 as 10-Q facts, plus the year as a 10-K."""
    out = []
    for y in range(year_from, year_to + 1):
        q = [(f"{y}-01-01", f"{y}-03-31"), (f"{y}-04-01", f"{y}-06-30"), (f"{y}-07-01", f"{y}-09-30")]
        for i, (s, e) in enumerate(q):
            out.append(fact(s, e, scale * (100 + i) + off, form))
        if with_annual:
            out.append(fact(f"{y}-01-01", f"{y}-12-31", scale * 420 + off, "10-K"))
    return out


def annual(year_from: int, year_to: int, scale=1.0, form="10-K"):
    return [fact(f"{y}-01-01", f"{y}-12-31", scale * 420, form) for y in range(year_from, year_to + 1)]


def test_resolver() -> None:
    global section
    section = "resolver"
    print("1. resolver")

    # Stale preferred concept kept fresh only by a proxy statement
    # (Mastercard/Caterpillar NetIncomeLoss, DEF 14A pay-versus-performance).
    f = facts(NetIncomeLoss=quarters(2010, 2013) + [fact("2025-01-01", "2025-12-31", 999, "DEF 14A")],
              NetIncomeLossAvailableToCommonStockholdersBasic=quarters(2010, 2026))
    r = R.resolve(f, "net_income")
    check("proxy-statement facts do not keep a stale tag current", r.tag.endswith("AvailableToCommonStockholdersBasic"), r.tag)
    check("non-statement forms are never loaded", all(e["form"] in STATEMENT_FORMS for e in r.entries))

    # Annual-current tag whose quarters moved to another tag, values identical
    # on the overlap (AbbVie revenue): a compatible replacement.
    f = facts(RevenueFromContractWithCustomerExcludingAssessedTax=quarters(2016, 2018) + annual(2019, 2025),
              Revenues=quarters(2016, 2026))
    r = R.resolve(f, "revenue")
    check("compatible newer replacement is taken", r.tag == "us-gaap:Revenues", r.tag)
    check("the replacement records why", "agrees within" in r.note, r.note)

    # Same shape, but the alternative is a different quantity (5% apart on
    # every shared period): never combined, never substituted.
    f = facts(RevenueFromContractWithCustomerExcludingAssessedTax=quarters(2016, 2018) + annual(2019, 2025),
              Revenues=quarters(2016, 2026, scale=1.05))
    r = R.resolve(f, "revenue")
    check("incompatible replacement is refused", r.tag.endswith("ExcludingAssessedTax"), r.tag)
    check("the refusal is recorded", "no compatible replacement" in r.note, r.note)

    # One shared period is not evidence of the same quantity.
    f = facts(RevenueFromContractWithCustomerExcludingAssessedTax=[fact("2018-01-01", "2018-03-31", 100)] + annual(2019, 2025),
              Revenues=[fact("2018-01-01", "2018-03-31", 100)] + quarters(2020, 2026, with_annual=False))
    r = R.resolve(f, "revenue")
    check("one overlapping period is not enough to replace", r.tag.endswith("ExcludingAssessedTax"), r.tag)

    # A replacement whose quarters are themselves stale must not displace a
    # tag that is current on an annual basis (Edwards interest expense).
    f = facts(InterestExpense=annual(2019, 2025),
              InterestExpenseDebt=quarters(2016, 2018) + annual(2019, 2023))
    r = R.resolve(f, "interest_expense")
    check("a replacement that is itself stale is refused", r.tag == "us-gaap:InterestExpense", r.tag)

    # Component sum as a compatible replacement (Thermo Fisher D&A).
    dep = quarters(2016, 2026, scale=0.6)
    amo = quarters(2016, 2026, scale=0.4)
    for e in dep + amo:
        e["accn"] = f"x-{e['end']}-{e['start']}"
    f = facts(DepreciationDepletionAndAmortization=quarters(2016, 2018) + annual(2019, 2025),
              Depreciation=dep, AmortizationOfIntangibleAssets=amo)
    r = R.resolve(f, "depreciation_amortization")
    check("compatible component sum replaces a stale combined tag", r.tag.startswith("SUM("), r.tag)

    # Components are summed per period and filing: a quarter is never added
    # to a year-to-date figure that shares its end date.
    dep = [fact("2026-07-01", "2026-09-30", 30, accn="A"), fact("2026-01-01", "2026-09-30", 90, accn="A")]
    amo = [fact("2026-07-01", "2026-09-30", 10, accn="A"), fact("2026-01-01", "2026-09-30", 30, accn="A")]
    s = R._sum_components({"d": dep, "a": amo})
    by = {(e["start"], e["end"]): e["val"] for e in s}
    check("quarter and year-to-date components are not mixed",
          by.get(("2026-07-01", "2026-09-30")) == 40 and by.get(("2026-01-01", "2026-09-30")) == 120, str(by))
    s = R._sum_components({"d": [fact(None, "2026-09-30", 5, accn="A")], "a": [fact(None, "2026-09-30", 7, accn="B")]})
    check("components from different filings are not summed", s == [], str(s))

    # Units: an entry in another currency is ignored, never converted or mixed.
    f = facts(Revenues=quarters(2020, 2026), Revenues_EUR=[fact("2026-07-01", "2026-09-30", 1e12)])
    r = R.resolve(f, "revenue")
    check("facts in other units are ignored", all(e["val"] < 1e6 for e in r.entries))

    # Rule 6: ProfitLoss as net income only when it reconciles to the filer's
    # own EPS (basic EPS x weighted basic shares) on every recent period.
    def eps_case(pl_extra=0.0, nci=None, eps_from_pl=False, shares=5e8, ni_current=False, with_eps=True):
        parent = quarters(2022, 2026, scale=1e7)            # ~1.0e9 a quarter
        pl = [{**e, "val": e["val"] + pl_extra * (4 if e["form"] == "10-K" else 1)} for e in parent]
        basis = pl if eps_from_pl else parent
        out = {"us-gaap": {
            "NetIncomeLoss": {"units": {"USD": quarters(2010, 2013, scale=1e7) +
                                        (parent if ni_current else [])}},
            "ProfitLoss": {"units": {"USD": pl}},
        }}
        if with_eps:
            out["us-gaap"]["EarningsPerShareBasic"] = {"units": {"USD/shares": [
                {**e, "val": round(e["val"] / 5e8, 2)} for e in basis]}}
            out["us-gaap"]["WeightedAverageNumberOfSharesOutstandingBasic"] = {"units": {"shares": [
                {**e, "val": shares} for e in basis]}}
        if nci is not None:
            out["us-gaap"]["NetIncomeLossAttributableToNoncontrollingInterest"] = {"units": {"USD": [
                {**e, "val": nci * (4 if e["form"] == "10-K" else 1)} for e in parent]}}
        return out

    r = R.resolve(eps_case(), "net_income")
    check("stale net income: ProfitLoss reconciling to EPS on every period is used",
          r.tag == "us-gaap:ProfitLoss" and r.method == "eps_verified", f"{r.tag} {r.method} {r.note}")
    check("the EPS evidence is recorded", "equals basic EPS x weighted basic shares" in r.note, r.note)
    r = R.resolve(eps_case(pl_extra=3e7, nci=3e7), "net_income")
    check("material NCI reported: ProfitLoss minus NCI is used, not ProfitLoss",
          r.method == "derived_parent" and r.tag.startswith("DERIVED(") and
          abs(r.entries[0]["val"] - quarters(2022, 2022, scale=1e7)[0]["val"]) < 1, f"{r.tag} {r.method}")
    r = R.resolve(eps_case(pl_extra=3e7), "net_income")
    check("consolidated income that does not reconcile to EPS stays unavailable",
          r.tag == "us-gaap:NetIncomeLoss" and r.method == "priority" and "fallback refused" in r.note, f"{r.tag} {r.note}")
    r = R.resolve(eps_case(ni_current=True, eps_from_pl=True), "net_income")
    check("a current parent-attributable tag is never displaced by ProfitLoss",
          r.tag == "us-gaap:NetIncomeLoss" and r.method == "priority", f"{r.tag} {r.method}")
    r = R.resolve(eps_case(with_eps=False), "net_income")
    check("no EPS to verify against: ProfitLoss is not used", r.tag == "us-gaap:NetIncomeLoss", f"{r.tag}")
    r = R.resolve(eps_case(shares=500.0), "net_income")
    check("shares tagged at the wrong scale fail the check: not used", r.tag == "us-gaap:NetIncomeLoss", f"{r.tag}")
    check("EPS rounding tolerance: one cent on 905M shares passes, 22M off fails",
          R.eps_reconciles(14_969e6, 16.54, 905e6) and not R.eps_reconciles(14_947e6, 16.54, 905e6))

    # Nothing usable: unresolved, never zero.
    r = R.resolve(facts(), "net_income")
    check("no data resolves to nothing, not zero", r.tag is None and r.entries == [])


# ---------------------------------------------------------------------------
# 2. SQL views
# ---------------------------------------------------------------------------
def quarter_end(d: date) -> date:
    """Last calendar quarter end at least 45 days before d."""
    d = d - timedelta(days=45)
    for m in (12, 9, 6, 3):
        if d.month >= m:
            return date(d.year, m, 31 if m in (3, 12) else 30)
    return date(d.year - 1, 12, 31)


def prev_quarter(end: date) -> tuple[date, date]:
    """(start, end) of the calendar quarter before the one ending `end`."""
    first = date(end.year, end.month - 2, 1)
    pe = first - timedelta(days=1)
    return date(pe.year, pe.month - 2, 1), pe


def last_quarters(anchor: date, n: int) -> list[tuple[date, date]]:
    out, end = [], anchor
    start = date(end.year, end.month - 2, 1)
    for _ in range(n):
        out.append((start, end))
        start, end = prev_quarter(end)
    return out[::-1]


def test_sql(dsn: str) -> None:
    global section
    import psycopg2
    section = "sql"
    print("\n2. SQL views on fixture facts")
    A = quarter_end(date.today())          # the companies' latest quarter
    Q = last_quarters(A, 12)               # twelve calendar quarters to A
    conn = psycopg2.connect(dsn)
    conn.autocommit = True
    cur = conn.cursor()
    cur.execute("DROP SCHEMA IF EXISTS pipeline_test CASCADE; CREATE SCHEMA pipeline_test;")
    cur.execute("SET search_path TO pipeline_test")
    try:
        cur.execute((HERE / "schema.sql").read_text())
        cur.execute("SET search_path TO pipeline_test")

        cos: dict[str, str] = {}
        seq = iter(range(1, 10**9))       # unique accession numbers

        def co(ticker, sector="Tech"):
            cik = f"{len(cos) + 1:010d}"
            cos[ticker] = cik
            cur.execute("INSERT INTO company (cik, ticker, name, sector) VALUES (%s,%s,%s,%s)",
                        (cik, ticker, ticker, sector))
            return cik

        def put(ticker, concept, start, end, value, form="10-Q", filed=None, derived=False, accn=None, tag="t"):
            cur.execute(
                "INSERT INTO financial_fact (cik, concept, raw_tag, period_start, period_end, value, form,"
                " accn, filed_date, is_derived) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                (cos[ticker], concept, tag, start, end, value, form,
                 accn or f"a{next(seq)}", filed or end, derived))

        def flows(ticker, concept, qs, base=100.0):
            for i, (s, e) in enumerate(qs):
                put(ticker, concept, s, e, base + i)

        def balance(ticker, equity=500.0, assets=2000.0, debt=300.0, cash=50.0, end=A):
            put(ticker, "shareholders_equity", None, end, equity)
            put(ticker, "total_assets", None, end, assets)
            if debt is not None:
                put(ticker, "total_debt", None, end, debt)
            put(ticker, "cash", None, end, cash)

        def chain(ticker, concept, qlen, gap):
            """Four quarter-length periods ending at A, each starting `gap`
            days after the previous one ends (1 = contiguous)."""
            end = A
            for i in range(4):
                start = end - timedelta(days=qlen)
                put(ticker, concept, start, end, 1000.0 + i)
                end = start - timedelta(days=gap)

        def standard(ticker, sector="Tech", **bal):
            co(ticker, sector)
            for c in ("revenue", "net_income", "operating_income", "operating_cash_flow", "capex",
                      "depreciation_amortization"):
                flows(ticker, c, Q[-4:], 1000.0 if c == "revenue" else 100.0)
            balance(ticker, **bal)

        # --- four valid consecutive quarters
        standard("GOOD")
        # --- a missing quarter
        standard("MISS")
        cur.execute("DELETE FROM financial_fact WHERE cik=%s AND concept='revenue' AND period_end=%s",
                    (cos["MISS"], Q[-2][1]))
        flows("MISS", "revenue", Q[-8:-4], 1000.0)          # older history behind the hole
        # --- non-consecutive: 85-day quarters 11 days apart. Every period is
        # quarter-length and the window still spans 373 days, so only the
        # contiguity rule can refuse it.
        standard("GAP")
        cur.execute("DELETE FROM financial_fact WHERE cik=%s AND concept='revenue'", (cos["GAP"],))
        chain("GAP", "revenue", 85, 11)
        # --- overlapping: 100-day quarters each starting 9 days before the
        # previous one ends (span 373 days): only the overlap rule refuses it.
        standard("OVER")
        cur.execute("DELETE FROM financial_fact WHERE cik=%s AND concept='revenue'", (cos["OVER"],))
        chain("OVER", "revenue", 100, -8)
        # --- control: the same construction, contiguous, IS a TTM
        standard("CHAIN")
        cur.execute("DELETE FROM financial_fact WHERE cik=%s AND concept='revenue'", (cos["CHAIN"],))
        chain("CHAIN", "revenue", 91, 1)
        # --- duplicate: a derived quarter with the same end, start 3 days off
        standard("DUP")
        s, e = Q[-1]
        put("DUP", "revenue", s + timedelta(days=3), e, 777.0, derived=True)
        # --- stale preferred concept: revenue quarters end two years ago
        co("STALE")
        flows("STALE", "revenue", Q[:4], 1000.0)
        flows("STALE", "net_income", Q[-4:])
        balance("STALE")
        # --- restatement: 10-Q/A replaces the 10-Q for the latest quarter
        standard("RESTATE")
        s, e = Q[-1]
        put("RESTATE", "revenue", s, e, 5000.0, form="10-Q/A", filed=e + timedelta(days=60))
        # --- negative and zero equity
        standard("NEG", equity=-250.0)
        standard("ZERO", equity=0.0)
        # --- inconsistent dates: debt reported only at fiscal year end
        standard("FYDEBT", debt=None)
        fy_end = Q[-4][1]
        put("FYDEBT", "total_debt", None, fy_end, 900.0)
        put("FYDEBT", "shareholders_equity", None, fy_end, 450.0)
        put("FYDEBT", "cash", None, fy_end, 40.0)
        # --- missing values: no net income at all
        co("NONI")
        flows("NONI", "revenue", Q[-4:], 1000.0)
        balance("NONI")
        # --- CAGR with a missing fiscal year, and one without
        for t in ("CAGROK", "CAGRGAP"):
            standard(t)
            years = [A.year - k for k in range(1, 6)]
            for y in years:
                if t == "CAGRGAP" and y == A.year - 4:
                    continue          # the year three before the latest is missing
                put(t, "revenue", date(y, 1, 1), date(y, 12, 31), 1000.0 * 1.1 ** (y - years[-1]), form="10-K")
        # --- sector benchmark eligibility: a sector of two, and a NULL peer
        standard("TINY1", sector="Tiny")
        standard("TINY2", sector="Tiny")
        # --- a sector of exactly three: every statistic is a small sample
        for t in ("SM1", "SM2", "SM3"):
            standard(t, sector="Small")
        # --- debt: components reported but never together (NextEra) vs absent
        standard("INCDEBT", debt=None)
        standard("NODEBT", debt=None)
        cur.execute("INSERT INTO concept_resolution (cik, concept, raw_tag, method, note) VALUES "
                    "(%s, 'total_debt', NULL, 'incomplete', '2 component(s) reported, never all for the "
                    "same period in one filing')", (cos["INCDEBT"],))
        co("NULLNM", "Tech")
        flows("NULLNM", "operating_cash_flow", Q[-4:])
        balance("NULLNM")

        cur.execute((HERE / "analytics.sql").read_text())
        cur.execute("SET search_path TO pipeline_test")

        def one(sql, *args):
            cur.execute(sql, args)
            return cur.fetchone()

        def ttm(t, concept="revenue"):
            return one("SELECT ttm_value, as_of FROM ttm WHERE cik=%s AND concept=%s", cos[t], concept)

        def m(t, col):
            return one(f"SELECT {col} FROM company_metrics WHERE ticker=%s", t)[0]

        # Each assertion is evaluated on its own: against older views (or a
        # broken change) a query can fail outright, and that must count as
        # that assertion failing, not stop the suite.
        def chk(name, fn):
            try:
                ok, detail = fn()
            except Exception as e:  # noqa: BLE001
                ok, detail = False, f"{type(e).__name__}: {str(e).splitlines()[0]}"
            check(name, ok is True, str(detail))

        chk("four valid consecutive quarters form a TTM",
            lambda: (lambda g: (g is not None and float(g[0]) == 1000 + 1001 + 1002 + 1003, g))(ttm("GOOD")))
        chk("TTM records the window start",
            lambda: (lambda g: (g is not None and g[0] == Q[-4][0], g))(
                one("SELECT period_start FROM ttm WHERE cik=%s AND concept='revenue'", cos["GOOD"])))
        chk("a missing quarter yields no TTM", lambda: (ttm("MISS") is None, ttm("MISS")))
        chk("a gap between quarters yields no TTM", lambda: (ttm("GAP") is None, ttm("GAP")))
        chk("overlapping quarters yield no TTM", lambda: (ttm("OVER") is None, ttm("OVER")))
        chk("control: the same chain, contiguous, is a TTM", lambda: (ttm("CHAIN") is not None, ttm("CHAIN")))
        chk("a duplicate quarter end is counted once (filed beats derived)",
            lambda: (lambda d: (d is not None and float(d[0]) == 4006.0, d))(ttm("DUP")))
        chk("a stale TTM is withheld from the metrics", lambda: (m("STALE", "revenue") is None, m("STALE", "revenue")))
        chk("the stale input says why, with its date",
            lambda: (lambda st: (bool(st) and str(st.get("revenue", "")).startswith("stale:"), st))(m("STALE", "input_status")))
        chk("a restated quarter uses the amendment",
            lambda: (lambda r: (r is not None and float(r[0]) == 1000 + 1001 + 1002 + 5000, r))(ttm("RESTATE")))
        for t in ("NEG", "ZERO"):
            chk(f"{t.lower()} equity: no D/E, no ROE, flagged, equity kept",
                lambda t=t: (m(t, "debt_to_equity") is None and m(t, "roe") is None
                             and m(t, "negative_equity") is True and m(t, "equity") is not None,
                             (m(t, "debt_to_equity"), m(t, "roe"))))
        chk("negative equity is excluded from sector ROE ranks",
            lambda: (lambda v: (v is None, v))(one("SELECT roe_pct_in_sector FROM screener WHERE ticker='NEG'")[0]))
        chk("D/E pairs debt and equity on the same date",
            lambda: (m("FYDEBT", "debt_equity_as_of") == fy_end
                     and abs(float(m("FYDEBT", "debt_to_equity")) - 2.0) < 1e-12, m("FYDEBT", "debt_to_equity")))
        chk("EV pairs debt and cash on the same date", lambda: (m("FYDEBT", "ev_balance_as_of") == fy_end, None))
        chk("a missing input is NULL, never zero",
            lambda: (m("NONI", "net_income") is None and m("NONI", "net_margin") is None, m("NONI", "net_income")))
        chk("the missing input is explained",
            lambda: ((m("NONI", "input_status") or {}).get("net_income") == "not_reported", m("NONI", "input_status")))
        chk("CAGR spans three fiscal years",
            lambda: (lambda cg: (cg[0] is not None and (date(A.year - 1, 12, 31) - cg[1]).days in range(1050, 1141), cg))(
                one("SELECT cagr_3y, revenue_3y_ago_end FROM revenue_growth WHERE ticker='CAGROK' AND recency=1")))
        chk("CAGR without the fiscal year three back is NULL",
            lambda: (lambda cg: (cg[0] is None, cg))(
                one("SELECT cagr_3y FROM revenue_growth WHERE ticker='CAGRGAP' AND recency=1")))
        chk("YoY across a missing year is NULL",
            lambda: (lambda yy: (yy[0] is None, yy))(
                one("SELECT yoy_growth FROM revenue_growth WHERE ticker='CAGRGAP' AND period_end=%s", date(A.year - 3, 12, 31))))
        chk("a sector of two gets no comparables row",
            lambda: (lambda n: (n == 0, n))(one("SELECT count(*) FROM sector_comps WHERE sector='Tiny'")[0]))
        chk("a sector of two gets no percentiles",
            lambda: (lambda v: (v is None, v))(one("SELECT net_margin_pct_in_sector FROM screener WHERE ticker='TINY1'")[0]))
        chk("NULL peers are not counted as eligible",
            lambda: (one("SELECT with_net_margin FROM sector_comps WHERE sector='Tech'")[0]
                     == one("SELECT count(net_margin) FROM screener WHERE sector='Tech'")[0], None))
        chk("a NULL metric gets no percentile",
            lambda: (lambda v: (v is None, v))(one("SELECT net_margin_pct_in_sector FROM screener WHERE ticker='NULLNM'")[0]))
        chk("a sector of three: its statistics are flagged as small samples",
            lambda: (lambda v: (v is not None and "net_margin" in v and "pe" not in v, v))(
                one("SELECT small_sample FROM sector_comps WHERE sector='Small'")[0]))
        chk("the small-sample flag matches the eligible counts in every sector",
            lambda: (lambda n: (n == 0, n))(one("""
                SELECT count(*) FROM sector_comps
                WHERE ('net_margin' = ANY(small_sample)) <> (with_net_margin BETWEEN 3 AND 9)
                   OR ('roe' = ANY(small_sample)) <> (with_roe BETWEEN 3 AND 9)""")[0]))
        chk("debt components never reported together: status 'incomplete', not 'not_reported'",
            lambda: ((m("INCDEBT", "input_status") or {}).get("total_debt") == "incomplete"
                     and (m("NODEBT", "input_status") or {}).get("total_debt") == "not_reported"
                     and m("INCDEBT", "debt_to_equity") is None,
                     (m("INCDEBT", "input_status"), m("NODEBT", "input_status"))))

        # --- market data (validate_pipeline.market_offenders): a failed
        # upstream fetch must stop publication; partial coverage within
        # tolerance must not. Twenty filler companies make 5% expressible.
        import validate_pipeline as V
        for i in range(20):
            co(f"MK{i:02d}", sector="Fill")
        cur.execute("UPDATE company SET sector = 'Fill' WHERE sector IS NULL")
        today = date(2026, 12, 14)
        tickers = list(cos)

        def market(as_of, skip=()):
            cur.execute("DELETE FROM market_data")
            cur.execute("DELETE FROM price_history")
            for t in tickers:
                if t in skip:
                    continue
                cur.execute("INSERT INTO market_data (ticker, as_of, price, market_cap) VALUES (%s,%s,10,1000)", (t, as_of))
                cur.execute("INSERT INTO price_history (ticker, day, close) VALUES (%s,%s,10)", (t, as_of))

        def offenders():
            fails, _ = V.market_offenders(cur, today)
            return fails

        chk("market check: no market data at all fails", lambda: (lambda f: (bool(f), f))(
            (cur.execute("DELETE FROM market_data"), cur.execute("DELETE FROM price_history"), offenders())[2]))
        allowed = int(len(tickers) * (1 - V.MARKET_MIN_COVERAGE) + 1e-9)
        chk(f"market check: complete data from 3 days ago passes", lambda: (lambda f: (f == [], f))(
            (market(today - timedelta(days=3)), offenders())[1]))
        chk(f"market check: {allowed} of {len(tickers)} missing is partial coverage and passes",
            lambda: (lambda f: (allowed >= 1 and f == [], (allowed, f)))(
                (market(today - timedelta(days=3), skip=tickers[:allowed]), offenders())[1]))
        chk(f"market check: {allowed + 1} of {len(tickers)} missing fails",
            lambda: (lambda f: (bool(f), f))((market(today - timedelta(days=3), skip=tickers[:allowed + 1]), offenders())[1]))
        chk("market check: prices 30 days old (retained, not current) fail",
            lambda: (lambda f: (bool(f), f))((market(today - timedelta(days=30)), offenders())[1]))
        chk("market check: a price dated after the run date fails",
            lambda: (lambda f: (bool(f), f))((market(today - timedelta(days=3)),
                cur.execute("UPDATE market_data SET as_of = %s WHERE ticker = %s", (today + timedelta(days=2), tickers[0])),
                offenders())[2]))
    finally:
        cur.execute("SET search_path TO public")
        cur.execute("DROP SCHEMA IF EXISTS pipeline_test CASCADE")
        conn.close()


def main() -> int:
    test_resolver()
    dsn = os.environ.get("TEST_DATABASE_URL")
    if not dsn:
        print("\nTEST_DATABASE_URL is not set: the SQL fixtures did not run.", file=sys.stderr)
        results.append(("sql", "SQL fixtures ran", False))
    else:
        test_sql(dsn)
    failed = [r for r in results if not r[2]]
    print(f"\nassertions  {len(results)}   passed {len(results) - len(failed)}   failed {len(failed)}")
    for s, n, _ in failed:
        print(f"  [{s}] {n}")
    print("RESULT: PASS" if not failed else "RESULT: FAIL")
    return 0 if not failed else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:  # the suite did not run to the end
        import traceback
        traceback.print_exc()
        sys.exit(2)
