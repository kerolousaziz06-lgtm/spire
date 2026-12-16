"""
resolver.py — normalized concept name -> the XBRL tag a filer actually used.

Filers tag the same line item differently, so every concept carries a
priority-ordered list of candidate tags and the first USABLE one wins.
Nothing here touches the database; it reads a companyfacts payload and
returns what it found, or None with a reason. It never invents a value.

Two things learned from reading Apple's payload, both encoded below:

  1. Tags are matched EXACTLY, never by substring. Apple carries
     AccumulatedDepreciationDepletionAndAmortizationPropertyPlantAndEquipment
     (a balance-sheet accumulated total) alongside the real P&L D&A, and
     IncomeTaxExaminationInterestExpense alongside real interest expense.
     A substring match on "Depreciation" or "InterestExpense" picks the
     wrong one and looks plausible doing it.

  2. "First tag with data" is not enough. Apple's us-gaap:Revenues has 11
     entries -- all from a single 2018 filing -- while the tag it really
     reports under has 117 spanning to 2026. Taking Revenues because it
     sorts earlier would pre-fill Vantage with a stale 2018 figure and
     rate it confidently. So a candidate is rejected as STALE when its
     newest period ends more than STALE_DAYS behind the best candidate.

Three more, found in Phase 3B by tracing the Screener's stale figures back
to the facts (docs/finance/CALCULATION_SPEC.md section 9.1):

  3. Only financial-statement filings count (STATEMENT_FORMS). Since 2023
     the proxy statement's pay-versus-performance table tags the year's
     net income as us-gaap:NetIncomeLoss. Mastercard, Caterpillar,
     Booking and Tenet stopped using that tag in their 10-Qs years ago
     (2011-2014), but the DEF 14A kept it looking current, so it won the
     priority order and TTM was built from 2011-2014 quarters. Facts from
     DEF 14A, 8-K and similar forms are not loaded at all.

  4. A flow concept is judged on its QUARTERLY series, because TTM is built
     from quarters. A filer can keep a tag for the annual figure in its
     10-K and report the quarters under another tag (AbbVie revenue,
     Accenture D&A). If the chosen tag's quarters are stale while another
     candidate's are current, that candidate replaces it ONLY when the two
     agree on every period both report (COMPAT_* below). Agreement on the
     overlap is the evidence that they are the same economic quantity; a
     newer tag is never taken merely because it is newer.

  5. The component sum (e.g. Depreciation + AmortizationOfIntangibleAssets)
     is a replacement candidate under the same compatibility test, not
     only a last resort when no tag has data at all.

  6. Net income is the income attributable to the parent's common
     shareholders: P/E, ROE, net margin and ROA all use it. us-gaap:ProfitLoss
     is consolidated income INCLUDING non-controlling interests, a different
     quantity, so it is never a plain candidate. It is admitted only as a
     verified fallback when every parent-attributable tag is stale: the
     figure must equal basic EPS x weighted-average basic shares (the
     filer's own definition of earnings attributable to common holders) on
     every period of the last two years, within presentation rounding. Where
     the filer reports income attributable to non-controlling interests in
     the same filing, ProfitLoss minus that figure is tried first. Historical
     similarity to NetIncomeLoss is not evidence and is not used.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Iterable

# A candidate more than this far behind the freshest candidate is assumed
# to be a legacy tag the filer has stopped using.
STALE_DAYS = 400

# Forms whose XBRL is the filer's periodic financial statements. Everything
# else (DEF 14A pay-versus-performance tables, 8-K exhibits, registration
# statements) is excluded before any freshness judgement. Measured on the
# 189-company universe, 2026-12-15: 6,944 of 436,000 resolved facts came
# from other forms, and they were what kept four stale net-income tags
# looking current.
STATEMENT_FORMS = frozenset({
    "10-K", "10-K/A", "10-Q", "10-Q/A",
    "10-KT", "10-KT/A", "10-QT", "10-QT/A",
})

# Point-in-time concepts. Everything else is a flow over a period.
INSTANT_CONCEPTS = frozenset({
    "current_assets", "current_liabilities", "inventory", "total_assets",
    "total_liabilities", "shareholders_equity", "cash", "total_debt",
    "shares_outstanding",
})

# Compatibility test for replacing a stale tag with another candidate:
# on every period (same start and end) that BOTH report, the values must
# agree within COMPAT_REL_TOL of the larger magnitude, and there must be at
# least COMPAT_MIN_OVERLAP such periods. 0.5% admits presentation rounding
# (filers round to millions in one statement and to thousands in another)
# and rejects a genuinely different quantity: net income including
# non-controlling interests, or a D&A sum that omits an amortisation line,
# differ by more than that in the cases measured.
COMPAT_REL_TOL = 0.005
COMPAT_MIN_OVERLAP = 2

# Rule 7 (Phase 3I; the approved policy: an unresolved concept mapping is
# withheld, never substituted). A filing can report the concept's total
# under a standard tag beside the tag the priority list chose. Where both
# are filed in ONE filing for ONE period and disagree by more than
# COMPAT_REL_TOL, the filing itself says the chosen figure is not the total:
# the mapping is unresolved for this filer and the concept is withheld
# (method "contradicted"). Measured on the S&P 500 candidate (2026-12-16):
# CHTR's RevenueFromContractWithCustomerIncludingAssessedTax $0.889B beside
# Revenues $54.774B in the same 10-K; HUM $4.4B beside $117.8B. Only filings
# from the year before the chosen series' newest filing count, so a
# disagreement the filer has since stopped reporting does not.
# Choosing the total instead is a reviewed, per-filer mapping (C11), not this rule.
CONTRADICTION_TOTALS = {"revenue": "us-gaap:Revenues"}

# Period lengths in days, matching schema.sql period_kind. Quarter, half and
# nine-month figures are all usable for TTM (the YTD ones by differencing).
_QUARTERLY_CAPABLE = ((80, 125), (160, 195), (245, 290))


@dataclass(frozen=True)
class ConceptSpec:
    unit: str                       # "USD" or "shares"
    tags: tuple[str, ...]           # priority order, "<namespace>:<Tag>"
    components: tuple[str, ...] = ()  # summed only if no tag resolves
    eps_verified: bool = False      # rule 6: EPS-verified ProfitLoss fallback


# Qualified as "<namespace>:<Tag>" because shares_outstanding legitimately
# lives in dei while everything else is us-gaap.
CONCEPT_SPECS: dict[str, ConceptSpec] = {
    "revenue": ConceptSpec("USD", (
        "us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax",
        "us-gaap:RevenueFromContractWithCustomerIncludingAssessedTax",
        # Banks. JPM publishes no RevenueFromContractWithCustomer* at all,
        # and its us-gaap:Revenues has annual data to 2025 but QUARTERLY
        # data only to 2014 -- so TTM built from it lands in 2014 and the
        # staleness rule blanks revenue entirely. This is the tag a bank
        # actually reports total revenue under, current to 2026-06-30.
        # Safe at this position: it does not exist for non-banks, and the
        # contract-revenue tags above do not exist for banks.
        "us-gaap:RevenuesNetOfInterestExpense",
        "us-gaap:Revenues",
        "us-gaap:SalesRevenueNet",
        "us-gaap:SalesRevenueGoodsNet",
    )),
    "gross_profit":     ConceptSpec("USD", ("us-gaap:GrossProfit",)),
    # Not a CompanyInput field. Collected so gross profit can be derived
    # as revenue - cost of revenue: 71% of filers report the cost line and
    # never tag GrossProfit at all. Costco is typical -- 128 entries of
    # CostOfGoodsAndServicesSold, and GrossProfit last used in 2019.
    "cost_of_revenue": ConceptSpec("USD", (
        "us-gaap:CostOfRevenue",
        "us-gaap:CostOfGoodsAndServicesSold",
        "us-gaap:CostOfGoodsSold",
        "us-gaap:CostOfServices",
    )),
    "operating_income": ConceptSpec("USD", ("us-gaap:OperatingIncomeLoss",)),
    "net_income":       ConceptSpec("USD", (
        "us-gaap:NetIncomeLoss",
        "us-gaap:NetIncomeLossAvailableToCommonStockholdersBasic",
    ), eps_verified=True),

    # --- five concepts the original spec omitted -------------------------
    # Each one gates analysis Vantage already ships: without them ROIC,
    # both liquidity ratios and EV/EBITDA silently drop to MissingData.
    "interest_expense": ConceptSpec("USD", (
        "us-gaap:InterestExpense",
        "us-gaap:InterestExpenseDebt",
        "us-gaap:InterestAndDebtExpense",
        "us-gaap:InterestExpenseNonoperating",
        "us-gaap:InterestExpenseBorrowings",
        # NOT InterestIncomeExpenseNet or InterestIncomeExpenseNonoperatingNet.
        # Those are interest income MINUS expense, a different quantity that
        # is frequently positive -- Apple earns more interest than it pays.
        # ROIC derives its tax rate from operating income minus interest
        # EXPENSE, so a net figure there silently inverts the adjustment.
    )),
    "current_assets":      ConceptSpec("USD", ("us-gaap:AssetsCurrent",)),
    "current_liabilities": ConceptSpec("USD", ("us-gaap:LiabilitiesCurrent",)),
    "inventory":           ConceptSpec("USD", (
        "us-gaap:InventoryNet",
        "us-gaap:InventoryFinishedGoodsNetOfReserves",
    )),
    "depreciation_amortization": ConceptSpec("USD",
        tags=(
            # NOT Accumulated* -- that is the balance-sheet running total,
            # not the period expense EBITDA needs. NOT Future*Amortization*
            # either: those are forward-looking disclosures of amortisation
            # still to come. Both would resolve and both would be wrong.
            "us-gaap:DepreciationDepletionAndAmortization",
            "us-gaap:DepreciationAmortizationAndAccretionNet",
            "us-gaap:DepreciationAndAmortization",
        ),
        # Microsoft publishes NO combined tag -- only Depreciation and
        # AmortizationOfIntangibleAssets separately -- so EV/EBITDA was
        # being skipped for it entirely. Summed, with the usual rule that a
        # period missing from either component is dropped rather than
        # half-counted.
        components=(
            "us-gaap:Depreciation",
            "us-gaap:AmortizationOfIntangibleAssets",
        ),
    ),
    # ---------------------------------------------------------------------

    # --- Phase 3I: the two figures an effective tax rate is made of -------
    # Neither is a CompanyInput field; mapCompany.ts pairs them into
    # meta.tax.effectiveRate only when both share a period and basis.
    #
    # Pre-tax income from CONTINUING operations of the CONSOLIDATED group,
    # before tax and before the non-controlling interests' share, which is
    # the base the reported tax expense is levied on. The second tag is the
    # same quantity before equity-method income; a filer uses one or the
    # other, and the tag chosen is recorded per company.
    # NOT ...BeforeIncomeTaxesDomestic / ...Foreign: those are the domestic
    # or foreign PART of the total, summed only by the filer.
    "pretax_income": ConceptSpec("USD", (
        "us-gaap:IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
        "us-gaap:IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",
    )),
    # Total income tax expense (benefit) on continuing operations: current
    # plus deferred. NOT CurrentIncomeTaxExpenseBenefit (the current part
    # only) and NOT IncomeTaxesPaid / IncomeTaxesPaidNet (cash paid, a
    # cash-flow disclosure, not the expense).
    "income_tax_expense": ConceptSpec("USD", ("us-gaap:IncomeTaxExpenseBenefit",)),
    # ---------------------------------------------------------------------

    "operating_cash_flow": ConceptSpec("USD",
        ("us-gaap:NetCashProvidedByUsedInOperatingActivities",)),
    "capex": ConceptSpec("USD", (
        "us-gaap:PaymentsToAcquirePropertyPlantAndEquipment",
        "us-gaap:CapitalExpendituresIncurredButNotYetPaid",
    )),
    "total_assets":        ConceptSpec("USD", ("us-gaap:Assets",)),
    "total_liabilities":   ConceptSpec("USD", ("us-gaap:Liabilities",)),
    "shareholders_equity": ConceptSpec("USD", (
        "us-gaap:StockholdersEquity",
        "us-gaap:StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
    )),
    "cash": ConceptSpec("USD", (
        "us-gaap:CashAndCashEquivalentsAtCarryingValue",
        "us-gaap:CashCashEquivalentsAndShortTermInvestments",
    )),
    "total_debt": ConceptSpec("USD",
        tags=(
            # Combined balances, best first. Including current maturities
            # is the closest match to "all interest-bearing debt".
            "us-gaap:DebtAndCapitalLeaseObligations",
            # Literally "long-term and short-term debt, combined".
            "us-gaap:DebtLongtermAndShorttermCombinedAmount",
            "us-gaap:LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities",
            "us-gaap:LongTermDebt",
            "us-gaap:LongTermDebtAndCapitalLeaseObligations",
        ),
        # Apple has no DebtCurrent at all, so components must tolerate
        # absences and sum only what exists, per period_end.
        #
        # DO NOT widen this by matching on "Debt". Datadog, HubSpot and
        # Veeva each carry a dozen tags containing the word -- every one
        # of them AvailableForSaleSecuritiesDebtSecurities and relatives,
        # which are debt securities the company OWNS as investments. An
        # asset. A substring match would file a company's investment
        # portfolio as its borrowings and inflate enterprise value by
        # billions, while looking entirely reasonable.
        #
        # Those three genuinely carry no debt, which is why total_debt is
        # absent for them rather than zero. Absence here means "no tag
        # resolved", NOT "zero" -- EV is omitted rather than computed as
        # cap - cash. Whether a filer with a complete balance sheet and no
        # debt tag should be READ as zero is a real question and is
        # deliberately left open rather than silently decided here.
        # Components are SUMMED, and a period missing from any present
        # component is dropped -- so adding more here can REDUCE coverage
        # rather than raise it. Kept to the noncurrent/current pair that
        # actually partitions the balance.
        #
        # Two more near-misses found while widening this, both of which
        # match a naive "debt" search and neither of which is a balance:
        # GainsLossesOnExtinguishmentOfDebt is an INCOME STATEMENT item,
        # and InterestExpenseLongTermDebt is the interest, not the debt.
        #
        # DO NOT add ProceedsFromIssuanceOfLongTermDebt or
        # RepaymentsOfLongTermDebt. Both appear on 5 of 10 filers that are
        # missing total_debt, and both are CASH FLOWS -- the borrowing and
        # repayment activity of the period, not the balance outstanding.
        # Filing a year's issuance as the debt balance would be wrong in
        # the plausible-looking way this codebase keeps guarding against.
        components=(
            "us-gaap:LongTermDebtNoncurrent",
            "us-gaap:LongTermDebtCurrent",
            "us-gaap:DebtCurrent",
            "us-gaap:ShortTermBorrowings",
            "us-gaap:NotesPayableCurrent",
        ),
    ),
    "shares_outstanding": ConceptSpec("shares", (
        "dei:EntityCommonStockSharesOutstanding",   # cover page, most reliable
        "us-gaap:CommonStockSharesOutstanding",
    )),
}


@dataclass
class Resolution:
    concept: str
    tag: str | None
    entries: list[dict] = field(default_factory=list)
    note: str = ""
    # How the tag was chosen: "priority" (first current candidate),
    # "replacement" (rule 4), "component_sum" (rule 5), "eps_verified" or
    # "derived_parent" (rule 6). Exported with the figures, so anything
    # other than "priority" is visible to the reader. Unresolved concepts:
    # "incomplete" (components reported, never together for one period in
    # one filing), "unresolved" (no usable tag) or "contradicted" (rule 7:
    # the same filing reports the concept's total, and it disagrees).
    method: str = "priority"

    @property
    def ok(self) -> bool:
        return self.tag is not None and bool(self.entries)


def _d(s: str) -> date:
    y, m, dd = (int(x) for x in s.split("-"))
    return date(y, m, dd)


def _entries(facts: dict, qualified: str, unit: str) -> list[dict]:
    """Statement-form entries only. See STATEMENT_FORMS."""
    ns, _, tag = qualified.partition(":")
    raw = facts.get(ns, {}).get(tag, {}).get("units", {}).get(unit, [])
    return [e for e in raw if e.get("form") in STATEMENT_FORMS]


def _newest(entries: Iterable[dict]) -> date | None:
    ends = [_d(e["end"]) for e in entries if e.get("end")]
    return max(ends) if ends else None


def _days(e: dict) -> int | None:
    if not e.get("start"):
        return None
    return (_d(e["end"]) - _d(e["start"])).days


def _newest_quarterly(entries: Iterable[dict]) -> date | None:
    """Newest end among entries TTM can use: discrete quarters and the
    half/nine-month year-to-date figures that quarters are derived from."""
    return _newest(e for e in entries
                   if (n := _days(e)) is not None
                   and any(lo <= n <= hi for lo, hi in _QUARTERLY_CAPABLE))


def compatibility(a: list[dict], b: list[dict]) -> tuple[int, float | None]:
    """(overlapping periods, worst relative difference) between two series.
    A period is the same when start AND end match; several observations of
    one period (restatements) are compared by their latest filing."""
    def latest(entries):
        out: dict[tuple, dict] = {}
        for e in entries:
            k = (e.get("start"), e["end"])
            if k not in out or (e.get("filed") or "") > (out[k].get("filed") or ""):
                out[k] = e
        return out
    la, lb = latest(a), latest(b)
    worst, n = 0.0, 0
    for k in la.keys() & lb.keys():
        x, y = float(la[k]["val"]), float(lb[k]["val"])
        scale = max(abs(x), abs(y))
        rel = 0.0 if scale == 0 else abs(x - y) / scale
        worst, n = max(worst, rel), n + 1
    return n, (worst if n else None)


def _compatible(a: list[dict], b: list[dict]) -> tuple[bool, str]:
    n, worst = compatibility(a, b)
    if n < COMPAT_MIN_OVERLAP:
        return False, f"{n} overlapping period(s), need {COMPAT_MIN_OVERLAP}"
    if worst > COMPAT_REL_TOL:
        return False, f"differs by up to {worst:.2%} on {n} shared periods"
    return True, f"agrees within {worst:.3%} on {n} shared periods"


def resolve(facts: dict, concept: str) -> Resolution:
    """First usable tag in priority order, or a Resolution explaining why not."""
    r = _resolve_tags(facts, concept)
    spec = CONCEPT_SPECS[concept]
    if spec.eps_verified:
        return _eps_fallback(facts, r)
    return _contradiction_check(facts, concept, r)


def _contradiction_check(facts: dict, concept: str, r: Resolution) -> Resolution:
    """Rule 7: withhold a concept whose chosen tag the same filing
    contradicts with the concept's total (CONTRADICTION_TOTALS)."""
    total = CONTRADICTION_TOTALS.get(concept)
    if not total or not r.ok or r.tag == total or r.tag.startswith("SUM("):
        return r
    spec = CONCEPT_SPECS[concept]
    totals = {(e.get("accn"), e.get("start"), e["end"]): e["val"]
              for e in _entries(facts, total, spec.unit) if e.get("accn")}
    if not totals:
        return r
    newest_filed = max((e.get("filed") or e["end"]) for e in r.entries)
    cutoff = (_d(newest_filed) - timedelta(days=365)).isoformat()
    worst = None
    for e in r.entries:
        if (e.get("filed") or e["end"]) < cutoff:
            continue
        t = totals.get((e.get("accn"), e.get("start"), e["end"]))
        if t is None:
            continue
        big = max(abs(e["val"]), abs(t))
        gap = abs(e["val"] - t) / big if big else 0.0
        if worst is None or gap > worst[0]:
            worst = (gap, e, t)
    if worst is None or worst[0] <= COMPAT_REL_TOL:
        return r
    gap, e, t = worst
    chosen = r.tag.split(":")[-1]
    return Resolution(concept, None, [],
                      f"{chosen} {e['val']:,} and {total.split(':')[-1]} {t:,} differ by {gap:.1%} "
                      f"in filing {e.get('accn')} for {e.get('start')}..{e['end']}: the filing "
                      f"contradicts the mapping, so the figure is withheld pending review",
                      "contradicted")


