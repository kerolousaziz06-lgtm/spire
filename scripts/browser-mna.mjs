// ============================================================
// browser-mna.mjs -- M&A in a real browser (Phase 6C.2A.4, audit findings
// M-01 to M-04 and the ticker fields; CALCULATION_SPEC §7.4 to §7.6).
//
//   npm run build && npm run browser:mna   (serves dist/ itself)
//   node scripts/browser-mna.mjs http://localhost:5191   (against a dev server)
//   DIST=<dir> node scripts/browser-mna.mjs   (another build, e.g. one without the fix)
//
// Same rules as the other browser suites: Chrome from CHROME_PATH or a local
// install; every request leaving the server under test is blocked and fails
// the run; no timing delays, company files are held open and answered in a
// chosen order; on failure the screenshot, page and console go to
// ARTIFACT_DIR.
//
// Figures are worked by hand from the sample deal: 5 on 1 share at $50 buys
// 1 on 0.5 shares at $20, for $25, paid half in stock, 30% cash, 20% debt.
// ============================================================
import puppeteer from 'puppeteer-core';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { preview } from 'vite';
import { join } from 'node:path';

const ARTIFACTS = process.env.ARTIFACT_DIR ?? 'browser-artifacts';
const DIST = process.env.DIST ?? 'dist';
/** Run only the groups whose title contains this, while working on one of them. Never set in CI: the minimum below then fails the run. */
const ONLY = process.env.ONLY ?? null;
/** A run with fewer checks than this did not cover the module. */
const MIN_CHECKS = 152;
let server = null;
let BASE = process.argv[2];
if (!BASE) {
  if (!existsSync(join(DIST, 'index.html'))) { console.error(`No ${DIST}/: run \`npm run build\` first, or pass the URL of a running server.`); process.exit(2); }
  server = await preview({ build: { outDir: DIST }, preview: { port: 4229, strictPort: false, host: '127.0.0.1' } });
  BASE = server.resolvedUrls.local[0];
}
const ORIGIN = new URL(BASE).origin;
const CHROME = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium-browser', '/usr/bin/chromium']
  .find((p) => p && existsSync(p));
if (!CHROME) { console.error('No Chrome found. Set CHROME_PATH.'); process.exit(2); }

let passed = 0, failed = 0, section = 'start';
const failures = [];
const check = (name, ok, detail = '') => {
  if (ok === true) passed++; else { failed++; failures.push({ section, name, detail: String(detail) }); }
  console.log(`  ${ok === true ? 'PASS' : 'FAIL'}  ${name}${ok === true || detail === '' ? '' : `   [${detail}]`}`);
};
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
page.setDefaultTimeout(5000);
await page.setViewport({ width: 1440, height: 900 });
const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(String(e)));
const external = [];
await page.setRequestInterception(true);
// A test can hold company files open and answer them in any order.
const holding = new Set();
const held = new Map();
page.on('request', (r) => {
  const u = r.url();
  const t = u.match(/\/data\/companies\/(.+)\.json$/)?.[1];
  if (t && holding.has(t)) held.set(t, r);
  else if (u.startsWith('data:') || u.startsWith('blob:') || new URL(u).origin === ORIGIN) r.continue();
  else { external.push(u); r.abort(); }
});
// Every write to storage is counted from the first script on.
await page.evaluateOnNewDocument(() => {
  // A test can also make two companies arrive at the same instant: both files are read, then both are handed over together.
  window.__together = null;
  const json = Response.prototype.json;
  Response.prototype.json = async function () {
    const body = await json.call(this);
    if (window.__together && /\/data\/companies\/[^/]+\.json$/.test(this.url) && !this.url.endsWith('index.json')) await new Promise((go) => window.__together.push(go));
    return body;
  };
  window.__writes = [];
  const set = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) { window.__writes.push([k, v]); return set.call(this, k, v); };
});

