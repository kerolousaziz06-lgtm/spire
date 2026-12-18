// ============================================================
// browser-economics.mjs -- drive the Economics Playground (Phase 6A) in a
// real browser.
//
//   npm run build && npm run browser:economics   (serves dist/ itself)
//   node scripts/browser-economics.mjs http://localhost:5191   (against a dev server)
//
// Same rules as browser-accounting-lab.mjs: Chrome from CHROME_PATH (CI pins
// it) or a local install; every request that leaves the server under test is
// blocked and fails the run; on failure the screenshot, page HTML and
// console log go to ARTIFACT_DIR (default browser-artifacts/, file names
// prefixed economics-). SHOT_DIR, when set, keeps a screenshot per stage.
//
// It opens the module from the sidebar and from the landing page, moves
// through the categories by keyboard, operates each experiment's sliders by
// keyboard and its number fields by typing, checks the figures against the
// hand calculations in ECONOMICS_SPEC.md, refuses an invalid entry, shows
// a market with no valid equilibrium, checks labels, disclosures, layout
// stability, persistence after a reload, and the phone width.
// ============================================================
import puppeteer from 'puppeteer-core';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { preview } from 'vite';
import { join } from 'node:path';

const ARTIFACTS = process.env.ARTIFACT_DIR ?? 'browser-artifacts';
const SHOTS = process.env.SHOT_DIR ?? null;
let server = null;
let BASE = process.argv[2];
if (!BASE) {
  if (!existsSync('dist/index.html')) { console.error('No dist/: run `npm run build` first, or pass the URL of a running server.'); process.exit(2); }
  server = await preview({ preview: { port: 4189, strictPort: false, host: '127.0.0.1' } });
  BASE = server.resolvedUrls.local[0];
}
const ORIGIN = new URL(BASE).origin;
const CHROME = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium-browser', '/usr/bin/chromium']
  .find((p) => p && existsSync(p));
if (!CHROME) { console.error('No Chrome found. Set CHROME_PATH.'); process.exit(2); }

let passed = 0, failed = 0, section = 'start';
const failures = [];
const log = (title) => { section = title; console.log(title); };
const check = (name, ok, detail = '') => {
  if (ok === true) passed++; else { failed++; failures.push({ section, name, detail: String(detail) }); }
  console.log(`  ${ok === true ? 'PASS' : 'FAIL'}  ${name}${ok === true || !detail ? '' : `   [${detail}]`}`);
};

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(String(e)));
const external = [];
await page.setRequestInterception(true);
page.on('request', (r) => {
  const u = r.url();
  if (u.startsWith('data:') || u.startsWith('blob:') || new URL(u).origin === ORIGIN) r.continue();
  else { external.push(u); r.abort(); }
});
const save = async (name) => {
  mkdirSync(ARTIFACTS, { recursive: true });
  await page.screenshot({ path: join(ARTIFACTS, `${name}.png`), fullPage: true }).catch(() => {});
  writeFileSync(join(ARTIFACTS, `${name}.html`), await page.content().catch(() => ''));
};
const shot = async (name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `econ-${name}.png`), fullPage: false }); } };

// ---- helpers (through the visible controls)
const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const text = (sel) => page.$eval(sel, (e) => e.textContent.replace(/\s+/g, ' ').trim());
const reading = () => text('.ec-reading');
const figure = (label) => page.evaluate((l) => {
  const f = [...document.querySelectorAll('.ec-figure')].find((x) => x.querySelector('dt')?.textContent.trim().startsWith(l));
  return f ? [...f.querySelectorAll('dd')].map((d) => d.textContent.replace(/\s+/g, ' ').trim()).join(' ') : null;
}, label);
const sliderValue = (id) => page.$eval(`#${id}`, (e) => Number(e.value));
async function pressOn(id, key, times = 1) {
  await page.focus(`#${id}`);
  for (let i = 0; i < times; i++) await page.keyboard.press(key);
  await settle();
}
const numField = (key) => page.$(`.ec-control[data-variable="${key}"] input.ec-num`);
// As a person does it: click the field, select its text, type over it, leave it.
async function typeValue(key, value) {
  const input = await numField(key);
  await input.click();
  await settle();
  await input.evaluate((e) => e.select());
  await page.keyboard.type(String(value));
  await page.keyboard.press('Tab');
  await settle();
}
async function openExperiment(id) { await page.click(`button[data-experiment="${id}"]`); await page.waitForSelector(`section.ec-card[data-experiment="${id}"]`); }
// After a page load the landing page shows (no sidebar): enter through its Economics card; inside a module, use the sidebar.
async function openEconomics() {
  if (await page.$('button[aria-label="Economics"]')) await page.click('button[aria-label="Economics"]');
  else await page.evaluate(() => [...document.querySelectorAll('.ed-module')].find((b) => b.textContent.includes('Economics')).click());
  await page.waitForSelector('.ec-card');
}
async function resetCard() { await page.evaluate(() => [...document.querySelectorAll('.ec-btn')].find((b) => b.textContent.trim() === 'Reset assumptions').click()); await settle(); }
const noSideways = () => page.evaluate(() => {
  const c = document.querySelector('.app-content');
  return document.documentElement.scrollWidth <= document.documentElement.clientWidth && (!c || c.scrollWidth <= c.clientWidth);
});

