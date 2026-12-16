"""Regression fixtures for the data pipeline (Phase 3B).

    python ingest/test_pipeline.py                     # resolver + SQL
    TEST_DATABASE_URL=postgres://... python ingest/test_pipeline.py

Four parts, deterministic, no network:

  1. Resolver (ingest/resolver.py) on synthetic SEC companyfacts.
  2. The SQL views (schema.sql, analytics.sql) on synthetic facts, in a
     scratch schema created and dropped by this script.
  3. Universe lifecycle: ingest.py run end to end against a fake SEC (no
     requests leave the process) into its own scratch schema, then the
     database gate's universe checks (universe.py, validate_pipeline.py). It never touches
     the `public` schema, so it is safe on any database, but it needs one:
     TEST_DATABASE_URL must be set. There is no skip -- a run without the
     database fails, because a test that silently did not run is how the
     old verification passed while broken.
  4. Phase 3I: share classes, eligibility, the universe builder, the tax
     concepts, quote dates and multi-class market cap.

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
    # The two series come from different filings here (accession suffix),
    # so this tests rule 4 alone; a same-filing disagreement is rule 7.
    f = facts(RevenueFromContractWithCustomerExcludingAssessedTax=quarters(2016, 2018) + annual(2019, 2025),
              Revenues=[{**e, "accn": e["accn"] + "-r"} for e in quarters(2016, 2026, scale=1.05)])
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

    # Rule 7 (Phase 3I): the same filing's total contradicts the chosen tag.
    def rev(contract, total, filed="2026-02-01", accn="0001-26-1", total_accn=None):
        return facts(RevenueFromContractWithCustomerIncludingAssessedTax=[
                         fact("2025-01-01", "2025-12-31", contract, "10-K", filed, accn)],
                     Revenues=[fact("2025-01-01", "2025-12-31", total, "10-K", filed, total_accn or accn)])
    r = R.resolve(rev(889e6, 54_774e6), "revenue")
    check("rule 7: a subset contradicted by Revenues in the same filing is withheld (CHTR), not substituted",
          r.tag is None and r.entries == [] and r.method == "contradicted" and "98.4%" in r.note, f"{r.method} {r.note}")
    r = R.resolve(rev(1000e6, 1003e6), "revenue")
    check("rule 7: agreement within 0.5% keeps the chosen tag", r.tag and r.method == "priority", f"{r.tag} {r.method}")
    r = R.resolve(rev(889e6, 54_774e6, total_accn="0001-26-2"), "revenue")
    check("rule 7: a total from a different filing is not same-filing evidence", r.ok, r.method)
    old = facts(RevenueFromContractWithCustomerIncludingAssessedTax=[
                    fact("2019-01-01", "2019-12-31", 10e6, "10-K", "2020-02-01", "0001-20-1"),
                    fact("2025-01-01", "2025-12-31", 900e6, "10-K", "2026-02-01", "0001-26-1")],
                Revenues=[fact("2019-01-01", "2019-12-31", 500e6, "10-K", "2020-02-01", "0001-20-1")])
    r = R.resolve(old, "revenue")
    check("rule 7: a contradiction only in filings over a year older than the newest does not withhold", r.ok, r.method)
    r = R.resolve(facts(Revenues=[fact("2025-01-01", "2025-12-31", 5e9, "10-K", "2026-02-01", "a")]), "revenue")
    check("rule 7: Revenues itself as the chosen tag is never checked against itself", r.ok and r.tag == "us-gaap:Revenues")
    check("rule 7 uses the resolver's compatibility tolerance, unchanged at 0.5%", R.COMPAT_REL_TOL == 0.005
          and R.CONTRADICTION_TOTALS == {"revenue": "us-gaap:Revenues"})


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

        def co(ticker, sector="Tech", sic=None):
            cik = f"{len(cos) + 1:010d}"
            cos[ticker] = cik
            cur.execute("INSERT INTO company (cik, ticker, name, sector, sic) VALUES (%s,%s,%s,%s,%s)",
                        (cik, ticker, ticker, sector, sic))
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
        # --- growth from a zero or negative starting revenue: not defined /
        # not meaningful, so NULL rather than an infinite or sign-flipped rate
        for t, prior in (("GZERO", 0.0), ("GNEG", -100.0)):
            standard(t)
            for y in (A.year - 1, A.year - 2, A.year - 3, A.year - 4):
                rev = 1000.0 if y in (A.year - 1, A.year - 3) else prior
                put(t, "revenue", date(y, 1, 1), date(y, 12, 31), rev, form="10-K")
        # --- a bank (SIC 6021): the screener carries the code for the app
        co("BANKX", "Fin", sic="6021")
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
        # --- resolver rule 7: revenue withheld because the filing contradicts
        # the chosen tag; another concept substituted with evidence (rule 4)
        co("CONTRA", "Tech")
        for c in ("net_income", "operating_income", "operating_cash_flow"):
            flows("CONTRA", c, Q[-4:], 100.0)
        balance("CONTRA")
        cur.execute("INSERT INTO concept_resolution (cik, concept, raw_tag, method, note) VALUES "
                    "(%s, 'revenue', NULL, 'contradicted', 'X 889 and Revenues 54,774 differ by 98.4%% in filing A'), "
                    "(%s, 'net_income', 'us-gaap:ProfitLoss', 'eps_verified', 'equals EPS x shares')",
                    (cos["CONTRA"], cos["CONTRA"]))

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

        # Decision C9 (Phase 3I): the Screener export is every processed
        # company. NULLNM has neither revenue nor a market cap; it used to be
        # filtered out of the export while the sector statistics, computed
        # over the view, still counted it.
        import export_analytics as X

        def screener_export():
            cur.execute(X.SCREENER_SQL)
            names = [d[0] for d in cur.description]
            return [dict(zip(names, r)) for r in cur.fetchall()]
        chk("C9: the Screener export has a row for every company in the screener view",
            lambda: (lambda rows, n: (len(rows) == n, f"{len(rows)} rows, view {n}"))(
                screener_export(), one("SELECT count(*) FROM screener")[0]))
        chk("C9: a company with no revenue and no market cap is exported, its figures blank",
            lambda: (lambda r: (len(r) == 1 and r[0]["revenue"] is None and r[0]["market_cap"] is None, r[:1]))(
                [r for r in screener_export() if r["ticker"] == "NULLNM"]))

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
        for t in ("GZERO", "GNEG"):
            chk(f"growth from a {'zero' if t == 'GZERO' else 'negative'} prior year is NULL",
                lambda t=t: (lambda yy: (yy is not None and yy[0] is None, yy))(
                    one("SELECT yoy_growth FROM revenue_growth WHERE ticker=%s AND period_end=%s",
                        t, date(A.year - 1, 12, 31))))
            chk(f"3-year CAGR from a {'zero' if t == 'GZERO' else 'negative'} base is NULL",
                lambda t=t: (lambda cg: (cg is not None and cg[0] is None, cg))(
                    one("SELECT cagr_3y FROM revenue_growth WHERE ticker=%s AND period_end=%s",
                        t, date(A.year - 1, 12, 31))))
        chk("the screener exports each company's SIC code",
            lambda: (lambda v: (v == "6021", v))(one("SELECT sic FROM screener WHERE ticker='BANKX'")[0]))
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

        chk("rule 7: contradicted revenue is blank with status 'unresolved', never 'not_reported' or a figure",
            lambda: ((m("CONTRA", "input_status") or {}).get("revenue") == "unresolved"
                     and m("CONTRA", "revenue") is None and m("CONTRA", "ps") is None,
                     (m("CONTRA", "input_status"), m("CONTRA", "revenue"))))
        chk("rule 7: a withheld concept is not exported as a substituted source; a real substitution still is",
            lambda: (set(one("SELECT source_notes FROM screener WHERE ticker='CONTRA'")[0] or {}) == {"net_income"},
                     one("SELECT source_notes FROM screener WHERE ticker='CONTRA'")[0]))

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


# ---------------------------------------------------------------------------
# 3. Universe lifecycle
# ---------------------------------------------------------------------------
AES_CIK = "0000874761"
AES_SUBMISSIONS = {"filings": {"recent": {
    "form": ["15-15D", "15-12G", "EFFECT", "8-K", "25-NSE", "10-Q"],
    "filingDate": ["2026-12-14", "2026-12-14", "2026-12-07", "2026-12-02", "2026-12-02", "2026-11-03"],
    "items": ["", "", "", "2.01,3.01,3.03,5.01,5.02,5.03,7.01,9.01", "", ""],
    "accessionNumber": ["0001140361-26-047888", "0001140361-26-047885", "x", "0001140361-26-046489",
                        "0000876661-26-000979", "0000874761-26-000156"]}}}


def test_universe(dsn: str) -> None:
    global section
    import psycopg2
    section = "universe"
    print("\n3. universe lifecycle and quarantine")
    os.environ.setdefault("SEC_CONTACT", "fixture-only")      # never sent: _get is replaced
    import universe as U
    import ingest as I
    import validate_pipeline as V

    # --- registry: a lifecycle claim needs its evidence -------------------
    head = "cik,ticker,status,since,reason,evidence,former_tickers\n"
    def reg_error(body):
        try:
            U.parse_registry([head, *body])
            return None
        except U.RegistryError as e:
            return str(e)
    check("registry: inactive without evidence is refused",
          bool(reg_error(["0000874761,AES,inactive,2026-12-02,acquired,,\n"])))
    check("registry: a CIK listed twice is refused",
          bool(reg_error(["0000000001,AAA,active,,,,\n", "0000000001,BBB,active,,,,\n"])))
    check("registry: an unknown status is refused",
          bool(reg_error(["0000000001,AAA,delisted,,,,\n"])))
    check("registry: a ticker change without evidence is refused",
          bool(reg_error(["0000000001,NEW,active,,,,OLD\n"])))
    check("the committed registry parses: 189 companies, AES inactive with evidence",
          (lambda e: len(e) == 189 and [x.status for x in e if x.ticker == "AES"] == ["inactive"]
           and all(x.evidence for x in e if x.status != "active"))(U.read_registry(str(HERE / "universe.csv"))))
    leads = U.lifecycle_signals(AES_SUBMISSIONS, since="2025-12-15")
    check("lifecycle leads: Forms 15 and 25 and 8-K items 2.01/3.01 are listed, other filings are not",
          any("25-NSE" in l for l in leads) and any("15-12G" in l for l in leads)
          and any("8-K items" in l for l in leads) and not any("EFFECT" in l or "10-Q" in l for l in leads), str(leads))

    # --- end to end: ingest.main against a fake SEC -----------------------
    base = psycopg2.connect(dsn)
    base.autocommit = True
    bc = base.cursor()
    sep = "&" if "?" in dsn else "?"
    scoped = f"{dsn}{sep}options=-csearch_path%3Dlifecycle_test"
    os.environ["DATABASE_URL"] = scoped

    N = 100                                   # 2% of 100 allows 2 held back
    names = [f"T{i:03d}" for i in range(N - 1)] + ["AES"]
    ciks = {t: f"{i + 1:010d}" for i, t in enumerate(names)}
    ciks["AES"] = AES_CIK

    def entries(**over):
        out = []
        for t in names:
            e = U.Entry(ciks[t], t)
            if t in over:
                e = U.Entry(ciks[t], **over[t])
            out.append(e)
        return out

    def scenario(reg, tmap, facts_fail=(), shell=(), subs=None, facts_by=None):
        bc.execute("DROP SCHEMA IF EXISTS lifecycle_test CASCADE; CREATE SCHEMA lifecycle_test;")
        bc.execute("SET search_path TO lifecycle_test")
        bc.execute((HERE / "schema.sql").read_text())
        bc.execute("SET search_path TO public")
        requested = []

        class Resp:
            def __init__(self, o): self.o = o
            def json(self): return self.o

        def fake_get(url):
            requested.append(url)
            if url == I.TICKER_MAP_URL:
                return None if tmap is None else Resp({str(i): {"cik_str": int(c), "ticker": t, "title": t}
                                                       for i, (t, c) in enumerate(tmap.items())})
            cik = url.rsplit("CIK", 1)[1].split(".")[0]
            if "/submissions/" in url:
                return Resp((subs or {}).get(cik, {"name": cik, "sic": "1000", "filings": {"recent": {}}}))
            return None if cik in facts_fail else Resp({"facts": (facts_by or {}).get(cik, {"us-gaap": {}})})

        def fake_load(conn, c, facts):
            # The real load's effect on the database (inside the caller's
            # transaction), so a quarantine rollback is exercised for real.
            with conn.cursor() as cur:
                cur.execute("INSERT INTO company (cik, ticker, name, sic) VALUES (%s,%s,%s,%s)",
                            (c.cik, c.ticker, c.name, c.sic))
            return 400, [], [], (["only 12 facts (expected >250)"] if c.cik in shell else [])

        saved = (I._get, I.load)
        I._get, I.load = fake_get, fake_load
        import io, contextlib
        try:
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                code = I.main(reg)
        finally:
            I._get, I.load = saved
        bc.execute("SET search_path TO lifecycle_test")
        bc.execute("SELECT ticker, outcome, reason, coalesce(detail,''), registry_status FROM universe_status")
        st = {r[0]: r[1:] for r in bc.fetchall()}
        bc.execute("SELECT ticker FROM company")
        loaded = {r[0] for r in bc.fetchall()}
        facts_req = [u for u in requested if "companyfacts" in u]
        gate = V.universe_offenders(bc, reg)[0] + V.ceiling_offenders(bc, reg)[0]
        bc.execute("SET search_path TO public")
        return code, st, loaded, facts_req, gate

    live_map = {t: ciks[t] for t in names if t != "AES"}     # SEC's map without AES, as on 2026-12-15
    subs = {AES_CIK: AES_SUBMISSIONS}

    try:
        # The original failure: AES active in the registry, missing from the map.
        code, st, loaded, freq, gate = scenario(entries(), live_map, subs=subs)
        check("AES missing from the ticker map: the run continues (exit 0) instead of stopping the refresh",
              code == 0, f"exit {code}")
        check("AES is quarantined as unmapped, not reclassified as delisted",
              st.get("AES", ("",))[0] == "quarantined" and st["AES"][1] == "unmapped" and st["AES"][3] == "active", str(st.get("AES")))
        check("the quarantine records the lifecycle filings for review (Forms 25-NSE and 15-12G)",
              "25-NSE" in st["AES"][2] and "15-12G" in st["AES"][2], st["AES"][2])
        check("AES is not in the active dataset; the other 99 are", "AES" not in loaded and len(loaded) == 99)
        check("the database gate reconciles it: 99 processed + 1 quarantined, within the ceiling", gate == [], str(gate))

        # The recommended treatment: AES verified inactive.
        aes_inactive = dict(status="inactive", since="2026-12-02", reason="acquired; delisted",
                            evidence="8-K 2.01/3.01; Form 25-NSE; Form 15-12G", ticker="AES")
        code, st, loaded, freq, gate = scenario(entries(AES=aes_inactive), live_map, subs=subs)
        check("verified delisting: AES recorded inactive with its evidence, never fetched, nothing held back",
              code == 0 and st["AES"][0] == "inactive" and not any(AES_CIK in u for u in freq)
              and "AES" not in loaded and gate == [], f"{code} {st.get('AES')} {gate}")

        # Ticker change, CIK unchanged.
        m = dict(live_map); m.pop("T001"); m["NEW1"] = ciks["T001"]
        code, st, loaded, freq, gate = scenario(entries(AES=aes_inactive), m)
        check("unverified ticker change: quarantined, the new ticker named, not renamed automatically",
              code == 0 and st["T001"][:2] == ("quarantined", "ticker_change_unverified") and "NEW1" in st["T001"][2]
              and not {"T001", "NEW1"} & loaded, str(st.get("T001")))
        reg = entries(AES=aes_inactive, T001=dict(ticker="NEW1", since="2026-11-01", reason="ticker change",
                                                  evidence="8-K item 5.03", former_tickers=("T001",)))
        code, st, loaded, freq, gate = scenario(reg, m)
        check("verified ticker change: processed under the new ticker, same CIK", code == 0
              and st.get("NEW1", ("",))[0] == "processed" and "NEW1" in loaded and gate == [], f"{st.get('NEW1')} {gate}")

        # Identity: a ticker now pointing at another company; a registry entry under investigation.
        m = dict(live_map); m["T002"] = "0009999999"
        code, st, loaded, freq, gate = scenario(entries(AES=aes_inactive), m)
        check("ticker reused by another CIK: quarantined as identity_conflict and not fetched",
              st["T002"][:2] == ("quarantined", "identity_conflict") and not any("0009999999" in u for u in freq)
              and "T002" not in loaded and code == 0)
        code, st, loaded, freq, gate = scenario(
            entries(AES=aes_inactive, T003=dict(ticker="T003", status="investigate", since="2026-12-15",
                                                reason="identity unresolved", evidence="two CIKs claim it")), live_map)
        check("an unresolved identity is excluded and counted as held back", code == 0
              and st["T003"][0] == "investigate" and "T003" not in loaded and gate == [])

        # Company-level retrieval and history failures.
        code, st, loaded, freq, gate = scenario(entries(AES=aes_inactive), live_map, facts_fail={ciks["T004"]})
        check("temporary retrieval failure: one company quarantined, the run continues",
              code == 0 and st["T004"][:2] == ("quarantined", "retrieval_failed") and len(loaded) == 98 and gate == [])
        code, st, loaded, freq, gate = scenario(entries(AES=aes_inactive), live_map, shell={ciks["T005"]})
        check("shell-like history: quarantined and its rows rolled back",
              code == 0 and st["T005"][:2] == ("quarantined", "incomplete_history") and "T005" not in loaded)

        # C8: a short history passes only with a documented corporate event
        # that the company's own filings confirm; the global guard is unchanged.
        FORM10, Q1 = "0000000005-26-000001", "0000000005-26-000002"
        t5 = ciks["T005"]
        spin_subs = {**subs, t5: {"name": "T005", "sic": "3674", "filings": {"recent": {
            "form": ["10-12B", "10-Q"], "filingDate": ["2026-03-02", "2026-08-10"],
            "accessionNumber": [FORM10, Q1]}}}}
        own_facts = {t5: {"us-gaap": {"Assets": {"units": {"USD": [{"end": "2026-06-30", "val": 1, "accn": Q1, "form": "10-Q"}]}}}}}
        spin = lambda **kw: entries(AES=aes_inactive, T005=dict(ticker="T005", history_event="spin_off",
                                                                 history_since="2026-03-02", history_evidence=(FORM10,), **kw))
        code, st, loaded, freq, gate = scenario(spin(), live_map, shell={t5}, subs=spin_subs, facts_by=own_facts)
        check("C8: a documented spin-off its own filings confirm is processed despite the short history",
              code == 0 and st["T005"][0] == "processed" and "T005" in loaded and gate == [], str(st.get("T005")))
        check("C8: ...and universe metadata records why (event, evidence, the guard's finding)",
              "short history accepted (C8): spin_off" in st["T005"][2] and FORM10 in st["T005"][2]
              and "only 12 facts" in st["T005"][2], st["T005"][2])
        code, st, loaded, freq, gate = scenario(spin(), live_map, shell={t5}, subs=spin_subs, facts_by={t5: {"us-gaap": {}}})
        check("C8: a periodic report since the event with no facts is truncated data: quarantined, rolled back",
              st["T005"][:2] == ("quarantined", "truncated_history") and Q1 in st["T005"][2] and "T005" not in loaded,
              str(st.get("T005")))
        bad_subs = {**spin_subs, t5: {**spin_subs[t5], "filings": {"recent": {
            "form": ["8-K", "10-Q"], "filingDate": ["2026-03-02", "2026-08-10"], "accessionNumber": [FORM10, Q1]}}}}
        code, st, loaded, freq, gate = scenario(spin(), live_map, shell={t5}, subs=bad_subs, facts_by=own_facts)
        check("C8: evidence that is not the event's form (an 8-K for a spin-off) is not accepted",
              st["T005"][:2] == ("quarantined", "history_unverified") and "T005" not in loaded, str(st.get("T005")))
        code, st, loaded, freq, gate = scenario(entries(AES=aes_inactive), live_map, shell={t5}, subs=spin_subs, facts_by=own_facts)
        check("C8: the same company without a documented event stays held back, named a new registrant (not truncated)",
              st["T005"][:2] == ("quarantined", "incomplete_history") and "new registrant" in st["T005"][2]
              and "not truncated" in st["T005"][2], str(st.get("T005")))
        check("C8: the global guard's thresholds are unchanged (250 facts, 3 years)",
              I.MIN_FACTS == 250 and I.MIN_HISTORY_YEARS == 3)

        # Systemic failures still block.
        m = {t: c for i, (t, c) in enumerate(live_map.items()) if i % 3}
        code, st, loaded, freq, gate = scenario(entries(AES=aes_inactive), m)
        check("widespread ticker-map failure (a third unmapped): exit 1, nothing fetched, nothing loaded",
              code == 1 and not freq and not loaded, f"exit {code}, {len(freq)} fetched")
        code, st, loaded, freq, gate = scenario(entries(AES=aes_inactive), None)
        check("ticker map unavailable: exit 1", code == 1 and not loaded)
        code, st, loaded, freq, gate = scenario(entries(AES=aes_inactive), live_map,
                                                facts_fail={ciks["T006"], ciks["T007"], ciks["T008"]})
        check("three retrieval failures of 99 (ceiling 1): quarantine ceiling exceeded, exit 1",
              code == 1, f"exit {code}")
        check("...and the database gate fails the same state", bool(gate), str(gate))
        code, st, loaded, freq, gate = scenario(U.adhoc(["T000", "ZZZZ"]), live_map)
        check("ad-hoc ticker list: an unknown ticker still fails the run (no ceiling to absorb it)", code == 1)

        # Quarantine never masks an integrity failure, or a quarantined company left in the dataset.
        code, st, loaded, freq, gate = scenario(entries(), live_map, subs=subs)
        bc.execute("SET search_path TO lifecycle_test")
        bc.execute("INSERT INTO company (cik, ticker, name) VALUES (%s, 'AES', 'AES')", (AES_CIK,))
        leak = V.universe_offenders(bc, entries())[0]
        bc.execute("DELETE FROM company WHERE cik = %s", (AES_CIK,))
        bc.execute("INSERT INTO financial_fact (cik, concept, raw_tag, period_start, period_end, value, form, accn, filed_date) "
                   "VALUES (%s, 'net_income', 'us-gaap:NetIncomeLoss', '2026-01-01', '2026-03-31', 1, 'DEF 14A', 'a', '2026-04-01')",
                   (ciks["T000"],))
        forms_sql = dict(V.CHECKS)["only financial-statement filings are loaded"]
        bc.execute(forms_sql)
        forms_bad = bc.fetchall()
        quiet = V.universe_offenders(bc, entries())[0] + V.ceiling_offenders(bc, entries())[0]
        bc.execute("SET search_path TO public")
        check("a quarantined company found in the active dataset fails the gate", bool(leak), str(leak))
        check("a financial integrity failure still fails while the universe reconciles",
              bool(forms_bad) and quiet == [], f"{forms_bad} {quiet}")
    finally:
        bc.execute("SET search_path TO public")
        bc.execute("DROP SCHEMA IF EXISTS lifecycle_test CASCADE")
        base.close()


# ---------------------------------------------------------------------------
# 4. Phase 3I: share classes, eligibility, universe building, tax concepts,
#    quote dates and multi-class market cap
# ---------------------------------------------------------------------------
def _subs(forms, dates, sic="3571"):
    return {"sic": sic, "sicDescription": "x", "filings": {"recent": {"form": forms, "filingDate": dates}}}


def test_phase3i(dsn: str) -> None:
    global section
    import csv, io, json, tempfile
    import psycopg2
    section = "phase3i"
    print("\n4. Phase 3I: identity, eligibility, universe building, tax concepts, market data")
    os.environ.setdefault("SEC_CONTACT", "fixture-only")
    import universe as U
    import build_universe as B

    # --- registry: share classes ------------------------------------------
    head9 = "cik,ticker,status,since,reason,evidence,former_tickers,other_tickers,sources\n"
    def reg(body, head=head9):
        try:
            return U.parse_registry([head, *body]), None
        except U.RegistryError as e:
            return None, str(e)
    e, err = reg(["0001652044,GOOGL,active,,,,,GOOG,sp500:test\n"])
    check("registry: other share classes and sources parse onto one company",
          err is None and e[0].other_tickers == ("GOOG",) and e[0].sources == ("sp500:test",), str(err))
    _, err = reg(["0000000001,AAA,active,,,,,BBB,\n", "0000000002,BBB,active,,,,,,\n"])
    check("registry: a share class that is another company's primary ticker is refused", bool(err), str(err))
    _, err = reg(["0000000001,AAA,active,,,,,ZZZ,\n", "0000000002,BBB,active,,,,,ZZZ,\n"])
    check("registry: a share class claimed by two companies is refused", bool(err), str(err))
    _, err = reg(["0000000001,AAA,active,,,,,AAA,\n"])
    check("registry: the primary ticker repeated as a share class is refused", bool(err), str(err))
    e, err = reg(["0000000001,AAA,active,,,,\n"], head="cik,ticker,status,since,reason,evidence,former_tickers\n")
    check("registry: a pre-3I registry (no share-class columns) still parses",
          err is None and e[0].other_tickers == () and e[0].sources == (), str(err))

    # --- identity: a share class that moved to another CIK ----------------
    p = U.plan([U.Entry("0000000001", "AAA", other_tickers=("AAB",))],
               {"AAA": "0000000001", "AAB": "0000000009"})
    check("plan: a share class SEC now maps to another CIK quarantines the company (identity_conflict)",
          [o.reason for o in p.settled] == ["identity_conflict"] and not p.fetch, str(p.settled))
    p = U.plan([U.Entry("0000000001", "AAA", other_tickers=("AAB",))],
               {"AAA": "0000000001", "AAB": "0000000001"})
    check("plan: share classes on the same CIK are one company, fetched once", len(p.fetch) == 1 and not p.settled)

    # --- eligibility ---------------------------------------------------------
    T = "2026-12-15"
    cases = [
        ("10-K filer", _subs(["10-Q", "10-K"], ["2026-11-01", "2026-02-01"]), (True, "")),
        ("20-F filer", _subs(["20-F", "6-K"], ["2026-04-01", "2026-06-01"]), (False, "foreign_private_issuer")),
        ("SPAC (SIC 6770)", _subs(["10-K"], ["2026-03-01"], sic="6770"), (False, "blank_check")),
        ("fund reports", _subs(["N-CSR", "10-K"], ["2026-03-01", "2026-03-01"], sic="6799"), (False, "investment_vehicle")),
        ("commodity pool (SIC 6221)", _subs(["10-K"], ["2026-03-01"], sic="6221"), (False, "investment_vehicle")),
        ("no periodic report in 550 days", _subs(["10-K", "8-K"], ["2024-01-15", "2026-10-01"]), (False, "not_periodic_filer")),
        ("no submissions record", None, (False, "no_submissions")),
    ]
    for name, sub, want in cases:
        got = U.eligibility(sub, T)
        check(f"eligibility: {name} -> {want[1] or 'eligible'}", (got.eligible, got.reason) == want, f"{got}")
    check("eligibility: a late filer's 10-K/A counts as periodic",
          U.eligibility(_subs(["10-K/A"], ["2026-01-10"]), T).eligible)

    # --- build_universe: securities grouped into companies --------------------
    registry = [U.Entry("0000000001", "OLD"), U.Entry("0000000002", "KEEP"),
                U.Entry("0000000003", "GONE", "inactive", "2026-01-01", "acquired", "Form 25")]
    source = [
        {"symbol": "OLD", "cik": "0000000001", "name": "Old Co"},
        {"symbol": "NEWA", "cik": "0000000010", "name": "New Co"},
        {"symbol": "NEW.B", "cik": "0000000010", "name": "New Co"},
        {"symbol": "BAD", "cik": "0000000011", "name": "Mismatch Co"},
        {"symbol": "FPI", "cik": "0000000012", "name": "Foreign Co"},
    ]
    tmap = {"OLD": "0000000001", "KEEP": "0000000002", "NEWA": "0000000010", "NEW-B": "0000000010",
            "BAD": "0000000099", "FPI": "0000000012"}
    with tempfile.TemporaryDirectory() as d:
        json.dump(_subs(["10-K"], ["2026-03-01"]), open(f"{d}/sub_0000000010.json", "w"))
        json.dump(_subs(["20-F"], ["2026-03-01"]), open(f"{d}/sub_0000000012.json", "w"))
        rows, excl = B.build(registry, [("src@1", source)], tmap, d, T)
        by = {r["cik"]: r for r in rows}
        check("build: two listed classes of one CIK become ONE company, primary first, the other a class",
              by["0000000010"]["ticker"] == "NEWA" and by["0000000010"]["other_tickers"] == "NEW-B",
              str(by.get("0000000010")))
        check("build: every existing registry row is kept, in order, including non-source and inactive ones",
              [r["ticker"] for r in rows[:3]] == ["OLD", "KEEP", "GONE"] and by["0000000003"]["status"] == "inactive"
              and by["0000000003"]["evidence"] == "Form 25")
        check("build: an existing company in the source gains the source tag, one outside it does not",
              by["0000000001"]["sources"] == "src@1" and by["0000000002"]["sources"] == "")
        check("build: a source CIK that SEC's map contradicts is written as investigate with both CIKs",
              by["0000000011"]["status"] == "investigate" and "0000000099" in by["0000000011"]["evidence"],
              str(by.get("0000000011")))
        check("build: an ineligible company is excluded with its reason, never silently dropped",
              [(x["cik"], x["reason"]) for x in excl] == [("0000000012", "foreign_private_issuer")], str(excl))
        out = io.StringIO()
        w = csv.DictWriter(out, B.COLUMNS, lineterminator="\n"); w.writeheader(); w.writerows(rows)
        parsed = U.parse_registry(out.getvalue().splitlines(keepends=True))
        check("build: the candidate registry passes the registry rules", len(parsed) == len(rows))

    # --- the committed S&P 500 snapshot ---------------------------------------
    snap = HERE / "universe_sources" / "sp500_wikipedia_r1390039731.csv"
    srows = B.read_source(str(snap))
    ciks = {r["cik"] for r in srows}
    check("S&P 500 snapshot: 503 listed securities, 500 companies, dated revision recorded in the header",
          len(srows) == 503 and len(ciks) == 500
          and any("revision 1390039731" in l for l in snap.read_text().splitlines() if l.startswith("#")),
          f"{len(srows)} / {len(ciks)}")
    check("S&P 500 snapshot: the multi-class companies are GOOGL/GOOG, FOXA/FOX, NWSA/NWS",
          sorted(sorted(r["symbol"] for r in srows if r["cik"] == c) for c in ciks
                 if sum(r["cik"] == c for r in srows) > 1) == [["FOX", "FOXA"], ["GOOG", "GOOGL"], ["NWS", "NWSA"]])

    # --- C8: documented short histories ----------------------------------------
    h12 = head9.rstrip("\n") + ",history_event,history_since,history_evidence\n"
    F10, F10A, Q1, K1 = "0000000001-26-000001", "0000000001-26-000002", "0000000001-26-000003", "0000000001-26-000004"
    e, err = reg([f"0000000001,AAA,active,,,,,,,spin_off,2026-03-02,{F10};{F10A}\n"], head=h12)
    check("C8 registry: a documented event parses (event, date, accessions)",
          err is None and e[0].history_event == "spin_off" and e[0].history_evidence == (F10, F10A), str(err))
    for what, row in [("an unknown event", f"0000000001,AAA,active,,,,,,,rebrand,2026-03-02,{F10}"),
                      ("an event without a date", f"0000000001,AAA,active,,,,,,,spin_off,,{F10}"),
                      ("an event without evidence", "0000000001,AAA,active,,,,,,,spin_off,2026-03-02,"),
                      ("evidence that is not an accession number", "0000000001,AAA,active,,,,,,,spin_off,2026-03-02,Form 10"),
                      ("an event on a company that is not active", f"0000000001,AAA,inactive,2026-01-01,gone,Form 25,,,,spin_off,2026-03-02,{F10}")]:
        _, err = reg([row + "\n"], head=h12)
        check(f"C8 registry: {what} is refused", bool(err), str(err))

    def subs_of(rows):
        return {"filings": {"recent": {"form": [r[0] for r in rows], "filingDate": [r[1] for r in rows],
                                       "accessionNumber": [r[2] for r in rows]}}}
    SPIN = subs_of([("10-12B", "2026-03-02", F10), ("10-12B/A", "2026-04-10", F10A),
                    ("10-Q", "2026-08-10", Q1), ("8-K", "2026-09-01", "0000000001-26-000009")])
    short = ["only 40 facts (need 250)"]
    ev = U.Entry("0000000001", "AAA", history_event="spin_off", history_since="2026-03-02", history_evidence=(F10, F10A))
    V = lambda entry=ev, sub=SPIN, accns={Q1}, cov=short, core=True: U.history_verdict(entry, sub, accns, cov, core, "2026-12-15")
    v = V()
    check("C8 verdict: confirmed spin-off, its own reports all in the facts -> accepted, with the reason recorded",
          not v.reason and "short history accepted (C8)" in v.detail and "only 40 facts" in v.detail, f"{v}")
    check("C8 verdict: no guard finding -> passes untouched, whatever the registry says",
          V(cov=[]) == U.HistoryVerdict("", ""), f"{V(cov=[])}")
    v = V(entry=U.Entry("0000000001", "AAA", history_event="spin_off", history_since="2026-03-02",
                        history_evidence=("0000000001-26-000777",)))
    check("C8 verdict: an accession the company never filed -> history_unverified", v.reason == "history_unverified", f"{v}")
    v = V(entry=U.Entry("0000000001", "AAA", history_event="spin_off", history_since="2026-09-01",
                        history_evidence=("0000000001-26-000009",)))
    check("C8 verdict: real filing, wrong form (an 8-K cited for a spin-off) -> history_unverified",
          v.reason == "history_unverified", f"{v}")
    v = V(entry=U.Entry("0000000001", "AAA", history_event="spin_off", history_since="2025-01-01", history_evidence=(F10,)))
    check("C8 verdict: a history_since that is not the earliest cited filing's date -> history_unverified",
          v.reason == "history_unverified" and "2026-03-02" in v.detail, f"{v}")
    v = V(sub=subs_of([("10-12B", "2026-03-02", F10), ("10-12B/A", "2026-04-10", F10A)]), accns=set())
    check("C8 verdict: no 10-K or 10-Q of its own since the event -> incomplete_history (missing, not truncated)",
          v.reason == "incomplete_history", f"{v}")
    v = V(sub=subs_of([("10-12B", "2026-03-02", F10), ("10-12B/A", "2026-04-10", F10A),
                       ("10-Q", "2026-08-10", Q1), ("10-K", "2026-11-20", K1)]))
    check("C8 verdict: a periodic report it filed whose facts are absent -> truncated_history, naming it",
          v.reason == "truncated_history" and K1 in v.detail, f"{v}")
    check("C8 verdict: a documented event never rescues a company without its core statements",
          V(core=False).reason == "incomplete_history")
    plain = U.Entry("0000000001", "AAA")
    v = V(entry=plain)
    check("C8 verdict: the same young registrant without an event stays held back, named missing coverage",
          v.reason == "incomplete_history" and "new registrant" in v.detail, f"{v}")
    v = V(entry=plain, sub=subs_of([("10-K", "2019-03-01", "0000000001-19-000001"), ("10-Q", "2026-08-10", Q1)]), accns=set())
    check("C8 verdict: an established filer whose recent reports are missing from its facts -> truncated_history",
          v.reason == "truncated_history" and Q1 in v.detail, f"{v}")
    check("C8 verdict: no submissions at all -> incomplete_history, never accepted",
          V(sub=None).reason in ("incomplete_history", "history_unverified"))
    check("C8: histories are never combined -- the verdict takes one company's own facts and filings only",
          list(__import__("inspect").signature(U.history_verdict).parameters) ==
          ["entry", "submissions", "fact_accns", "coverage", "core_ok", "today"])

    rows = [{"cik": "0000000001", "ticker": "AAA", "status": "active"},
            {"cik": "0000000002", "ticker": "BBB", "status": "inactive"}]
    evs = [{"cik": "1", "ticker": "AAA", "history_event": "spin_off", "history_since": "2026-03-02",
            "history_evidence": F10, "note": ""}]
    bad = B.apply_history_events(rows, evs)
    check("C8 build: a reviewed event is merged onto its company by CIK", not bad and rows[0]["history_event"] == "spin_off"
          and rows[0]["history_evidence"] == F10, str(bad))
    bad = B.apply_history_events(rows, [{**evs[0], "cik": "0000000002"}, {**evs[0], "cik": "0000000077"}])
    check("C8 build: an event for an inactive or unknown company is an error, not ignored", len(bad) == 2, str(bad))
    ev_file = HERE / "universe_sources" / "history_events.csv"
    erows = list(csv.DictReader(l for l in ev_file.read_text().splitlines(keepends=True) if l.strip() and not l.startswith("#")))
    check("C8: the committed event file documents exactly XOM, FDXF, HONA, Q, VYLR and SKYD; SN is not excused",
          sorted(r["ticker"] for r in erows) == ["FDXF", "HONA", "Q", "SKYD", "VYLR", "XOM"]
          and all(U._ACCESSION.match(a) for r in erows for a in r["history_evidence"].split(";")), str(erows))

    # --- tax concepts -----------------------------------------------------------
    f = facts(IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest=quarters(2020, 2026),
              IncomeTaxExpenseBenefit=quarters(2020, 2026, scale=0.2),
              IncomeTaxesPaidNet=quarters(2020, 2026, scale=0.3),
              IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic=quarters(2020, 2026, scale=0.6))
    r1, r2 = R.resolve(f, "pretax_income"), R.resolve(f, "income_tax_expense")
    check("tax concepts: pre-tax income from the consolidated continuing-operations tag",
          r1.tag == "us-gaap:IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest", str(r1.tag))
    check("tax concepts: income tax expense from IncomeTaxExpenseBenefit, never taxes PAID",
          r2.tag == "us-gaap:IncomeTaxExpenseBenefit", str(r2.tag))
    f = facts(IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic=quarters(2020, 2026),
              IncomeTaxesPaid=quarters(2020, 2026), CurrentIncomeTaxExpenseBenefit=quarters(2020, 2026))
    check("tax concepts: the domestic part, taxes paid and current tax alone resolve nothing",
          R.resolve(f, "pretax_income").tag is None and R.resolve(f, "income_tax_expense").tag is None)

    # --- the mapping registry is the resolver's contract ------------------------
    with open(HERE / "mappings" / "registry.csv") as fh:
        mrows = list(csv.DictReader(l for l in fh if not l.startswith("#")))
    used = {(t, c, "component" if t in spec.components else f"priority {spec.tags.index(t) + 1}")
            for c, spec in R.CONCEPT_SPECS.items() for t in (*spec.tags, *spec.components)}
    listed = {(r["source_concept"], r["standardized_metric"], r["role"]) for r in mrows if r["status"] != "rejected"}
    check("mapping registry: lists exactly the resolver's tags, in priority order, with their roles",
          used == listed, f"missing {sorted(used - listed)[:3]} extra {sorted(listed - used)[:3]}")
    rejected = {(r["source_concept"], r["standardized_metric"]) for r in mrows if r["status"] == "rejected"}
    check("mapping registry: no rejected near-miss is mapped by the resolver",
          not {(t, c) for t, c, _ in used} & rejected)
    check("mapping registry: every row has evidence, a rationale, a known status and a version",
          all(r["evidence"] and r["rationale"] and r["version"] and r["status"] in
              {"filing_verified", "automated_only", "rejected", "unresolved"} for r in mrows))
    check("mapping registry: no company-specific mapping is active without filing verification",
          all(r["scope"] == "global" or r["status"] in {"filing_verified", "rejected", "unresolved"} for r in mrows))

    # --- market data: observation date and a missing market cap ---------------
    import market as M
    import datetime as _dt
    class FakeTicker:
        info: dict = {}
        def __init__(self, t): pass
    saved = M.yf.Ticker
    M.yf.Ticker = FakeTicker
    try:
        today = _dt.datetime.now(_dt.timezone.utc).date()
        friday = _dt.datetime.combine(today - _dt.timedelta(days=3), _dt.time(21), _dt.timezone.utc)
        FakeTicker.info = {"quoteType": "EQUITY", "currentPrice": 10.0, "marketCap": 1000.0,
                           "sharesOutstanding": 100.0, "currency": "USD", "regularMarketTime": friday.timestamp()}
        q, _ = M.fetch("AAA")
        check("market: the quote is dated by its own market time, not the fetch date",
              q is not None and q.as_of == friday.date(), str(q and q.as_of))
        FakeTicker.info = {**FakeTicker.info, "regularMarketTime": (friday + _dt.timedelta(days=30)).timestamp()}
        q, _ = M.fetch("AAA")
        check("market: a market time in the future is not believed (fetch date kept)", q is not None and q.as_of == today)
        FakeTicker.info = {"quoteType": "EQUITY", "currentPrice": 10.0, "sharesOutstanding": 100.0, "currency": "USD"}
        try:
            q, why = M.fetch("AAA")
            ok = q is not None and q.market_cap is None and q.price == 10.0
        except Exception as ex:     # the pre-3I code divided by a missing cap
            ok, why = False, repr(ex)
        check("market: a share count without a market cap keeps the price and invents no cap", ok, str(why))
    finally:
        M.yf.Ticker = saved

    # --- SQL: one company, several classes --------------------------------------
    conn = psycopg2.connect(dsn); conn.autocommit = True; cur = conn.cursor()
    try:
        cur.execute("DROP SCHEMA IF EXISTS phase3i_test CASCADE; CREATE SCHEMA phase3i_test;")
        cur.execute("SET search_path TO phase3i_test")
        cur.execute((HERE / "schema.sql").read_text())
        cur.execute("SET search_path TO phase3i_test")
        cur.execute("INSERT INTO company (cik, ticker, name, sic, other_tickers) VALUES "
                    "('0000000001','ONE','One','3571','{}'), ('0000000002','TWOA','Two','3571','{TWOB}')")
        cur.execute("INSERT INTO market_data (ticker, as_of, price, market_cap, shares_outstanding, currency) VALUES "
                    "('ONE', CURRENT_DATE, 10, 1000, 100, 'USD'), ('TWOA', CURRENT_DATE, 10, 5000, 100, 'USD')")
        cur.execute("SELECT ticker, price, market_cap FROM market_latest ORDER BY ticker")
        got = {t: (float(p), c) for t, p, c in cur.fetchall()}
        check("SQL: a single-class company keeps its market cap", got.get("ONE") == (10.0, 1000))
        check("SQL: a company listed in several classes keeps its price and has NO market cap",
              got.get("TWOA") == (10.0, None), str(got.get("TWOA")))
        cur.execute("SELECT column_name FROM information_schema.columns WHERE table_schema='phase3i_test' "
                    "AND table_name='universe_status' AND column_name IN ('other_tickers','sources')")
        check("SQL: universe_status records share classes and sources", len(cur.fetchall()) == 2)
        # schema.sql is re-runnable on a pre-3I database: the columns are added.
        cur.execute("ALTER TABLE company DROP COLUMN other_tickers CASCADE")
        cur.execute((HERE / "schema.sql").read_text())
        cur.execute("SET search_path TO phase3i_test")
        cur.execute("SELECT other_tickers FROM company WHERE ticker='TWOA'")
        check("SQL: schema.sql adds other_tickers to an existing database (defaults to none)",
              cur.fetchone()[0] == [])
    finally:
        cur.execute("SET search_path TO public")
        cur.execute("DROP SCHEMA IF EXISTS phase3i_test CASCADE")
        conn.close()

    # fetch_sec: `--kinds <list>` takes a value, which is not a positional
    # argument (it was, so the documented form always printed usage); a
    # cached document is never fetched again, so this runs offline.
    import fetch_sec as F, gzip
    with tempfile.TemporaryDirectory() as tmp:
        cache = os.path.join(tmp, "cache"); os.makedirs(cache)
        with gzip.open(os.path.join(cache, "facts_0000320193.json.gz"), "wt") as fh:
            fh.write("{}")
        lst = os.path.join(tmp, "ciks.txt")
        with open(lst, "w") as fh:
            fh.write("320193\n")
        check("fetch_sec: `--kinds facts` with everything cached resumes without a request",
              F.main([cache, lst, "--kinds", "facts"]) == 0)
        check("fetch_sec: a missing or unknown --kinds value is a usage error, not a fetch",
              F.main([cache, lst, "--kinds"]) == 2 and F.main([cache, lst, "--kinds", "bogus"]) == 2)

    # The export date is UTC, the calendar market_latest.age_days uses. In a
    # zone fourteen hours ahead, the local date differs from UTC's from
    # 10:00 to 24:00 UTC; date.today() there failed every price age by one.
    import time
    from datetime import datetime, timezone
    import export_analytics as X
    old = os.environ.get("TZ")
    try:
        os.environ["TZ"] = "Pacific/Kiritimati"; time.tzset()
        check("export: `generated` is the UTC date, whatever the machine's zone",
              X.utc_today() == datetime.now(timezone.utc).date().isoformat(), X.utc_today())
    finally:
        if old is None: os.environ.pop("TZ", None)
        else: os.environ["TZ"] = old
        time.tzset()


def main() -> int:
    test_resolver()
    dsn = os.environ.get("TEST_DATABASE_URL")
    if not dsn:
        print("\nTEST_DATABASE_URL is not set: the SQL fixtures did not run.", file=sys.stderr)
        results.append(("sql", "SQL fixtures ran", False))
    else:
        test_sql(dsn)
        test_universe(dsn)
        test_phase3i(dsn)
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
