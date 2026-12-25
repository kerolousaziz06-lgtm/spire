// ============================================================
// learn/vantage.ts — contextual explanations for Vantage (Phase 4C).
//
// Same rules as explain.ts: deterministic text from what the engines
// already produced (ratio metrics, reconciliation issues, DCF, LBO and
// peer statistics). Nothing is valued or rated here. An arithmetic
// relationship is never presented as an economic cause, nothing is
// recommended, and no threshold of this file's own judges a company.
// Banks and insurers are not read through industrial measures.
// ============================================================
import { STATE_LABEL, vfmt, type CompanyInput, type Metric, type ReconIssue } from '../analysis';
import { groupLabel, rateable, type FinancialGroup } from '../financialSector';
import { FAIR_BAND, type DcfValuation, type dcfSensitivity } from '../dcf';
import type { LboCompany } from '../lbo';
import { fmtPct, fmtPerShare } from '../format';
import type { ContextualExplanation, ExplanationKind, ExplanationPart, PeerContext } from './types';

const { pct, mult, money } = vfmt;
const part = (kind: ExplanationKind, text: string): ExplanationPart => ({ kind, text });
const explained = (...parts: ExplanationPart[]): ContextualExplanation => ({ status: 'explained', parts });
const withheld = (text: string): ContextualExplanation => ({ status: 'withheld', parts: [part('state', text)] });
const get = (ms: Metric[], key: string) => ms.find((m) => m.key === key);
const val = (ms: Metric[], key: string): number | null => get(ms, key)?.value ?? null;
const shown = (ms: Metric[], keys: string[]) => keys.map((k) => get(ms, k)).filter((m): m is Metric => !!m && m.state === 'available');
const list = (ms: Metric[]) => ms.map((m) => `${m.label} ${m.display}`).join(', ');
const absent = (ms: Metric[], keys: string[]): ExplanationPart[] =>
  keys.map((k) => get(ms, k)).filter((m): m is Metric => !!m && m.state !== 'available')
    .map((m) => part('state', `${m.label}: ${STATE_LABEL[m.state as 'na' | 'nm' | 'nd'].toLowerCase()}. ${m.reason ?? ''}`.trim()));
const financial = (group: FinancialGroup | null, what: string) =>
  withheld(`This company is ${groupLabel(group!)}. ${what} do not describe its health the way they describe an industrial company, so Spire offers no reading of them.`);

export function explainStatements(c: CompanyInput, issues: ReconIssue[]): ContextualExplanation {
  if (issues.some((i) => i.id === 'identity')) {
    return withheld('Assets, liabilities and shareholders’ equity do not reconcile here, so the statements cannot be tied together. The notice above gives the gap and what could account for it.');
  }
  const parts: ExplanationPart[] = [];
  const { totalAssets: a, totalLiabilities: l, shareholdersEquity: e, netIncome: ni, operatingCashFlow: ocf, capex } = c;
  if (a !== null && l !== null && e !== null) {
    parts.push(part('attribution', `Balance sheet: assets ${money(a)} = liabilities ${money(l)} + equity ${money(e)}, to within the 1% of assets Spire allows.`));
  }
  if (ni !== null && ocf !== null) {
    parts.push(part('result', `Income statement to cash: net income ${money(ni)}, operating cash flow ${money(ocf)}.`));
  }
  if (ocf !== null && capex !== null) {
    parts.push(part('attribution', `Operating cash flow ${money(ocf)} minus capital spending ${money(capex)} leaves ${money(ocf - capex)} of free cash flow.`));
  }
  if (parts.length === 0) return withheld('Enter balance-sheet or cash-flow figures to see how they connect.');
  parts.push(part('assumption', 'Dividends, share repurchases and other equity changes are not collected, so profit cannot be traced fully into equity.'));
  return explained(...parts);
}

export function explainStates(all: Metric[]): ContextualExplanation {
  const by = (s: Metric['state']) => all.filter((m) => m.state === s);
  const parts = (['na', 'nm', 'nd'] as const).flatMap((s) => {
    const ms = by(s);
    return ms.length ? [part('state', `${STATE_LABEL[s]} here: ${ms.map((m) => m.label).join(', ')}.`)] : [];
  });
  return explained(...(parts.length ? [...parts, part('assumption', 'Each row gives its own reason.')]
    : [part('result', 'Every ratio on this tab has a value.')]));
}