def _resolve_tags(facts: dict, concept: str) -> Resolution:
    spec = CONCEPT_SPECS[concept]
    flow = concept not in INSTANT_CONCEPTS

    candidates = []
    for qualified in spec.tags:
        entries = _entries(facts, qualified, spec.unit)
        if entries:
            candidates.append((qualified, entries, _newest(entries)))

    component_sum = None
    unsummable = None
    if spec.components:
        found = {c: _entries(facts, c, spec.unit) for c in spec.components}
        present = {c: v for c, v in found.items() if v}
        if present:
            summed = _sum_components(present)
            if summed:
                component_sum = ("SUM(" + "+".join(
                    c.split(":")[1] for c in present) + ")", summed,
                    f"summed {len(present)}/{len(spec.components)} components")
            else:
                unsummable = (f"{len(present)} component(s) reported, never all "
                              f"for the same period in one filing")

    primary = None
    if candidates:
        freshest = max(n for _, _, n in candidates if n)
        for qualified, entries, newest in candidates:
            if newest and (freshest - newest).days > STALE_DAYS:
                continue  # legacy tag the filer stopped using
            primary = Resolution(concept, qualified, entries,
                                 f"{len(entries)} entries, newest {newest}")
            break
        if primary is None:
            stalest = candidates[0]
            return Resolution(concept, None, [],
                              f"all {len(candidates)} candidate(s) stale; "
                              f"newest {stalest[2]} vs {freshest}", "unresolved")
    elif component_sum:
        tag, entries, note = component_sum
        return Resolution(concept, tag, entries, note, "component_sum")
    else:
        return Resolution(concept, None, [], unsummable or "no candidate tag has data",
                          "incomplete" if unsummable else "unresolved")

    # Rules 4 and 5: is the chosen series stale where it matters, while a
    # compatible candidate is current?
    # "Current" is measured against the newest figure of ANY kind among the
    # candidates, so a replacement whose quarters are themselves years old
    # never displaces a tag that is current on an annual basis (Edwards
    # Lifesciences interest expense: annual-only tag current to 2025, the
    # alternative's quarters end in 2018).
    series = _newest_quarterly if flow else _newest
    pool = [(q, e) for q, e, _ in candidates]
    if component_sum:
        pool.append((component_sum[0], component_sum[1]))
    newest_by = {q: series(e) for q, e in pool}
    freshest_any = max((n for _, e in pool if (n := _newest(e))), default=None)
    mine = newest_by.get(primary.tag)
    if freshest_any is None or (mine is not None and (freshest_any - mine).days <= STALE_DAYS):
        return primary
    rejected = []
    for q, e in pool:
        if q == primary.tag:
            continue
        n = newest_by[q]
        if n is None or (freshest_any - n).days > STALE_DAYS:
            continue
        ok, why = _compatible(primary.entries, e)
        if ok:
            short = primary.tag.split(":")[-1]
            return Resolution(concept, q, e,
                              f"replaced {short} (stale {'quarters' if flow else 'values'} "
                              f"to {mine}); {why}",
                              "component_sum" if q.startswith("SUM(") else "replacement")
        rejected.append(f"{q.split(':')[-1]}: {why}")
    if rejected:
        primary.note += "; stale, no compatible replacement (" + "; ".join(rejected) + ")"
    return primary


