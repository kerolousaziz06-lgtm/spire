"""Company universe: identity, lifecycle and quarantine (Phase 3B).

The universe is ingest/universe.csv, one row per company, keyed by the
permanent SEC CIK. A ticker is how a company is found and displayed, never
its identity: tickers change, are reused, and drop out of SEC's ticker map
when a company is acquired.

Registry status (decided by a person, with evidence):
  active       expected in the published dataset
  inactive     verified delisted, acquired or deregistered; kept in the
               registry with its evidence and excluded from the active
               dataset (its last published file is archived, not deleted)
  investigate  identity unresolved; excluded, and counted against the
               quarantine ceiling so it cannot hide a wider problem

A verified ticker change keeps status active: the new ticker goes in
`ticker`, the old one in `former_tickers`, with `since` and `evidence`.

Run outcome per company (decided by the run, never written back):
  processed    ingested
  quarantined  an active company with a company-level failure this run;
               excluded from the dataset, listed with the reason
  inactive / investigate   as registered; not fetched

Quarantine reasons:
  unmapped                  ticker and CIK both absent from SEC's map
  ticker_change_unverified  the CIK is in the map under another ticker
  identity_conflict         the ticker now maps to a different CIK
  retrieval_failed          SEC returned nothing usable for the CIK
  incomplete_history        too few facts or too short a history (the
                            shell-CIK guard), with nothing showing the data
                            was cut off: a new registrant or a thin filer
  truncated_history         the company's own 10-K/10-Q filings are listed by
                            SEC but their facts are absent: cut-off data, an
                            integrity failure, never accepted (C8)
  history_unverified        a documented corporate event in the registry that
                            the company's own filings do not show (C8)

History continuity (decision C8, after Phase 3I). The global guard -- at
least MIN_FACTS facts over MIN_HISTORY_YEARS years (ingest.py) -- applies to
every company and is not relaxed. A company created by a corporate event
(a spin-off, a holding-company reorganisation, a merger successor) has a
legitimately short history under its own CIK. It passes only with the event
documented in its registry row (`history_event`, `history_since`,
`history_evidence`), and only if `history_verdict` confirms, from the
company's own SEC submissions, that:
  * every cited accession is one of its filings, and one of them is the
    form the event requires (Form 10 for a spin-off, 8-K12B for a
    successor, S-4 for a merger successor);
  * `history_since` is the filing date of the earliest cited filing (the
    registration that began its own reporting history), so the date is
    checked, not asserted;
  * it has filed at least one 10-K or 10-Q since the event;
  * every 10-K/10-Q it filed since the event has facts (nothing truncated);
  * its own facts include a balance sheet and an income figure (the shell
    signature the guard exists for).
Histories are never combined across CIKs: a successor shows only what it
filed itself, comparatives included; the predecessor's facts stay with the
predecessor.

Share classes (Phase 3I). One row per company. Other listed common-share
classes of the same CIK go in `other_tickers` (GOOG beside GOOGL): they are
securities, not companies, so they get no financial statements of their
own. Which classes count comes from the constituent source, never from
every ticker SEC's map lists for the CIK (that map also lists preferred
series and other instruments).

Sources (Phase 3I). `sources` names the dated constituent lists a company
was taken from (e.g. sp500:wikipedia@1390039731), so the published set can
say what it is a sample of. A company stays when it leaves a source list:
removal is a lifecycle decision with evidence, as above.

Eligibility (Phase 3I, applied when a candidate registry is BUILT from a
source list, never at run time): a company is admitted only if it files
10-K/10-Q financial statements under US GAAP. eligibility() records why
each excluded CIK was left out.

Nothing here reclassifies a company. A missing mapping is never taken to
mean a delisting: the run quarantines it and records the lifecycle filings
it can see (Forms 25 and 15, 8-K items 2.01 and 3.01) as leads for review.

Systemic failures block the run (exit non-zero) and are not quarantine:
a ticker map that cannot be fetched or is broadly missing the universe, a
malformed registry, a database error, or quarantine above the ceiling.
"""
from __future__ import annotations

