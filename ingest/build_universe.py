"""
build_universe.py -- a candidate registry from a dated constituent list (Phase 3I).

    python ingest/build_universe.py \\
        --registry ingest/universe.csv \\
        --source sp500:wikipedia@1390039731=ingest/universe_sources/sp500_wikipedia_r1390039731.csv \\
        --ticker-map company_tickers.json --submissions <dir of sub_<CIK>.json[.gz]> \\
        --today 2026-12-15 \\
        --out ingest/universe_sp500.csv --exclusions ingest/universe_sp500_exclusions.csv

Deterministic: reads files only (fetch SEC's ticker map and the submissions
records first; ingest/README.md has the commands). Rules:

  * Every row of the existing registry is kept unchanged, in order, with its
    lifecycle evidence: a company is never dropped for leaving a source list.
    Rows whose CIK is in the source gain the source tag.
  * A source symbol is a SECURITY. Symbols are grouped by CIK into one
    company; the first symbol listed becomes the primary ticker and the rest
    `other_tickers` (GOOGL, GOOG).
  * The CIK in the source must agree with SEC's ticker map for every symbol
    of the company; a disagreement is not resolved by guessing. The company
    is written as `investigate` with both CIKs as evidence.
  * A new company is admitted only if universe.eligibility() passes on its
    SEC submissions record; otherwise it goes to the exclusions file with
    the reason. Nothing is silently left out.
"""
from __future__ import annotations

import argparse
import csv
import gzip
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import universe as U  # noqa: E402

COLUMNS = ["cik", "ticker", "status", "since", "reason", "evidence", "former_tickers",
           "other_tickers", "sources", "history_event", "history_since", "history_evidence"]
EVENT_COLUMNS = {"cik", "ticker", "history_event", "history_since", "history_evidence", "note"}


def apply_history_events(out: list[dict], events: list[dict]) -> list[str]:
    """C8: copy each documented corporate event onto its company's row, by
    CIK. An event for a company not in the candidate, or not active, is an
    error rather than ignored: the file is reviewed evidence. The ingest
    still verifies every event against the company's own filings."""
    by_cik = {r["cik"]: r for r in out}
    problems = []
    for ev in events:
        cik = ev["cik"].strip().zfill(10)
        r = by_cik.get(cik)
        if r is None or r["status"] != "active":
            problems.append(f"history event for {ev.get('ticker')} ({cik}): no active company with that CIK")
            continue
        for k in ("history_event", "history_since", "history_evidence"):
            r[k] = ev[k].strip()
    return problems


def read_source(path: str) -> list[dict]:
    with open(path, newline="") as f:
        rows = list(csv.DictReader(l for l in f if l.strip() and not l.startswith("#")))
    if not rows or not {"symbol", "cik"} <= set(rows[0]):
        raise SystemExit(f"{path}: needs symbol and cik columns")
    return rows


def sec_symbol(s: str) -> str:
    """Index lists write class suffixes with a dot (BRK.B); SEC's map and the
    registry use a hyphen (BRK-B)."""
    return s.strip().upper().replace(".", "-")


def load_json(path: str):
    if os.path.exists(path + ".gz"):
        with gzip.open(path + ".gz", "rt") as f:
            return json.load(f)
    if os.path.exists(path):
        with open(path) as f:
            return json.load(f)
    return None


