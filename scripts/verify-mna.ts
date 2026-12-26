// ============================================================
// verify-mna.ts -- M&A financial states and target loading (Phase 6C.2A.4,
// audit M-01 to M-04; CALCULATION_SPEC §7).
//
//   npm run verify:mna
//
// P  premium and discount, and the words for them
// E  EPS and P/E with losses, zeros, and missing or invalid figures
// A  accretion: where a percentage is shown, withheld, and what stays
// B  breakeven offer price: five outcomes, by hand and by search
// U  valid deals are unchanged from the engine before this phase
// T  what loading a target replaces, keeps and clears; stored deals
// R  the financing rate experiment on the same states
// W  words: no advice, accretion is not value, both directions
//
// Expected values are worked by hand in the comments. The searches in B run
// the model itself at trial prices; they never use the closed form.
// ============================================================
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createHash } from 'node:crypto';
import { createHarness, EXIT_ABORTED } from './verify/harness';
import * as M from '../src/lib/mna';
import * as D from '../src/lib/learn/decisions';
import * as S from '../src/modules/Mna';
import { CONCEPTS } from '../src/lib/learn/concepts';
import { mulberry32 } from '../src/lib/montecarlo';
import { convertMnaState } from '../src/lib/units';
import { SAMPLE_INPUT, type CompanyInput } from '../src/lib/analysis';
import { dealRateScenario, DEFAULT_DEAL_RATE_ASSUMPTIONS } from '../src/lib/economics';
import { DealRatePanel } from '../src/components/economics/DealRateExperiment';

const MIN_ASSERTIONS = 111;
process.on('uncaughtException', (e) => { console.error(e); process.exit(EXIT_ABORTED); });
const h = createHarness();
const say = (name: string, ok: boolean, detail: unknown = '') => console.log(`  ${h.check(name, ok)}  ${name}${ok || detail === '' ? '' : `   [${typeof detail === 'string' ? detail : JSON.stringify(detail)}]`}`);
/** One group. A group that stops is a failure, and the next one still runs. */
const group = (t: string, fn: () => void) => { console.log(`\n${t}`); h.section(t); try { fn(); } catch (e) { say(`${t}: ran to the end`, false, String(e)); } };
const close = (a: unknown, b: number, tol = 1e-9) => typeof a === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

type C = M.MnaCompany; type Deal = M.MnaDeal;
// The sample deal: 5 on 1 share at $50 buys 1 on 0.5 shares at $20, for $25.
const A: C = { netIncome: 5, sharesOutstanding: 1, sharePrice: 50 };
const T: C = { netIncome: 1, sharesOutstanding: 0.5, sharePrice: 20 };
const DEAL: Deal = { offerPricePerShare: 25, pctStock: 0.5, pctCash: 0.3, pctDebt: 0.2, debtRate: 0.06, cashRate: 0.02, taxRate: 0.25, synergies: 0 };
const run = (a: Partial<C> = {}, t: Partial<C> = {}, d: Partial<Deal> = {}) => M.runMna({ ...A, ...a }, { ...T, ...t }, { ...DEAL, ...d });
const state = (r: M.MnaResult, k: string) => (r.withheld as Record<string, { state: string; reason: string }> | undefined)?.[k]?.state ?? 'available';
const reason = (r: M.MnaResult, k: string) => (r.withheld as Record<string, { state: string; reason: string }> | undefined)?.[k]?.reason ?? '';
const text = (e: { parts: { text: string }[] }) => e.parts.map((p) => p.text).join(' ');
const plain = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, '’').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const render = (a: Partial<C> = {}, t: Partial<C> = {}, d: Partial<Deal> = {}, more: object = {}) => plain(renderToStaticMarkup(createElement(S.Mna, {
  state: { acquirer: { label: 'Acquirer', company: { ...A, ...a } }, target: { label: 'Target', company: { ...T, ...t } }, deal: { ...DEAL, ...d } },
  onState: () => {}, onReset: () => {}, presets: [], currentCompany: SAMPLE_INPUT, ...more })));
const NUMBERLESS = /NaN|Infinity|undefined|null/;