// ---- helpers
const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const text = (sel) => page.$eval(sel, (e) => e.textContent.replace(/\s+/g, ' ').trim());
const raw = (key) => page.evaluate((k) => localStorage.getItem(k), key);
const store = async (key) => JSON.parse((await raw(key)) ?? 'null')?.data ?? null;
const put = (key, data) => page.evaluate((k, d) => localStorage.setItem(k, JSON.stringify({ version: 1, data: d })), key, data);
const writes = (key) => page.evaluate((k) => window.__writes.filter(([x]) => x === k).length, key);
const type = (s) => page.keyboard.type(s);
const press = async (k, n = 1) => { for (let i = 0; i < n; i++) await page.keyboard.press(k); await settle(); };
const paste = (s) => page.keyboard.sendCharacter(s); // one input event with the whole text, as a paste is
async function open(name) {
  await page.waitForSelector('.ed-module, nav[aria-label="Main navigation"]');
  if (!(await page.$('nav[aria-label="Main navigation"]'))) {
    await page.evaluate(() => [...document.querySelectorAll('.ed-module')].find((b) => b.textContent.includes('Economics')).click());
    await page.waitForSelector('nav[aria-label="Main navigation"]');
  }
  await page.click(`button[aria-label="${name}"]`);
  await settle();
}
const reload = async (name) => { await page.goto(BASE, { waitUntil: 'networkidle0' }); await open(name); };
const clickText = async (sel, label) => {
  const h = await page.evaluateHandle((s, l) => [...document.querySelectorAll(s)].find((b) => b.textContent.trim().replace(/^[+−]/, '').startsWith(l)) ?? null, sel, label);
  if (!h.asElement()) throw new Error(`no "${label}" in ${sel}`);
  await h.asElement().click(); await settle();
};
const save = async (name) => {
  mkdirSync(ARTIFACTS, { recursive: true });
  await page.screenshot({ path: join(ARTIFACTS, `${name}.png`), fullPage: true }).catch(() => {});
  writeFileSync(join(ARTIFACTS, `${name}.html`), await page.content().catch(() => ''));
};
/** One group of checks. A group that stops is a failure, and the next one still runs. */
async function group(title, fn) {
  if (ONLY && !title.includes(ONLY)) return;
  section = title;
  console.log(title);
  try { await fn(); }
  catch (e) { check(`${title}: ran to the end`, false, e?.message ?? e); await save(`mna-${failed}`); }
  holding.clear();
  for (const [t, r] of held) { held.delete(t); await r.continue().catch(() => {}); }
}

// ---- M&A
const DEAL = 'spire:mna.deal';
const ROLE = ['Acquirer', 'Target'];
const deal = () => store(DEAL);
const label = (i) => page.evaluate((n) => document.querySelectorAll('.mna-label')[n].value, i);
const labels = async () => [await label(0), await label(1)];
const derived = (i) => page.evaluate((n) => document.querySelectorAll('.mna-side')[n].querySelector('.mna-derived').textContent.replace(/\s+/g, ' ').trim(), i);
const note = () => page.evaluate(() => [...document.querySelectorAll('.mna-field')].find((f) => f.textContent.startsWith('Offer per share')).querySelector('.mna-field-note').textContent);
const result = () => text('.mna-result');
const breakeven = () => text('.mna-breakeven');
const num = async (l) => { const el = await page.$(`input[type="text"][aria-label^="${l}"]`); if (!el) throw new Error(`no field "${l}"`); return el; };
const shown = async (l) => (await num(l)).evaluate((e) => e.value);
/** Type over a figure and leave the field. '' clears it. */
async function put_(l, v) { const el = await num(l); await el.focus(); if (v === '') await page.keyboard.press('Backspace'); else await type(String(v)); await press('Tab'); }
const reset = async () => { await page.click('button.topbar-reset'); await settle(); };
const has = async (name, get, ...want) => { const t = await get(); check(name, want.every((w) => (w instanceof RegExp ? w.test(t) : t.includes(w))), t.slice(0, 400)); };
const hasNot = async (name, get, ...no) => { const t = await get(); check(name, no.every((w) => !(w instanceof RegExp ? w.test(t) : t.includes(w))), t.slice(0, 400)); };

