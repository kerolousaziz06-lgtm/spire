// ============================================================
// browser-controls.mjs -- Ledger and Vantage controls in a real browser
// (Phase 6C.2A.3, audit findings L-01, L-02, L-03 and V-06;
// CALCULATION_SPEC §6.4 and §8.1.2).
//
//   npm run build && npm run browser:controls   (serves dist/ itself)
//   node scripts/browser-controls.mjs http://localhost:5191   (against a dev server)
//   DIST=<dir> node scripts/browser-controls.mjs   (another build, e.g. one without the fix)
//
// Same rules as the other browser suites: Chrome from CHROME_PATH or a local
// install; every request leaving the server under test is blocked and fails
// the run; no timing delays; on failure the screenshot, page and console go
// to ARTIFACT_DIR.
//
// Money amounts are worked by hand from the sample month (May 2026), not read
// back from the engine: income 10,334; spending 8,300 in the order Housing
// 3,400, Food 1,500, Travel 1,100, Shopping 700, Transport 640, Bills 485,
// Health 285, Other 190; saved 2,034. April is saved at 1,515.
// ============================================================
import puppeteer from 'puppeteer-core';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { preview } from 'vite';
import { join } from 'node:path';

const ARTIFACTS = process.env.ARTIFACT_DIR ?? 'browser-artifacts';
const DIST = process.env.DIST ?? 'dist';
/** Run only the groups whose title contains this, while working on one of them. Never set in CI: the minimum below then fails the run. */
const ONLY = process.env.ONLY ?? null;
/** A run with fewer checks than this did not cover the controls. */
const MIN_CHECKS = 105;
let server = null;
let BASE = process.argv[2];
if (!BASE) {
  if (!existsSync(join(DIST, 'index.html'))) { console.error(`No ${DIST}/: run \`npm run build\` first, or pass the URL of a running server.`); process.exit(2); }
  server = await preview({ build: { outDir: DIST }, preview: { port: 4219, strictPort: false, host: '127.0.0.1' } });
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
  const h = await page.evaluateHandle((s, l) => [...document.querySelectorAll(s)].find((b) => b.textContent.trim().startsWith(l)) ?? null, sel, label);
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
  catch (e) { check(`${title}: ran to the end`, false, e?.message ?? e); await save(`controls-${failed}`); }
  holding.clear();
  for (const [t, r] of held) { held.delete(t); await r.continue().catch(() => {}); }
}

// ---- Ledger
const BUDGET = 'spire:ledger.budget', PLAN = 'spire:retirement.plan';
const ledgerTab = (name) => clickText('.ledger-tab', name);
const slider = (name) => page.$(`.ledger-slider input[aria-label="Adjust ${name}"]`);
/** Move a slider with the keyboard, down from its 150% end. Every step in between is a real adjustment. */
async function setTo(name, pct) {
  const el = await slider(name);
  if (!el) throw new Error(`no slider for ${name}`);
  await el.focus();
  if (pct === 0) { await press('Home'); return; }
  await press('End'); await press('ArrowLeft', (150 - pct) / 5);
}
/** The amount beside a slider, or null when the slider is gone. */
const amount = (name) => page.evaluate((n) => {
  const row = document.querySelector(`.ledger-slider input[aria-label="Adjust ${n}"]`)?.closest('.ledger-slider');
  return row ? row.querySelector('.ledger-slider-top .tabular').firstChild.textContent : null;
}, name);
const sliders = () => page.$$eval('.ledger-slider input', (els) => els.map((e) => e.getAttribute('aria-label').replace('Adjust ', '')));
const rows = () => page.$$eval('.ledger-row', (els) => els.map((e) => [e.querySelector('.ledger-row-name').textContent, e.querySelector('.ledger-row-amt').textContent]));
const row = async (name) => (await rows()).find(([n]) => n === name)?.[1] ?? null;
const order = async () => (await rows()).map(([n]) => n);
const stats = () => page.$$eval('.ledger-stat', (els) => els.map((e) => e.querySelector('.ledger-stat-value').textContent.replace(/[↑↓]/g, '')));
const donut = () => text('.cd-center-value');
const banner = () => page.$eval('.ledger-whatif-banner', (e) => e.textContent.replace(/\s+/g, ' ').trim()).catch(() => null);
const flow = (name) => page.evaluate((n) => {
  const g = [...document.querySelectorAll('.sk-label')].find((x) => x.querySelector('.sk-name').textContent === n);
  return g ? g.querySelector('.sk-amt').textContent.split(' ')[0] : null;
}, name);
const month = () => text('.ledger-month');
const step = async (dir) => { await page.click(`button[aria-label="${dir} month"]`); await settle(); };
const ORDER = ['Housing', 'Food & Dining', 'Travel & Lifestyle', 'Shopping', 'Auto & Transport', 'Bills & Utilities', 'Health & Wellness', 'Other'];
const LINES = ['Travel & vacation', 'Groceries', 'Home improvement', 'Restaurants & bars', 'Shopping', 'Clothing'];
const SAVED = ['$10,334', '$8,300', '$2,034', '19.7%'];