group('P  premium and discount', () => {
  for (const [offer, market, want] of [[25, 20, 0.25], [20, 20, 0], [15, 20, -0.25], [1, 20, -0.95]] as const) {
    const r = run({}, { sharePrice: market }, { offerPricePerShare: offer });
    say(`$${offer} for a $${market} share is ${want * 100}%`, close(r.premium, want, 1e-12) && state(r, 'premium') === 'available', r.premium);
  }
  const missing = run({}, { sharePrice: null as never }), zero = run({}, { sharePrice: 0 }), negative = run({}, { sharePrice: -20 });
  say('a missing market price: not available, and never 0', missing.premium === null && state(missing, 'premium') === 'na', missing.premium);
  say('a zero market price: not defined', zero.premium === null && state(zero, 'premium') === 'nd', zero.premium);
  say('a negative market price: not meaningful, said to be invalid', negative.premium === null && state(negative, 'premium') === 'nm' && /cannot be negative/.test(reason(negative, 'premium')), reason(negative, 'premium'));
  say('…each with its own reason', new Set([missing, zero, negative].map((r) => reason(r, 'premium'))).size === 3);
  say('a missing or zero offer has no premium', [null, 0, -5, NaN].every((x) => run({}, {}, { offerPricePerShare: x as number }).premium === null));
  say('a missing market price does not block accretion, which never uses it', close(missing.accretion, 5.83125 / 1.125 / 5 - 1) && missing.issues.length === 0, missing.issues);

  const label = (offer: number | null, market: number | null) => D.describePremium(run({}, { sharePrice: market as number }, { offerPricePerShare: offer as number }));
  say('words: 25.0% premium to the market price', label(25, 20) === '25.0% premium to the market price', label(25, 20));
  say('words: at the market price', label(20, 20) === 'At the market price', label(20, 20));
  say('words: 25.0% and 95.0% discount to the market price', label(15, 20) === '25.0% discount to the market price' && label(1, 20) === '95.0% discount to the market price', [label(15, 20), label(1, 20)]);
  say('words: a difference too small to round is not called 0.0%', label(20.001, 20) === 'Less than 0.1% premium to the market price' && label(19.999, 20) === 'Less than 0.1% discount to the market price', [label(20.001, 20), label(19.999, 20)]);
  say('words: no percentage without a market price', [null, 0, -20].every((m) => !/%/.test(label(25, m)) && /^Premium: not (available|defined|meaningful)/i.test(label(25, m))), [null, 0, -20].map((m) => label(25, m)));
  for (const [offer, market] of [[25, null], [25, 0], [25, 20], [20, 20], [15, 20], [1, 20]] as const) {
    const r = run({}, { sharePrice: market as number }, { offerPricePerShare: offer });
    const e = text(D.explainPremium(r, offer, market as number)), page = render({}, { sharePrice: market as number }, { offerPricePerShare: offer });
    const want = r.premium === null ? /No premium can be measured/ : r.premium > 0 ? /above it/ : r.premium < 0 ? /below it/ : /equal to it/;
    say(`headline and explanation agree at $${offer} against ${market ?? 'no'} market price`, want.test(e) && page.includes(D.describePremium(r)) && !NUMBERLESS.test(e + page), e);
    say('…with no negative premium anywhere', !/[-−]\d[\d.]*% (premium|discount)/.test(page + e) && (r.premium !== null || !/\d% (premium|discount)/.test(page + e)));
  }
  say('a discount is not called cheap or good, a premium not bad', !/\b(good|bad|bargain|attractive|overpaying)\b/i.test([25, 20, 15, 1].map((o) => text(D.explainPremium(run({}, {}, { offerPricePerShare: o }), o, 20))).join(' ')));
});

