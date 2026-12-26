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
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { FIELD_LABELS, type CompanyInput } from '../lib/analysis';
import type { BalanceDates } from '../lib/financialSector';
import { fetchTicker, fetchLoadedTickers, scaleToDisplayUnits, type FetchedCompany, type LoadedTicker } from '../lib/tickerFetch';
import { ageOf, describeAge, localToday } from '../lib/dates';
import { fmtPerShare } from '../lib/format';
import { useLatest } from '../lib/hooks';
import { useSelectOnFocus } from './selectOnFocus';
import './TickerFill.css';

/** Which company was chosen last, by ticker, preset or reset. */
export type CompanyChoice = {
  /** Counts the choices. A lookup that is no longer the newest is dropped. */
  newest: MutableRefObject<number>;
  /** Changes when the figures were replaced by something other than a lookup. */
  replaced: number;
};

type Props = {
  choice: CompanyChoice;
  onFill: (input: CompanyInput) => void;
  /** Handed over from the Screener. Filled once on arrival. */
  autoFill?: string | null;
  onAutoFilled?: () => void;
  /** Reports which company is now on screen, so Vantage can find its sector. */
  onTicker?: (ticker: string, sic: string | null, balanceDates: BalanceDates) => void;
};

export function TickerFill({ choice, onFill, autoFill, onAutoFilled, onTicker }: Props) {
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
  //
  // The newest choice wins: a second ticker does not wait for the first, and
  // an answer that arrives after a newer choice is dropped, failures included.
  async function fill(raw: string) {
    if (!raw.trim()) return;
    const mine = ++choice.newest.current;
    setBusy(true); setError(null); setGot(null); setShowDetail(false);
    const res = await fetchTicker(raw);
    if (mine !== choice.newest.current) return;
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
  // onAutoFilled clears the instruction in App as soon as it is taken up,
  // whatever comes of it: left set, a failing lookup would run again on every
  // later visit, and cleared late it could clear the Screener's next one.
  //
  // Declared BEFORE the early return below, because a hook after a
  // conditional return is a hook that sometimes does not run.
  useEffect(() => {
    if (available !== true || !autoFill) return;
    setTicker(autoFill);
    void fill(autoFill);
    onAutoFilled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFill, available]);

  // A preset or a reset put other figures below: the last lookup's name, note
  // and ticker no longer describe them, and one still running was overtaken.
  const seen = useRef(choice.replaced);
  useEffect(() => {
    if (seen.current === choice.replaced) return;
    seen.current = choice.replaced;
    setTicker(''); setBusy(false); setError(null); setGot(null); setShowDetail(false);
  }, [choice.replaced]);

  const focus = useSelectOnFocus();
  const input = useRef<HTMLInputElement>(null);

  // Hidden when no data service is reachable -- deployed without a
  // database, or running `npm run dev` without `npm run dev:api`. Vantage
  // is designed around typing the figures in; a lookup box that always
  // fails makes a working app look broken.
  if (available !== true) return null;

  async function run(e: React.FormEvent) {
    e.preventDefault();
    // Now, not when the company arrives: by then the next ticker may be half typed.
    if (input.current) focus.used(input.current);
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
          ref={input}
          className="tf-input"
          value={ticker}
          onChange={(e) => {
            focus.editing();
            // Upper-cased in place, so the caret stays where the user is typing.
            const el = e.currentTarget, caret = el.selectionStart;
            const upper = el.value.toUpperCase();
            if (upper !== el.value) { el.value = upper; el.setSelectionRange(caret, caret); }
            setTicker(upper);
          }}
          onKeyDown={focus.editing}
          placeholder="TICKER"
          aria-label="Ticker symbol"
          spellCheck={false}
          maxLength={10}
          list="tf-loaded"
          // Looking up a second company is the common case, and the field
          // keeps the previous ticker. Selecting it, on focus and again once
          // it has been sent (Enter leaves the focus here), makes typing
          // replace it: AAPL + NVDA was AAPLNVDA, a valid-looking ticker and
          // a 404 (audit V-06).
          {...focus.pointer}
          onFocus={(e) => focus.selectAll(e.currentTarget, ticker)}
        />
        <datalist id="tf-loaded">
          {loaded.map((t) => (
            <option key={t.ticker} value={t.ticker}>{t.name}</option>
          ))}
        </datalist>
        <button className="tf-btn" type="submit" disabled={!ticker.trim()}>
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