# Rule 6 parameters. Two years of quarters and fiscal years; at least four
# periods; every one must reconcile. Rounding: EPS is presented to the cent,
# shares and amounts to the precision their trailing zeros show (millions,
# thousands, units). Measured on the 189 companies (periods ending 2024-2026):
# where ProfitLoss differs from NetIncomeLoss by more than this tolerance it
# reconciled to EPS in 55 of 1,837 periods, and in no company on every period.
EPS_WINDOW_DAYS = 730
EPS_MIN_PERIODS = 4
_EPS = ("us-gaap:EarningsPerShareBasic", "USD/shares")
_SHARES = ("us-gaap:WeightedAverageNumberOfSharesOutstandingBasic", "shares")
_PROFIT_LOSS = "us-gaap:ProfitLoss"
_NCI_INCOME = "us-gaap:NetIncomeLossAttributableToNoncontrollingInterest"


def _by_period(entries: Iterable[dict]) -> dict[tuple, dict]:
    """Duration entries keyed by (start, end), the latest filing winning."""
    out: dict[tuple, dict] = {}
    for e in entries:
        if not e.get("start"):
            continue
        k = (e["start"], e["end"])
        if k not in out or (e.get("filed") or "") > (out[k].get("filed") or ""):
            out[k] = e
    return out


