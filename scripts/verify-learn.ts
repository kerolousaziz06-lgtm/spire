// ============================================================
// verify-learn.ts — the shared educational framework (Phase 4A).
//
//   npm run verify:learn
//
// Content model (K), contextual explanations against the authoritative
// calculation outputs (X), the four value states (S), legitimate zero and
// negative values (Z), the 5th-percentile explainer against the
// simulation (P), accessible disclosure markup (A), and the guarantees
// that explanations stay optional and never compute or mutate (G).
// ============================================================
import { readFileSync, readdirSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createHarness, EXIT_ABORTED } from './verify/harness';
import { assessProfitability, dupont, vfmt, SAMPLE_INPUT, type CompanyInput, type Metric } from '../src/lib/analysis';
import { runSimulation, quantileSorted, mulberry32, inBasis, modelFor, DEFAULT_SIM_STATE } from '../src/lib/montecarlo';
import { fmtMoney, fmtPct as pctOf } from '../src/lib/format';
import { CONCEPTS, RATING_NOTE } from '../src/lib/learn/concepts';
import { explainAllocation, explainCorrelation, explainDrawdown, explainFrontier, explainGrowth, explainInflation, explainMedian, explainMonteCarlo, explainProbLoss, explainRebalancing, explainRetirement, explainStress, explainVolatility } from '../src/lib/learn/portfolio';
import { computeFrontier, computeRiskProfile } from '../src/lib/risk';
import { correlationMatrix, type Holding } from '../src/lib/assets';
import { CRASH_EVENTS, replayCrash } from '../src/lib/crashes';
import { DEFAULT_ASSUMPTIONS, type Assumptions } from '../src/lib/settings';
import { DEFAULT_PLAN, projectPlan } from '../src/lib/retirement';
import { StressTest } from '../src/modules/StressTest';
import { countBelowQuantile, explainNetMargin, explainPercentile5, explainRoe, netMarginFormula, valueStateExplanation } from '../src/lib/learn/explain';
import type { ContextualExplanation } from '../src/lib/learn/types';
import { Disclosure, disclosureKey } from '../src/components/learn/Disclosure';
import { Explain } from '../src/components/learn/Explain';
import { HealthTab } from '../src/modules/HealthTab';

const MIN_ASSERTIONS = 182;
process.on('uncaughtException', (e) => { console.error(e); process.exit(EXIT_ABORTED); });
const h = createHarness();
const say = (name: string, ok: boolean, detail = '') => console.log(`  ${h.check(name, ok)}  ${name}${ok || !detail ? '' : `   [${detail}]`}`);

