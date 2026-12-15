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
                            shell-CIK guard)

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
                      "retrieval_failed", "incomplete_history")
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
    for i, r in enumerate(rows, start=2):
        cik, ticker, status = r["cik"].strip(), r["ticker"].strip().upper(), r["status"].strip()
        former = tuple(t.strip().upper() for t in (r["former_tickers"] or "").split(";") if t.strip())
        e = Entry(cik, ticker, status, (r["since"] or "").strip(), (r["reason"] or "").strip(),
                  (r["evidence"] or "").strip(), former)
        where = f"row {i} ({ticker or cik})"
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
        seen_cik.add(cik)
        if status != "inactive":
            seen_ticker.add(ticker)
        out.append(e)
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
        if mapped == e.cik:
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