def _half_step(x: float) -> float:
    """Half the rounding step a presented figure shows (1e6 -> 5e5)."""
    x, g = abs(x), 1.0
    while x and g < 1e6 and x % (g * 10) == 0:
        g *= 10
    return g / 2


def eps_reconciles(value: float, eps: float, shares: float) -> bool:
    """value == basic EPS x weighted basic shares, within presentation rounding."""
    tol = 0.005 * abs(shares) + _half_step(shares) * abs(eps) + _half_step(value)
    return abs(value - eps * shares) <= tol


def _eps_check(entries: list[dict], eps: dict, shares: dict, since: date) -> tuple[bool, str]:
    mine = _by_period(entries)
    tested = [k for k in mine if k in eps and k in shares and _d(k[1]) >= since]
    if len(tested) < EPS_MIN_PERIODS:
        return False, f"{len(tested)} period(s) with EPS to check against, need {EPS_MIN_PERIODS}"
    newest = max(_d(k[1]) for k in mine)
    if max(_d(k[1]) for k in tested) != newest:
        return False, f"newest period {newest} has no EPS to check against"
    bad = [k for k in tested
           if not eps_reconciles(float(mine[k]["val"]), float(eps[k]["val"]), float(shares[k]["val"]))]
    if bad:
        return False, f"differs from basic EPS x shares on {len(bad)} of {len(tested)} periods"
    return True, f"equals basic EPS x weighted basic shares on {len(tested)} of {len(tested)} periods since {since}"