// ---- Vantage
const field = () => page.$eval('.tf-input', (e) => e.value);
const selected = () => page.$eval('.tf-input', (e) => [e.selectionStart, e.selectionEnd]);
const loadedName = () => page.$eval('.tf-name', (e) => e.textContent).catch(() => null);
const refusal = () => page.$eval('.tf-error', (e) => e.textContent).catch(() => null);
const profile = async () => (await store('spire:vantage.profile'))?.ticker ?? null;
const company = () => store('spire:vantage.company');
const arrived = async (name) => {
  await page.waitForFunction((n) => document.querySelector('.tf-name')?.textContent.toUpperCase().includes(n), {}, name.toUpperCase());
  await settle();
};
/** The company did or did not come up; a wait that runs out is an answer, not an abort. */
const comesUp = (name) => arrived(name).then(() => true, () => false);
const waitHeld = async (t) => {
  for (let i = 0; i < 120 && !held.has(t); i++) await settle();
  if (!held.has(t)) throw new Error(`${t} was never requested`);
};
/** Answer a held company file, and wait until the page has read it. */
async function answer(t, response = null) {
  const r = held.get(t); held.delete(t); holding.delete(t);
  const done = page.waitForResponse((x) => x.url().endsWith(`/${t}.json`));
  if (response) await r.respond(response); else await r.continue();
  await (await done).text().catch(() => {});
  await settle(); await settle();
}
const NAMES = { DUK: 'DUKE', GILD: 'GILEAD', AAPL: 'APPLE', MSFT: 'MICROSOFT', KO: 'COCA' };
/** Total assets in $B, read from the committed file: the figure an overwrite would replace. */
const filedAssets = (t) => JSON.parse(readFileSync(`public/data/companies/${t}.json`, 'utf8')).input.totalAssets / 1e9;
const holds = async (t) => Math.abs((await company()).totalAssets - filedAssets(t)) < 1e-6 && (await profile()) === t;