import csv
import math
import re
from dataclasses import dataclass, field

REGISTRY_STATUSES = ("active", "inactive", "investigate")
QUARANTINE_REASONS = ("unmapped", "ticker_change_unverified", "identity_conflict",
                      "retrieval_failed", "incomplete_history", "truncated_history",
                      "history_unverified")
# C8: the form an event's evidence must include, per event type.
HISTORY_EVENT_FORMS = {
    "spin_off": ("10-12B", "10-12B/A", "10-12G", "10-12G/A"),
    "successor_reorganization": ("8-K12B", "8-K12G3"),
    "merger_successor": ("S-4", "S-4/A"),
}
PERIODIC_ORIGINALS = ("10-K", "10-Q", "10-KT")
_ACCESSION = re.compile(r"^\d{10}-\d{2}-\d{6}$")
# DATA_COVERAGE_SPEC §6.5. Quarantined plus under-investigation companies
# may not exceed 2% of the expected universe (active + investigate). At
# 189 companies that is 3; above it, the run is treated as systemic.
QUARANTINE_CEILING = 0.02

_CIK = re.compile(r"^\d{10}$")
_TICKER = re.compile(r"^[A-Z][A-Z0-9.\-]{0,9}$")
_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


class RegistryError(ValueError):
    """The registry cannot be trusted; a systemic failure."""


@dataclass(frozen=True)
class Entry:
    cik: str | None          # None only for an ad-hoc ticker list (dev use)
    ticker: str
    status: str = "active"
    since: str = ""
    reason: str = ""
    evidence: str = ""
    former_tickers: tuple[str, ...] = ()
    other_tickers: tuple[str, ...] = ()   # other listed common-share classes
    sources: tuple[str, ...] = ()         # constituent lists it came from
    history_event: str = ""               # C8: spin_off | successor_reorganization | merger_successor
    history_since: str = ""               # filing date of the earliest cited event filing
    history_evidence: tuple[str, ...] = ()  # accession numbers of the event's filings


@dataclass
class Outcome:
    entry: Entry
    outcome: str             # processed | quarantined | inactive | investigate
    reason: str = ""
    detail: str = ""
    cik: str | None = None   # resolved CIK (the registry's, or the map's in ad-hoc mode)


@dataclass
class Plan:
    fetch: list[Outcome] = field(default_factory=list)      # to ingest
    settled: list[Outcome] = field(default_factory=list)    # quarantined / inactive / investigate
    systemic: list[str] = field(default_factory=list)


def allowed_quarantine(expected: int) -> int:
    return math.floor(expected * QUARANTINE_CEILING + 1e-9)


def expected_count(entries: list[Entry]) -> int:
    """The expected universe: every company not verified inactive."""
    return sum(1 for e in entries if e.status != "inactive")


def read_registry(path: str) -> list[Entry]:
    with open(path, newline="") as f:
        lines = [l for l in f if l.strip() and not l.lstrip().startswith("#")]
    return parse_registry(lines)