// ---- the source menu of one side
const side = async (i) => (await page.$$('.mna-side'))[i];
const box = async (i) => (await side(i)).$('.mna-source-ticker input');
const openMenu = async (i) => {
  if (!(await box(i))) { await (await (await side(i)).$('.mna-source-btn')).click(); await settle(); }
  await page.waitForFunction((n) => document.querySelectorAll('.mna-side')[n].querySelector('.mna-source-ticker input'), {}, i);
};
const field = async (i) => { const el = await box(i); return el ? el.evaluate((e) => e.value) : null; };
const refusal = (i) => page.evaluate((n) => document.querySelectorAll('.mna-side')[n].querySelector('.mna-source-error, .mna-source-ticker + .mna-source-why')?.textContent ?? null, i);
/** Click the ticker field, type, and leave it unsent. */
const typeTicker = async (i, t) => { await openMenu(i); await (await box(i)).click(); await type(t); };
const send = async (i, t) => { await typeTicker(i, t); await page.keyboard.press('Enter'); };
const comesUp = (i, name) => page.waitForFunction((n, w) => document.querySelectorAll('.mna-label')[n].value.toUpperCase().includes(w), {}, i, name.toUpperCase()).then(() => settle()).then(() => true, () => false);
const refused = (i) => page.waitForFunction((n) => document.querySelectorAll('.mna-side')[n].querySelector('.mna-source-error, .mna-source-ticker + .mna-source-why'), {}, i).then(() => settle()).then(() => true, () => false);
const waitHeld = async (t) => {
  for (let i = 0; i < 120 && !held.has(t); i++) await settle();
  if (!held.has(t)) throw new Error(`${t} was never requested`);
};
const start = async (i, t) => { holding.add(t); await send(i, t); await waitHeld(t); };
/** Answer a held company file, and wait until the page has read it. */
async function answer(t, response = null) {
  const r = held.get(t); held.delete(t); holding.delete(t);
  const done = page.waitForResponse((x) => x.url().endsWith(`/${t}.json`));
  if (response) await r.respond(response); else await r.continue();
  await (await done).text().catch(() => {});
  await settle(); await settle();
}
// Filed figures, read from the data files here, not from the page.
const file = (t) => JSON.parse(readFileSync(`public/data/companies/${t}.json`, 'utf8'));
const figures = (t) => { const i = file(t).input; const b = (x) => (x === null ? null : x / 1e9); return { netIncome: b(i.netIncome), sharesOutstanding: b(i.sharesOutstanding), sharePrice: i.sharePrice }; };
/** The side holds this company's name and all three of its filed figures. */
const holds = async (i, t) => { const s = (await deal())[i ? 'target' : 'acquirer']; return s.label === file(t).name.slice(0, 40) || s.label === file(t).name ? JSON.stringify(s.company) === JSON.stringify(figures(t)) : false; };
const offer = async () => (await deal()).deal.offerPricePerShare;
const SAMPLE = { acquirer: { label: 'Acquirer', company: { netIncome: 5, sharesOutstanding: 1, sharePrice: 50 } }, target: { label: 'Target', company: { netIncome: 1, sharesOutstanding: 0.5, sharePrice: 20 } },
  deal: { offerPricePerShare: 25, pctStock: 0.5, pctCash: 0.3, pctDebt: 0.2, debtRate: 0.06, cashRate: 0.02, taxRate: 0.25, synergies: 0 } };
const stored = async (patch) => { await put(DEAL, { ...structuredClone(SAMPLE), ...patch }); await reload('M&A'); };