group('E  EPS and P/E', () => {
  const loss = run({}, { netIncome: -3 });
  say('a target loss: EPS −$6.00 is kept, P/E at offer is not meaningful', close(loss.targetEps, -6) && loss.targetPeAtOffer === null && state(loss, 'targetPeAtOffer') === 'nm', [loss.targetEps, loss.targetPeAtOffer]);
  const zero = run({}, { netIncome: 0 });
  say('zero target earnings: EPS is a genuine 0, P/E is not defined', zero.targetEps === 0 && state(zero, 'targetEps') === 'available' && zero.targetPeAtOffer === null && state(zero, 'targetPeAtOffer') === 'nd');
  say('zero target earnings still give a pro-forma EPS: (5 − 0.16875) ÷ 1.125', close(zero.proFormaEps, (5 - 0.16875) / 1.125) && zero.verdict === 'dilutive');
  const noNi = run({}, { netIncome: null as never });
  say('missing target earnings: EPS and P/E not available, no pro-forma, the reason named', noNi.targetEps === null && state(noNi, 'targetEps') === 'na' && noNi.targetPeAtOffer === null && noNi.proFormaEps === null && noNi.accretion === null
    && noNi.issues.some((i) => i.severity === 'error' && /target’s net income is missing/.test(i.message)), noNi.issues);
  for (const [who, key] of [['acquirer', 'acquirerEps'], ['target', 'targetEps']] as const) {
    for (const [shares, st] of [[0, 'nd'], [-1, 'nm'], [null, 'na'], [NaN, 'na']] as const) {
      const bad = { sharesOutstanding: shares as number }, r = who === 'acquirer' ? run(bad) : run({}, bad);
      say(`${who} shares ${shares}: EPS is ${st}, never 0, and nothing is built on it`, r[key] === null && state(r, key) === st && r.proFormaEps === null && r.accretion === null && r.verdict === null && r.breakevenOfferPrice === null
        && r.issues.some((i) => i.severity === 'error'), [r[key], state(r, key), r.proFormaEps]);
    }
  }
  const ownLoss = run({ netIncome: -1 });
  say('an acquirer loss: EPS −$1.00 is kept, its P/E is not meaningful', close(ownLoss.acquirerEps, -1) && ownLoss.acquirerPe === null && state(ownLoss, 'acquirerPe') === 'nm');
  say('an acquirer without a price: P/E not available, and a stock deal needs it', run({ sharePrice: null as never }).acquirerPe === null && run({ sharePrice: null as never }).issues.some((i) => i.id === 'astock'));
  const cash = run({ sharePrice: null as never }, {}, { pctStock: 0, pctCash: 1 - 0.2 });
  // 12.5: cash 10 × 2% = 0.2, debt 2.5 × 6% = 0.15; 6 − 0.35 × 0.75 = 5.7375 on 1 share.
  say('…but a cash and debt deal does not: EPS 5.7375', close(cash.proFormaEps, 5.7375) && cash.issues.length === 0, [cash.proFormaEps, cash.issues]);
  for (const x of [null, 0, -4, NaN]) {
    const r = run({}, {}, { offerPricePerShare: x as number });
    say(`offer ${x}: no offer value, P/E, premium or result`, r.offerValue === null && r.targetPeAtOffer === null && r.premium === null && r.proFormaEps === null && r.accretion === null && r.issues.some((i) => i.id === 'offer' && i.severity === 'error'), [r.offerValue, r.targetPeAtOffer]);
  }
  say('every figure is a finite number, or withheld with a reason; never both', [run(), loss, zero, noNi, ownLoss, run({ sharesOutstanding: 0 }), run({}, { sharesOutstanding: null as never }), run({}, { sharePrice: 0 }), run({}, {}, { offerPricePerShare: null as never }), run({}, {}, { pctDebt: 0.9 })]
    .every((r) => (['acquirerEps', 'targetEps', 'acquirerPe', 'targetPeAtOffer', 'offerValue', 'premium', 'proFormaEps', 'epsChange', 'accretion', 'breakevenOfferPrice', 'breakevenSynergies'] as const)
      .every((k) => { const v = (r as Record<string, unknown>)[k]; return typeof v === 'number' ? Number.isFinite(v) && state(r, k) === 'available' : v === null && state(r, k) !== 'available' && reason(r, k).length > 15; })));

  const page = render({}, { netIncome: -3 });
  say('screen: a loss-making target shows EPS −$6.00, “Not meaningful” and no negative multiple', /EPS -\$6\.00/.test(page) && /P\/E at offer Not meaningful/.test(page) && !/[-−]\d[\d.]*×/.test(page), page.slice(0, 900));
  const noShares = render({}, { sharesOutstanding: null as never });
  say('screen: when earnings fall and shares rise, nothing "decides the sign"', /Earnings fall by \$3\.2B[^.]*(\.\d+B?[^.]*)*12\.5%\. Both lower EPS\./.test(page) && !/whichever grew faster/.test(page), page.slice(900, 1500));
  say('screen: a missing share count shows “Not available”, not $0.00', /EPS Not available/.test(noShares) && !/EPS \$0\.00/.test(noShares) && /target’s share count is missing/.test(noShares) && !NUMBERLESS.test(noShares));
  say('screen: blank and invalid states never print a non-number', [render({ netIncome: null as never }), render({ sharePrice: null as never }), render({}, { sharePrice: null as never }, { offerPricePerShare: null as never }), render({ sharesOutstanding: 0 }), render({}, { sharesOutstanding: -2 })].every((p) => !NUMBERLESS.test(p)));
});

