"""
fetch_sec.py -- cache SEC submissions and companyfacts for a list of CIKs (Phase 3I).

    SEC_CONTACT="name or email" python ingest/fetch_sec.py <cache dir> <ciks.txt> [--kinds sub,facts]

Used to build a candidate universe (build_universe.py reads the submissions
for eligibility) and to replay a candidate ingest without refetching. Not
part of the refresh workflow, which fetches through ingest.py.

SEC fair access (https://www.sec.gov/os/accessing-edgar-data):
  * a User-Agent naming the requester: "Spire <SEC_CONTACT>", from the
    environment only. It is never printed, logged or written to the cache.
  * at most 8 requests a second (SEC's limit is 10).
  * 429 / 5xx / network errors: up to 3 retries with exponential back-off
    (2, 4, 8 s). A 404 is recorded and not retried.
  * one request at a time. Files already cached are skipped, so an
    interrupted run resumes where it stopped.

Each response is stored gzip-compressed as <kind>_<CIK>.json.gz. Measured
on the 321 S&P 500 companies added in Phase 3I (2026-12-15): 211 s,
1.2 GB of JSON stored as 85 MB, no failures. Exit 0 when every file is
cached, 1 when any request failed (listed on stderr).
"""
from __future__ import annotations

import gzip
import os
import sys
import time

import requests

MIN_INTERVAL = 0.125          # 8 requests a second
RETRIES = 3
URLS = {
    "sub": "https://data.sec.gov/submissions/CIK{cik}.json",
    "facts": "https://data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json",
}


def main(argv: list[str]) -> int:
    kinds = ["sub", "facts"]
    argv = list(argv)
    if "--kinds" in argv:
        i = argv.index("--kinds")
        if i + 1 >= len(argv):
            print(__doc__, file=sys.stderr)
            return 2
        kinds = argv[i + 1].split(",")
        del argv[i:i + 2]  # the value is not a positional argument
    args = [a for a in argv if not a.startswith("--")]
    if len(args) != 2 or not set(kinds) <= {"sub", "facts"}:
        print(__doc__, file=sys.stderr)
        return 2
    cache, ciks_file = args
    contact = os.environ.get("SEC_CONTACT")
    if not contact:
        print("SEC_CONTACT is not set: SEC requires a User-Agent naming the requester.", file=sys.stderr)
        return 2
    headers = {"User-Agent": f"Spire {contact}", "Accept-Encoding": "gzip, deflate"}
    os.makedirs(cache, exist_ok=True)
    ciks = [f"{int(l.strip()):010d}" for l in open(ciks_file) if l.strip() and not l.startswith("#")]

    last = 0.0
    def get(url: str) -> tuple[bytes | None, str]:
        nonlocal last
        why = ""
        for attempt in range(RETRIES + 1):
            wait = MIN_INTERVAL - (time.monotonic() - last)
            if wait > 0:
                time.sleep(wait)
            try:
                r = requests.get(url, headers=headers, timeout=60)
                why = str(r.status_code)
            except requests.RequestException as e:
                r, why = None, type(e).__name__
            last = time.monotonic()
            if r is not None and r.status_code == 200:
                return r.content, "200"
            if r is not None and r.status_code == 404:
                return None, "404"
            if attempt < RETRIES:
                time.sleep(2 ** (attempt + 1))
        return None, why

    t0, raw, failures = time.time(), 0, []
    for i, cik in enumerate(ciks):
        for kind in kinds:
            path = os.path.join(cache, f"{kind}_{cik}.json.gz")
            if os.path.exists(path):
                continue
            body, why = get(URLS[kind].format(cik=cik))
            if body is None:
                failures.append(f"{kind} {cik}: {why}")
                continue
            raw += len(body)
            tmp = path + ".part"
            with gzip.open(tmp, "wb", compresslevel=6) as f:
                f.write(body)
            os.replace(tmp, path)          # never a half-written cache file
        if i % 100 == 0:
            print(f"{i}/{len(ciks)}  {time.time() - t0:.0f}s  {raw / 1e6:.0f} MB", flush=True)
    print(f"{len(ciks)} CIKs in {time.time() - t0:.0f}s, {raw / 1e6:.0f} MB of JSON; {len(failures)} failed", flush=True)
    for f in failures:
        print(f"  failed {f}", file=sys.stderr)
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
