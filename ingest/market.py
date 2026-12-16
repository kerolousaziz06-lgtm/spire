"""
market.py — the figures no filing contains: price, market cap, beta.

yfinance scrapes Yahoo's internal API. It is not an official feed and has
broken without warning before, so this module treats every response as
untrusted: it validates before returning, and returns None rather than a
half-populated row. A missing price makes Vantage skip a multiple and
M&A withhold a verdict, which is recoverable. A WRONG price is not -- it
sets the premium and drives the "offer below market price" check.

Usage:
    ./.venv/bin/python market.py AAPL MSFT          # report
    ./.venv/bin/python market.py --sql AAPL         # emit INSERTs
"""
from __future__ import annotations

import sys
from dataclasses import dataclass
from datetime import date, datetime, timezone

import yfinance as yf

# price x shares should reproduce market cap. Yahoo populates these fields
# from different places and they can disagree when the scrape is degraded,
# so a wide but finite band catches a broken response without tripping on
# ordinary rounding or an intraday lag.
RECONCILE_TOLERANCE = 0.02


@dataclass
class Quote:
    ticker: str
    as_of: date
    price: float
    market_cap: float | None
    shares_outstanding: float | None
    beta: float | None
    currency: str
    # Sector and industry are classification, not market data -- they
    # belong on `company`. They ride along here because .info already
    # contains them and re-fetching it separately would double the calls
    # against a scraped endpoint for nothing.
    sector: str | None = None
    industry: str | None = None
    note: str = ""


def _num(v) -> float | None:
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return None
    f = float(v)
    return f if f == f and f not in (float("inf"), float("-inf")) else None


def fetch(ticker: str) -> tuple[Quote | None, str]:
    """Return (quote, reason). quote is None whenever anything is off."""
    try:
        info = yf.Ticker(ticker).info or {}
    except Exception as e:                      # network, parse, rate limit
        return None, f"fetch failed: {type(e).__name__}: {e}"

    if not info:
        return None, "empty response (Yahoo may have changed shape)"

    if info.get("quoteType") not in (None, "EQUITY"):
        return None, f"not an equity: quoteType={info.get('quoteType')}"

    price = _num(info.get("currentPrice")) or _num(info.get("regularMarketPrice"))
    cap = _num(info.get("marketCap"))
    shares = _num(info.get("sharesOutstanding"))
    beta = _num(info.get("beta"))
    currency = (info.get("currency") or "").upper() or None

    if price is None or price <= 0:
        return None, "no usable price"
    # Market cap is optional: Salesforce returns none at all, and a price
    # with no cap is still worth having -- Vantage needs sharePrice, and a
    # missing cap only means /api/peers omits that row's multiples.
    if cap is not None and cap <= 0:
        cap = None
    if currency is None or len(currency) != 3:
        return None, f"unusable currency: {info.get('currency')!r}"

    note = ""
    if shares and shares > 0 and cap is not None:
        implied = price * shares
        drift = abs(implied - cap) / cap
        if drift > RECONCILE_TOLERANCE:
            # They disagree, and we cannot tell WHICH is wrong. The most
            # common cause is a dual-class structure: Atlassian's shares
            # figure counts one class while its market cap counts both,
            # putting them 37% apart -- there the cap is right and the
            # share count is partial. Elsewhere the reverse can hold.
            #
            # So keep the PRICE, which is directly observed and does not
            # depend on either, and drop the two that contradict each
            # other. Preferring one silently is how a wrong market cap
            # reaches an EV and then a multiple. shares_outstanding is in
            # any case taken from EDGAR downstream, not from here.
            note = (f"market cap and share count disagree by {drift:.1%} "
                    f"(dual-class or a degraded scrape); both dropped, "
                    f"price kept")
            cap, shares = None, None
        else:
            note = f"reconciles to {drift:.4%}"
    elif cap is None:
        note = "no market cap returned; price only"
    else:
        note = "no share count returned; reconciliation skipped"

    def _text(v):
        v = (v or "").strip() if isinstance(v, str) else None
        return v or None

    # The observation date is the quote's own time when Yahoo gives one
    # (regularMarketTime, epoch seconds): a Friday close fetched on Monday
    # is three days old, not current. Without it, the fetch date, as before.
    # A time in the future is not believed.
    fetched = datetime.now(timezone.utc).date()
    t = info.get("regularMarketTime")
    observed = fetched
    if isinstance(t, (int, float)) and t > 0:
        d = datetime.fromtimestamp(t, timezone.utc).date()
        if d <= fetched:
            observed = d

    return Quote(ticker.upper(), observed, price, cap,
                 shares, beta, currency,
                 _text(info.get("sector")), _text(info.get("industry")),
                 note), "ok"


def as_sql(q: Quote) -> str:
    def n(v): return "NULL" if v is None else repr(float(v))
    def t(v): return "NULL" if v is None else "'" + v.replace("'", "''") + "'"
    # Classification goes to `company`, which the EDGAR pass has already
    # created. COALESCE keeps a previously-known sector if a later scrape
    # comes back without one -- losing the classification would empty out
    # every sector median, and a stale sector is far better than none.
    company_update = (
        f"UPDATE company SET sector = COALESCE({t(q.sector)}, sector), "
        f"industry = COALESCE({t(q.industry)}, industry) "
        f"WHERE ticker = '{q.ticker}';\n"
    )
    return company_update + (
        "INSERT INTO market_data (ticker, as_of, price, market_cap, "
        "shares_outstanding, beta, currency) VALUES ("
        f"'{q.ticker}', '{q.as_of}', {n(q.price)}, {n(q.market_cap)}, "
        f"{n(q.shares_outstanding)}, {n(q.beta)}, '{q.currency}') "
        "ON CONFLICT (ticker, as_of) DO UPDATE SET "
        "price=EXCLUDED.price, market_cap=EXCLUDED.market_cap, "
        "shares_outstanding=EXCLUDED.shares_outstanding, "
        "beta=EXCLUDED.beta, fetched_at=NOW();"
    )


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if a != "--sql"]
    emit_sql = "--sql" in sys.argv
    if not args:
        sys.exit("usage: market.py [--sql] TICKER [TICKER ...]")

    failures = 0
    for t in args:
        q, reason = fetch(t)
        if q is None:
            failures += 1
            print(f"-- {t}: SKIPPED -- {reason}", file=sys.stderr)
            continue
        if emit_sql:
            print(as_sql(q))
        else:
            fmt = lambda v, d=0: f"{v:,.{d}f}" if v is not None else "n/a"
            print(f"{q.ticker}  as_of {q.as_of}  {q.currency}")
            print(f"   price       {fmt(q.price, 2)}")
            print(f"   market cap  {fmt(q.market_cap)}")
            print(f"   shares      {fmt(q.shares_outstanding)}")
            print(f"   beta        {q.beta if q.beta is not None else 'n/a'}")
            print(f"   {q.note}")
    if failures:
        print(f"-- {failures}/{len(args)} skipped", file=sys.stderr)
    # Every ticker failing is an upstream outage, not partial coverage.
    # Exiting 0 here used to hand psql an empty file and let the run go on
    # to export a dataset with no prices, market caps or sectors.
    # Partial coverage exits 0; validate_pipeline.py decides whether it is
    # enough to publish.
    if failures == len(args):
        sys.exit(f"market data: all {len(args)} fetches failed; nothing written")