group('A  accretion, and what remains without it', () => {
  // Acquirer loss of 1: pro-forma −1 + 1 − 0.16875 = −0.16875 on 1.125 = −0.15; change +0.85.
  const loss = run({ netIncome: -1 });
  say('negative standalone EPS: no percentage and no verdict, but EPS −1.00 → −0.15 and +0.85 are kept', loss.accretion === null && loss.verdict === null && state(loss, 'accretion') === 'nm' && close(loss.proFormaEps, -0.15) && close(loss.epsChange, 0.85), [loss.accretion, loss.proFormaEps, loss.epsChange]);
  const zero = run({ netIncome: 0 });
  say('zero standalone EPS: the percentage is not defined, the change is kept', zero.accretion === null && state(zero, 'accretion') === 'nd' && close(zero.epsChange, (1 - 0.16875) / 1.125));
  // Target loss of 8: 5 − 8 − 0.16875 = −3.16875 on 1.125 = −2.816667; change −7.816667.
  const under = run({}, { netIncome: -8 });
  say('a profit turned into a loss: dilutive, with the change in dollars and no percentage', under.accretion === null && under.verdict === 'dilutive' && state(under, 'accretion') === 'nm' && close(under.proFormaEps, -3.16875 / 1.125) && close(under.epsChange, -3.16875 / 1.125 - 5), [under.accretion, under.verdict, under.epsChange]);
  // All debt at 0%, target loss of 5: pro-forma exactly 0.
  const gone = run({}, { netIncome: -5 }, { pctStock: 0, pctCash: 0, pctDebt: 1, debtRate: 0 });
  say('pro-forma EPS of exactly 0 is a real −100%', close(gone.accretion, -1) && gone.verdict === 'dilutive' && gone.proFormaEps === 0, gone.accretion);
  say('the sample deal: +3.67% and +$0.1833', close(run().accretion, 5.83125 / 1.125 / 5 - 1) && close(run().epsChange, 5.83125 / 1.125 - 5) && run().verdict === 'accretive');
  say('the bridge still sums to the EPS change in every state', [run(), loss, zero, under, gone].every((r) => r.bridge && close(r.bridge.targetEarnings + r.bridge.synergies + r.bridge.financingCost + r.bridge.dilutionFromShares, r.proFormaEps! - r.acquirerEps!)));

  const lossPage = render({ netIncome: -1 }), underPage = render({}, { netIncome: -8 });
  say('screen: a loss-making acquirer keeps EPS −$1.00 → −$0.15, the change and the bridge', /-\$0\.15/.test(lossPage) && /\+\$0\.85/.test(lossPage) && /Where the EPS change comes from/.test(lossPage) && /standalone EPS is zero or negative|standalone EPS is negative/.test(lossPage) && !/Accretive|Dilutive/.test(lossPage), lossPage.slice(600));
  say('…and says that new shares alone shrink a loss per share', /spreads? (the|a) loss over more shares/.test(lossPage));
  say('screen: a profit turned into a loss reads Dilutive −$7.82 per share, no percentage', /Dilutive −\$7\.82 per share/.test(underPage) && !/Dilutive [-−]\d+\.\d+%/.test(underPage), underPage.slice(600));
  say('explanations match: the change is given, and why there is no percentage', /\$0\.85/.test(text(D.explainAccretion(loss, DEAL))) && /\$7\.82/.test(text(D.explainAccretion(under, DEAL))) && !/%/.test(text(D.explainAccretion(under, DEAL))));
});