def parse_registry(lines: list[str]) -> list[Entry]:
    rows = list(csv.DictReader(lines))
    need = {"cik", "ticker", "status", "since", "reason", "evidence", "former_tickers"}
    if not rows or not need <= set(rows[0]):
        raise RegistryError(f"registry needs the columns {sorted(need)}")
    out, problems = [], []
    seen_cik, seen_ticker = set(), set()
    split = lambda v, up=True: tuple((t.strip().upper() if up else t.strip())
                                     for t in (v or "").split(";") if t.strip())
    for i, r in enumerate(rows, start=2):
        cik, ticker, status = r["cik"].strip(), r["ticker"].strip().upper(), r["status"].strip()
        former = split(r["former_tickers"])
        # Optional columns (Phase 3I); a pre-3I registry has neither.
        others, sources = split(r.get("other_tickers")), split(r.get("sources"), up=False)
        h_event, h_since = (r.get("history_event") or "").strip(), (r.get("history_since") or "").strip()
        h_evidence = split(r.get("history_evidence"), up=False)
        e = Entry(cik, ticker, status, (r["since"] or "").strip(), (r["reason"] or "").strip(),
                  (r["evidence"] or "").strip(), former, others, sources, h_event, h_since, h_evidence)
        where = f"row {i} ({ticker or cik})"
        # C8: a shorter history is a claim about a corporate event; it needs
        # its type, its date and the filings that show it.
        if h_event or h_since or h_evidence:
            if h_event not in HISTORY_EVENT_FORMS:
                problems.append(f"{where}: history_event must be one of {tuple(HISTORY_EVENT_FORMS)}")
            if not _DATE.match(h_since):
                problems.append(f"{where}: a history event needs a history_since date")
            if not h_evidence or not all(_ACCESSION.match(a) for a in h_evidence):
                problems.append(f"{where}: a history event needs accession numbers as history_evidence")
            if status != "active":
                problems.append(f"{where}: a history event applies to an active company only")
        if not _CIK.match(cik):
            problems.append(f"{where}: CIK must be 10 digits")
        if not _TICKER.match(ticker):
            problems.append(f"{where}: bad ticker")
        if status not in REGISTRY_STATUSES:
            problems.append(f"{where}: status must be one of {REGISTRY_STATUSES}")
        if cik in seen_cik:
            problems.append(f"{where}: CIK listed twice")
        if status != "inactive" and ticker in seen_ticker:
            problems.append(f"{where}: ticker listed twice")
        # A lifecycle decision is a claim about the world: it needs a date,
        # a reason and the filings that show it.
        if status in ("inactive", "investigate") or former:
            if not _DATE.match(e.since):
                problems.append(f"{where}: {status if not former else 'ticker change'} needs a 'since' date")
            if not e.reason or not e.evidence:
                problems.append(f"{where}: {status if not former else 'ticker change'} needs a reason and evidence")
        for t in others:
            if not _TICKER.match(t):
                problems.append(f"{where}: bad share-class ticker {t}")
            if t == ticker:
                problems.append(f"{where}: {t} is the primary ticker and a share class")
            if status != "inactive" and t in seen_ticker:
                problems.append(f"{where}: ticker {t} listed twice")
        seen_cik.add(cik)
        if status != "inactive":
            seen_ticker.add(ticker)
            seen_ticker.update(others)
        out.append(e)
    # A share class listed before the company that owns it as its primary.
    primaries = {e.ticker for e in out if e.status != "inactive"}
    for e in out:
        for t in e.other_tickers:
            if e.status != "inactive" and t in primaries:
                problems.append(f"{e.ticker}: share class {t} is another company's primary ticker")
    if problems:
        raise RegistryError("; ".join(problems))
    return out


def adhoc(tickers: list[str]) -> list[Entry]:
    """Entries for `ingest.py TICKER ...` (development): CIK from the map."""
    return [Entry(None, t.upper()) for t in tickers]