export function explainMargins(ms: Metric[], group: FinancialGroup | null): ContextualExplanation {
  const margins = shown(ms, ['grossMargin', 'operatingMargin', 'netMargin']);
  const returns = shown(ms, rateable(group) ? ['roa', 'roic', 'roe'] : ['roa', 'roe']);
  if (margins.length === 0 && returns.length === 0) return withheld('No margin or return has a value yet.');
  const parts: ExplanationPart[] = [];
  if (margins.length) parts.push(part('result', `${list(margins)}.`));
  const g = val(ms, 'grossMargin'), o = val(ms, 'operatingMargin'), n = val(ms, 'netMargin');
  if (g !== null && o !== null && o <= g) parts.push(part('attribution', `Operating costs account for ${((g - o) * 100).toFixed(1)} points of each sales dollar between gross and operating margin.`));
  if (o !== null && n !== null) {
    parts.push(part('attribution', n <= o
      ? `Interest, tax and other items account for ${((o - n) * 100).toFixed(1)} points between operating and net margin.`
      : `Net margin is ${((n - o) * 100).toFixed(1)} points above operating margin: items below operating income added more than they took.`));
  }
  if (returns.length) parts.push(part('result', `${list(returns)}.`));
  if (!rateable(group)) {
    parts.push(part('assumption', `This company is ${groupLabel(group!)}: gross margin and ROIC do not describe it, and returns are best compared with companies of the same kind.`));
  } else {
    const roe = val(ms, 'roe'), roic = val(ms, 'roic');
    if (roe !== null && roic !== null && roe > roic) {
      parts.push(part('interpretation', 'ROE above ROIC can reflect borrowing or a small equity base as well as operating results. The two use different profit and capital measures, so the gap is not all leverage.'));
    }
  }
  return explained(...parts, ...absent(ms, rateable(group) ? ['roic', 'roe'] : ['roe']));
}

export function explainGrowthPeers(ms: Metric[], group: FinancialGroup | null, peers: PeerContext | null): ContextualExplanation {
  if (!rateable(group)) return withheld(`Sector comparisons of margins are not offered for ${group === 'bank' ? 'banks' : 'insurers'}: the sector also holds companies with very different statements.`);
  if (!peers) return withheld('No published history or sector is on file for these figures. Fill a ticker to see them.');
  const parts: ExplanationPart[] = [];
  const { yoy, cagr3y } = peers;
  parts.push(yoy === null && cagr3y === null
    ? part('state', 'Revenue growth: not available for this company.')
    : part('result', `Revenue ${yoy !== null ? `changed ${pct(yoy)} in the latest fiscal year` : 'growth for the latest year is not available'}${cagr3y !== null ? `, and ${pct(cagr3y)} a year over three years` : ''}.`));
  const nm = get(ms, 'netMargin');
  const s = peers.netMargin;
  if (!peers.sector || !s) {
    parts.push(part('state', 'No sector comparison: fewer than three companies in the sector report a net margin, or no sector is on file.'));
  } else if (!nm || nm.value === null) {
    parts.push(part('state', 'No sector comparison: this company’s net margin has no value.'));
  } else {
    parts.push(part('result', `Net margin ${nm.display} against a ${peers.sector} median of ${pct(s.median)} (${s.n} other companies)${s.percentile !== null && !s.smallSample ? `, ${s.percentile}th percentile` : ''}.`));
    if (s.smallSample) parts.push(part('assumption', `A small sample of ${s.n}: it describes these companies, not the industry.`));
    else if (nm.health === 'bad' && nm.value > s.median) parts.push(part('interpretation', 'Rated weak against the general rule of thumb, yet above its sector median: a low margin can be normal for an industry.'));
    else if (nm.health === 'good' && nm.value < s.median) parts.push(part('interpretation', 'Rated strong against the general rule of thumb, yet below its sector median: that can be ordinary or weak for this sector.'));
  }
  parts.push(part('assumption', 'Growth and peer figures come from the published dataset, not from edits in the sidebar; the company’s margin is the one on screen.'));
  return explained(...parts);
}