group('B  breakeven offer price', () => {
  const kind = (r: M.MnaResult) => r.breakevenKind;
  const stock = { pctStock: 1, pctCash: 0, pctDebt: 0 }, cash = { pctStock: 0, pctCash: 1, pctDebt: 0 }, debt = { pctStock: 0, pctCash: 0, pctDebt: 1 };
  // Hand values. P* = (target NI + synergies × 0.75) ÷ (5 × stock ÷ 50 + (6% debt + 2% cash) × 0.75) ÷ 0.5 shares.
  for (const [name, t, d, want] of [
    ['mixed, the sample deal: 1 ÷ 0.0635 ÷ 0.5', {}, {}, 1 / 0.0635 / 0.5],
    ['all stock: 1 ÷ 0.1 ÷ 0.5 = $20', {}, stock, 20],
    ['all cash: 1 ÷ 0.015 ÷ 0.5', {}, cash, 1 / 0.015 / 0.5],
    ['all debt: 1 ÷ 0.045 ÷ 0.5', {}, debt, 1 / 0.045 / 0.5],
    ['all stock with synergies of 2: 2.5 ÷ 0.1 ÷ 0.5 = $50', {}, { ...stock, synergies: 2 }, 50],
    ['a loss of 1 with synergies of 4: 2 ÷ 0.1 ÷ 0.5 = $40', { netIncome: -1 }, { ...stock, synergies: 4 }, 40],
    ['zero earnings with synergies of 4: 3 ÷ 0.1 ÷ 0.5 = $60', { netIncome: 0 }, { ...stock, synergies: 4 }, 60],
    ['stock with free financing for the rest: 1 ÷ 0.05 ÷ 0.5 = $40', {}, { debtRate: 0, cashRate: 0 }, 40],
  ] as const) {
    const r = run({}, t, d);
    say(`finite, ${name}`, kind(r) === 'finite' && close(r.breakevenOfferPrice, want), [kind(r), r.breakevenOfferPrice, want]);
  }
  const lossT = run({}, { netIncome: -3 });
  say('the audit example, a loss of 3: no feasible price, no negative figure', kind(lossT) === 'notFeasible' && lossT.breakevenOfferPrice === null, lossT.breakevenOfferPrice);
  say('zero earnings and no synergies: breakeven would be $0, so no feasible price', kind(run({}, { netIncome: 0 })) === 'notFeasible');
  say('synergies that exactly cover the loss (3 = 4 × 0.75; 0.3 = 0.4 × 0.75 in floating point): not feasible', kind(run({}, { netIncome: -3 }, { synergies: 4 })) === 'notFeasible' && kind(run({}, { netIncome: -0.3 }, { synergies: 0.4 })) === 'notFeasible');
  const free = { ...cash, cashRate: 0 };
  say('no new shares and no financing cost: undefined, EPS does not depend on the price', [[1, 'raises'], [-3, 'lowers']].every(([ni, word]) => { const r = run({}, { netIncome: ni as number }, free); return kind(r) === 'undefined' && r.breakevenOfferPrice === null && new RegExp(`every offer ${word} EPS`).test(reason(r, 'breakevenOfferPrice')); }), reason(run({}, {}, free), 'breakevenOfferPrice'));
  say('…and with nothing added either: no unique price', kind(run({}, { netIncome: 0 }, free)) === 'notUnique');
  say('…also at a 100% tax rate, where interest costs nothing after tax', kind(run({}, {}, { ...debt, taxRate: 1 })) === 'undefined');
  say('a rounding crumb of stock in the mix is not a denominator', kind(run({}, {}, { pctStock: 5.5e-17, pctCash: 1, pctDebt: 0, cashRate: 0 })) === 'undefined');
  say('missing or invalid inputs: insufficient information', [run({}, { netIncome: null as never }), run({}, { sharesOutstanding: 0 }), run({ sharesOutstanding: null as never }), run({}, {}, { offerPricePerShare: null as never }), run({ sharePrice: null as never }), run({}, {}, { pctDebt: 0.9 })].every((r) => kind(r) === 'insufficient' && r.breakevenOfferPrice === null));
  say('no positive standalone EPS: undefined, since accretion has no base', [-1, 0].every((ni) => kind(run({ netIncome: ni })) === 'undefined'));

  // The model itself, by search: never the closed form.
  const change = (a: C, t: C, d: Deal, price: number) => { const r = M.runMna(a, t, { ...d, offerPricePerShare: price }); return r.proFormaEps! - r.acquirerEps!; };
  const rnd = mulberry32(6204);
  const count: Record<string, number> = {}; const wrong: unknown[] = [];
  for (let i = 0; i < 4000; i++) {
    const s = [0, 1, rnd()][i % 3], c = i % 5 === 0 ? 0 : (1 - s) * rnd();
    const a: C = { netIncome: 0.1 + rnd() * 20, sharesOutstanding: 0.1 + rnd() * 5, sharePrice: 2 + rnd() * 300 };
    const t: C = { netIncome: i % 11 === 0 ? 0 : rnd() * 8 - 3, sharesOutstanding: 0.05 + rnd() * 3, sharePrice: 1 + rnd() * 200 };
    const d: Deal = { offerPricePerShare: 1 + rnd() * 200, pctStock: s, pctCash: c, pctDebt: 1 - s - c, debtRate: i % 7 === 0 ? 0 : rnd() * 0.15, cashRate: i % 7 === 0 ? 0 : rnd() * 0.06, taxRate: rnd() * 0.5, synergies: i % 2 ? 0 : rnd() * 4 };
    const r = M.runMna(a, t, d), k = kind(r) ?? 'none'; count[k] = (count[k] ?? 0) + 1;
    const at = (p: number) => change(a, t, d, p), eps = r.acquirerEps!;
    let ok: boolean;
    if (k === 'finite') {
      const p = r.breakevenOfferPrice!;
      let lo = 0, hi = 1; while (at(hi) > 0 && hi < 1e15) hi *= 2;
      for (let n = 0; n < 200; n++) { const mid = (lo + hi) / 2; if (at(mid) > 0) lo = mid; else hi = mid; }
      ok = p > 0 && Math.abs(hi / p - 1) < 1e-7 && Math.abs(at(p)) < 1e-9 * eps && at(p * (1 - 1e-5)) > 0 && at(p * (1 + 1e-5)) < 0 && at(p / 2) > 0 && at(p * 2) < 0;
    } else if (k === 'notFeasible') ok = [1e-6, 0.01, 1, 50, 5000].every((p) => at(p) < 1e-12 * eps) && at(5000) < 0;
    else if (k === 'undefined') { const [x, y, z] = [0.01, 40, 4000].map(at); ok = Math.abs(x - y) < 1e-12 * eps && Math.abs(y - z) < 1e-12 * eps && x !== 0; }
    else if (k === 'notUnique') ok = [0.01, 40, 4000].every((p) => Math.abs(at(p)) < 1e-12 * eps);
    else ok = false;
    if (!ok && wrong.length < 3) wrong.push({ i, k, p: r.breakevenOfferPrice, a, t, d });
  }
  say(`4,000 seeded deals (seed 6204): at, just below and just above each breakeven, and at every price where none exists, the model agrees (${JSON.stringify(count)})`, wrong.length === 0, wrong);
  say('…and all four calculable outcomes were reached', ['finite', 'notFeasible', 'undefined', 'notUnique'].every((k) => (count[k] ?? 0) >= 5), count);
  // With a loss-making acquirer paying in stock, the direction reverses: −1.00 standalone, all stock, target loss of 0.5.
  say('why no threshold is shown for a loss-making acquirer: there a higher all-stock offer raises EPS', change({ ...A, netIncome: -1 }, { ...T, netIncome: -0.5 }, { ...DEAL, ...stock }, 80) > change({ ...A, netIncome: -1 }, { ...T, netIncome: -0.5 }, { ...DEAL, ...stock }, 20));

  const page = render({}, { netIncome: -3 }), ok = render();
  say('screen: the audit example shows no price, and says why', /Breakeven offer price None/.test(page) && /every offer above zero lowers EPS/.test(page) && !/-\$94/.test(page) && !/turns dilutive/.test(page), page.slice(900));
  say('screen: a finite breakeven gives both directions', /Breakeven offer price \$31\.50/.test(ok) && /Below this price EPS rises; above it, EPS falls/.test(ok), ok.slice(900));
});