def plan(entries: list[Entry], tmap: dict[str, str] | None) -> Plan:
    """Decide who is fetched, from the registry and SEC's ticker->CIK map.

    tmap: ticker -> 10-digit CIK, or None when the map could not be fetched.
    """
    p = Plan()
    if tmap is None or not tmap:
        p.systemic.append("SEC ticker map could not be fetched or is empty")
        return p
    by_cik: dict[str, list[str]] = {}
    for t, c in tmap.items():
        by_cik.setdefault(c, []).append(t)

    for e in entries:
        if e.status == "inactive":
            p.settled.append(Outcome(e, "inactive", "verified lifecycle change", e.reason, e.cik))
            continue
        if e.status == "investigate":
            p.settled.append(Outcome(e, "investigate", "identity under investigation", e.reason, e.cik))
            continue
        mapped = tmap.get(e.ticker)
        if e.cik is None:                       # ad-hoc: the map is the identity
            if mapped:
                p.fetch.append(Outcome(e, "processed", cik=mapped))
            else:
                p.settled.append(Outcome(e, "quarantined", "unmapped",
                                         f"{e.ticker} is not in SEC's ticker map"))
            continue
        # A share class that SEC now maps to a different company contradicts
        # the registry's claim that it is one company: same treatment as a
        # conflicting primary ticker.
        moved = [t for t in e.other_tickers if tmap.get(t) not in (None, e.cik)]
        if mapped == e.cik and moved:
            p.settled.append(Outcome(e, "quarantined", "identity_conflict",
                                     f"share class {', '.join(f'{t} now maps to CIK {tmap[t]}' for t in moved)}; "
                                     f"the registry lists it under {e.cik}", e.cik))
        elif mapped == e.cik:
            p.fetch.append(Outcome(e, "processed", cik=e.cik))
        elif mapped is not None:
            p.settled.append(Outcome(e, "quarantined", "identity_conflict",
                                     f"{e.ticker} now maps to CIK {mapped}; the registry has {e.cik}",
                                     e.cik))
        elif e.cik in by_cik:
            now = ", ".join(sorted(by_cik[e.cik]))
            p.settled.append(Outcome(e, "quarantined", "ticker_change_unverified",
                                     f"CIK {e.cik} is now listed under {now}, not {e.ticker}; "
                                     "record a verified ticker change in the registry", e.cik))
        else:
            p.settled.append(Outcome(e, "quarantined", "unmapped",
                                     f"neither {e.ticker} nor CIK {e.cik} is in SEC's ticker map; "
                                     "not evidence of a delisting on its own", e.cik))

    # Mapping problems beyond the ceiling are the map's fault, not the
    # companies': stop before fetching anything.
    expected = expected_count(entries)
    mapping = [o for o in p.settled if o.outcome == "quarantined"]
    if len(mapping) > allowed_quarantine(expected) and len(mapping) > 0:
        p.systemic.append(f"SEC ticker map failure: {len(mapping)} of {expected} expected companies "
                          f"are unmapped or conflicting (ceiling {allowed_quarantine(expected)})")
    return p


def ceiling_breach(outcomes: list[Outcome], entries: list[Entry]) -> str | None:
    expected = expected_count(entries)
    held = [o for o in outcomes if o.outcome in ("quarantined", "investigate")]
    allowed = allowed_quarantine(expected)
    if len(held) > allowed:
        names = ", ".join(sorted(o.entry.ticker for o in held)[:20])
        return (f"quarantine ceiling exceeded: {len(held)} of {expected} expected companies held back "
                f"(allowed {allowed} = {QUARANTINE_CEILING:.0%}): {names}")
    return None


_LIFECYCLE_FORMS = ("25", "25-NSE", "15-12B", "15-12G", "15-15D", "15F-12B", "15F-12G", "15F-15D")


def lifecycle_signals(submissions: dict | None, since: str = "") -> list[str]:
    """Recent filings that suggest a delisting or deregistration, for review.

    Leads only: nothing is reclassified from them.
    """
    if not submissions:
        return []
    r = (submissions.get("filings") or {}).get("recent") or {}
    forms, dates = r.get("form") or [], r.get("filingDate") or []
    items, accns = r.get("items") or [""] * len(forms), r.get("accessionNumber") or [""] * len(forms)
    out, seen = [], set()
    for f, d, it, a in zip(forms, dates, items, accns):
        if since and d < since:
            continue
        lead = f in _LIFECYCLE_FORMS
        if f == "8-K" and any(x in (it or "").split(",") for x in ("2.01", "3.01")):
            lead = True
            f = f"8-K items {it}"
        if lead and f not in seen:          # the newest of each form
            seen.add(f)
            out.append(f"{f} {d} ({a})")
    return out[:6]