export function explainLiquidity(ms: Metric[], group: FinancialGroup | null): ContextualExplanation {
  if (group === 'bank' || group === 'insurer') return financial(group, 'Current, quick and cash ratios');
  const have = shown(ms, ['currentRatio', 'quickRatio', 'cashRatio']);
  const gaps = absent(ms, ['currentRatio', 'quickRatio', 'cashRatio']);
  if (have.length === 0) return { status: 'withheld', parts: gaps.length ? gaps : [part('state', 'No liquidity ratio has a value yet.')] };
  const parts = [part('result', `${list(have)}.`)];
  const cur = val(ms, 'currentRatio'), quick = val(ms, 'quickRatio');
  if (cur !== null && quick !== null && cur >= 1 && quick < 1) {
    parts.push(part('interpretation', 'Current liabilities are covered only when inventory is counted, which can matter if stock is slow to turn into cash.'));
  } else if (cur !== null && cur < 1) {
    parts.push(part('interpretation', 'Current assets are below current liabilities. That can signal strain, or a business that is paid before it pays suppliers.'));
  }
  parts.push(part('assumption', 'One balance-sheet date; credit lines and the timing of bills are not shown.'));
  return explained(...parts, ...gaps);
}

export function explainSolvency(ms: Metric[], group: FinancialGroup | null): ContextualExplanation {
  if (group === 'bank' || group === 'insurer') return financial(group, 'Industrial debt ratios');
  const keys = ['debtToEquity', 'debtToAssets', 'interestCoverage'];
  const have = shown(ms, keys), gaps = absent(ms, keys);
  if (have.length === 0) return { status: 'withheld', parts: gaps.length ? gaps : [part('state', 'No leverage ratio has a value yet.')] };
  const parts = [part('result', `${list(have)}.`)];
  const cover = val(ms, 'interestCoverage');
  if (cover !== null && cover < 1) parts.push(part('interpretation', 'Operating income did not cover interest this period, which can indicate strain if it persists.'));
  if (get(ms, 'debtToEquity')?.state === 'nm' && have.length) parts.push(part('interpretation', 'Negative equity alone may not show distress; coverage and cash flow can say more about ability to pay.'));
  parts.push(part('assumption', 'Leases, pensions and repayment dates are not in these figures.'));
  return explained(...parts, ...gaps);
}

export function explainCashQuality(ms: Metric[], c: CompanyInput, group: FinancialGroup | null): ContextualExplanation {
  if (group === 'bank' || group === 'insurer') return financial(group, 'Cash conversion and free cash flow margin');
  const keys = ['cashConversion', 'fcfMargin'];
  const have = shown(ms, keys), gaps = absent(ms, keys);
  if (have.length === 0) return { status: 'withheld', parts: gaps.length ? gaps : [part('state', 'No cash measure has a value yet.')] };
  const parts = [part('result', `${list(have)}.`)];
  const conv = val(ms, 'cashConversion');
  if (conv !== null && c.operatingCashFlow !== null && c.netIncome !== null) {
    parts.push(part('attribution', `Operating cash flow ${money(c.operatingCashFlow)} against net income ${money(c.netIncome)}: a difference of ${money(c.operatingCashFlow - c.netIncome)}.`));
    parts.push(part('interpretation', conv < 1
      ? 'Less cash than profit may reflect working capital building up, or gains whose cash is counted under investing. One year is not a pattern.'
      : 'Cash at or above profit can reflect non-cash charges such as depreciation, or payment timing. One year is not a pattern.'));
  }
  return explained(...parts, ...gaps);
}

export function explainMultiples(ms: Metric[], group: FinancialGroup | null): ContextualExplanation {
  const keys = ['pe', 'evEbitda', 'pb', 'ps'];
  const have = shown(ms, keys), gaps = absent(ms, keys);
  if (have.length === 0) return { status: 'withheld', parts: gaps.length ? gaps : [part('state', 'No multiple has a value yet.')] };
  return explained(
    part('result', `${list(have)}.`),
    part('interpretation', 'A low multiple can reflect risk or earnings expected to shrink, not only a low price; a high one can reflect expected growth.'),
    part('assumption', rateable(group)
      ? 'Any rating beside a multiple is a rule of thumb across industries. It is not a view on whether these shares are cheap.'
      : `This company is ${groupLabel(group!)}: multiples are shown without a rating, and enterprise-value multiples do not apply.`),
    ...gaps);
}