group('U  valid deals are unchanged', () => {
  const KEYS = ['acquirerEps', 'targetEps', 'acquirerPe', 'targetPeAtOffer', 'offerValue', 'premium', 'mixSum', 'stockConsideration', 'cashConsideration', 'debtConsideration', 'newSharesIssued', 'newInterest', 'forgoneInterest', 'proFormaNetIncome', 'proFormaShares', 'proFormaEps', 'accretion', 'verdict', 'breakevenOfferPrice', 'breakevenSynergies'] as const;
  const rnd = mulberry32(6205), out: unknown[] = [];
  const sig = (x: unknown) => (typeof x === 'number' ? Number(x.toPrecision(12)) : x);
  for (let i = 0; i < 2000; i++) {
    const s = rnd(), c = rnd() * (1 - s);
    const r = M.runMna({ netIncome: 0.5 + rnd() * 20, sharesOutstanding: 0.1 + rnd() * 5, sharePrice: 5 + rnd() * 200 }, { netIncome: 0.1 + rnd() * 5, sharesOutstanding: 0.05 + rnd() * 2, sharePrice: 5 + rnd() * 100 },
      { offerPricePerShare: 5 + rnd() * 150, pctStock: s, pctCash: c, pctDebt: 1 - s - c, debtRate: rnd() * 0.1, cashRate: rnd() * 0.05, taxRate: rnd() * 0.4, synergies: rnd() * 2 });
    if (r.proFormaEps! <= 0) continue;
    out.push([KEYS.map((k) => sig(r[k])), Object.values(r.bridge!).map(sig), r.issues.map((x) => x.id + x.message)]);
  }
  const digest = createHash('sha256').update(JSON.stringify(out)).digest('hex').slice(0, 16);
  say(`every figure, verdict and warning of ${out.length} seeded profitable deals (seed 6205) equals the engine of 5fd5dc8`, digest === '002b7908a6cff307' && out.length > 1500, `${digest} ${out.length}`);
});