def build(registry: list[U.Entry], sources: list[tuple[str, list[dict]]], tmap: dict[str, str],
          submissions_dir: str, today: str) -> tuple[list[dict], list[dict]]:
    by_cik_reg = {e.cik: e for e in registry}
    # company (CIK) -> its symbols in source order, and the tags of the lists it is in
    companies: dict[str, dict] = {}
    for tag, rows in sources:
        for r in rows:
            cik = r["cik"].strip().zfill(10)
            c = companies.setdefault(cik, {"symbols": [], "sources": [], "name": r.get("name", "")})
            sym = sec_symbol(r["symbol"])
            if sym not in c["symbols"]:
                c["symbols"].append(sym)
            if tag not in c["sources"]:
                c["sources"].append(tag)

    out: list[dict] = []
    for e in registry:
        row = {"cik": e.cik, "ticker": e.ticker, "status": e.status, "since": e.since,
               "reason": e.reason, "evidence": e.evidence,
               "former_tickers": ";".join(e.former_tickers),
               "other_tickers": ";".join(e.other_tickers),
               "sources": ";".join(e.sources), "history_event": e.history_event,
               "history_since": e.history_since, "history_evidence": ";".join(e.history_evidence)}
        c = companies.get(e.cik)
        if c:
            row["sources"] = ";".join(dict.fromkeys([*e.sources, *c["sources"]]))
            extra = [s for s in c["symbols"] if s != e.ticker and s not in e.other_tickers]
            if extra and e.status != "inactive":
                row["other_tickers"] = ";".join([*e.other_tickers, *extra])
        out.append(row)

    exclusions: list[dict] = []
    for cik, c in companies.items():
        if cik in by_cik_reg:
            continue
        primary, others = c["symbols"][0], c["symbols"][1:]
        mapped = {s: tmap.get(s) for s in c["symbols"]}
        wrong = {s: m for s, m in mapped.items() if m is not None and m != cik}
        missing = [s for s, m in mapped.items() if m is None]
        base = {"cik": cik, "ticker": primary, "since": "", "former_tickers": "",
                "other_tickers": ";".join(others), "sources": ";".join(c["sources"])}
        if wrong or missing:
            why = "; ".join([*(f"{s} maps to CIK {m} in SEC's ticker map" for s, m in wrong.items()),
                             *(f"{s} is not in SEC's ticker map" for s in missing)])
            out.append({**base, "status": "investigate", "since": today,
                        "reason": f"source CIK {cik} not confirmed by SEC", "evidence": why})
            continue
        el = U.eligibility(load_json(os.path.join(submissions_dir, f"sub_{cik}.json")), today)
        if not el.eligible:
            exclusions.append({"cik": cik, "symbols": ";".join(c["symbols"]), "name": c["name"],
                               "sources": ";".join(c["sources"]), "reason": el.reason,
                               "detail": el.detail, "checked": today})
            continue
        out.append({**base, "status": "active", "reason": "", "evidence": ""})
    return out, exclusions


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--registry", required=True)
    ap.add_argument("--source", action="append", required=True, help="tag=path")
    ap.add_argument("--ticker-map", required=True)
    ap.add_argument("--submissions", required=True)
    ap.add_argument("--today", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--exclusions", required=True)
    ap.add_argument("--history-events", help="reviewed corporate events (C8), e.g. "
                    "universe_sources/history_events.csv")
    a = ap.parse_args()

    registry = U.read_registry(a.registry)
    sources = []
    for spec in a.source:
        tag, _, path = spec.partition("=")
        sources.append((tag, read_source(path)))
    tm = json.load(open(a.ticker_map))
    rows = tm.values() if isinstance(tm, dict) else tm
    tmap = {r["ticker"].upper(): f"{int(r['cik_str']):010d}" for r in rows}

    out, exclusions = build(registry, sources, tmap, a.submissions, a.today)
    if a.history_events:
        with open(a.history_events, newline="") as f:
            events = list(csv.DictReader(l for l in f if l.strip() and not l.startswith("#")))
        if events and not EVENT_COLUMNS <= set(events[0]):
            raise SystemExit(f"{a.history_events}: needs the columns {sorted(EVENT_COLUMNS)}")
        bad = apply_history_events(out, events)
        if bad:
            raise SystemExit("\n".join(bad))
    with open(a.out, "w", newline="") as f:
        f.write("# Candidate registry built by ingest/build_universe.py; see its docstring.\n"
                f"# Sources: {', '.join(t for t, _ in sources)}. Built {a.today} from {a.registry}.\n")
        w = csv.DictWriter(f, COLUMNS, lineterminator="\n", restval="")
        w.writeheader()
        w.writerows(out)
    with open(a.exclusions, "w", newline="") as f:
        w = csv.DictWriter(f, ["cik", "symbols", "name", "sources", "reason", "detail", "checked"],
                           lineterminator="\n")
        w.writeheader()
        w.writerows(exclusions)
    U.read_registry(a.out)          # the result must pass the registry rules
    active = sum(r["status"] == "active" for r in out)
    secs = sum(1 + len([t for t in r["other_tickers"].split(";") if t]) for r in out if r["status"] == "active")
    print(f"{len(out)} companies ({active} active, {secs} listed securities), "
          f"{len(exclusions)} excluded, "
          f"{sum(r['status'] == 'investigate' for r in out)} to investigate")
    return 0


if __name__ == "__main__":
    sys.exit(main())