export function explainDcf(v: DcfValuation, price: number | null): ContextualExplanation {
  const r = v.result;
  if (!r || r.state !== 'available') return withheld(`${STATE_LABEL[(r?.state ?? v.state) as 'na' | 'nm' | 'nd']}: ${r?.reason ?? v.reason ?? 'the valuation could not be run.'}`);
  const parts: ExplanationPart[] = [];
  if (r.intrinsicPerShare === null) parts.push(part('state', r.perShareReason ?? 'No value per share.'));
  else if (r.upside === null || price === null) parts.push(part('result', `Model value: ${fmtPerShare(r.intrinsicPerShare)} a share. ${r.priceReason ?? ''}`.trim()));
  else parts.push(part('result', `Model value ${fmtPerShare(r.intrinsicPerShare)} a share against a price of ${fmtPerShare(price)}: ${fmtPct(Math.abs(r.upside))} ${r.upside >= 0 ? 'above' : 'below'} the price.`));
  if (r.terminalShare !== null) parts.push(part('attribution', `${fmtPct(r.terminalShare, 0)} of enterprise value is the terminal value; the rest is the projected years.`));
  if (r.upside !== null) parts.push(part('interpretation', 'The gap can reflect your assumptions as much as any mispricing.'));
  parts.push(part('assumption', 'A model result on your assumptions, not a forecast or a recommendation.'));
  return explained(...parts);
}

export function explainFcfWacc(v: DcfValuation, a: { growth: number; discountRate: number; years: number }): ContextualExplanation {
  if (v.baseFcf === null) return withheld(v.reason ?? 'No starting cash flow is available.');
  const b = v.basis;
  const parts: ExplanationPart[] = [part('result', `Starting free cash flow ${money(v.baseFcf)}${v.baseSource === 'normalized' ? ', your own estimate' : ', from the statements'}. It is projected at ${fmtPct(a.growth)} a year and discounted at ${fmtPct(a.discountRate, 2)}.`)];
  if (v.baseSource === 'reported' && b && b.ocf !== null && b.capex !== null && b.afterTaxInterest !== null) {
    parts.push(part('attribution', `Operating cash flow ${money(b.ocf)} + after-tax interest ${money(b.afterTaxInterest)} − capital spending ${money(b.capex)} = ${money(v.baseFcf)}.`));
  }
  const last = v.result?.projected[v.result.projected.length - 1];
  if (last && v.result?.state === 'available') parts.push(part('result', `Year ${last.year} cash flow is ${money(last.fcf)}, worth ${money(last.discounted)} today.`));
  if (v.result && v.result.state !== 'available') parts.push(part('state', v.result.reason ?? 'No value can be formed from this.'));
  parts.push(part('assumption', 'WACC is your input; Spire does not estimate it from this company.'));
  return explained(...parts);
}

export function explainTerminal(v: DcfValuation, sens: ReturnType<typeof dcfSensitivity> | null): ContextualExplanation {
  const r = v.result;
  if (!r || r.state !== 'available' || !sens) return withheld(r?.reason ?? v.reason ?? 'No terminal value is available.');
  const cells = sens.grid.flat();
  const values = cells.flatMap((c) => (c.value === null ? [] : [c.value]));
  const parts: ExplanationPart[] = [part('result', `WACC is ${(r.spread * 100).toFixed(2)} points above terminal growth, so the terminal value is ${(r.terminalMultiple as number).toFixed(1)} times the final year’s cash flow${r.terminalShare !== null ? `, and ${fmtPct(r.terminalShare, 0)} of enterprise value` : ''}.`)];
  if (values.length) parts.push(part('result', `Across the grid, value per share runs from ${fmtPerShare(Math.min(...values))} to ${fmtPerShare(Math.max(...values))}.`));
  if (values.length < cells.length) parts.push(part('state', `${cells.length - values.length} grid cells have no value: WACC at or below terminal growth, or no meaningful value per share.`));
  parts.push(part('assumption', 'The range covers only the grid’s WACC and terminal growth steps; it is not the range of possible outcomes.'));
  return explained(...parts);
}

function noDeal(d: LboCompany): ContextualExplanation | null {
  return d.state !== 'available' || !d.result ? withheld(d.reason ?? 'No deal can be modelled from these figures.') : null;
}

