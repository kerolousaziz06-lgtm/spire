// ============================================================
// SectorComps.tsx — this company's multiples against its sector.
//
// The sector BENCHMARK comes from SQL (sector_comps: PERCENTILE_CONT over
// every company in the sector). The company's OWN multiples come from
// multiples() on the live sidebar figures -- never from the stored export.
//
// That split is the point. Compare against stored figures and editing a
// field after filling would leave the comparison showing a number the
// analysis no longer uses: the heatmap bug, where the grid displayed raw
// correlations while the engine simulated with repaired ones.
//
// Works for hand-entered companies too. With no ticker there is no
// sector to infer, so the user picks one -- the input-driven design holds.
// ============================================================
import { useEffect, useMemo, useState } from 'react';
import { assessMultiples, type CompanyInput } from '../lib/analysis';
import type { FinancialGroup } from '../lib/financialSector';
import { loadScreenerData } from '../lib/screenerData';
import { descriptiveOnly, type ScreenerRow, type SectorComp } from '../lib/screener';
import { peerStats, percentileIn } from '../lib/peers';
import './SectorComps.css';

type Row = {
  label: string;
  mine: number | null;
  /** This company's multiple is not meaningful or not defined. */
  mineState: string | null;
  /** Companies behind the median; null when the export does not say. */
  eligible: number | null;
  /** 3 to 9 eligible, or a count the export does not give. */
  descriptiveOnly: boolean;
  median: number | null;
  q1?: number | null;
  q3?: number | null;
};

const x = (v: number | null) => (v === null || !Number.isFinite(v) ? '—' : v.toFixed(1) + '×');

/** Where a multiple sits against its sector, in words. A premium is not a
 *  verdict -- the market may be right to pay it -- so this says what the
 *  gap IS and leaves the judgement to the DCF below. */
// A median over 3 to 9 companies (or an unknown count) is descriptive:
// the gap is stated, without a tone, and labelled as a small sample
// (CALCULATION_SPEC §9.9). It is not "the industry".
function readGap(r: Row): { text: string; tone: string } | null {
  const { mine, median } = r;
  if (mine === null || median === null || median <= 0) return null;
  const gap = mine / median - 1;
  const pct = Math.round(Math.abs(gap) * 100);
  const base = Math.abs(gap) < 0.1 ? 'in line with the median'
    : gap > 0 ? `${pct}% premium to the median` : `${pct}% discount to the median`;
  if (r.descriptiveOnly) {
    return { text: `${base} · ${r.eligible === null ? 'peer count not in this dataset' : `small sample of ${r.eligible}`}, descriptive only`, tone: 'neutral' };
  }
  if (Math.abs(gap) < 0.1) return { text: 'in line with the sector', tone: 'ok' };
  return gap > 0
    ? { text: `${pct}% premium to the sector median`, tone: 'warn' }
    : { text: `${pct}% discount to the sector median`, tone: 'good' };
}