def _eps_fallback(facts: dict, r: Resolution) -> Resolution:
    """Rule 6. Leaves r untouched unless it is stale and a verified figure exists."""
    eps = _by_period(_entries(facts, *_EPS))
    shares = _by_period(_entries(facts, *_SHARES))
    if not eps:
        return r
    eps_newest = max(_d(k[1]) for k in eps)
    mine = _newest_quarterly(r.entries) if r.ok else None
    if mine is not None and (eps_newest - mine).days <= STALE_DAYS:
        return r
    since = date.fromordinal(eps_newest.toordinal() - EPS_WINDOW_DAYS)

    pl = _entries(facts, _PROFIT_LOSS, "USD")
    nci = _entries(facts, _NCI_INCOME, "USD")
    attempts = []
    if pl and nci:
        nci_by = {(e.get("start"), e["end"], e.get("accn")): e for e in nci}
        derived = [{**e, "val": e["val"] - nci_by[k]["val"]} for e in pl
                   if (k := (e.get("start"), e["end"], e.get("accn"))) in nci_by]
        attempts.append(("DERIVED(ProfitLoss-NetIncomeLossAttributableToNoncontrollingInterest)",
                         derived, "derived_parent"))
    if pl:
        attempts.append((_PROFIT_LOSS, pl, "eps_verified"))

    why_not = []
    for tag, entries, method in attempts:
        newest = _newest_quarterly(entries)
        if newest is None or (eps_newest - newest).days > STALE_DAYS:
            why_not.append(f"{tag.split(':')[-1]}: quarters stale")
            continue
        ok, why = _eps_check(entries, eps, shares, since)
        if ok:
            was = f"{r.tag.split(':')[-1]} stale" if r.ok else "no current parent-attributable tag"
            tried = f" (tried first: {'; '.join(why_not)})" if why_not else ""
            return Resolution(r.concept, tag, entries, f"{was}; {why}{tried}", method)
        why_not.append(f"{tag.split(':')[-1]}: {why}")
    if why_not:
        r.note += "; EPS-verified fallback refused (" + "; ".join(why_not) + ")"
    return r