export function explainLboReturns(d: LboCompany): ContextualExplanation {
  const st = noDeal(d); if (st) return st;
  const r = d.result!;
  if (r.returnsState !== 'available' || r.moic === null || r.irr === null) return withheld(r.returnsReason ?? 'Returns are not available.');
  const years = r.schedule.length;
  const parts = [part('result', r.wipedOut
    ? `${money(r.entryEquity)} invested returns nothing after ${years} years: a total loss in this model.`
    : `${money(r.entryEquity)} invested returns ${money(r.exitEquity)} after ${years} years: ${r.moic.toFixed(2)}× the money, or ${fmtPct(r.irr)} a year.`)];
  parts.push(part('assumption', 'A hypothetical deal: one cash flow in and one out, on the assumptions below. It is not an expected return.'));
  return explained(...parts);
}

export function explainLboFinancing(d: LboCompany): ContextualExplanation {
  const st = noDeal(d); if (st) return st;
  const r = d.result!;
  const su = r.sourcesUses!;
  const y1 = r.schedule[0];
  const parts = [part('result', su.sponsorEquity > 0
    ? `Debt provides ${fmtPct(su.newDebt / su.totalSources, 0)} of the money at closing (${mult(su.newDebt / (d.entryEbitda as number))} entry EBITDA).`
    : 'New debt covers the whole price and fees, so the sponsor invests nothing at closing.')];
  if (su.newDebt > 0) parts.push(part('result', `Year 1: interest ${money(y1.interest)} against ${money(y1.operatingCash)} of operating cash.`));
  const change = r.entryDebt - r.exitDebt;
  if (r.entryDebt > 0) parts.push(part('result', change >= 0 ? `Debt falls by ${money(change)} by exit, from ${money(r.entryDebt)}.` : `Debt grows by ${money(-change)} by exit: cash did not cover interest.`));
  if (!r.feasible) parts.push(part('state', `The company runs short of cash in year ${r.shortfallYear}, so the deal is infeasible as structured.`));
  parts.push(part('interpretation', 'Borrowing can magnify gains to equity and losses alike; a smaller equity cheque can also be lost entirely.'));
  return explained(...parts);
}

export function explainLboDrivers(d: LboCompany): ContextualExplanation {
  const st = noDeal(d); if (st) return st;
  const r = d.result!;
  const at = r.attribution;
  if (!at) return withheld(r.attributionReason ?? 'No split is available.');
  const items: [string, number][] = [['EBITDA growth', at.ebitdaGrowth], ['multiple change', at.multipleChange], ['net debt reduction', at.netDebtReduction], ['fees', at.fees]];
  const top = items.reduce((a, b) => (Math.abs(b[1]) > Math.abs(a[1]) ? b : a));
  const parts = [
    part('attribution', `${items.map(([n, v]) => `${n} ${money(v)}`).join(', ')}: together ${money(at.total)}.`),
    part('result', `The largest part by size is ${top[0]}.`),
  ];
  if (at.multipleChange > 0) parts.push(part('interpretation', 'Part of the gain assumes a higher price at exit than at entry, which may not happen.'));
  else if (at.multipleChange === 0) parts.push(part('interpretation', 'Exit and entry multiples match, so none of the gain can be traced to a higher price.'));
  parts.push(part('assumption', 'An exact split of the model’s arithmetic, not a cause of future performance.'));
  return explained(...parts);
}

export function explainSummary(rated: Metric[], upside: number | null, quality: 'good' | 'ok' | 'bad', why: string | null | undefined): ContextualExplanation {
  const strong = rated.filter((m) => m.health === 'good').length, weak = rated.filter((m) => m.health === 'bad').length;
  const parts = [part('result', `Quality: ${strong} strong and ${weak} weak among ${rated.length} rated ratios.`)];
  if (upside === null) parts.push(part('state', `Price: no judgement. ${why ?? ''}`.trim()));
  else parts.push(part('result', `Price: the model value is ${fmtPct(Math.abs(upside))} ${upside >= 0 ? 'above' : 'below'} the market price.`));
  if (upside !== null && quality === 'good' && upside < -FAIR_BAND) parts.push(part('interpretation', 'A strong business can still be expensive at its current price.'));
  if (upside !== null && quality === 'bad' && upside > FAIR_BAND) parts.push(part('interpretation', 'A low price may reflect real weaknesses the ratios show.'));
  parts.push(part('assumption', 'Neither side includes growth, industry position or risks outside the statements. Not a recommendation.'));
  return explained(...parts);
}