group('T  loading a target, and stored deals', () => {
  const st: S.MnaState = { ...S.DEFAULT_MNA, deal: { ...DEAL, offerPricePerShare: 33, synergies: 2, debtRate: 0.08 } };
  const next = S.withTarget(st, 'New', { netIncome: 4, sharesOutstanding: 2, sharePrice: 230 });
  say('replaced: the name, the three figures and the offer, which starts at the new market price', next.target.label === 'New' && next.target.company.sharePrice === 230 && next.deal.offerPricePerShare === 230 && D.describePremium(M.runMna(next.acquirer.company, next.target.company, next.deal)) === 'At the market price');
  say('kept: the acquirer, the mix, the rates, tax and synergies', JSON.stringify(next.acquirer) === JSON.stringify(st.acquirer) && JSON.stringify({ ...next.deal, offerPricePerShare: 33 }) === JSON.stringify(st.deal));
  for (const price of [null, 0, -3]) {
    const x = S.withTarget(st, 'Unlisted', { netIncome: 4, sharesOutstanding: 2, sharePrice: price });
    say(`cleared: with a market price of ${price} the old offer goes and none is invented`, x.deal.offerPricePerShare === null && x.target.label === 'Unlisted', x.deal.offerPricePerShare);
  }
  const acq = S.withAcquirer(st, 'Buyer', { netIncome: 9, sharesOutstanding: 3, sharePrice: 70 });
  say('a new acquirer leaves the target and the whole deal alone', acq.acquirer.label === 'Buyer' && JSON.stringify([acq.target, acq.deal]) === JSON.stringify([st.target, st.deal]));
  const input = (p: Partial<CompanyInput>): CompanyInput => ({ ...SAMPLE_INPUT, ...p });
  say('a company with a gap loads with that figure blank, never 0', JSON.stringify(S.companyFromInput(input({ sharesOutstanding: null, netIncome: 4, sharePrice: 9 }))) === JSON.stringify({ netIncome: 4, sharesOutstanding: null, sharePrice: 9 }));
  say('…one with none of the three does not load', S.companyFromInput(input({ sharesOutstanding: null, netIncome: null, sharePrice: null })) === null);

  const revive = (x: unknown) => S.reviveMna(JSON.parse(JSON.stringify(x)), S.DEFAULT_MNA);
  const blank = S.withTarget(st, 'Unlisted', { netIncome: null, sharesOutstanding: 2, sharePrice: null });
  say('a deal with blank figures survives a reload exactly', JSON.stringify(revive(blank)) === JSON.stringify(blank));
  say('a deal stored before this phase loads unchanged', JSON.stringify(revive(S.DEFAULT_MNA)) === JSON.stringify(S.DEFAULT_MNA));
  say('a damaged one is still rejected', [null, 5, {}, { ...st, deal: { ...st.deal, taxRate: null } }, { ...st, target: { label: 'x', company: { netIncome: 'a', sharesOutstanding: 1, sharePrice: 1 } } }, { ...st, target: { label: 'x', company: { netIncome: 1 } } }].every((x) => revive(x) === null));
  const unit = convertMnaState(blank as never, 'billions', 'millions') as unknown as S.MnaState;
  say('a unit change keeps blanks blank and converts the rest', unit.target.company.netIncome === null && unit.target.company.sharesOutstanding === 2000 && unit.deal.offerPricePerShare === null && unit.acquirer.company.netIncome === 5000, unit.target);
});