export function SectorComps({ input, ticker, group = null }: { input: CompanyInput; ticker: string | null; group?: FinancialGroup | null }) {
  const [sectors, setSectors] = useState<SectorComp[]>([]);
  const [sectorOf, setSectorOf] = useState<Record<string, string>>({});
  const [allRows, setAllRows] = useState<ScreenerRow[]>([]);
  const [picked, setPicked] = useState<string>('');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    loadScreenerData().then((d) => {
      if (d) {
        setSectors(d.sectors);
        setAllRows(d.rows);
        setSectorOf(Object.fromEntries(
          d.rows.filter((r) => r.sector).map((r) => [r.ticker, r.sector as string])));
      }
      setReady(true);
    });
  }, []);

  // A filled ticker decides the sector; otherwise the user's pick does.
  const inferred = ticker ? sectorOf[ticker] ?? '' : '';
  const sector = inferred || picked;
  const comp = sectors.find((s) => s.sector === sector) ?? null;

  const rows: Row[] = useMemo(() => {
    const live = Object.fromEntries(assessMultiples(input, { group }).map((m) => [m.key, m]));
    const mine = (k: string) => {
      const v = live[k]?.value;
      return typeof v === 'number' && Number.isFinite(v) ? v : null;
    };
    const mineState = (k: string) => {
      const st = live[k]?.state;
      return st === 'nm' ? 'n/m' : st === 'nd' ? 'n/d' : null;
    };
    const row = (label: string, k: string, sk: string, eligible: number | null,
      median: number | null, q1?: number | null, q3?: number | null): Row => ({
      label, mine: mine(k), mineState: mineState(k), eligible,
      descriptiveOnly: descriptiveOnly(comp, sk, eligible), median, q1, q3,
    });
    return [
      row('EV / EBITDA', 'evEbitda', 'ev_ebitda', comp?.with_ev_ebitda ?? null,
        comp?.ev_ebitda_median ?? null, comp?.ev_ebitda_q1 ?? null, comp?.ev_ebitda_q3 ?? null),
      row('Price / earnings', 'pe', 'pe', comp?.with_pe ?? null, comp?.pe_median ?? null),
      row('Price / sales', 'ps', 'ps', comp?.with_ps ?? null, comp?.ps_median ?? null),
    ];
  }, [input, comp, group]);

  // Industry peers (Phase 3I): the same three multiples over the companies
  // in this company's industry, computed from the Screener rows with the
  // sector statistics' rules (peers.ts). Only for a filled ticker: a
  // hand-entered company has no industry to infer. Shown only where at
  // least MIN_PEERS companies have the multiple.
  const industry = ticker ? allRows.find((r) => r.ticker === ticker)?.industry ?? null : null;
  const industryRows = useMemo(() => {
    if (!industry) return [];
    const peers = allRows.filter((r) => r.industry === industry && r.sector === sector);
    const keys: [string, 'ev_ebitda' | 'pe' | 'ps'][] = [['EV / EBITDA', 'ev_ebitda'], ['Price / earnings', 'pe'], ['Price / sales', 'ps']];
    return keys.flatMap(([label, k]) => {
      const vals = peers.map((r) => r[k]);
      const st = peerStats(vals);
      if (!st) return [];
      const base = rows.find((r) => r.label === label)!;
      return [{ ...base, eligible: st.n, descriptiveOnly: st.smallSample, median: st.median, q1: st.q1, q3: st.q3,
        pct: percentileIn(base.mine, vals) }];
    });
  }, [allRows, industry, sector, rows]);

  // No published universe means no benchmark to show. Render nothing
  // rather than a card of dashes that reads as a broken feature.
  if (!ready || sectors.length === 0) return null;

  return (
    <div className="sc">
      <div className="sc-head">
        <h3 className="sc-title">Against its sector</h3>
        {inferred ? (
          <span className="sc-sector">{inferred} · {comp?.companies ?? 0} companies</span>
        ) : (
          <select
            className="sc-pick"
            value={picked}
            onChange={(e) => setPicked(e.target.value)}
            aria-label="Compare against a sector"
          >
            <option value="">Choose a sector…</option>
            {sectors.map((s) => (
              <option key={s.sector} value={s.sector}>{s.sector} ({s.companies})</option>
            ))}
          </select>
        )}
      </div>

      {!comp ? (
        <p className="sc-note">
          {ticker && !inferred
            ? `${ticker} has no sector on file, so there is nothing to compare it against.`
            : 'Pick a sector to see where these multiples sit against real peers.'}
        </p>
      ) : (
        <>
          <table className="sc-table tabular">
            <thead>
              <tr><th></th><th>This company</th><th>Sector median</th><th>Peers</th><th>Middle half</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const g = readGap(r);
                return (
                  <tr key={r.label}>
                    <td className="sc-lab">{r.label}</td>
                    <td>{r.mineState ?? x(r.mine)}</td>
                    <td>{x(r.median)}</td>
                    <td className="sc-range">{r.eligible ?? '—'}</td>
                    <td className="sc-range">
                      {r.q1 != null && r.q3 != null ? `${x(r.q1)} – ${x(r.q3)}` : '—'}
                    </td>
                    {g && <td className={`sc-gap sc-gap--${g.tone}`}>{g.text}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {industryRows.length > 0 && (
            <table className="sc-table tabular" aria-label={`Against its industry: ${industry}`}>
              <thead>
                <tr><th>{industry}</th><th>This company</th><th>Industry median</th><th>Peers</th><th>Middle half</th></tr>
              </thead>
              <tbody>
                {industryRows.map((r) => {
                  const g = readGap(r);
                  return (
                    <tr key={r.label}>
                      <td className="sc-lab">{r.label}</td>
                      <td>{r.mineState ?? x(r.mine)}</td>
                      <td>{x(r.median)}</td>
                      <td className="sc-range">{r.eligible}</td>
                      <td className="sc-range">{x(r.q1 ?? null)} – {x(r.q3 ?? null)}</td>
                      {g && <td className={`sc-gap sc-gap--${g.tone}`}>
                        {g.text.replace('the sector', 'the industry')}{r.pct !== null ? ` · ${r.pct}th percentile of ${r.eligible}` : ''}
                      </td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          <p className="sc-foot">
            Medians, not means: multiples are right-skewed, and one company on 90× would drag
            an average above anything its peers trade at.
            {comp.with_ev_ebitda < comp.companies &&
              ` EV/EBITDA from ${comp.with_ev_ebitda} of ${comp.companies} — the rest have no usable EBITDA.`}
            {' '}A median from fewer than 10 companies is a small sample: it describes those peers, not the industry, and is not used to judge.
            {rows.some((r) => r.mineState === 'n/m') && ' n/m: this company\'s multiple is not meaningful (a loss, negative EBITDA or equity, or a bank or insurer); see the reasons above.'}
          </p>
        </>
      )}
    </div>
  );
}