try {
  await page.goto(BASE, { waitUntil: 'networkidle0' });
  await page.evaluate(() => localStorage.clear());

  await group('The sample deal is unchanged', async () => {
    await reload('M&A');
    await has('+3.7% accretive, EPS $5.18 against $5.00', result, 'Accretive+3.7%', '$5.18', '$5.00');
    same('the premium', await note(), '25.0% premium to the market price');
    await has('EPS and multiples', async () => `${await derived(0)} ${await derived(1)}`, 'EPS $5.00', 'P/E 10.0×', 'Market cap $50.0B', 'EPS $2.00', 'P/E at offer 12.5×', 'Market cap $10.0B');
    await has('the breakeven price, with both directions', breakeven, '$31.50', 'Below this price EPS rises; above it, EPS falls');
  });

  await group('Premium and discount (M-01, M-04)', async () => {
    await reload('M&A'); await reset();
    for (const [o, want] of [[20, 'At the market price'], [15, '25.0% discount to the market price'], [1, '95.0% discount to the market price'], [25, '25.0% premium to the market price']]) {
      await put_('Offer per share', o);
      same(`$${o} for a $20 share`, await note(), want);
    }
    await put_('Target share price', '');
    await has('no market price: not available, with the reason', note, /not available/i, 'no market price');
    await hasNot('…and no percentage', note, /\d%/);
    same('…the figure is stored as missing, not 0', (await deal()).target.company.sharePrice, null);
    await has('…accretion does not use it and stays', result, 'Accretive+3.7%');
    await has('…market cap is not $0', () => derived(1), 'Market cap Not available');
    await clickText('.lx-trigger', 'Premium and consideration');
    await has('…the explanation agrees', () => text('.mna-deal'), 'No premium can be measured', 'no market price');
    await reload('M&A');
    same('…after a reload too', [await shown('Target share price'), (await deal()).target.company.sharePrice, /not available/i.test(await note())], ['', null, true]);
    await put_('Target share price', 0);
    await has('a market price of 0: not defined', note, /not defined/i, 'zero');
    await put_('Target share price', -20);
    same('a negative one is refused and the 0 stays', (await deal()).target.company.sharePrice, 0);
    await put_('Target share price', 20);
    same('entering a price brings the premium back', await note(), '25.0% premium to the market price');
  });

  await group('Losses and zeros (M-02)', async () => {
    await reload('M&A'); await reset();
    await put_('Target net income', -3);
    await has('the audit example: EPS −$6.00 kept, P/E not meaningful', () => derived(1), 'EPS -$6.00', 'P/E at offer Not meaningful');
    await has('…breakeven: none, because every offer lowers EPS', breakeven, 'None', 'every offer above zero lowers EPS');
    await hasNot('…no negative price', breakeven, /[-−]\$/);
    await has('…why the multiple is missing is said beside it', () => page.evaluate(() => document.querySelectorAll('.mna-side')[1].textContent), 'made a loss');
    await put_('Target net income', 0);
    await has('zero earnings: a genuine $0.00 EPS, P/E not defined', () => derived(1), 'EPS $0.00', 'P/E at offer Not defined');
    await put_('Annual synergies', 4);
    // 3 after tax ÷ 0.0635 ÷ 0.5 = 94.49
    await has('…with synergies of 4 there is a breakeven again: $94.49', breakeven, '$94.49');
    await put_('Annual synergies', 0); await put_('Target net income', -8);
    await has('a deal that ends in a loss: Dilutive −$7.82 per share, no percentage', result, 'Dilutive−$7.82 per share', 'pro-forma EPS is negative');
    await put_('Target net income', 1); await put_('Acquirer net income', -1);
    await has('a loss-making acquirer: the change in EPS, no verdict', result, 'EPS change+$0.85 per share', 'standalone EPS is zero or negative', '-$0.15', 'Where the EPS change comes from');
    await hasNot('…neither accretive nor dilutive', result, /Accretive|Dilutive/);
    await has('…its own P/E is not meaningful', () => derived(0), 'P/E Not meaningful');
    await has('…no breakeven without a positive base', breakeven, 'Not meaningful');
  });

  await group('Invalid and missing share counts', async () => {
    await reload('M&A'); await reset();
    for (const v of [0, -1]) { await put_('Target shares', v); same(`${v} is refused by the field`, (await deal()).target.company.sharesOutstanding, 0.5); }
    for (const [who, i] of [['acquirer', 0], ['target', 1]]) for (const [v, word] of [[0, 'Not defined'], [null, 'Not available']]) {
      await stored({ [who]: { label: ROLE[i], company: { ...SAMPLE[who].company, sharesOutstanding: v } } });
      await has(`${who} with ${v === null ? 'no' : 'zero'} shares: EPS ${word}, not $0.00`, () => derived(i), `EPS ${word}`);
      await hasNot('…no result is built on it', result, /Accretive|Dilutive|EPS change|Pro-forma/);
      await has('…and the share count is named', result, new RegExp(`${who}[^.]*share count`));
    }
    same('a missing count is a blank field', await shown('Target shares'), '');
    const el = await num('Target shares'); await el.focus(); await type('5'); await page.keyboard.press('Backspace'); await press('Tab');
    same('a digit typed and deleted leaves it missing', (await deal()).target.company.sharesOutstanding, null);
    await put_('Target shares', 0.5);
    await has('entering it completes the deal', result, 'Accretive+3.7%');
  });

  for (const i of [1, 0]) {
    const who = ROLE[i];
    await group(`${who} ticker: consecutive searches and editing`, async () => {
      await reload('M&A'); await reset();
      await send(i, 'ZZZZ');
      check('an unknown ticker is refused', await refused(i));
      await has('…saying the company on screen is unchanged', () => refusal(i), 'ZZZZ is not in the data set.', `still ${who}`);
      same('…with name and figures as they were', (await deal())?.[who.toLowerCase()] ?? SAMPLE[who.toLowerCase()], SAMPLE[who.toLowerCase()]);
      await typeTicker(i, 'DUK');
      same('click and type replaces the refused text', await field(i), 'DUK');
      await page.keyboard.press('Enter');
      check('…and loads', (await comesUp(i, 'DUKE')) && await holds(i, 'DUK'), await label(i));
      await send(i, 'ZZZZ'); await refused(i); await type('GILD');
      same('typing straight after a refused Enter replaces too', await field(i), 'GILD');
      await page.keyboard.press('Enter');
      check('…and loads', (await comesUp(i, 'GILEAD')) && await holds(i, 'GILD'), await label(i));
      await send(i, 'DUKX'); await refused(i);
      await press('ArrowRight'); await press('Backspace');
      same('an arrow key and Backspace correct one letter', await field(i), 'DUK');
      await (await box(i)).click();
      check('…a click then places the caret', await (await box(i)).evaluate((e) => e.selectionStart === e.selectionEnd));
      await page.keyboard.press('Enter');
      check('…and the corrected ticker loads', await comesUp(i, 'DUKE'));
      await typeTicker(i, 'GL'); await press('ArrowLeft'); await type('oog');
      same('lower-case letters typed in the middle stay there', await field(i), 'GOOGL');
      await (await box(i)).click({ count: 3 }); await paste('MSFT'); await page.keyboard.press('Enter');
      check('a pasted ticker loads', (await comesUp(i, 'MICROSOFT')) && await holds(i, 'MSFT'));
      const five = ['AAPL', 'KO', 'DUK', 'MSFT', 'GILD'];
      for (const t of five) await start(i, t);
      for (const t of five) await answer(t);
      check('five searches typed before any is answered: the last one is on screen', (await comesUp(i, 'GILEAD')) && await holds(i, 'GILD'), await label(i));
      const other = who === 'Target' ? 'acquirer' : 'target';
      same('…and the other company never moved', (await deal())[other], SAMPLE[other]);
    });

    await group(`${who} ticker: the newest choice wins`, async () => {
      await reload('M&A'); await reset();
      await start(i, 'DUK');
      await type('GILD');
      same('typing while DUK loads replaces the text', await field(i), 'GILD');
      await page.keyboard.press('Enter');
      check('…and GILD does not wait for DUK', (await comesUp(i, 'GILEAD')) && await holds(i, 'GILD'), await label(i));
      await answer('DUK');
      check('DUK arriving afterwards changes nothing', await holds(i, 'GILD'), await label(i));
      await start(i, 'DUK'); await start(i, 'MSFT');
      await answer('DUK');
      check('two held, oldest answered first: it is never shown', await holds(i, 'GILD'), await label(i));
      await answer('MSFT');
      check('…the newest is', await holds(i, 'MSFT'), await label(i));
      await start(i, 'DUK'); await send(i, 'GILD'); await comesUp(i, 'GILEAD');
      await answer('DUK', { status: 404, body: '' });
      await openMenu(i);
      same('an older request that fails afterwards shows no error', [await refusal(i), await holds(i, 'GILD')], [null, true]);
      await start(i, 'DUK'); await send(i, 'ZZZZ'); await refused(i);
      await answer('DUK');
      check('a newer ticker that fails still counts: DUK does not slip in under its message', (await holds(i, 'GILD')) && /ZZZZ/.test(await refusal(i)), `${await label(i)} ${await refusal(i)}`);
      await start(i, 'DUK'); await type('MS');
      await answer('DUK');
      same('a company arriving while the next ticker is typed leaves the typing alone', [await holds(i, 'DUK'), await field(i)], [true, 'MS']);
      await type('FT'); await page.keyboard.press('Enter');
      check('…which then loads', await comesUp(i, 'MICROSOFT'));
      await start(i, 'DUK');
      await clickText('.mna-source-item', 'Current Vantage');
      await answer('DUK');
      same('a company taken from the list while DUK loads stays', await label(i), 'Current Vantage company');
      await start(i, 'DUK'); await reset(); await answer('DUK');
      same('so does Reset deal', [await deal(), await box(i)], [SAMPLE, null]);
      await start(i, 'DUK'); await open('Vantage'); await answer('DUK'); await open('M&A');
      same('leaving M&A drops a lookup still running', await deal(), SAMPLE);
    });
  }

  await group('Both companies at once', async () => {
    await reload('M&A'); await reset();
    await start(0, 'MSFT'); await start(1, 'DUK');
    same('each field keeps its own text', [await field(0), await field(1)], ['MSFT', 'DUK']);
    await answer('DUK');
    check('the target arrives first: the acquirer is untouched and still loading', (await holds(1, 'DUK')) && (await label(0)) === 'Acquirer' && (await field(0)) === 'MSFT');
    await answer('MSFT');
    check('…then the acquirer: the target stays', (await holds(0, 'MSFT')) && await holds(1, 'DUK'), (await labels()).join(' / '));
    same('…and so does the offer that came with it', await offer(), figures('DUK').sharePrice);
    await send(0, 'ZZZZ'); await refused(0); await openMenu(1);
    same('a refusal on one side is not shown on the other', [await refusal(1), /ZZZZ/.test(await refusal(0))], [null, true]);
    await reset();
    await page.evaluate(() => { window.__together = []; });
    await send(0, 'GILD'); await send(1, 'KO');
    await page.waitForFunction(() => window.__together.length === 2);
    await page.evaluate(() => { const go = window.__together; window.__together = null; go.forEach((f) => f()); });
    await settle(); await settle();
    check('both arriving in the same instant: neither undoes the other', (await holds(0, 'GILD')) && await holds(1, 'KO'), (await labels()).join(' / '));
    same('…the page shows what is stored', await labels(), [(await deal()).acquirer.label, (await deal()).target.label]);
  });

  await group('Replacing the target (M-03)', async () => {
    await reload('M&A'); await reset();
    const kept = async () => { const d = await deal(); return { a: d.acquirer, ...d.deal, offerPricePerShare: null }; };
    await put_('Annual synergies', 2); await put_('Offer per share', 33);
    const before = await kept();
    await openMenu(1); await clickText('.mna-source-item', 'Current Vantage');
    const v = await store('spire:vantage.company') ?? null;
    const price = (await deal()).target.company.sharePrice;
    check('from the current Vantage figures: the offer starts at the new market price', price > 100 && (await offer()) === price && (v === null || v.sharePrice === price), `${await offer()} ${price}`);
    same('…so the page reads “At the market price”', await note(), 'At the market price');
    same('…acquirer, mix, rates, tax and synergies are kept', await kept(), before);
    await put_('Offer per share', 40); await send(1, 'DUK'); await comesUp(1, 'DUKE');
    same('from a ticker: the same rule', [await offer(), await note()], [figures('DUK').sharePrice, 'At the market price']);
    same('…and the same things kept', await kept(), before);
    // A saved company, and one without a price, made in Vantage.
    await page.evaluate(() => { const c = JSON.parse(localStorage.getItem('spire:vantage.company') ?? 'null')?.data; window.__c = c; });
    const base = { ...file('GILD').input };
    for (const k of Object.keys(base)) if (base[k] !== null && k !== 'sharePrice') base[k] /= 1e9;
    await put('spire:vantage.presets', [{ id: 'p1', name: 'Saved Gilead', savedAt: 1, input: base }, { id: 'p2', name: 'Private Co', savedAt: 2, input: { ...base, sharePrice: null } }]);
    await reload('M&A'); await put_('Offer per share', 40);
    await openMenu(1); await clickText('.mna-source-item', 'Saved Gilead');
    same('from a saved company: the same rule', [await label(1), await offer(), await note()], ['Saved Gilead', base.sharePrice, 'At the market price']);
    await openMenu(1); await clickText('.mna-source-item', 'Private Co');
    same('a target without a market price: the old offer is cleared, none is invented', [await label(1), await offer(), await shown('Offer per share')], ['Private Co', null, '']);
    await has('…and the page asks for one', result, 'no offer per share yet');
    await hasNot('…with no verdict', result, /Accretive|Dilutive/);
    await reload('M&A');
    same('…after a reload too', [await label(1), await offer()], ['Private Co', null]);
    await put_('Offer per share', 30);
    await has('an offer typed in completes the deal, still without a premium', async () => `${await result()} ${await note()}`, /Pro-forma EPS/, /not available/i);
    await put_('Target share price', 24);
    same('a market price typed in later does not move the offer', [await offer(), await note()], [30, '25.0% premium to the market price']);
    await put_('Target net income', 1); await put_('Rate on new debt', 7).catch(() => {});
    same('nor does any other edit', await offer(), 30);
    await openMenu(0); await clickText('.mna-source-item', 'Saved Gilead');
    same('nor does a new acquirer', [await label(0), await offer(), await label(1)], ['Saved Gilead', 30, 'Private Co']);
    await send(1, 'META'); await comesUp(1, 'META');
    same('a filing with a gap loads with that figure blank and the rest filled', [(await deal()).target.company, await shown('Target shares')], [figures('META'), '']);
    await has('…and says which', result, 'target’s share count is missing');
  });

  await group('Edits made while a target loads', async () => {
    await reload('M&A'); await reset();
    await start(1, 'DUK');
    await put_('Annual synergies', 3); await put_('Acquirer net income', 6);
    await page.focus('input[aria-label="Stock share of consideration"]'); await press('End');
    await answer('DUK');
    const d = await deal();
    same('synergies, the acquirer and the mix entered meanwhile are kept', [d.deal.synergies, d.acquirer.company.netIncome, d.deal.pctStock, await holds(1, 'DUK')], [3, 6, 1, true]);
  });

  await group('Financing sliders', async () => {
    await reload('M&A'); await reset();
    const mix = async () => { const d = (await deal()).deal; return [d.pctStock, d.pctCash, d.pctDebt]; };
    const move = async (name, key, n = 1) => { await page.focus(`input[aria-label="${name} share of consideration"]`); await press(key, n); };
    await move('Stock', 'End');
    same('all stock', await mix(), [1, 0, 0]);
    await has('…breakeven 1 ÷ 0.1 ÷ 0.5 = $20', breakeven, '$20.00');
    await move('Cash', 'End');
    same('all cash', await mix(), [0, 1, 0]);
    await has('…breakeven 1 ÷ 0.015 ÷ 0.5 = $133.33', breakeven, '$133.33');
    await move('Debt', 'End');
    same('all debt', await mix(), [0, 0, 1]);
    await has('…breakeven 1 ÷ 0.045 ÷ 0.5 = $44.44', breakeven, '$44.44');
    await move('Stock', 'End'); await move('Cash', 'Home'); await move('Cash', 'ArrowRight', 30);
    const [s, c, d] = await mix();
    same('stock and cash share the offer: the rest adds to 100%', Math.round((s + c + d) * 1e9) / 1e9, 1);
    await stored({ deal: { ...SAMPLE.deal, pctStock: 1, pctCash: 0, pctDebt: 0 } });
    await move('Debt', 'Home'); await move('Cash', 'ArrowRight', 30);
    const m = await mix();
    check('…with no rounding crumb left as debt or stock', m.every((x) => x === 0 || x > 1e-6), JSON.stringify(m));
    await move('Cash', 'End');
    const rate = (await page.$$('.mna-pct input'))[1]; await rate.focus(); await type('0'); await press('Tab');
    await has('all cash at a 0% return: the price does not matter, so no breakeven', breakeven, 'Not defined', 'every offer raises EPS');
  });

  await group('Financing rate experiment', async () => {
    await reload('M&A'); await reset(); await put_('Annual synergies', 0);
    const panel = () => text('[data-experiment="mna-rates"]');
    const before = await raw(DEAL);
    await clickText('.lx-trigger', 'Financing rate experiment');
    await has('the sample: +3.67% → +3.33%', panel, '+3.67% → +3.33%');
    await page.focus('#rx-mna-shock'); await press('End');
    await has('+500 bp: −0.09375 after tax ÷ 1.125 = −$0.083', panel, '−$0.083');
    same('the deal itself is not changed', await raw(DEAL), before);
    await put_('Target net income', -4.8);
    await has('a rate change that turns a small profit into a loss: dollars, and the true reason', panel, '$0.028 → −$0.056', 'pro-forma EPS is negative');
    await hasNot('…not a claim about the acquirer’s own EPS', panel, /standalone EPS is (not positive|zero|negative)/);
    await put_('Target net income', 1); await put_('Target share price', '');
    await has('no market price for the target: still valid', panel, '+3.67% →');
    await stored({ target: { label: 'Target', company: { ...SAMPLE.target.company, sharesOutstanding: null } } });
    await clickText('.lx-trigger', 'Financing rate experiment');
    await has('no share count: not calculated, with the reason', panel, 'Not calculated', 'share count is missing');
    await hasNot('…and no comparison', panel, '→');
    await stored({ deal: { ...SAMPLE.deal, pctDebt: 0, pctCash: 0.5 } });
    await clickText('.lx-trigger', 'Financing rate experiment');
    await has('no debt: valid, unchanged, and says so', panel, 'uses no new debt');
  });

  await group('Reload and saved deals', async () => {
    await stored({}); same('a deal stored before this phase opens as it was', [await deal(), await note()], [SAMPLE, '25.0% premium to the market price']);
    await has('…with the same result', result, 'Accretive+3.7%');
    await stored({ target: { label: 'Half filled', company: { netIncome: null, sharesOutstanding: 2, sharePrice: null } }, deal: { ...SAMPLE.deal, offerPricePerShare: null } });
    same('blank figures survive as blanks', [await label(1), await shown('Target net income'), await shown('Offer per share')], ['Half filled', '', '']);
    await has('…and each missing one is named', result, 'no offer per share yet', 'target’s net income is missing');
    await put(DEAL, { ...SAMPLE, target: { label: 'x', company: { netIncome: 'abc', sharesOutstanding: 1, sharePrice: 1 } } }); await reload('M&A');
    same('a damaged deal falls back to the sample', await labels(), ['Acquirer', 'Target']);
  });

  await group('375 px', async () => {
    await page.setViewport({ width: 375, height: 812 });
    await stored({ target: { label: 'Target', company: { ...SAMPLE.target.company, netIncome: -3, sharePrice: null } } });
    await has('states are shown in words', async () => `${await derived(1)} ${await note()} ${await breakeven()}`, 'Not meaningful', /not available/i, 'None');
    const wide = await page.evaluate(() => [...document.querySelectorAll('.mna-derived, .mna-field-note, .mna-breakeven, .mna-verdict, .mna-why')].filter((e) => { const r = e.getBoundingClientRect(); return r.right > innerWidth + 1 || e.scrollWidth > e.clientWidth + 1; }).map((e) => e.className));
    same('…and none runs off the screen', wide, []);
    await send(1, 'ZZZZ'); await refused(1); await typeTicker(1, 'DUK');
    same('the ticker field replaces refused text', await field(1), 'DUK');
    const menu = await page.evaluate(() => { const r = document.querySelector('.mna-source-menu').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; });
    check('the menu is on the screen', menu);
    await page.keyboard.press('Enter');
    check('…and loads', (await comesUp(1, 'DUKE')) && (await note()) === 'At the market price', await note());
    await page.setViewport({ width: 1440, height: 900 });
  });

  await group('Isolation and errors', async () => {
    check('nothing was requested from outside the server under test', external.length === 0, external.slice(0, 3).join(' '));
    const real = consoleErrors.filter((x) => !/404 \(Not Found\)/.test(x)); // the unknown tickers above
    check('no console errors during the whole session', real.length === 0, real.slice(0, 3).join(' | '));
  });
} catch (e) {
  failed++;
  failures.push({ section, name: 'aborted', detail: String(e) });
  console.error('ABORTED in', section, e);
} finally {
  if (failed > 0) {
    await save('mna-failure');
    writeFileSync(join(ARTIFACTS, 'mna-console.log'), [...consoleErrors, ...external.map((u) => `blocked ${u}`)].join('\n'));
    console.log(`\nFailures (artifacts in ${ARTIFACTS}/):`);
    for (const f of failures) console.log(`  [${f.section}] ${f.name}${f.detail ? `: ${f.detail}` : ''}`);
  }
  await browser.close();
  await server?.close();
}
if (passed + failed < MIN_CHECKS) { console.log(`only ${passed + failed} checks ran; at least ${MIN_CHECKS} are expected`); failed++; }
console.log(`\nbrowser checks ${passed + failed}   passed ${passed}   failed ${failed}`);
process.exit(failed === 0 ? 0 : 1);