# ---- Eligibility (Phase 3I) -------------------------------------------------
#
# Applied when a candidate registry is built from a constituent list. The
# pipeline resolves us-gaap facts from 10-K/10-Q filings, so a company is
# eligible only if it files them. Each rule names what it excludes and why;
# no rule is a judgement of quality.
#
#   not_periodic_filer      no 10-K or 10-Q (or amendment / transition form)
#                           in the last ELIGIBLE_RECENT_DAYS
#   foreign_private_issuer  files 20-F or 40-F and no 10-K: IFRS or home-
#                           country statements, out of scope (decision C2)
#   blank_check             SIC 6770: a SPAC before its business combination
#   investment_vehicle      SIC 6221 (commodity pools and trusts), 6189
#                           (asset-backed issuers), 6726 (investment trusts),
#                           or N-CSR / N-PORT filings: a fund, not an
#                           operating company
#   no_submissions          SEC returned no submissions record
ELIGIBLE_RECENT_DAYS = 550        # a 10-K a year plus a late filer's margin
PERIODIC_FORMS = frozenset({"10-K", "10-K/A", "10-Q", "10-Q/A", "10-KT", "10-KT/A", "10-QT", "10-QT/A"})
FOREIGN_FORMS = frozenset({"20-F", "20-F/A", "40-F", "40-F/A"})
FUND_FORMS = frozenset({"N-CSR", "N-CSRS", "N-PORT", "NPORT-P", "N-CEN"})
EXCLUDED_SIC = {"6770": "blank_check", "6221": "investment_vehicle",
                "6189": "investment_vehicle", "6726": "investment_vehicle"}
ELIGIBILITY_REASONS = ("not_periodic_filer", "foreign_private_issuer", "blank_check",
                       "investment_vehicle", "no_submissions")


@dataclass(frozen=True)
class Eligibility:
    eligible: bool
    reason: str = ""
    detail: str = ""


def eligibility(submissions: dict | None, today: str) -> Eligibility:
    """Whether a CIK belongs in an operating-company universe, from its
    SEC submissions record. `today` is YYYY-MM-DD (passed in, so tests are
    deterministic)."""
    if not submissions:
        return Eligibility(False, "no_submissions", "SEC returned no submissions record")
    sic = str(submissions.get("sic") or "")
    if sic in EXCLUDED_SIC:
        return Eligibility(False, EXCLUDED_SIC[sic], f"SIC {sic} ({submissions.get('sicDescription') or 'n/a'})")
    r = (submissions.get("filings") or {}).get("recent") or {}
    forms, dates = r.get("form") or [], r.get("filingDate") or []
    from datetime import date as _date
    y, m, d = (int(x) for x in today.split("-"))
    cutoff = _date.fromordinal(_date(y, m, d).toordinal() - ELIGIBLE_RECENT_DAYS).isoformat()
    recent = [f for f, fd in zip(forms, dates) if fd >= cutoff]
    if any(f in FUND_FORMS for f in recent):
        return Eligibility(False, "investment_vehicle", "files fund reports (N-CSR / N-PORT)")
    periodic = [f for f in recent if f in PERIODIC_FORMS]
    if periodic:
        return Eligibility(True, "", f"{len(periodic)} periodic report(s) since {cutoff}")
    if any(f in FOREIGN_FORMS for f in recent):
        return Eligibility(False, "foreign_private_issuer", "files 20-F/40-F, not 10-K/10-Q")
    return Eligibility(False, "not_periodic_filer", f"no 10-K or 10-Q filed since {cutoff}")


# ------------------------------------------------------------------
# C8: history continuity
# ------------------------------------------------------------------
@dataclass
class HistoryVerdict:
    reason: str = ""      # a QUARANTINE_REASONS value, or "" to pass
    detail: str = ""


def _filings(submissions: dict | None) -> list[tuple[str, str, str]]:
    rc = ((submissions or {}).get("filings") or {}).get("recent") or {}
    return list(zip(rc.get("form") or [], rc.get("filingDate") or [], rc.get("accessionNumber") or []))