try {
  log('Opening the module');
  await page.goto(BASE, { waitUntil: 'networkidle0' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE, { waitUntil: 'networkidle0' });
  const card = await page.evaluate(() => [...document.querySelectorAll('.ed-module')].map((b) => b.textContent.replace(/\s+/g, ' ')).find((t) => t.includes('Economics')) ?? '');
  check('the landing page lists Economics as module 07', card.includes('07') && card.includes('MARKETS, RATES AND PRICES'), card);
  await page.evaluate(() => [...document.querySelectorAll('.ed-module')].find((b) => b.textContent.includes('Economics')).click());
  await page.waitForSelector('.ec-card');
  check('…and opens it', (await text('h1.ec-title')) === 'Economics');
  check('the header says these are models with stated assumptions, not forecasts', (await text('.ec-summary')).includes('not forecasts'));
  await page.click('button[aria-label="Accounting Lab"]');
  await page.waitForSelector('.al');
  check('the sidebar has an enabled Economics entry', await page.$eval('button[aria-label="Economics"]', (b) => !b.disabled));
  await page.click('button[aria-label="Economics"]');
  await page.waitForSelector('.ec-card');
  check('…which opens the playground on Microeconomics, supply and demand',
    (await page.$eval('#ec-tab-micro', (e) => e.getAttribute('aria-selected'))) === 'true' && !!(await page.$('section.ec-card[data-experiment="market"]')));
  await shot('01-market-default');

  log('Categories by keyboard');
  await page.focus('#ec-tab-micro');
  await page.keyboard.press('ArrowRight');
  await settle();
  check('ArrowRight on the category tabs selects Macroeconomics and moves focus to it',
    (await page.$eval('#ec-tab-macro', (e) => e.getAttribute('aria-selected'))) === 'true' && (await page.evaluate(() => document.activeElement?.id)) === 'ec-tab-macro');
  check('…opening its first experiment, interest rates', !!(await page.$('section.ec-card[data-experiment="rates"]')));
  check('…the tab panel is labelled by the selected tab', (await page.$eval('#ec-panel', (e) => e.getAttribute('aria-labelledby'))) === 'ec-tab-macro');
  check('…only the selected tab is in the Tab order', (await page.$$eval('[role=tab]', (xs) => xs.map((x) => x.tabIndex).join(','))) === '-1,0');
  await page.keyboard.press('Home');
  await settle();
  check('Home returns to Microeconomics', (await page.$eval('#ec-tab-micro', (e) => e.getAttribute('aria-selected'))) === 'true');
  check('the experiment buttons say which one is open (aria-pressed)', (await page.$$eval('.ec-pick', (xs) => xs.map((x) => `${x.dataset.experiment}:${x.getAttribute('aria-pressed')}`).join(' '))) === 'market:true pricing:false');

  log('Supply and demand');
  check('at the defaults the equilibrium is $35.00 and 50 units', (await figure('Equilibrium before')) === '$35.00, 50 units', await figure('Equilibrium before'));
  await pressOn('ec-market-demandShift', 'ArrowRight', 20);
  check('20 presses of ArrowRight on the demand-shift slider shift demand by +20', (await sliderValue('ec-market-demandShift')) === 20);
  check('…the slider announces its value in words', (await page.$eval('#ec-market-demandShift', (e) => e.getAttribute('aria-valuetext'))) === '+20');
  check('…the equilibrium moves to $40.00 and 60 units, and the reading says so',
    (await figure('Equilibrium after')) === '$40.00, 60 units' && (await reading()).includes('from $35.00 and 50 units to $40.00 and 60 units'), await reading());
  check('…the old demand curve stays on the chart, dashed, beside the new one, with an arrow for the shift',
    !!(await page.$('#ec-chart-market [data-series="demandBefore"]')) && !!(await page.$('#ec-chart-market [data-series="demand"]')) && !!(await page.$('#ec-chart-market [data-arrow="demandShift"]')));
  check('at the $25 price looked at, the shortage is shown (90 wanted, 30 offered)', (await figure('At $25.00')) === '90 / 30 shortage of 60 units', await figure('At $25.00'));
  // Heights of each part, so a failure says which one moved (fonts wrap differently between systems; space is reserved for that).
  const parts = () => page.evaluate(() => Object.fromEntries(['#ec-chart-market svg', '.ec-figures', '.ec-reading', '.ec-results']
    .map((s) => [s, Math.round(document.querySelector(s).getBoundingClientRect().height * 10) / 10])));
  const parts0 = await parts();
  await typeValue('price', 45);
  check('typing 45 in the price field moves the slider to 45: a movement along the curves', (await sliderValue('ec-market-price')) === 45);
  check('…the equilibrium does not change and the surplus is shown', (await figure('Equilibrium after')) === '$40.00, 60 units' && (await figure('At $45.00'))?.includes('surplus'), await figure('At $45.00'));
  const parts1 = await parts();
  check('…and neither the chart, the figures, the reading nor the results change height', JSON.stringify(parts1) === JSON.stringify(parts0), `${JSON.stringify(parts0)} → ${JSON.stringify(parts1)}`);
  await typeValue('price', 250);
  const msg = await page.$eval('.ec-control[data-variable="price"] .num-input-msg', (e) => e.textContent).catch(() => '');
  check('an entry outside the bounds (250) is refused, naming the bounds and the value still used', /between \$0 and \$100/.test(msg) && msg.includes('Still using'), msg);
  // The suite's NumericInput commits each valid keystroke as it is typed: “2”, then “25”; “250” is refused, so 25 stays in use.
  check('…the value in use is the last valid one typed (25), never the refused 250', (await sliderValue('ec-market-price')) === 25 && msg.includes('Still using 25'), msg);
  await typeValue('demandShift', -100);
  await typeValue('supplyShift', 100);
  check('demand −100 and supply +100: “No valid equilibrium”, with the reason, and no equilibrium point drawn',
    (await figure('Equilibrium after'))?.startsWith('None') && (await reading()).includes('no equilibrium at a positive price') && !(await page.$('#ec-chart-market [data-marker="eqAfter"]')), await reading());
  await shot('02-market-no-equilibrium');
  await resetCard();
  check('Reset assumptions restores the defaults', (await sliderValue('ec-market-demandShift')) === 0 && (await sliderValue('ec-market-price')) === 25);

  log('Labels and disclosures');
  const unlabeled = await page.$$eval('.ec input', (xs) => xs.filter((x) => !(x.labels?.length || x.getAttribute('aria-label'))).length);
  check('every input in the playground has a label', unlabeled === 0, unlabeled);
  check('every slider is described by its help text', await page.$$eval('.ec input[type=range]', (xs) => xs.every((x) => document.getElementById(x.getAttribute('aria-describedby'))?.textContent.length > 20)));
  check('the chart has a text alternative naming the equilibrium', (await page.$eval('#ec-chart-market svg', (e) => e.getAttribute('aria-label'))).includes('Equilibrium at $35.00 and 50 units'));
  check('chart tick labels are at least 12px', await page.$$eval('#ec-chart-market .ec-tick text', (xs) => xs.length > 0 && xs.every((t) => parseFloat(getComputedStyle(t).fontSize) >= 12)));
  check('the method, assumptions and definitions start closed', await page.$$eval('.ec-disclosures details', (xs) => xs.length === 3 && xs.every((d) => !d.open)));
  await page.focus('.ec-disclosures details summary');
  await page.keyboard.press('Enter');
  await settle();
  check('Enter on “How it is calculated” opens it from the keyboard', await page.$eval('.ec-disclosures details', (d) => d.open && d.textContent.includes('P* = (a − c) ÷ (b + d)')));
  await page.click('.ec-card .ec-controls details.ec-more summary');
  await settle();
  check('“More assumptions” reveals the curves’ slopes', !!(await page.$('#ec-market-demandSlope')) && (await page.$eval('#ec-market-demandSlope', (e) => e.offsetParent !== null)));

  log('Price elasticity and pricing');
  await openExperiment('pricing');
  check('at the defaults: 1,000 → 891.9 coffees; revenue $4,000.00 → $3,924.47; contribution $2,800.00 → $2,854.16',
    (await figure('Coffees per week'))?.startsWith('1,000 → 891.9') && (await figure('Revenue per week'))?.startsWith('$4,000.00 → $3,924.47') && (await figure('Contribution profit'))?.startsWith('$2,800.00 → $2,854.16'),
    `${await figure('Coffees per week')} | ${await figure('Revenue per week')} | ${await figure('Contribution profit')}`);
  check('…a higher price lowered revenue while contribution profit rose, and the reading says so', (await reading()).includes('revenue falls by $75.53') && (await reading()).includes('contribution profit rises by $54.16'));
  check('…operating profit is “Not modeled” until fixed costs are included', (await figure('Operating profit'))?.startsWith('Not modeled'));
  await page.click('.ec-check input');
  await settle();
  check('including fixed costs shows operating profit $1,300.00 → $1,354.16, and adds it to the chart',
    (await figure('Operating profit'))?.startsWith('$1,300.00 → $1,354.16') && !!(await page.$('#ec-chart-pricing [data-series="operating"]')), await figure('Operating profit'));
  check('…and the reading distinguishes it from net income', (await reading()).includes('not net income'));
  await typeValue('elasticity', -1);
  check('elasticity −1: revenue unchanged ($4,000.00 → $4,000.00)', (await figure('Revenue per week'))?.startsWith('$4,000.00 → $4,000.00'), await figure('Revenue per week'));
  await typeValue('elasticity', 0.5);
  check('a positive elasticity is refused', ((await page.$eval('.ec-control[data-variable="elasticity"] .num-input-msg', (e) => e.textContent).catch(() => '')) ?? '').includes('between'));
  await typeValue('priceChange', 20);
  check('the percent field takes whole percentages: typing 20 sets +20%', (await page.$eval('#ec-pricing-priceChange', (e) => e.getAttribute('aria-valuetext'))) === '20%');
  await shot('03-pricing');
  await resetCard();

  log('Interest rates');
  await page.click('#ec-tab-macro');
  await page.waitForSelector('section.ec-card[data-experiment="rates"]');
  check('at the defaults: +25 bp adds $1.50 million: $54.50 million → $56.00 million, $60,000 per basis point',
    (await figure('Interest expense before')) === '$54.50 million' && (await figure('Change in annual interest'))?.startsWith('+$1.50 million') && (await figure('Change in annual interest'))?.includes('$60,000 per basis point'),
    `${await figure('Interest expense before')} | ${await figure('Change in annual interest')}`);
  check('…the benchmark and the borrowing rate are shown separately (5.75% → 6.00%, benchmark 4.00% → 4.25%)', (await figure('Floating borrowing rate')) === '5.75% → 6.00% benchmark 4.00% → 4.25%', await figure('Floating borrowing rate'));
  check('…the shock slider announces basis points and percentage points', (await page.$eval('#ec-rates-shockBp', (e) => e.getAttribute('aria-valuetext'))) === '+25 bp = +0.25%');
  await typeValue('floatingShare', 0);
  check('all debt at a fixed rate: the change is $0', (await figure('Change in annual interest'))?.startsWith('$0.00 million') || (await figure('Change in annual interest'))?.startsWith('$0'), await figure('Change in annual interest'));
  await typeValue('floatingShare', 100);
  await pressOn('ec-rates-shockBp', 'ArrowRight', 15);
  check('all floating and +100 bp (15 presses of 5 bp from +25): +$10.00 million on $1,000 million', (await sliderValue('ec-rates-shockBp')) === 100 && (await figure('Change in annual interest'))?.startsWith('+$10.00 million'), await figure('Change in annual interest'));
  await typeValue('passThrough', 50);
  check('50% pass-through halves it: +$5.00 million', (await figure('Change in annual interest'))?.startsWith('+$5.00 million'), await figure('Change in annual interest'));
  await shot('04-rates');
  await resetCard();

  log('Inflation');
  await openExperiment('inflation');
  check('at the defaults: $14,802.44 nominal, $11,014.41 in today’s purchasing power, real return 0.971%',
    (await figure('Future value'))?.startsWith('$14,802.44') && (await figure('The same, in today'))?.startsWith('$11,014.41') && (await figure('Real return'))?.startsWith('0.971%'),
    `${await figure('Future value')} | ${await figure('The same, in today')} | ${await figure('Real return')}`);
  check('…cash earning nothing keeps its dollars but loses purchasing power ($7,440.94)', (await figure('Cash earning nothing'))?.startsWith('$7,440.94'));
  await typeValue('inflation', 0);
  check('zero inflation: the purchasing-power value equals the nominal value', (await figure('The same, in today'))?.startsWith('$14,802.44'));
  await typeValue('years', 2.5);
  check('a fractional horizon is refused (whole years)', ((await page.$eval('.ec-control[data-variable="years"] .num-input-msg', (e) => e.textContent).catch(() => '')) ?? '').includes('whole number'));
  await typeValue('years', 0);
  check('a horizon of 0 years says there is nothing to compound yet', !!(await page.$('.ec-note')));
  await shot('05-inflation');

  log('Persistence');
  await typeValue('years', 25);
  await openExperiment('rates');
  await typeValue('shockBp', -75);
  await page.reload({ waitUntil: 'networkidle0' });
  await openEconomics();
  check('after a reload the playground reopens on the last experiment, with its values', !!(await page.$('section.ec-card[data-experiment="rates"]')) && (await sliderValue('ec-rates-shockBp')) === -75);
  await openExperiment('inflation');
  check('…and every experiment keeps its own values (inflation: 25 years)', (await sliderValue('ec-inflation-years')) === 25);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('spire:economics.playground') ?? 'null'));
  check('the choices are stored under spire:economics.playground, versioned', stored?.version === 1 && stored?.data?.values?.rates?.shockBp === -75, JSON.stringify(stored));
  await page.evaluate(() => localStorage.setItem('spire:economics.playground', JSON.stringify({ version: 1, data: { active: 'pricing', values: { pricing: { elasticity: 7, priceChange: 0.3 } } } })));
  await page.reload({ waitUntil: 'networkidle0' });
  await openEconomics();
  check('a stored out-of-bounds value is dropped, not clamped: elasticity back to −1.2, the valid +30% kept',
    (await sliderValue('ec-pricing-elasticity')) === -1.2 && (await page.$eval('#ec-pricing-priceChange', (e) => e.getAttribute('aria-valuetext'))) === '30%');

  log('Responsive layouts');
  await page.setViewport({ width: 1000, height: 900 });
  await settle();
  const cols = await page.$eval('.ec-grid', (e) => getComputedStyle(e).gridTemplateColumns.split(' ').length);
  check('at 1000px the controls sit above the chart (one column)', cols === 1, cols);
  await page.setViewport({ width: 390, height: 844 });
  for (const [tab, ids] of [['micro', ['market', 'pricing']], ['macro', ['rates', 'inflation']]]) {
    await page.click(`#ec-tab-${tab}`);
    for (const id of ids) {
      await openExperiment(id);
      await settle();
      check(`at 390px, ${id}: no sideways scrolling`, await noSideways());
    }
  }
  check('at 390px the chart still fits its card', await page.$eval('.ec-chart svg', (s) => s.getBoundingClientRect().width <= s.closest('.ec-card').getBoundingClientRect().width));
  await shot('06-phone');
  await page.setViewport({ width: 1440, height: 900 });

  log('Isolation and errors');
  check('nothing was requested from outside the server under test (no live data)', external.length === 0, external.slice(0, 3).join(' '));
  check('no console errors during the whole session', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
} catch (e) {
  failed++;
  failures.push({ section, name: 'aborted', detail: String(e) });
  console.error('ABORTED in', section, e);
} finally {
  if (failed > 0) {
    await save('economics-failure');
    writeFileSync(join(ARTIFACTS, 'economics-console.log'), [...consoleErrors, ...external.map((u) => `blocked ${u}`)].join('\n'));
    console.log(`\nFailures (artifacts in ${ARTIFACTS}/):`);
    for (const f of failures) console.log(`  [${f.section}] ${f.name}${f.detail ? `: ${f.detail}` : ''}`);
  }
  await browser.close();
  await server?.close();
}
console.log(`\nbrowser checks ${passed + failed}   passed ${passed}   failed ${failed}`);
process.exit(failed === 0 ? 0 : 1);