group('R  the financing rate experiment', () => {
  const go = (a: Partial<C> = {}, t: Partial<C> = {}, d: Partial<Deal> = {}, x = {}) => dealRateScenario({ acquirer: { ...A, ...a }, target: { ...T, ...t }, deal: { ...DEAL, ...d } }, { ...DEFAULT_DEAL_RATE_ASSUMPTIONS, ...x });
  const panel = (a: Partial<C> = {}, t: Partial<C> = {}, d: Partial<Deal> = {}, x = {}) => plain(renderToStaticMarkup(createElement(DealRatePanel, { deal: { acquirer: { ...A, ...a }, target: { ...T, ...t }, deal: { ...DEAL, ...d } }, assumptions: { ...DEFAULT_DEAL_RATE_ASSUMPTIONS, ...x }, onAssumptions: () => {} })));
  for (const [name, a, t, d] of [['missing target earnings', {}, { netIncome: null }, {}], ['missing target shares', {}, { sharesOutstanding: null }, {}], ['zero acquirer shares', { sharesOutstanding: 0 }, {}, {}], ['no offer', {}, {}, { offerPricePerShare: null }]] as const) {
    const o = go(a as never, t as never, d as never);
    say(`${name}: unavailable with the reason, no comparison`, o.state === 'unavailable' && o.reason.length > 60 && /Not calculated/.test(panel(a as never, t as never, d as never)) && !/→/.test(panel(a as never, t as never, d as never)), o);
  }
  const noPrice = go({}, { sharePrice: null as never });
  say('a missing market price for the target does not stop it: the premium plays no part', noPrice.state === 'ready' && close(noPrice.result.accretionChange, (5.8125 - 5.83125) / 1.125 / 5));
  const zeroDebt = go({}, {}, { pctDebt: 0, pctCash: 0.5 });
  say('a deal with no debt stays valid, with no change', zeroDebt.state === 'ready' && zeroDebt.result.reconciliation.engineEpsChange === 0 && zeroDebt.result.accretionChange === 0);
  // Target loss of 4.8: 5 − 4.8 − 0.16875 = 0.03125 before; +500 bp on 2.5 of debt costs 0.09375 after tax: −0.0625 after.
  const cross = go({}, { netIncome: -4.8 }, {}, { shockBp: 500 }), page = panel({}, { netIncome: -4.8 }, {}, { shockBp: 500 });
  say('a rate change that turns a profit into a loss: EPS in dollars, no percentage change', cross.state === 'ready' && close(cross.result.baseline.proFormaEps, 0.03125 / 1.125) && close(cross.result.scenario.proFormaEps, -0.0625 / 1.125) && cross.result.accretionChange === null && close(cross.result.reconciliation.engineEpsChange, -0.09375 / 1.125));
  say('…with the true reason, not a claim about the acquirer’s own EPS', /\$0\.028 → −\$0\.056/.test(page) && /pro-forma EPS is negative/.test(page) && !/standalone EPS is (not positive|zero or negative)/.test(page), page.slice(0, 700));
  const loss = panel({ netIncome: -1 });
  say('a loss-making acquirer: the reason given is its standalone EPS', /standalone EPS is (zero or )?negative/.test(loss) && /−\$0\.150 → −\$0\.167/.test(loss), loss.slice(0, 700));
  const rnd = mulberry32(6206); let bad = 0, n = 0;
  for (let i = 0; i < 1500; i++) {
    const s = rnd(), c = rnd() * (1 - s);
    const o = go({ netIncome: rnd() * 12 - 2 }, { netIncome: rnd() * 12 - 6 }, { pctStock: s, pctCash: c, pctDebt: 1 - s - c, offerPricePerShare: 1 + rnd() * 80 }, { shockBp: Math.round(rnd() * 500), passThrough: rnd(), cashPassThrough: rnd() });
    if (o.state !== 'ready') { bad++; continue; }
    const r = o.result, both = r.baseline.accretion !== null && r.scenario.accretion !== null; n++;
    if ((r.accretionChange !== null) !== both || (both && !close(r.accretionChange! * r.baseline.acquirerEps!, r.reconciliation.engineEpsChange, 1e-9)) || !close(r.scenario.epsChange! - r.baseline.epsChange!, r.reconciliation.epsChange, 1e-9)) bad++;
  }
  say(`${n} seeded deals (seed 6206), losses included: the change in accretion × standalone EPS equals the change in EPS, or accretion is withheld`, bad === 0 && n === 1500, { bad, n });
});

group('W  words', () => {
  const cases = [run(), run({ netIncome: -1 }), run({}, { netIncome: -3 }), run({}, { netIncome: -8 }), run({}, { sharePrice: null as never }), run({}, {}, { offerPricePerShare: 15 }), run({}, {}, { pctStock: 0, pctCash: 1, pctDebt: 0, cashRate: 0 }), run({}, { sharesOutstanding: null as never })];
  const all = cases.flatMap((r) => [D.explainPremium(r, 25, 20), D.explainFinancing(r, DEAL), D.explainAccretion(r, DEAL), D.explainSynergies(r, DEAL), D.explainModelLimits(r)]).map(text).concat(cases.flatMap((r) => r.issues.map((i) => i.message)), cases.flatMap((r) => Object.values(r.withheld ?? {}).map((w) => w!.reason)));
  say('no advice, score or judgement, and no non-number', !/\b(should|recommend|good deal|bad deal|great|worth buying|attractive|score)\b/i.test(all.join(' ')) && !NUMBERLESS.test(all.join(' ')));
  say('accretion is kept apart from value in both directions, whatever the result', cases.every((r) => { const t = text(D.explainAccretion(r, DEAL)); return /raise EPS and still cost more than it is worth/.test(t) && /lower EPS and still be worth its price/.test(t); }));
  say('the concept says so too', /destroy/.test(CONCEPTS.mnaEps.highLow) && /create/.test(CONCEPTS.mnaEps.highLow));
  say('the premium concept covers a discount and judges neither', /discount/.test(CONCEPTS.mnaPrice.summary + CONCEPTS.mnaPrice.highLow) && !/negative premium/.test(JSON.stringify(CONCEPTS.mnaPrice)));
});

const summary = h.finish(MIN_ASSERTIONS);
console.log('');
for (const l of summary.lines) console.log(l);
process.exit(summary.exitCode);