const prof = (c: CompanyInput) => {
  const ms = assessProfitability(c);
  const get = (k: string) => ms.find((m) => m.key === k) as Metric;
  return { nm: get('netMargin'), roe: get('roe'), roa: get('roa') };
};
const text = (e: ContextualExplanation) => e.parts.map((p) => p.text).join(' ');
const kinds = (e: ContextualExplanation) => e.parts.map((p) => p.kind);
const clean = (e: ContextualExplanation) => !/NaN|Infinity|undefined|null/.test(text(e)) && e.parts.every((p) => p.text.trim().length > 0);
const sentences = (s: string) => s.split(/(?<=[.!?])\s+(?=[A-Z“"(])/).filter(Boolean).length;

// ------------------------------------------------------------------
console.log('K  content model');
h.section('K  content');
{
  const fields = ['measures', 'calculation', 'highLow', 'limitations', 'assumptions', 'notNormalWhen'] as const;
  for (const c of Object.values(CONCEPTS)) {
    const bad = fields.filter((f) => !c[f] || sentences(c[f]) < 1 || sentences(c[f]) > 3);
    say(`${c.id}: all six content fields present, 1–3 sentences each`, bad.length === 0, bad.join(', '));
    say(`${c.id}: summary is one sentence of at most 30 words`, c.summary.split(/\s+/).length <= 30, c.summary);
    say(`${c.id}: "high or low" is hedged (can / may), never "means"`, /\b(can|may)\b/.test(c.highLow) && !/\bmeans\b/.test(c.highLow));
    const all = [c.summary, ...fields.map((f) => c[f]), c.tryThis ?? ''].join(' ');
    say(`${c.id}: no "always" or "never", no buy/sell advice`, !/\b(always|never|sell)\b|\bbuy\b(?!-and-hold)/i.test(all));
    say(`${c.id}: "try this" is an invitation, not a requirement`, !c.tryThis || !/\b(must|required|complete)\b/i.test(c.tryThis));
  }
  say('rated concepts carry the rule-of-thumb note; the percentile is not rated',
    CONCEPTS.netMargin.rated === true && CONCEPTS.roe.rated === true && !('rated' in CONCEPTS.percentile5) && /rules of thumb/.test(RATING_NOTE));
  // "Not normal when" must match the code's state rules (CALCULATION_SPEC §3).
  const st = (c: Partial<CompanyInput>) => prof({ ...SAMPLE_INPUT, ...c });
  say('net margin: revenue zero is "not defined" in code and in the content',
    st({ revenue: 0 }).nm.state === 'nd' && /zero \(the margin is not defined\)/.test(CONCEPTS.netMargin.notNormalWhen));
  say('net margin: negative revenue is "not meaningful" in code and in the content',
    st({ revenue: -5 }).nm.state === 'nm' && /negative \(not meaningful\)/.test(CONCEPTS.netMargin.notNormalWhen));
  say('ROE: zero and negative equity are "not meaningful" in code and in the content',
    st({ shareholdersEquity: 0 }).roe.state === 'nm' && st({ shareholdersEquity: -10 }).roe.state === 'nm'
    && /zero or negative: ROE is then not meaningful/.test(CONCEPTS.roe.notNormalWhen));
  say('the static formulas match the code: net margin = NI ÷ revenue, ROE = NI ÷ equity = DuPont product',
    (() => { const p = prof(SAMPLE_INPUT); const d = dupont(SAMPLE_INPUT)!;
      return p.nm.value === 94 / 391 && Math.abs((p.roe.value as number) - d.netMargin * d.assetTurnover * (d.equityMultiplier as number)) < 1e-12
        && /net income ÷ revenue/.test(CONCEPTS.netMargin.formula!) && /\(net income ÷ revenue\) × \(revenue ÷ assets\) × \(assets ÷ equity\)/.test(CONCEPTS.roe.formula!); })());
}

// ------------------------------------------------------------------
console.log('\nX  contextual explanations agree with the calculation outputs');
h.section('X  consistency');
{
  const p = prof(SAMPLE_INPUT);
  const e = explainNetMargin(p.nm, SAMPLE_INPUT);
  const cents = ((p.nm.value as number) * 100).toFixed(1);
  say('net margin: explained, quoting the metric’s own value as cents per dollar', e.status === 'explained' && text(e).includes(`${cents}¢`), text(e));
  say('net margin: quotes the inputs in force through the shared formatter',
    text(e).includes(vfmt.money(94)) && text(e).includes(vfmt.money(391)));
  const f = netMarginFormula(p.nm, SAMPLE_INPUT)!;
  say('net margin formula: the result is the metric’s display string, not a recomputation',
    f.result.display === p.nm.display && f.terms.map((t) => t.display).join('|') === `${vfmt.money(94)}|${vfmt.money(391)}` && f.operator === '÷');
  say('net margin: the rating sentence names the verdict and does not restate thresholds',
    text(e).includes(`“${p.nm.verdict}”`) && !/15%|5%/.test(e.parts.find((x) => x.kind === 'assumption')!.text));

  const d = dupont(SAMPLE_INPUT);
  const r = explainRoe(p.roe, p.roa, d);
  const share = ((p.roe.value as number) - (p.roa.value as number)) / (p.roe.value as number);
  say('ROE: the DuPont line quotes ROE, margin, turnover and multiplier as the engines give them',
    r.status === 'explained' && text(r).includes(`ROE ${p.roe.display} = net margin ${vfmt.pct(d!.netMargin)} × asset turnover ${vfmt.mult(d!.assetTurnover)} × equity multiplier ${vfmt.mult(d!.equityMultiplier!)}`), text(r));
  say('ROE: the attribution uses the ROA metric and the exact identity ROE − ROA',
    text(r).includes(p.roa.display) && text(r).includes(`${(((p.roe.value as number) - (p.roa.value as number)) * 100).toFixed(1)} percentage points`)
    && text(r).includes(`${Math.round(share * 100)}% of this ROE`), text(r));
  say('ROE: arithmetic and interpretation are separate parts, and the identity is labelled as not a cause',
    kinds(r).includes('attribution') && kinds(r).includes('interpretation') && /not why/.test(text(r)));
  // An assumption change moves the explanation the same way it moves the engine.
  const lev = { ...SAMPLE_INPUT, totalLiabilities: 330, shareholdersEquity: 35 };
  const p2 = prof(lev); const r2 = explainRoe(p2.roe, p2.roa, dupont(lev));
  const share2 = ((p2.roe.value as number) - (p2.roa.value as number)) / (p2.roe.value as number);
  say('ROE: less equity (same assets) raises ROE and the multiplier’s share, in the engine and the text alike',
    (p2.roe.value as number) > (p.roe.value as number) && share2 > share && text(r2).includes(`${Math.round(share2 * 100)}% of this ROE`) && text(r2) !== text(r));
  // The interpretation follows the multiplier's actual share.
  const at = (equity: number) => { const c = { ...SAMPLE_INPUT, shareholdersEquity: equity, totalLiabilities: 365 - equity };
    const q = prof(c); return explainRoe(q.roe, q.roa, dupont(c)); };
  const interp = (e: ContextualExplanation) => e.parts.filter((x) => x.kind === 'interpretation').map((x) => x.text).join(' ');
  say('ROE: a large share (equity 57 of 365) is read as mostly the multiplier', /Most of this ROE comes from the multiplier/.test(interp(r)));
  const low = at(300);
  say('ROE: a small share (equity 300 of 365) is not called leverage-driven', /return on assets itself/.test(interp(low))
    && !/depend on financing|Most of this ROE/.test(text(low)) && /18% of this ROE/.test(text(low)), text(low));
  say('ROE: the boundary is exactly half (assets twice equity is not "most")',
    /return on assets itself/.test(interp(at(182.5))) && /Most of this ROE/.test(interp(at(182))));
  const none = at(365);
  say('ROE: assets equal to equity: the multiplier adds nothing, and no leverage reading is offered',
    /adds nothing/.test(text(none)) && interp(none) === '' && !/% of this ROE/.test(text(none)), text(none));
  // Parts that do not reproduce the metric: nothing is attributed.
  const forged = explainRoe(p.roe, p.roa, { ...d!, roe: (d!.roe as number) * 1.01 });
  say('ROE: a breakdown that does not reproduce the metric is withheld, with no attribution or interpretation',
    forged.status === 'withheld' && !kinds(forged).some((k) => k === 'attribution' || k === 'interpretation'));
  const noRev = { ...SAMPLE_INPUT, revenue: null };
  const p3 = prof(noRev); const r3 = explainRoe(p3.roe, p3.roa, dupont(noRev));
  say('ROE without revenue: the value is still explained, the split is withheld with its reason',
    r3.status === 'explained' && !kinds(r3).includes('attribution') && /needs revenue and total assets/.test(text(r3)));
}

// ------------------------------------------------------------------
console.log('\nS  the four value states');
h.section('S  states');
{
  const na = prof({ ...SAMPLE_INPUT, revenue: null });
  const e = explainNetMargin(na.nm, { ...SAMPLE_INPUT, revenue: null });
  say('not available: "Not available: needs revenue." and nothing interpreted',
    e.status === 'withheld' && e.parts[0].text === 'Not available: needs revenue.' && kinds(e).every((k) => k === 'state'), text(e));
  const both = prof({ ...SAMPLE_INPUT, revenue: null, netIncome: null });
  say('not available, two inputs: both named in order',
    valueStateExplanation(both.nm)!.parts[0].text === 'Not available: needs net income and revenue.', valueStateExplanation(both.nm)!.parts[0].text);
  const nm = prof({ ...SAMPLE_INPUT, shareholdersEquity: -20 });
  const r = explainRoe(nm.roe, nm.roa, dupont({ ...SAMPLE_INPUT, shareholdersEquity: -20 }));
  say('not meaningful: the reason from the engine, no number, no interpretation',
    r.status === 'withheld' && r.parts[0].text.startsWith('Not meaningful: Shareholders') && !/\d/.test(text(r)) && kinds(r).every((k) => k === 'state'), text(r));
  const nd = prof({ ...SAMPLE_INPUT, revenue: 0 });
  say('not defined: "Not defined:" with the engine’s reason',
    valueStateExplanation(nd.nm)!.parts[0].text === 'Not defined: Revenue is zero, so a margin is not defined.');
  say('available: no state message', valueStateExplanation(prof(SAMPLE_INPUT).nm) === null);
  const bank = assessProfitability(SAMPLE_INPUT, { group: 'bank' }).find((m) => m.key === 'netMargin')!;
  const be = explainNetMargin(bank, SAMPLE_INPUT);
  say('an available but unrated value (a bank) says why there is no rating, and no rating sentence',
    be.status === 'explained' && /No rating is given/.test(text(be)) && !/rule of thumb/.test(text(be)), text(be));
}

// ------------------------------------------------------------------
console.log('\nZ  legitimate zero and negative values');
h.section('Z  zero and negative');
{
  const zero = { ...SAMPLE_INPUT, netIncome: 0 };
  const pz = prof(zero); const ez = explainNetMargin(pz.nm, zero);
  say('net income zero: margin 0 is a value, explained as break-even, not "not available"',
    pz.nm.state === 'available' && pz.nm.value === 0 && ez.status === 'explained' && /broke even/.test(text(ez)) && clean(ez), text(ez));
  const loss = { ...SAMPLE_INPUT, netIncome: -12 };
  const pl = prof(loss); const el = explainNetMargin(pl.nm, loss);
  say('net loss: explained as a loss per dollar, with no double minus sign',
    el.status === 'explained' && /a loss of about 3\.1¢ per \$1/.test(text(el)) && !/--|−-|-−/.test(text(el)) && clean(el), text(el));
  say('net loss: the interpretation is hedged and claims no cause', el.parts.some((p) => p.kind === 'interpretation' && /\bmay\b/.test(p.text) && /do not say which/.test(p.text)));
  const rl = explainRoe(pl.roe, pl.roa, dupont(loss));
  say('negative ROE on positive equity: explained; the multiplier "deepens the loss"; no share is claimed',
    rl.status === 'explained' && /deepens the loss/.test(text(rl)) && !/% of this ROE/.test(text(rl)) && text(rl).includes(pl.roe.display), text(rl));
  const rz = explainRoe(pz.roe, pz.roa, dupont(zero));
  say('ROE zero: "no return on assets for the equity multiplier to scale", no share', /no return on assets/.test(text(rz)) && !/% of this ROE/.test(text(rz)));
  say('every explanation is free of NaN, Infinity, undefined and null', [ez, el, rl, rz].every(clean));
}

// ------------------------------------------------------------------
console.log('\nP  the 5th percentile against the simulation');
h.section('P  percentile');
{
  const rand = mulberry32(7);
  let okCount = true;
  for (const n of [1, 2, 7, 20, 21, 1000, 5000, 10000]) {
    const xs = Array.from({ length: n }, () => rand()).sort((a, b) => a - b);
    const q = quantileSorted(xs, 0.05);
    // Paths ending below the quantile. When it is interpolated between two
    // paths, the lower one counts as below (it is, unless the two tie).
    const expect = xs.filter((x) => x < q || (!Number.isInteger((n - 1) * 0.05) && x <= xs[Math.floor((n - 1) * 0.05)])).length;
    if (countBelowQuantile(n, 0.05) !== expect) okCount = false;
  }
  say('countBelowQuantile matches quantileSorted on random samples (n = 1 … 10,000)', okCount);
  say('1,000 / 5,000 / 10,000 paths: 50 / 250 / 500 below', countBelowQuantile(1000, 0.05) === 50 && countBelowQuantile(5000, 0.05) === 250 && countBelowQuantile(10000, 0.05) === 500);

  const holdings = [{ assetId: 'us_stocks', dollars: 60000 }, { assetId: 'intl_stocks', dollars: 40000 }];
  const r1 = runSimulation({ holdings, years: 10, numPaths: 1000, seed: 11 });
  const e1 = explainPercentile5(r1, 'nominal');
  say('quotes the simulation’s own p5, path count and horizon', e1.status === 'explained'
    && text(e1).includes(`50 of 1,000 simulated paths ended below ${fmtMoney(r1.p5)}`) && text(e1).includes('after 10 years'), text(e1));
  const r2 = runSimulation({ holdings, years: 10, numPaths: 10000, seed: 11 });
  const e2 = explainPercentile5(r2, 'nominal');
  say('changing the path count changes the explanation with it (500 of 10,000; "noticeably" only at 1,000)',
    text(e2).includes(`500 of 10,000 simulated paths ended below ${fmtMoney(r2.p5)}`) && /noticeably/.test(text(e1)) && !/noticeably/.test(text(e2)));
  const change = r1.p5 / r1.startValue - 1;
  say('the comparison with the starting value has the right direction',
    change < 0 ? /below the \$/.test(text(e1)) : /above the \$/.test(text(e1)));
  const real = inBasis(r1, 'real');
  const er = explainPercentile5(real, 'real');
  say('today’s dollars: the real p5, the inflation used, and that the simulation is unchanged',
    text(er).includes(fmtMoney(real.p5)) && /in today’s dollars/.test(text(er)) && /simulation itself is unchanged/.test(text(er)) && real.p5 < r1.p5);
  const empty = runSimulation({ holdings: [], years: 10, numPaths: 1000, seed: 1 });
  const ee = explainPercentile5(empty, 'nominal');
  say('no holdings: withheld with what to do, no number', ee.status === 'withheld' && !/\d/.test(text(ee)) && /add assets/.test(text(ee)));
  const inv = explainPercentile5({ ...r1, state: 'invalid', reason: 'a correlation is outside −1…1' }, 'nominal');
  say('invalid assumptions: "Not defined" with the engine’s reason', inv.status === 'withheld' && /^Not defined: the simulation did not run \(a correlation/.test(text(inv)));
  say('assumption disclosure: normal markets, no fees, taxes, contributions or withdrawals',
    e1.parts.some((p) => p.kind === 'assumption' && /Normal markets only, with no fees, taxes, contributions or withdrawals/.test(p.text)));
}

// ------------------------------------------------------------------
console.log('\nQ  Portfolio Stress Test explanations against the engines');
h.section('Q  portfolio');
{
  const mix = [{ assetId: 'us_stocks', dollars: 50000 }, { assetId: 'nasdaq', dollars: 20000 }, { assetId: 'bonds', dollars: 20000 }, { assetId: 'cash', dollars: 10000 }];
  const one = [{ assetId: 'us_stocks', dollars: 10000 }];
  const A = DEFAULT_ASSUMPTIONS;
  const run = (hs: Holding[], extra: Partial<Assumptions> = {}, years = 10) =>
    runSimulation({ holdings: hs, years, numPaths: 1000, seed: 3, assumptions: { ...A, ...extra } });
  const r = run(mix), real = inBasis(r, 'real'), risk = computeRiskProfile(mix, A), ids = modelFor(mix, A).ids;
  const none = run([]), bad = { ...r, state: 'invalid' as const, reason: 'a correlation is outside −1…1' };

  // Allocation
  const al = explainAllocation(mix);
  say('allocation: holdings count and the largest share from the holdings', /4 holdings; the largest is .* at 50% of the total/.test(text(al)), text(al));
  say('allocation: exactly half is not "more than half"; above half is', /No single asset is more than half/.test(text(al))
    && /More than half/.test(text(explainAllocation([{ assetId: 'us_stocks', dollars: 51 }, { assetId: 'bonds', dollars: 49 }]))));
  say('allocation: one holding and none', /Everything is in one asset/.test(text(explainAllocation(one))) && explainAllocation([]).status === 'withheld');

  // Growth and median
  const g = explainGrowth(r, risk, null);
  say('growth: quotes the risk panel’s expected return and the simulation’s median CAGR',
    text(g).includes(pctOf(risk.expReturn)) && text(g).includes(pctOf(r.cagrMedian)) && /volatility/.test(text(g)), text(g));
  say('growth: today’s dollars adds the real rate', text(explainGrowth(r, risk, real.cagrMedian)).includes(pctOf(real.cagrMedian)));
  const cashOnly = [{ assetId: 'cash', dollars: 1000 }];
  const cr = run(cashOnly), ck = computeRiskProfile(cashOnly, A);
  say('growth: a mix with no volatility claims no volatility drag', ck.volatility === 0 && /no drag from swings/.test(text(explainGrowth(cr, ck, null))));
  say('growth: when median growth is not below the expected return, no drag is claimed',
    !/can reflect volatility/.test(text(explainGrowth({ ...r, cagrMedian: risk.expReturn + 0.01 }, risk, null))));
  const md = explainMedian(r, 'nominal');
  say('median: the simulation’s median and average, labelled a model outcome', text(md).includes(fmtMoney(r.median)) && text(md).includes(fmtMoney(r.meanFinal)) && /not a forecast/.test(text(md)));
  say('median: today’s dollars quotes the real median', text(explainMedian(real, 'real')).includes(`${fmtMoney(real.median)} in today’s dollars`));
  say('median: average equal to median claims no skew', !/pull it up/.test(text(explainMedian({ ...r, meanFinal: r.median }, 'nominal'))));

  // Simulation
  const mc = explainMonteCarlo(r, { overridden: [], repaired: false });
  say('simulation: paths, horizon, sample and rebalancing in force', /1,000 paths over 10 years, sample #3, rebalance yearly/.test(text(mc)) && /normal markets only/i.test(text(mc)));
  say('simulation: overrides and correlation repair are disclosed when present',
    /overrides are in force for/.test(text(explainMonteCarlo(r, { overridden: ['us_stocks'], repaired: true }))) && /adjusted to be mutually consistent/.test(text(explainMonteCarlo(r, { overridden: [], repaired: true }))));

  // Probability of loss
  const pl = explainProbLoss(r);
  say('loss: the counts are the engine’s probabilities times its paths',
    text(pl).includes(`${Math.round(r.probLoss * 1000)} of 1,000 paths ended below`) && text(pl).includes(`${Math.round(r.probRealLoss * 1000)} of 1,000 ended with less purchasing power`), text(pl));
  say('loss: zero is reported as no path, not as impossible', /not a guarantee/.test(text(explainProbLoss({ ...r, probLoss: 0 }))));
  say('loss: model odds are not real-world odds', /not real-world odds/.test(text(pl)));
  say('loss: no purchasing-power line at 0% inflation', !/purchasing power/.test(text(explainProbLoss(run(mix, { inflation: 0 })))));

  // Volatility and drawdown
  say('volatility: the risk panel’s own figure', text(explainVolatility(mix, risk)).includes(pctOf(risk.volatility)));
  say('volatility: none for cash, and withheld with nothing held', /no volatility/.test(text(explainVolatility(cashOnly, ck))) && explainVolatility([], risk).status === 'withheld');
  const dd = explainDrawdown(r);
  say('drawdown: the median and 95th percentile drawdowns, observed at year-ends',
    text(dd).includes(pctOf(r.medianMaxDrawdown)) && text(dd).includes(pctOf(r.p95MaxDrawdown)) && /within a year are not simulated/.test(text(dd)));
  say('drawdown: a one-year horizon says it shows little', /says little/.test(text(explainDrawdown(run(mix, {}, 1)))));

  // Frontier
  const f = computeFrontier(mix, 200, A), fr = explainFrontier(f);
  const better = f.cloud.filter((p) => p.ret >= f.current!.ret - 1e-12 && p.risk < f.current!.risk - 1e-12).length;
  say('frontier: your point and the count of samples at least as good with less risk', text(fr).includes(pctOf(f.current!.ret)) && text(fr).includes(pctOf(f.current!.risk))
    && text(fr).includes(better === 0 ? 'None of the' : `${better.toLocaleString('en-US')} of`), text(fr));
  say('frontier: not a recommendation, never "optimal"', /not a recommendation/.test(text(fr)) && !/optimal|best|should/i.test(text(fr)));
  say('frontier: withheld with fewer than two assets', explainFrontier(computeFrontier(one, 10, A)).status === 'withheld' && explainFrontier(computeFrontier([], 10, A)).status === 'withheld');

  // Correlation
  const M = correlationMatrix(ids), co = explainCorrelation(ids, M, false);
  const offs = M.flatMap((row, i) => row.filter((_, j) => j > i));
  say('correlation: quotes the lowest and highest pair of the matrix the engine uses',
    text(co).includes(`(${Math.min(...offs).toFixed(2)})`) && text(co).includes(`(${Math.max(...offs).toFixed(2)})`), text(co));
  say('correlation: held constant, and one asset is withheld', /held constant/.test(text(co)) && explainCorrelation(['us_stocks'], [[1]], false).status === 'withheld');

  // Rebalancing
  const bh = run(mix, { rebalancing: 'buyhold' }, 30);
  const rb = explainRebalancing(bh, ids, 'buyhold');
  const k = ids.reduce((b, _, i) => Math.abs(bh.medianFinalWeights[i] - bh.targetWeights[i]) > Math.abs(bh.medianFinalWeights[b] - bh.targetWeights[b]) ? i : b, 0);
  say('rebalancing: buy and hold reports the engine’s largest drift', text(rb).includes(`to a median of ${Math.round(bh.medianFinalWeights[k] * 100)}%`), text(rb));
  say('rebalancing: yearly and buy-and-hold read differently, neither preferred',
    /yearly rebalancing/.test(text(explainRebalancing(r, ids, 'annual'))) && !/better|best|should/i.test(text(rb) + text(explainRebalancing(r, ids, 'annual'))));
  say('rebalancing: one holding has nothing to rebalance', /nothing to rebalance/.test(text(explainRebalancing(run(one), ['us_stocks'], 'annual'))));

  // Inflation
  const inf = explainInflation(r, real);
  say('inflation: the same median in both bases, paths unchanged', text(inf).includes(fmtMoney(r.median)) && text(inf).includes(fmtMoney(real.median)) && /paths are identical/.test(text(inf)));
  const z = run(mix, { inflation: 0 });
  say('inflation: zero says the views match', /are the same/.test(text(explainInflation(z, inBasis(z, 'real')))));
  const neg = run(mix, { inflation: -0.01 });
  say('inflation: negative says today’s-dollar values are larger', /today’s-dollar values are the larger/.test(text(explainInflation(neg, inBasis(neg, 'real')))));

  // Stress
  const cs = CRASH_EVENTS.map((e) => replayCrash(mix, e, 'annual'));
  const deepest = cs.reduce((a, b) => (b.troughDrop > a.troughDrop ? b : a));
  const sx = explainStress(cs, null);
  say('stress: the deepest scenario from the engine’s results', text(sx).includes(deepest.event.name) && text(sx).includes(pctOf(deepest.troughDrop)));
  say('stress: the selected scenario when one is shown; hypothetical, no recovery, no probability',
    text(explainStress(cs, '2020')).includes(`The scenario shown is the ${cs[1].event.name}`) && /not market history, with no recovery modelled and no probability/.test(text(sx)));
  say('stress: cash does not fall; nothing held is withheld',
    /does not fall/.test(text(explainStress(CRASH_EVENTS.map((e) => replayCrash(cashOnly, e)), null))) && explainStress(CRASH_EVENTS.map((e) => replayCrash([], e)), null).status === 'withheld');

  // Retirement
  const links = { portfolioTotal: 100000, annualSavings: 12000, annualExpenses: 40000 };
  const ret = (patch: Partial<typeof DEFAULT_PLAN> = {}, hs = mix) => projectPlan(hs, A, { ...DEFAULT_PLAN, ...patch }, links, { seed: 3, numPaths: 1000 });
  const p = ret(), rt = explainRetirement(p), ok = Math.round(p.successRate * 1000);
  say('retirement: the engine’s success share as a count', text(rt).includes(`${ok.toLocaleString('en-US')} of 1,000 paths paid every withdrawal`) && /fell short/.test(text(rt)), text(rt));
  say('retirement: the median first shortfall year from the engine', text(rt).includes(`retirement year ${Math.round(p.medianFirstShortfallYear!)}`));
  say('retirement: sequence-of-returns is hedged', rt.parts.some((x) => x.kind === 'interpretation' && /\bmay\b/.test(x.text) && /Order can matter/.test(x.text)));
  say('retirement: all paths succeeding is not a guarantee', /not a guarantee/.test(text(explainRetirement(ret({ annualSpending: 100 })))));
  say('retirement: nothing to withdraw says nothing about risk', /says nothing about market risk/.test(text(explainRetirement(ret({ otherIncome: 1e6 })))));
  say('retirement: an empty portfolio is withheld with the engine’s reason', explainRetirement(ret({}, [])).status === 'withheld' && text(explainRetirement(ret({}, []))) === ret({}, []).reason);

  // Shared guarantees
  const states = [explainGrowth(none, risk, null), explainMedian(none, 'nominal'), explainMonteCarlo(none, { overridden: [], repaired: false }),
    explainProbLoss(none), explainDrawdown(none), explainRebalancing(none, [], 'annual'), explainInflation(none, none)];
  say('no simulation: every simulation explainer withholds, with no number', states.every((e) => e.status === 'withheld' && !/\d/.test(text(e))));
  say('invalid assumptions: "Not defined" with the engine’s reason', /^Not defined: .*correlation/.test(text(explainMedian(bad, 'nominal'))));
  const all = [al, g, md, mc, pl, explainVolatility(mix, risk), dd, fr, co, rb, inf, sx, rt];
  say('no NaN, Infinity or undefined in any explanation', all.every(clean));
  say('interpretations are hedged and never prescribe', all.flatMap((e) => e.parts).filter((x) => x.kind === 'interpretation')
    .every((x) => /\b(can|may)\b/.test(x.text) && !/\b(should|must|optimal|best)\b/i.test(x.text)));

  // Markup: every topic present, closed, and the page still renders.
  const noop = () => {};
  const page = renderToStaticMarkup(createElement(StressTest, { holdings: mix, onHoldings: noop, onResetHoldings: noop,
    sim: DEFAULT_SIM_STATE, onSim: noop, plan: DEFAULT_PLAN, onPlan: noop, planLinks: links }));
  const topics = ['Why the mix matters', 'Why the median?', 'Average vs compound growth', 'Inflation', 'Reading percentiles', 'What counts as a loss?',
    'How the simulation works', 'What these can’t tell you', 'Volatility', 'Drawdown', 'Rebalancing', 'Reading the trade-off', 'Why correlation matters', 'Why order of returns matters'];
  const found = [...page.matchAll(/<button[^>]*class="lx-trigger"[^>]*>(?:<span[^>]*>[^<]*<\/span>)?([^<]*)<\/button>/g)].map((m) => m[1].replace('&#x27;', '’'));
  say('Stress Test shows each topic once', found.length === topics.length && topics.every((t) => found.includes(t)), found.join(' | '));
  say('every Stress Test explanation starts closed with no body rendered', !/aria-expanded="true"/.test(page) && !page.includes('lx-body'));
}

// ------------------------------------------------------------------
console.log('\nA  accessible disclosure');
h.section('A  accessibility');
{
  const closed = renderToStaticMarkup(createElement(Disclosure, { label: 'How this works', about: 'net margin' }, createElement('p', null, 'SECRET')));
  const id = /aria-controls="([^"]+)"/.exec(closed)?.[1];
  say('a real button, type="button", collapsed by default', /<button[^>]*type="button"[^>]*aria-expanded="false"/.test(closed), closed);
  say('aria-controls names the panel, which is hidden', !!id && new RegExp(`<div id="${id.replace(/[:]/g, '\\:')}"[^>]*hidden`).test(closed), closed);
  say('closed: the explanation is not in the page at all', !closed.includes('SECRET'));
  say('the accessible name says what the trigger is about', /aria-label="How this works: net margin"/.test(closed));
  say('Escape is handled on the wrapper that holds the trigger, so it works while focus is on the button',
    readFileSync('src/components/learn/Disclosure.tsx', 'utf8').includes('<div className="lx" onKeyDown={onKey}>') && /<div class="lx"><button/.test(closed));
  const open = renderToStaticMarkup(createElement(Disclosure, { label: 'How this works', defaultOpen: true }, createElement('p', null, 'SECRET')));
  say('open: aria-expanded="true", panel visible, content present', /aria-expanded="true"/.test(open) && !/hidden=""/.test(open) && open.includes('SECRET'));
  say('Escape closes; other keys leave the state alone', disclosureKey('Escape', true) === false && disclosureKey('Enter', true) === true && disclosureKey('Tab', false) === false);
  const p = prof(SAMPLE_INPUT);
  const body = renderToStaticMarkup(createElement(Explain, { concept: CONCEPTS.netMargin, context: explainNetMargin(p.nm, SAMPLE_INPUT), formula: netMarginFormula(p.nm, SAMPLE_INPUT), defaultOpen: true }));
  say('the panel uses a definition list for the six fields and labels arithmetic apart',
    (body.match(/<dt>/g) ?? []).length === 6 && /Calculation<\/dt>/.test(body) && /Not normal when<\/dt>/.test(body));
  const rb = renderToStaticMarkup(createElement(Explain, { concept: CONCEPTS.roe, context: explainRoe(p.roe, p.roa, dupont(SAMPLE_INPUT)), defaultOpen: true }));
  say('ROE panel: "Arithmetic" and "What it can indicate" are labelled separately', /Arithmetic<\/span>/.test(rb) && /What it can indicate<\/span>/.test(rb));
}

// ------------------------------------------------------------------
console.log('\nG  optional, selective, and never a second engine');
h.section('G  guarantees');
{
  const page = renderToStaticMarkup(createElement(HealthTab, { input: SAMPLE_INPUT }));
  const triggers = page.match(/aria-label="How this works: [^"]+"/g) ?? [];
  say('Vantage Health shows exactly the two pilot triggers (net margin, ROE)',
    triggers.length === 2 && triggers.some((t) => /: Net margin"/.test(t)) && triggers.some((t) => /: Return on equity \(ROE\)"/.test(t)), triggers.join(' | '));
  say('every trigger starts closed and no explanation text is rendered until asked',
    !/aria-expanded="true"/.test(page) && !page.includes(CONCEPTS.roe.limitations) && !page.includes('Arithmetic'));
  say('the existing metric rows, meanings and DuPont card are still rendered', /Net margin/.test(page) && /The bottom line/.test(page) && /DuPont Breakdown/.test(page));

  const frozen = Object.freeze({ ...SAMPLE_INPUT });
  const p = prof(frozen);
  const before = JSON.stringify([p.nm, p.roe, p.roa]);
  explainNetMargin(Object.freeze(p.nm), frozen); explainRoe(Object.freeze(p.roe), Object.freeze(p.roa), dupont(frozen));
  say('explainers do not mutate the metrics or inputs they read', JSON.stringify([p.nm, p.roe, p.roa]) === before);

  // Static check: the learn layer imports types and formatters only, never
  // a calculation entry point.
  const dir = 'src/lib/learn';
  const src = readdirSync(dir).map((f) => readFileSync(`${dir}/${f}`, 'utf8')).join('\n')
    + readFileSync('src/components/learn/Explain.tsx', 'utf8') + readFileSync('src/components/learn/Disclosure.tsx', 'utf8');
  // Code only: comments may name the functions they describe.
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const engines = ['assessProfitability', 'assessLiquidity', 'assessLeverage', 'assessEfficiency', 'assessMultiples', 'dupont(',
    'valueCompany', 'lboForCompany', 'runSimulation', 'simulateModel', 'computeRiskProfile', 'quantileSorted(',
    'computeFrontier', 'replayCrash', 'projectPlan', 'runRetirement', 'projectPath', 'correlationMatrix('];
  const used = engines.filter((e) => code.includes(e));
  say('no calculation function is called from the learn layer (no second engine)', used.length === 0, used.join(', '));
  say('no network or model call in the learn layer (deterministic text only)', !/fetch\(|XMLHttpRequest|openai|anthropic/i.test(code));
  say('the comment stripper keeps code: the scan does see the learn layer’s own calls', code.includes('valueStateExplanation(') && code.includes('countBelowQuantile('));
}

const out = h.finish(MIN_ASSERTIONS);
console.log();
for (const l of out.lines) console.log(l);
process.exitCode = out.exitCode;