def fact_accessions(facts: dict) -> set[str]:
    """Every accession number that contributed a fact (companyfacts 'facts')."""
    out = set()
    for tax in (facts or {}).values():
        for body in tax.values():
            for es in (body.get("units") or {}).values():
                out.update(e.get("accn") for e in es if e.get("accn"))
    return out


def history_verdict(entry: Entry, submissions: dict | None, fact_accns: set[str],
                    coverage: list[str], core_ok: bool, today: str) -> HistoryVerdict:
    """Decide the history guard for one company (DATA_COVERAGE_SPEC §9.7, C8).

    `coverage` is the global guard's findings (empty = it passed, and the
    company passes unchanged). `core_ok`: its resolved facts include total
    assets and revenue or net income. Nothing here combines histories."""
    if not coverage:
        return HistoryVerdict()
    filings = _filings(submissions)
    found = "; ".join(coverage)
    if entry.history_event:
        forms = HISTORY_EVENT_FORMS[entry.history_event]
        by_acc = {a: f for f, _, a in filings}
        filed = {a: d for _, d, a in filings}
        unknown = [a for a in entry.history_evidence if a not in by_acc]
        if unknown:
            return HistoryVerdict("history_unverified",
                                  f"{found}; cited evidence not among its filings: {', '.join(unknown)}")
        if not any(by_acc[a] in forms for a in entry.history_evidence):
            return HistoryVerdict("history_unverified",
                                  f"{found}; no cited filing is a {'/'.join(forms)} for a {entry.history_event}")
        first_cited = min(filed[a] for a in entry.history_evidence)
        if entry.history_since != first_cited:
            return HistoryVerdict("history_unverified",
                                  f"{found}; history_since {entry.history_since} is not the filing date of the "
                                  f"earliest cited filing ({first_cited})")
        since = [(f, d, a) for f, d, a in filings if f in PERIODIC_ORIGINALS and d >= entry.history_since]
        if not since:
            return HistoryVerdict("incomplete_history",
                                  f"{found}; no 10-K or 10-Q filed since the {entry.history_event} on {entry.history_since}")
        missing = [a for _, _, a in since if a not in fact_accns]
        if missing:
            return HistoryVerdict("truncated_history",
                                  f"{found}; {len(missing)} of {len(since)} periodic reports since "
                                  f"{entry.history_since} have no facts: {', '.join(missing)}")
        if not core_ok:
            return HistoryVerdict("incomplete_history",
                                  f"{found}; its own facts lack a balance sheet or an income figure")
        return HistoryVerdict("", f"short history accepted (C8): {entry.history_event} on "
                                  f"{entry.history_since}, evidence {', '.join(entry.history_evidence)}; "
                                  f"{len(since)} periodic report(s) since, all with facts; global guard: {found}")
    # No documented event: the guard holds. Say what kind of shortfall it is.
    cutoff = f"{int(today[:4]) - 3}{today[4:]}"
    recent = [(f, d, a) for f, d, a in filings if f in PERIODIC_ORIGINALS and d >= cutoff]
    missing = [a for _, _, a in recent if a not in fact_accns]
    first = min((d for _, d, _ in filings), default=None)
    if missing:
        # Its own recent reports are absent from its facts. (A combined
        # filing whose facts sit under a co-registrant also looks like this;
        # 40 S&P 500 utilities and banks do, and all pass the global guard,
        # so this is only asked of a company that already fails it.)
        return HistoryVerdict("truncated_history",
                              f"{found}; {len(missing)} of its 10-K/10-Q filings since {cutoff} have no facts: "
                              f"{', '.join(missing[:5])}")
    if first and first >= cutoff:
        return HistoryVerdict("incomplete_history",
                              f"{found}; a new registrant (first SEC filing {first}, {len(recent)} periodic "
                              f"report(s), all with facts): "
                              f"missing history, not truncated; a shorter history needs a documented "
                              f"corporate event (C8)")
    return HistoryVerdict("incomplete_history", f"{found}; probably a shell or successor CIK")

