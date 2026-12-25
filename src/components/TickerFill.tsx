// ============================================================
// TickerFill.tsx — "fill this company from a ticker".
//
// Sits at the head of Vantage's sidebar. Typing a ticker replaces the
// figures below it; every field stays editable afterwards, so the
// input-driven design is unchanged -- it just starts populated.
//
// It reports what it could NOT fill as prominently as what it could. A
// blank field here is a deliberate withholding (a figure the filer
// stopped tagging, or one no filing contains), and saying so is what
// stops a user reading a blank as "the tool is broken".
// ============================================================
import { useEffect, useState } from 'react';
import { FIELD_LABELS, type CompanyInput } from '../lib/analysis';
import type { BalanceDates } from '../lib/financialSector';
import { fetchTicker, fetchLoadedTickers, scaleToDisplayUnits, type FetchedCompany, type LoadedTicker } from '../lib/tickerFetch';
import { ageOf, describeAge, localToday } from '../lib/dates';
import { fmtPerShare } from '../lib/format';
import { useLatest } from '../lib/hooks';
import './TickerFill.css';

type Props = {
  onFill: (input: CompanyInput) => void;
  /** Handed over from the Screener. Filled once on arrival. */
  autoFill?: string | null;
  onAutoFilled?: () => void;
  /** Reports which company is now on screen, so Vantage can find its sector. */
  onTicker?: (ticker: string, sic: string | null, balanceDates: BalanceDates) => void;
};

export function TickerFill({ onFill, autoFill, onAutoFilled, onTicker }: Props) {
  const [ticker, setTicker] = useState('');
  // As they are when the file has arrived, not when it was asked for.
  const latest = useLatest({ onFill, onTicker });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [got, setGot] = useState<FetchedCompany | null>(null);
  const [showDetail, setShowDetail] = useState(false);
  const [loaded, setLoaded] = useState<LoadedTicker[]>([]);
  // null = still asking. The control renders nothing until it knows a
  // database is actually there.
  const [available, setAvailable] = useState<boolean | null>(null);

  // Ask once what is available. Coverage is whatever the scheduled job has
  // ingested, and without this the field accepts anything and 404s on most
  // of it -- which reads as a broken tool rather than a partial database.
  useEffect(() => {
    fetchLoadedTickers().then((list) => {
      setLoaded(list);
      setAvailable(list.length > 0);
    });
  }, []);

  // ONE fetch path, shared by the form and by the Screener handoff. Two
  // copies would be two places to forget the unit scaling, and a company
  // arriving in raw dollars next to a sidebar working in billions is the
  // bug that made every filled figure unreadable the first time.
  async function fill(raw: string) {
    if (!raw.trim() || busy) return;
    setBusy(true); setError(null); setGot(null); setShowDetail(false);
    const res = await fetchTicker(raw);
    setBusy(false);
    if (!res.ok) { setError(res.error); return; }
    const scaled = scaleToDisplayUnits(res.company.input);
    setGot({ ...res.company, input: scaled });
    latest.current.onFill(scaled);
    const { totalAssets, totalLiabilities, shareholdersEquity } = res.company.asOf;
    latest.current.onTicker?.(res.company.ticker, res.company.sic, { totalAssets, totalLiabilities, shareholdersEquity });
  }

  // A ticker handed over from the Screener fills once on arrival.
  //
  // onAutoFilled fires whatever the outcome, including a failure: it
  // clears the instruction in App, and leaving it set would re-run the
  // same failing lookup on every later render of this module.
  //
  // Declared BEFORE the early return below, because a hook after a
  // conditional return is a hook that sometimes does not run.
  useEffect(() => {
    if (available !== true || !autoFill) return;
    setTicker(autoFill);
    void fill(autoFill).finally(() => onAutoFilled?.());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFill, available]);

  // Hidden when no data service is reachable -- deployed without a
  // database, or running `npm run dev` without `npm run dev:api`. Vantage
  // is designed around typing the figures in; a lookup box that always
  // fails makes a working app look broken.
  if (available !== true) return null;

  async function run(e: React.FormEvent) {
    e.preventDefault();
    void fill(ticker);
  }

  const filled = got
    ? Object.values(got.input).filter((v) => v !== null).length
    : 0;
  const total = got ? Object.keys(got.input).length : 0;

  return (
    <div className="tf">
      <form className="tf-row" onSubmit={run}>
        <input
          className="tf-input"
          value={ticker}
          onChange={(e) => setTicker(e.target.value.toUpperCase())}
          placeholder="TICKER"
          aria-label="Ticker symbol"
          spellCheck={false}
          maxLength={10}
          list="tf-loaded"
          // Looking up a second company is the common case, and the field
          // keeps the previous ticker. Select on focus so typing replaces
          // it instead of appending -- otherwise AAPL + NVDA becomes
          // AAPLNVDA, which is a valid-looking ticker and a 404.
          onFocus={(e) => e.currentTarget.select()}
        />
        <datalist id="tf-loaded">
          {loaded.map((t) => (
            <option key={t.ticker} value={t.ticker}>{t.name}</option>
          ))}
        </datalist>
        <button className="tf-btn" type="submit" disabled={busy || !ticker.trim()}>
          {busy ? '…' : 'Fill'}
        </button>
      </form>

      {error && <p className="tf-error">{error}</p>}

      {loaded.length > 0 && !got && !error && (
        <p className="tf-avail">{loaded.length} companies loaded</p>
      )}

      {got && (
        <div className="tf-result">
          <p className="tf-name">{got.name}</p>
          <p className="tf-count">
            {filled} of {total} figures filled
            {got.blanked.length > 0 && (
              <button
                className="tf-more"
                onClick={() => setShowDetail((s) => !s)}
                aria-expanded={showDetail}
              >
                {got.blanked.length} withheld {showDetail ? '−' : '+'}
              </button>
            )}
          </p>

          {got.price && <PriceLine value={got.price.value} asOf={got.price.asOf} />}
          {!got.price && got.priceNote && (
            <p className="tf-price tf-stale">{got.priceNote}</p>
          )}

          {showDetail && (
            <ul className="tf-blanked">
              {got.blanked.map((b) => (
                <li key={b.field}>
                  <span className="tf-field">{FIELD_LABELS[b.field]}</span>
                  <span className="tf-reason">{b.reason}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

// The price, its observation date, and its age TODAY. The age used to come
// from the file, frozen at 0 on the day it was exported, so the stale style
// could never appear (audit D2). A date after today is flagged rather than
// shown as fresh; a missing or malformed date never reaches here
// (reviveFetched drops the price).
function PriceLine({ value, asOf }: { value: number; asOf: string }) {
  const age = ageOf(asOf, localToday());
  const stale = age.kind !== 'ok' || age.stale;
  return (
    <p className={`tf-price${stale ? ' tf-stale' : ''}`}>
      {/* Each clause is its own nowrap span: at this tracking the line
          wraps, and it was splitting the date itself across two lines. */}
      <span>Price {fmtPerShare(value)}</span>{' · '}
      <span>as of {asOf}</span>{' · '}
      <span>
        {age.kind === 'ok' ? describeAge(age.days)
          : age.kind === 'future' ? 'date is after today'
          : 'date unreadable'}
      </span>
    </p>
  );
}