def _sum_components(present: dict[str, list[dict]]) -> list[dict]:
    """Sum components reported for the SAME period in the SAME filing. A
    period missing from ANY present component is dropped rather than
    under-reported -- a partial sum of debt is exactly the confidently-wrong
    number this codebase keeps avoiding.

    Keyed by (start, end, accession). It used to be keyed by end alone, but
    a 10-Q reports the quarter AND the year to date with the same end, so
    only one of them survived per component and a three-month depreciation
    could be added to a nine-month amortisation (Phase 3B). Within one
    filing a period is reported once, and restated periods sum with their
    own filing's figures, never with another filing's."""
    by_key: dict[tuple, dict[str, dict]] = {}
    for comp, entries in present.items():
        for e in entries:
            by_key.setdefault((e.get("start"), e["end"], e.get("accn")), {})[comp] = e
    out = []
    for per_comp in by_key.values():
        if len(per_comp) != len(present):
            continue
        first = next(iter(per_comp.values()))
        out.append({**first, "val": sum(e["val"] for e in per_comp.values())})
    return out


# A concept can be internally fresh (the newest of its own candidates) and
# still be years behind the rest of the filing. Apple stopped tagging
# interest expense after FY2023 while everything else runs to 2026 -- and
# ROIC derives its tax rate from interest expense, so pre-filling the 2023
# figure beside 2026 income yields a confidently wrong ROIC.
#
# Historical series stay useful (MonteVue samples them), so nothing is
# dropped here. The flag is what a point-in-time CompanyInput must honour:
# a stale figure is left blank so Vantage skips the metric and names the
# missing field, rather than rating a number built from two different eras.
STALE_VS_FILING_DAYS = 400