try {
  await page.goto(BASE, { waitUntil: 'networkidle0' });
  await page.evaluate(() => localStorage.clear());

  await group('L-01: one slider, hand-worked amounts', async () => {
    await reload('Ledger'); await ledgerTab('Categories');
    same('May as saved', [await month(), await stats(), await order()], ['May 2026', SAVED, ORDER]);
    same('…with the six largest variable lines on sliders, largest first', await sliders(), LINES);
    // Travel & vacation is $900 of Travel & Lifestyle's $1,100.
    for (const [pct, line, cat, total, saved] of [
      [100, '$900', '$1,100', '$8,300', '$2,034'], [75, '$675', '$875', '$8,075', '$2,259'], [50, '$450', '$650', '$7,850', '$2,484'],
      [25, '$225', '$425', '$7,625', '$2,709'], [150, '$1,350', '$1,550', '$8,750', '$1,584'], [0, '$0', '$200', '$7,400', '$2,934'],
    ]) {
      await setTo('Travel & vacation', pct);
      same(`${pct}%: the line, its category, total spending, the donut and savings agree`,
        [await amount('Travel & vacation'), await row('Travel & Lifestyle'), (await stats())[1], await donut(), (await stats())[2]], [line, cat, total, total, saved]);
    }
    check('at 0% the slider is still there, in place, and has focus', JSON.stringify(await sliders()) === JSON.stringify(LINES)
      && await page.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'Adjust Travel & vacation'), JSON.stringify(await sliders()));
    if (await slider('Travel & vacation')) {
      await press('ArrowRight', 10);
      same('…and moves back up from 0% with the keyboard', await amount('Travel & vacation'), '$450');
    } else check('…and moves back up from 0% with the keyboard', false, 'the slider is gone');
  });

  await group('L-01: repeated adjustments never compound', async () => {
    await reload('Ledger'); await ledgerTab('Categories');
    for (let i = 0; i < 4; i++) { await setTo('Travel & vacation', 50); await setTo('Travel & vacation', 130); }
    await setTo('Travel & vacation', 50);
    same('50% after nine moves is still $450', [await amount('Travel & vacation'), (await stats())[1]], ['$450', '$7,850']);
    await setTo('Travel & vacation', 100);
    same('back at 100% every figure is the saved one, and no what-if is announced', [await amount('Travel & vacation'), await stats(), await rows(), await banner()],
      ['$900', SAVED, ORDER.map((n, i) => [n, ['$3,400', '$1,500', '$1,100', '$700', '$640', '$485', '$285', '$190'][i]]), null]);
    // The mouse: a press on the track, then a drag to its left end.
    const box = await (await slider('Travel & vacation')).boundingBox();
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width / 2, y); await page.mouse.down(); await settle();
    const mid = await amount('Travel & vacation');
    await page.mouse.move(box.x + 1, y, { steps: 12 }); await page.mouse.up(); await settle();
    same('the mouse reaches 75% of the saved amount at the middle and 0% at the left end', [mid, await amount('Travel & vacation')], ['$675', '$0']);
    const again = await slider('Travel & vacation');
    if (again) { const b = await again.boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await settle(); }
    same('…and the same slider can be pulled back from 0%', await amount('Travel & vacation'), '$675');
  });

  await group('L-01: several lines at once', async () => {
    await reload('Ledger'); await ledgerTab('Categories');
    const saved = await raw(BUDGET);
    // Food is Groceries 800 + Restaurants 500 + Coffee 200. Shopping is 400 + 300, both on sliders.
    await setTo('Travel & vacation', 50); await setTo('Groceries', 25); await setTo('Restaurants & bars', 0);
    same('each line is a share of its own saved amount', [await amount('Travel & vacation'), await amount('Groceries'), await amount('Restaurants & bars')], ['$450', '$200', '$0']);
    same('Food is 200 + 0 + 200 of coffee, Travel 450 + 200', [await row('Food & Dining'), await row('Travel & Lifestyle')], ['$400', '$650']);
    same('8,300 − 450 − 600 − 500 = 6,750 spent, 3,584 saved, 34.7%', await stats(), ['$10,334', '$6,750', '$3,584', '34.7%']);
    same('categories keep their order although Food is now smaller than Travel', await order(), ORDER);
    same('…and so do the sliders', await sliders(), LINES);
    await ledgerTab('Flow');
    same('the flow diagram shows the same amounts', [await flow('Travel & vacation'), await flow('Groceries'), await flow('Food & Dining'), await flow('Travel & Lifestyle'), await flow('Savings')], ['$450', '$200', '$400', '$650', '$3,584']);
    same('…and no ribbon for a line at zero', await flow('Restaurants & bars'), null);
    check('the banner says the monthly history and Goals use saved figures', /month-by-month chart and Goals use saved figures/.test((await banner()) ?? ''), await banner());
    await ledgerTab('Categories');
    await setTo('Shopping', 0); await setTo('Clothing', 0);
    same('a category whose every line is at 0% stays in the list at $0', [await row('Shopping'), await order(), await sliders()], ['$0', ORDER, LINES]);
    await clickText('.ledger-whatif-banner button', 'Clear');
    same('Clear brings back every saved figure', [await stats(), await amount('Restaurants & bars'), await amount('Shopping'), await order(), await banner()], [SAVED, '$500', '$400', ORDER, null]);
    same('none of it was saved', [await raw(BUDGET), await writes(BUDGET)], [saved, 0]);
  });

  await group('L-01: saved figures edited during a what-if', async () => {
    await reload('Ledger'); await ledgerTab('Categories');
    await setTo('Travel & vacation', 50);
    await clickText('.be-group-head', 'Travel & Lifestyle');
    const cell = await page.$('.be-field input[aria-label="Travel & vacation"]');
    same('the entry panel shows the saved $900, not the what-if', await cell.evaluate((e) => e.value), '900');
    await cell.focus(); await type('1000'); await press('Tab');
    same('50% of a new saved amount of 1,000 is 500', [await amount('Travel & vacation'), (await store(BUDGET)).months.at(-1).spend.vacation], ['$500', 1000]);
    await cell.focus(); await type('100'); await press('Tab');
    same('an adjusted line that is no longer among the six largest keeps its slider', await amount('Travel & vacation'), '$50');
    await clickText('.be-reset', 'Reset to sample');
    same('Reset to sample clears the what-if with the figures', [await stats(), await amount('Travel & vacation'), await banner()], [SAVED, '$900', null]);
  });

  await group('L-01: a month with nothing but variable spending, all at 0%', async () => {
    await put(BUDGET, { months: [{ month: '2026-05', income: { paycheck: 1000 }, spend: { groceries: 300 } }], cashOnHand: 100 });
    await reload('Ledger'); await ledgerTab('Categories');
    await setTo('Groceries', 0);
    await page.hover('.ledger-row'); await settle();
    const t = await text('.ledger-main');
    check('no division by zero anywhere, and the category remains', !/NaN|Infinity/.test(t) && (await row('Food & Dining')) === '$0', t.slice(0, 500));
    check('…and it is not described as a month with nothing entered', !/No spending is entered|Nothing entered/.test(t), t);
    same('all of the 1,000 is saved', await stats(), ['$1,000', '$0', '$1,000', '100.0%']);
  });

  await group('L-02: a what-if stays in its month', async () => {
    await page.evaluate(() => localStorage.clear());
    await reload('Ledger'); await ledgerTab('Categories');
    await step('Previous');
    const april = [await month(), await stats(), await rows()];
    same('April as saved', [april[0], april[1][2]], ['Apr 2026', '$1,515']);
    await step('Next');
    await setTo('Travel & vacation', 50);
    same('(May has a what-if)', [(await stats())[2], (await banner()) !== null], ['$2,484', true]);
    await step('Previous');
    same('back to April: its saved figures, and no what-if', [[await month(), await stats(), await rows()], await banner(), await amount('Travel & vacation')], [april, null, '$945']);
    await step('Next');
    same('May again: the saved May, not the what-if', [await month(), await stats(), await banner(), await amount('Travel & vacation')], ['May 2026', SAVED, null, '$900']);
    await setTo('Travel & vacation', 0);
    await step('Next');
    same('forward to June, which is empty: no what-if, no sliders', [await month(), (await stats()).slice(0, 3), await banner(), await sliders()], ['Jun 2026', ['$0', '$0', '$0'], null, []]);
    await step('Previous');
    same('…and May is as saved, with every slider', [await stats(), await sliders()], [SAVED, LINES]);
    // Faster than a person: adjust and leave without a pause.
    await (await slider('Groceries')).focus();
    await page.keyboard.press('Home');
    await page.evaluate(() => { const b = document.querySelector('button[aria-label="Previous month"]'); b.click(); b.click(); }); await settle();
    await page.evaluate(() => { const b = document.querySelector('button[aria-label="Next month"]'); b.click(); b.click(); }); await settle();
    same('two months back and forward again: saved May', [await month(), await stats(), await banner()], ['May 2026', SAVED, null]);
    same('nothing was written to the saved months', await writes(BUDGET), 0);
    await setTo('Groceries', 50);
    await open('Vantage'); await open('Ledger');
    same('leaving the module ends the what-if too', [await stats(), await banner()], [SAVED, null]);
    await ledgerTab('Categories'); await setTo('Groceries', 50);
    await reload('Ledger');
    same('…and so does a reload', [await month(), await stats(), await banner()], ['May 2026', SAVED, null]);
  });

  await group('L-02: months that share no lines, and explicit zeros', async () => {
    await put(BUDGET, { months: [
      { month: '2026-03', income: { paycheck: 2000 }, spend: { rent_mortgage: 900, groceries: 400 } },
      { month: '2026-04', income: { paycheck: 2000 }, spend: { groceries: 0, vacation: 0 } },
      { month: '2026-05', income: { paycheck: 2000 }, spend: { gas: 120, pets: 60 } },
    ], cashOnHand: 500 });
    await reload('Ledger'); await ledgerTab('Categories');
    await setTo('Gas', 50);
    same('May: 60 of gas + 60 for pets', [await sliders(), (await stats())[1]], [['Gas', 'Pets'], '$120']);
    await step('Previous');
    same('April, all zeros: nothing to adjust and nothing adjusted', [await sliders(), (await stats()).slice(0, 3), await banner()], [[], ['$2,000', '$0', '$2,000'], null]);
    await step('Previous');
    same('March: its own line, unadjusted', [await sliders(), await amount('Groceries'), (await stats())[1], await banner()], [['Groceries'], '$400', '$1,300', null]);
    await setTo('Groceries', 0);
    await step('Next'); await step('Next');
    same('May: 180 as saved', [(await stats())[1], await amount('Gas'), await banner()], ['$180', '$120', null]);
  });

  await group('L-02: a what-if never reaches the retirement plan', async () => {
    await page.evaluate(() => localStorage.clear());
    await reload('Ledger'); await ledgerTab('Goals');
    const linked = await text('.ledger-goals');
    await ledgerTab('Categories'); await setTo('Travel & vacation', 0); await setTo('Groceries', 0);
    await ledgerTab('Goals');
    same('linked amounts, run rate, runway and projection are those of the saved months', await text('.ledger-goals'), linked);
    same('…and no plan was written', [await writes(PLAN), await writes(BUDGET)], [0, 0]);
    await put(PLAN, { startingBalance: 50000, annualContribution: 12000, annualSpending: 36000, otherIncome: 0, yearsToRetire: 20, yearsInRetirement: 25, basis: 'real' });
    await reload('Ledger'); await ledgerTab('Goals');
    const committed = await raw(PLAN), shownPlan = await text('.ledger-goals');
    await ledgerTab('Categories'); await setTo('Travel & vacation', 0); await step('Previous'); await setTo('Groceries', 50);
    await ledgerTab('Goals');
    same('a committed plan and its result are untouched by what-ifs in two months', [await raw(PLAN), await text('.ledger-goals'), await writes(PLAN)], [committed, shownPlan, 0]);
    await open('MonteVue'); await page.waitForSelector('.ret-rate');
    const monte = await text('.ret-rate');
    await open('Ledger'); await ledgerTab('Goals');
    same('MonteVue shows the same result', await text('.ledger-plan-card .ledger-big'), monte);
  });

  await group('L-03: one neutral presentation of the funded share', async () => {
    const neutral = await page.evaluate(() => {
      const d = document.createElement('i'); d.style.color = 'var(--text-primary)'; document.body.append(d);
      const c = getComputedStyle(d).color; d.remove(); return c;
    });
    const look = (sel) => page.$eval(sel, (e) => [e.textContent, getComputedStyle(e).color]);
    // Annual spending chosen to fall in every band either module used to have; shares computed with the default sample.
    for (const [spending, pct] of [[20000, '91%'], [24000, '84%'], [28000, '75%'], [36000, '58%'], [60000, '22%'], [0, '100%']]) {
      await put(PLAN, { startingBalance: null, annualContribution: null, annualSpending: spending, otherIncome: 0, yearsToRetire: 25, yearsInRetirement: 30, basis: 'real' });
      await reload('Ledger'); await ledgerTab('Goals');
      const l = await look('.ledger-plan-card .ledger-big');
      await open('MonteVue'); await page.waitForSelector('.ret-rate');
      const m = await look('.ret-rate');
      same(`${pct}: same figure and the same neutral colour in both modules`, [l, m], [[pct, neutral], [pct, neutral]]);
    }
    await put(PLAN, { startingBalance: null, annualContribution: null, annualSpending: 60000, otherIncome: 0, yearsToRetire: 25, yearsInRetirement: 30, basis: 'real' });
    await reload('Ledger'); await ledgerTab('Goals');
    const l = await text('.ledger-plan-card');
    check('Ledger: the share depends on the assumptions and is not a guarantee', /depends on the assumptions/.test(l) && /not a guarantee/.test(l), l);
    check('…and the shortfall is still described: when money runs out, and how much goes unpaid', /money first runs out in retirement year 15 \(median\)/.test(l) && /of all planned spending unpaid/.test(l), l);
    await open('MonteVue');
    const card = await page.$eval('.ret-hero', (e) => e.textContent.replace(/\s+/g, ' '));
    check('MonteVue: the same two statements', /[Dd]epends on the assumptions/.test(card) && /Not guaranteed/.test(card), card);
    await page.evaluate(() => [...document.querySelectorAll('.lx-trigger')].find((b) => b.textContent.includes('Why order of returns matters')).click()); await settle();
    check('…and its explanation still counts the paths that fell short', /fell short/.test(await text('#root')));
  });

  await group('V-06: the audit example, and one search after another', async () => {
    await page.evaluate(() => localStorage.clear());
    await reload('Vantage'); await page.waitForSelector('.tf-input');
    await page.click('.tf-input'); await type('DUK'); await page.keyboard.press('Enter'); await arrived('DUKE');
    await page.click('.tf-input'); await type('GILD');
    same('DUK, Enter, click the field, type GILD: the field reads GILD', await field(), 'GILD');
    await page.keyboard.press('Enter');
    check('…and Gilead loads, with its own figures', (await comesUp('GILEAD')) && await holds('GILD'), `${await field()} ${await refusal()}`);
    await type('AAPL');
    same('typing straight after Enter, without the mouse, replaces too', await field(), 'AAPL');
    await page.keyboard.press('Enter'); await comesUp('APPLE');
    await page.click('.tf-input'); await paste('MSFT');
    same('a pasted ticker replaces', await field(), 'MSFT');
    await page.keyboard.press('Enter');
    check('…and loads', (await comesUp('MICROSOFT')) && await holds('MSFT'));
    await page.click('.tf-input'); await type('ko'); await page.click('.tf-btn');
    check('lower case, sent with the Fill button', (await comesUp('COCA')) && (await field()) === 'KO' && await holds('KO'), await field());
    await page.click('.tf-input'); await type('DUK');
    same('after the button, a click in the field replaces', await field(), 'DUK');
    await page.keyboard.press('Tab'); await page.keyboard.press('Enter');
    check('…Tab to the button and Enter loads', (await comesUp('DUKE')) && await holds('DUK'));
    await page.keyboard.down('Shift'); await page.keyboard.press('Tab'); await page.keyboard.up('Shift');
    await type('GILD');
    same('…Shift+Tab back selects, so typing replaces', await field(), 'GILD');
    await page.keyboard.press('Enter'); await comesUp('GILEAD');
    await type('GILD'); await page.keyboard.press('Enter'); await settle();
    check('the same company twice', (await comesUp('GILEAD')) && (await field()) === 'GILD' && await holds('GILD'), await field());
    for (const t of ['AAPL', 'MSFT', 'KO', 'DUK', 'GILD']) { await page.click('.tf-input'); await type(t); await page.keyboard.press('Enter'); }
    check('five searches as fast as they can be typed: the last one is on screen', (await comesUp('GILEAD')) && (await field()) === 'GILD' && await holds('GILD'), `${await field()} ${await loadedName()} ${await refusal()}`);
  });

  await group('V-06: deliberate editing inside a ticker', async () => {
    await reload('Vantage'); await page.waitForSelector('.tf-input');
    await page.click('.tf-input'); await type('DUKX'); await page.keyboard.press('Enter');
    await page.waitForSelector('.tf-error');
    same('an unknown ticker is refused and stays in the field', [await field(), await refusal()], ['DUKX', 'DUKX is not in the data set.']);
    await press('ArrowRight'); await press('Backspace');
    same('an arrow key and Backspace correct one letter', await field(), 'DUK');
    await page.click('.tf-input');
    const [a, b] = await selected();
    check('…and a click while correcting places the caret instead of selecting', a === b, `${a}-${b}`);
    await page.keyboard.press('Enter');
    check('…the corrected ticker loads', await comesUp('DUKE'), await refusal());
    await page.click('.tf-input');
    same('the first click after a load selects the old ticker', await selected(), [0, 3]);
    await page.click('.tf-input');
    const [c, d] = await selected();
    check('…the second places the caret', c === d, `${c}-${d}`);
    await page.click('.tf-input', { count: 3 }); await type('GL');
    await press('ArrowLeft'); await type('oog');
    same('lower-case letters typed in the middle stay in the middle', await field(), 'GOOGL');
    await page.keyboard.press('Enter');
    check('…and Alphabet loads', await comesUp('ALPHABET'), await refusal());
    await page.click('.tf-input'); await type('XXXXX'); await page.keyboard.press('Enter');
    await page.waitForSelector('.tf-error');
    await page.click('.tf-input'); await type('DUK');
    same('after a refused ticker, click and type replaces it', await field(), 'DUK');
  });

  await group('V-06: a slower, older request never replaces a newer choice', async () => {
    await reload('Vantage'); await page.waitForSelector('.tf-input');
    const start = async (t) => { holding.add(t); await page.click('.tf-input'); await type(t); await page.keyboard.press('Enter'); await waitHeld(t); };
    await start('DUK');
    await type('GILD');
    same('typing while DUK loads replaces the text', await field(), 'GILD');
    await page.keyboard.press('Enter');
    check('…and Enter starts GILD without waiting', await comesUp('GILEAD'), await loadedName());
    await answer('DUK');
    check('DUK arriving afterwards changes nothing', (await loadedName())?.toUpperCase().includes('GILEAD') && (await field()) === 'GILD' && await holds('GILD'), `${await loadedName()} ${await profile()}`);
    await start('DUK');
    await type('AAPL'); await page.keyboard.press('Enter'); await comesUp('APPLE');
    await answer('DUK', { status: 404, body: '' });
    same('an older request that fails afterwards shows no error either', [await refusal(), await profile()], [null, 'AAPL']);
    await start('DUK'); await start('MSFT');
    await answer('MSFT'); await answer('DUK');
    check('two held requests answered newest first: the newest stays', await holds('MSFT'), await profile());
    await start('DUK'); await start('GILD');
    await answer('DUK');
    check('…answered oldest first: the older one is never shown', (await profile()) === 'MSFT', await profile());
    await answer('GILD');
    check('…and the newest is', await holds('GILD'), await profile());
    await start('DUK');
    await type('MS');
    await answer('DUK');
    check('a company that arrives while the next ticker is being typed leaves the typing alone', (await holds('DUK')) && (await field()) === 'MS', await field());
    await type('FT');
    same('…including the next key', await field(), 'MSFT');
  });

  await group('V-06: presets, reset and leaving count as a newer choice', async () => {
    await page.evaluate(() => localStorage.clear());
    await reload('Vantage'); await page.waitForSelector('.tf-input');
    const start = async (t) => { holding.add(t); await page.click('.tf-input'); await type(t); await page.keyboard.press('Enter'); await waitHeld(t); };
    await page.click('.tf-input'); await type('KO'); await page.keyboard.press('Enter'); await arrived('COCA');
    await clickText('.pb-trigger', 'Company presets');
    await page.focus('.pb-input'); await type('My Coke'); await page.keyboard.press('Enter'); await settle();
    await page.keyboard.press('Escape'); await settle();
    const coke = await company();
    await start('DUK');
    await clickText('.pb-trigger', 'Company presets'); await clickText('.pb-load', 'My Coke');
    await answer('DUK');
    same('a preset loaded while DUK was on its way stays', [(await company()).totalAssets, await profile()], [coke.totalAssets, null]);
    same('…and no other company is named beside its figures', [await loadedName(), await field()], [null, '']);
    await start('DUK');
    await page.evaluate(() => [...document.querySelectorAll('.isb button')].find((b) => /reset/i.test(b.textContent)).click()); await settle();
    const sample = await company();
    await answer('DUK');
    same('so does the sample company after a reset', [(await company()).totalAssets, await profile(), await loadedName()], [sample.totalAssets, null, null]);
    await start('DUK');
    await page.click('button[aria-label="Collapse inputs"]'); await settle();
    await answer('DUK');
    check('folding the panel away is not a new choice: DUK still loads', await holds('DUK'), await profile());
    await page.click('button[aria-label="Expand inputs"]'); await page.waitForSelector('.tf-input');
    await start('MSFT');
    await open('Ledger'); await open('Vantage'); await page.waitForSelector('.tf-input');
    await page.click('.tf-input'); await type('GILD'); await page.keyboard.press('Enter'); await arrived('GILEAD');
    await answer('MSFT');
    check('a request left behind in another visit does not replace the company chosen since', await holds('GILD'), await profile());
    await page.evaluate(() => [...document.querySelectorAll('.vantage-tab')].find((b) => b.textContent.includes('Valuation')).click()); await settle();
    await page.focus('.val-range'); await press('ArrowRight');
    const growth = (await store('spire:vantage.dcf')).growth;
    await page.click('.tf-input'); await type('KO'); await page.keyboard.press('Enter'); await arrived('COCA');
    same('valuation assumptions carry over as before (V-09 is not part of this change)', (await store('spire:vantage.dcf')).growth, growth);
  });

  await group('V-06: a ticker handed over by the Screener', async () => {
    await open('Screener'); await page.waitForSelector('.scr table tbody tr');
    const t = await page.evaluate(() => { const b = document.querySelector('.scr table tbody tr button') ?? document.querySelector('.scr table tbody tr'); const s = b.textContent.trim(); b.click(); return s; });
    await page.waitForSelector('.tf-name'); await settle();
    check('the company loads and its ticker is in the field', t.startsWith(await field()) && (await profile()) === (await field()), `${t} ${await field()}`);
    await page.click('.tf-input'); await type('GILD'); await page.keyboard.press('Enter');
    check('…and the next search replaces it', (await comesUp('GILEAD')) && (await field()) === 'GILD', await field());
  });

  await group('A narrow screen (375 × 812)', async () => {
    await page.evaluate(() => localStorage.clear());
    await page.setViewport({ width: 375, height: 812 });
    await reload('Ledger');
    await page.click('button[aria-label="Collapse entry panel"]'); await settle();
    await ledgerTab('Categories');
    await setTo('Travel & vacation', 0);
    same('the slider is there at 0%', [await amount('Travel & vacation'), await order()], ['$0', ORDER]);
    const el = await slider('Travel & vacation');
    await el.evaluate((e) => e.scrollIntoView({ block: 'center' })); await settle();
    const box = await el.boundingBox();
    check('…inside the screen and wide enough to use', box.x >= 0 && box.x + box.width <= 375 && box.width >= 60, JSON.stringify(box));
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await settle();
    same('…and moves back up', await amount('Travel & vacation'), '$675');
    await page.evaluate(() => document.querySelector('.ledger-header').scrollIntoView()); await settle();
    await step('Previous');
    same('changing month clears it', [await month(), await banner()], ['Apr 2026', null]);
    await reload('Vantage'); await page.waitForSelector('.tf-input');
    await page.click('.tf-input'); await type('DUK'); await page.keyboard.press('Enter'); await arrived('DUKE');
    await page.click('.tf-input'); await type('GILD'); await page.keyboard.press('Enter');
    check('two companies in a row', (await comesUp('GILEAD')) && await holds('GILD'), `${await field()} ${await refusal()}`);
    await page.setViewport({ width: 1440, height: 900 });
  });

  await group('Assistive technology', async () => {
    await reload('Ledger'); await ledgerTab('Categories');
    await setTo('Travel & vacation', 50);
    same('a slider announces its amount and the saved one, not a bare 0.5', await (await slider('Travel & vacation')).evaluate((e) => e.getAttribute('aria-valuetext')), '$450, 50% of the saved $900');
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
    await save('controls-failure');
    writeFileSync(join(ARTIFACTS, 'controls-console.log'), [...consoleErrors, ...external.map((u) => `blocked ${u}`)].join('\n'));
    console.log(`\nFailures (artifacts in ${ARTIFACTS}/):`);
    for (const f of failures) console.log(`  [${f.section}] ${f.name}${f.detail ? `: ${f.detail}` : ''}`);
  }
  await browser.close();
  await server?.close();
}
if (passed + failed < MIN_CHECKS) { console.log(`only ${passed + failed} checks ran; at least ${MIN_CHECKS} are expected`); failed++; }
console.log(`\nbrowser checks ${passed + failed}   passed ${passed}   failed ${failed}`);
process.exit(failed === 0 ? 0 : 1);
