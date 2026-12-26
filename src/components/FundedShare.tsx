// ============================================================
// FundedShare.tsx — the share of simulated retirement paths that were
// fully funded, shown the same way in the Ledger and in MonteVue
// (CALCULATION_SPEC §6.4, audit L-03).
//
// Always in the neutral text colour. The two modules used to colour it by
// different cut-offs, so an 84% plan was green in one and amber in the
// other. Neither set had a source, and what share is enough depends on the
// person, so none replaces them. What a shortfall looks like is said in
// words beside it.
// ============================================================
import { fmtPct } from '../lib/format';
import './FundedShare.css';

/** `className` sets the size and spacing of the place it sits in, never a colour. */
export function FundedShare({ rate, className }: { rate: number; className: string }) {
  return <div className={`${className} funded-share tabular`}>{fmtPct(rate, 0)}</div>;
}