def report(facts: dict) -> list[tuple[str, Resolution, int | None]]:
    """Resolve every concept, plus how far each lags the filing overall."""
    resolutions = {c: resolve(facts, c) for c in CONCEPT_SPECS}
    newest_overall = max(
        (n for r in resolutions.values() if r.ok and (n := _newest(r.entries))),
        default=None,
    )
    out = []
    for concept, r in resolutions.items():
        lag = None
        if r.ok and newest_overall and (n := _newest(r.entries)):
            lag = (newest_overall - n).days
        out.append((concept, r, lag))
    return out


if __name__ == "__main__":
    import json
    import sys

    path = sys.argv[1] if len(sys.argv) > 1 else "aapl_companyfacts.json"
    facts = json.load(open(path))["facts"]

    print(f"{'concept':<28}{'resolved tag':<50}{'note':<32}lag")
    print("-" * 124)
    unresolved, stale = [], []
    for concept, r, lag in report(facts):
        tag = r.tag or "-- UNRESOLVED --"
        if len(tag) > 48:
            tag = tag[:45] + "..."
        mark = ""
        if lag is not None and lag > STALE_VS_FILING_DAYS:
            mark = f"{lag}d  <-- STALE vs filing"
            stale.append(concept)
        elif lag is not None:
            mark = f"{lag}d"
        print(f"{concept:<28}{tag:<50}{r.note:<32}{mark}")
        if not r.ok:
            unresolved.append(concept)

    print("-" * 124)
    print(f"resolved {len(CONCEPT_SPECS) - len(unresolved)}/{len(CONCEPT_SPECS)}")
    if unresolved:
        print(f"UNRESOLVED: {', '.join(unresolved)}")
    if stale:
        print(f"STALE (must be left blank in a point-in-time CompanyInput): "
              f"{', '.join(stale)}")
