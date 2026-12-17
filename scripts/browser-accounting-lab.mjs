// ============================================================
// browser-accounting-lab.mjs -- drive the Accounting Lab in a real browser.
//
//   npm run build && npm run browser:accounting-lab   (serves dist/ itself)
//   node scripts/browser-accounting-lab.mjs http://localhost:5179   (against a dev server)
//
// Chrome: CHROME_PATH (CI sets it to the build pinned by puppeteer-core,
// see scripts/browser-install.mjs), or a local installation.
//
// Every request to anywhere but the server under test is blocked and
// reported as a failure, so a run cannot depend on the network. On failure
// the screenshot, page HTML and console log are written to ARTIFACT_DIR
// (default browser-artifacts/); CI uploads them.
//
// It types a full business year into the forms the way a student would,
// checks the screen against figures derived by hand in
// ACCOUNTING_LAB_SPEC.md §11.9, exercises refusal, undo and redo,
// persistence, scenarios, reset and a manual entry, then the optional
// explanations and experiments (§13).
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
  server = await preview({ preview: { port: 4179, strictPort: false, host: '127.0.0.1' } });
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
const shot = async (name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true }); } };

// ---- helpers (all through the visible controls)
const text = (sel) => page.$eval(sel, (e) => e.textContent.replace(/\s+/g, ' ').trim());
const historyCount = () => page.$$eval('.al-history-item', (xs) => xs.length);
async function field(label) {
  const handles = await page.$$('.al-form label.al-field');
  for (const h of handles) {
    const l = await h.$eval('.al-label', (e) => e.textContent.trim()).catch(() => '');
    if (l.startsWith(label)) return h;
  }
  throw new Error(`no field "${label}"`);
}
async function type(label, value) {
  await typeInto(await (await field(label)).$('input'), value);
}
// As a person does it: click the field, select what is in it, type over it,
// then leave the field (which commits the value).
async function typeInto(input, value) {
  await input.click();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await input.evaluate((e) => e.select()); // the field may already have had focus (after Tab), so select its text as a person would
  await page.keyboard.type(String(value));
  await page.keyboard.press('Tab');
}
async function choose(optionText) {
  const radios = await page.$$('.al-form label.al-radio');
  for (const r of radios) if ((await r.evaluate((e) => e.textContent.trim())).startsWith(optionText)) { await r.click(); return; }
  throw new Error(`no option "${optionText}"`);
}
// D14: the kind menu is an area (chips) and then what happens in it; choose the area that holds the kind first.
async function kind(value) {
  const chip = await page.evaluateHandle((v) => [...document.querySelectorAll('.al-chip')].find((c) => c.dataset.kinds.split(' ').includes(v)) ?? null, value);
  const el = chip.asElement();
  if (el && (await el.evaluate((e) => e.getAttribute('aria-pressed'))) !== 'true') await el.click();
  await page.select('.al-form > label.al-field select', value);
}
async function record(label, id) { const sel = await (await field(label)).$('select'); await sel.select(id); }
async function submit() {
  const before = await historyCount();
  if (process.env.DEBUG) console.log('  form:', (await page.$$eval('.al-form input:not([type=radio]):not([type=checkbox])', (xs) => xs.map((x) => x.value))).join(' | '));
  await page.click('.al-form button[type=submit]');
  await page.waitForFunction((n) => document.querySelectorAll('.al-history-item').length !== n || document.querySelector('.al-form .al-errors'), { timeout: 4000 }, before);
  const err = await page.$('.al-form .al-errors');
  return err ? { ok: false, text: await err.evaluate((e) => e.innerText) } : { ok: true };
}
async function step(name, fn) {
  await fn();
  const r = await submit();
  if (!r.ok) throw new Error(`${name} refused: ${r.text}`);
}
const status = () => page.$eval('.al-statusbar', (e) => e.textContent.replace(/\s+/g, ' ').replace(/\s*([=+])\s*/g, ' $1 ').trim());
const clickButton = async (label) => {
  const bs = await page.$$('button');
  for (const b of bs) if ((await b.evaluate((e) => e.textContent.trim())) === label && !(await b.evaluate((e) => e.disabled))) { await b.click(); return; }
  throw new Error(`no enabled button "${label}"`);
};
// From the landing page (no sidebar) the module card opens the Lab; inside
// the app the sidebar entry does.
async function openLab() {
  await page.waitForSelector('button[aria-label="Accounting Lab"], .ed-module');
  if (await page.$('button[aria-label="Accounting Lab"]')) await page.click('button[aria-label="Accounting Lab"]');
  else {
    for (const b of await page.$$('.ed-module')) if ((await b.evaluate((e) => e.textContent)).includes('Accounting Lab')) { await b.click(); break; }
  }
  await page.waitForSelector('.al-form');
}
const cardText = (aria) => text(`section[aria-label="${aria}"]`);

try {
  // ---- open the Lab from a clean slate
  await page.goto(BASE, { waitUntil: 'networkidle0' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle0' });
  await openLab();
  check('the sidebar lists the Accounting Lab beside the other modules', !!(await page.$('nav[aria-label="Main navigation"] button[aria-label="Accounting Lab"]')));
  log('Opening');
  check('the Lab opens on the simple company: assets $100,000.00 = liabilities $0.00 + equity $100,000.00',
    /Assets \$100,000\.00 = Liabilities \$0\.00 \+ Equity \$100,000\.00/.test(await status()));
  // 5E.2: "12 of 12" before the three Tier 1 invariants.
  // 5E.3: was 15 of 15 (three Tier 2 checks added).
  check('18 of 18 checks hold at the opening', (await status()).includes('18 of 18 checks hold'));

  // ---- income tax on at 25%
  await page.click('.al-tax input[type=checkbox]');
  await page.waitForSelector('.al-tax-rate input');
  check('turning income tax on shows the 25% rate', (await page.$eval('.al-tax-rate input', (e) => e.value)) === '25');

  // ---- the integrated year (ACCOUNTING_LAB_SPEC §11.9), typed into the forms
  log('A business year through the forms');
  await step('borrow', async () => { await kind('borrow'); await type('Amount borrowed', 60000); await choose('Noncurrent'); await type('Annual interest rate', 10); });
  await step('equipment', async () => { await kind('purchaseEquipment'); await type('Cost', 48000); await type('Expected value', 0); await type('Useful life', 4); await choose('Cash now'); });
  await step('prepay', async () => { await kind('prepayExpense'); await type('Cash paid', 6000); await type('Months it covers', 12); });
  await step('inventory', async () => { await kind('purchaseInventory'); await type('Cost of the goods', 30000); await choose('On account'); });
  await step('credit sale', async () => { await kind('sale'); await type('Selling price', 50000); await type('Cost of the goods sold', 20000); await choose('On credit'); });
  const afterSale = await text('.al-change');
  check('the credit sale says no cash moved and shows the tax accrual separately as not a cash payment',
    afterSale.includes('No cash moved.') && afterSale.includes('This is an accrual, not a cash payment.'), afterSale.slice(0, 200));
  await step('collect', async () => { await kind('collectReceivable'); await type('Cash collected', 35000); });
  await step('pay supplier', async () => { await kind('paySupplier'); await type('Cash paid', 18000); });
  await step('depreciate', async () => { await kind('depreciate'); await record('Equipment', 't2'); await type('Months of use', 12); });
  await step('use prepaid', async () => { await kind('recognizePrepaid'); await record('Prepayment', 't3'); await type('Months used', 8); });
  await step('accrue interest', async () => {
    await kind('accrueInterest'); await record('Loan', 't1');
    check('choosing the loan suggests its 60,000 principal', (await (await field('Interest-bearing principal')).$eval('input', (e) => e.value)) === '60,000');
    await type('Months of interest', 12); await choose('No, owe it');
  });
  await step('pay interest', async () => {
    await kind('payInterest'); await record('Loan', 't1');
    check('paying interest suggests the 6,000 owed', (await (await field('Interest paid')).$eval('input', (e) => e.value)) === '6,000');
    await type('Interest paid', 4500);
  });
  await step('reclassify', async () => { await kind('reclassifyDebt'); await record('Loan', 't1'); await type('Principal now due', 15000); });
  await step('repay', async () => { await kind('repayDebt'); await record('Loan', 't1'); await choose('Current portion'); await type('Principal repaid', 5000); });
  await step('dividend', async () => { await kind('dividend'); await type('Dividend', 4000); await choose('No, declare it now'); });
  await step('pay dividend', async () => { await kind('payDividend'); await record('Declaration', 't14'); await type('Cash paid', 2500); });
  await step('pay tax', async () => { await kind('payIncomeTax'); await type('Tax paid', 1200); });
  await shot('01-year');

  check('16 transactions in the history (plus the opening row)', (await historyCount()) === 17);
  const s = await status();
  check('equation bar: assets $172,800.00 = liabilities $70,800.00 + equity $102,000.00 (spec §11.9)',
    /Assets \$172,800\.00 = Liabilities \$70,800\.00 \+ Equity \$102,000\.00/.test(s), s);
  check('18 of 18 checks hold after the year (5E.3: was 15 of 15)', s.includes('18 of 18 checks hold'));
  const is = await cardText('Income statement');
  check('income statement: tax 2,000.00 on income before tax 8,000.00, net income 6,000.00 (unchanged by #16)',
    /Income before tax\D*8,000\.00/.test(is) && /Income tax expense\D*2,000\.00/.test(is) && /Net income\D*6,000\.00$/.test(is), is.slice(-200));
  const cf = await cardText('Cash flow statement');
  check('cash flow (indirect): operating 5,300.00, investing −48,000.00, financing 52,500.00, closing cash 109,800.00',
    cf.includes('5,300.00') && cf.includes('−48,000.00') && cf.includes('52,500.00') && cf.includes('109,800.00'), cf.slice(0, 300));
  check('dividends disclosed: declared 4,000.00, paid 2,500.00, still owed 1,500.00', cf.includes('Dividends declared this year 4,000.00: paid in cash 2,500.00, still owed 1,500.00'));
  await page.click('input[name="al-method"][value="direct"]');
  const cfd = await cardText('Cash flow statement');
  check('direct method: receipts from customers 35,000.00, income taxes paid −1,200.00, same operating total 5,300.00',
    cfd.includes('direct method') && cfd.includes('35,000.00') && cfd.includes('−1,200.00') && cfd.includes('5,300.00'));
  await shot('02-direct');

  // ---- a refused transaction changes nothing
  log('Refusal');
  const beforeRefusal = await status();
  await kind('collectReceivable'); await type('Cash collected', 20000);
  const refused = await submit();
  check('collecting 20,000 when customers owe 15,000 is refused with the engine figure', !refused.ok && refused.text.includes('$15,000.00') && refused.text.includes('Nothing in the business has changed.'), refused.text);
  check('after the refusal the statements and history are unchanged', (await status()) === beforeRefusal && (await historyCount()) === 17);
  await shot('03-refused');

  // ---- selecting an earlier step shows that position and its change
  log('Selecting a step');
  const items = await page.$$('.al-history-item');
  await items[8].click(); // #8 depreciation
  await page.waitForFunction(() => document.querySelector('.al-statusbar')?.textContent.includes('after #8'));
  const ch = await text('.al-change');
  check('selecting #8 shows the depreciation change: expense up $12,000.00, no cash moved', ch.includes('Record depreciation') && ch.includes('up $12,000.00') && ch.includes('No cash moved.'), ch.slice(0, 200));
  check('the status bar says "after #8" and later transactions are noted as not included', (await status()).includes('after #8') && ch.includes('Viewing the position after #8 of 16'));
  await shot('04-step8');
  await clickButton('Show the latest position');

  // ---- undo, redo
  log('Undo and redo');
  await clickButton('Undo');
  check('undo removes the last transaction (16 → 15)', (await historyCount()) === 16);
  await clickButton('Redo');
  check('redo restores it, with the same totals', (await historyCount()) === 17 && /Assets \$172,800\.00/.test(await status()));
  await page.focus('.al-history-item');
  await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control');
  check('Ctrl Z outside a field undoes one step', (await historyCount()) === 16);
  await page.keyboard.down('Control'); await page.keyboard.down('Shift'); await page.keyboard.press('z'); await page.keyboard.up('Shift'); await page.keyboard.up('Control');
  check('Shift Ctrl Z redoes it', (await historyCount()) === 17);
  const numeric = await (await field('Cash collected')).$('input');
  await numeric.focus();
  await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control');
  check('Ctrl Z inside a number field is left to the field (no transaction undone)', (await historyCount()) === 17);

  // ---- persistence across reload
  log('Persistence');
  await page.reload({ waitUntil: 'networkidle0' });
  await openLab();
  check('after a reload the year is still there: 16 transactions, same totals',
    (await historyCount()) === 17 && /Assets \$172,800\.00 = Liabilities \$70,800\.00 \+ Equity \$102,000\.00/.test(await status()));
  // 5E.2: the working document is stored under the schema 2 key; was the version 1 key 'spire:accounting.lab' and the
  // notice 'could not be restored'. The unreadable copy is now set aside, not overwritten.
  // 5E.3: the schema 3 key 'spire:accounting.lab.v3' (was 'spire:accounting.lab.v2', labSchema 2, '….v2-unreadable').
  const corrupt = JSON.stringify({ labSchema: 3, data: { name: 'x', transactions: [{ kind: 'mint' }] } });
  await page.evaluate((c) => localStorage.setItem('spire:accounting.lab.v3', c), corrupt);
  await page.reload({ waitUntil: 'networkidle0' });
  await openLab();
  check('a corrupted stored document falls back to the simple company with a notice', /Assets \$100,000\.00/.test(await status()) && (await historyCount()) === 1 && (await page.content()).includes('could not be read'));
  check('…and the unreadable copy is set aside, not deleted', (await page.evaluate(() => localStorage.getItem('spire:accounting.lab.v3-unreadable'))) === corrupt);

  // Migration (Phase 5E.2): a document saved by a Phase 5D build, under the version 1 key only.
  log('Migration from version 1');
  const v1 = JSON.stringify({ version: 1, data: { name: 'Old shop', opening: { balances: { cash: 5000000, commonStockAndApic: 5000000 } }, settings: { incomeTax: { enabled: false, rate: 0.25 } }, transactions: [{ id: 't1', kind: 'issueEquity', amount: 1000000 }] } });
  await page.evaluate((x) => { localStorage.clear(); localStorage.setItem('spire:accounting.lab', x); }, v1);
  await page.reload({ waitUntil: 'networkidle0' });
  await openLab();
  check('a version 1 document opens with its transaction: assets $60,000.00', (await historyCount()) === 2 && /Assets \$60,000\.00 = Liabilities \$0\.00 \+ Equity \$60,000\.00/.test(await status()));
  // 5E.3: migrated to the schema 3 key (was: saved under the schema 2 key 'spire:accounting.lab.v2' with labSchema 2).
  const stored = await page.evaluate(() => ({ v1: localStorage.getItem('spire:accounting.lab'), backup: localStorage.getItem('spire:accounting.lab.v1-backup'), v2: localStorage.getItem('spire:accounting.lab.v2'), v3: localStorage.getItem('spire:accounting.lab.v3') }));
  check('the version 1 original is untouched, a backup copy is kept, and the migrated document is saved under the schema 3 key (never the schema 2 key)',
    stored.v1 === v1 && stored.backup === v1 && stored.v2 === null && !!stored.v3 && JSON.parse(stored.v3).labSchema === 3 && JSON.parse(stored.v3).data.transactions.length === 1);
  await page.reload({ waitUntil: 'networkidle0' });
  await openLab();
  check('after another reload it is read from the schema 3 key, unchanged', (await historyCount()) === 2 && /Assets \$60,000\.00/.test(await status()));

  // Migration (Phase 5E.3): a document saved by a Phase 5E.2 build, under the schema 2 key only.
  log('Migration from schema 2');
  const v2doc = JSON.stringify({ labSchema: 2, data: { name: 'Tier 1 shop', opening: { balances: { cash: 5000000, accountsReceivable: 1000000, allowanceForCreditLosses: 50000, commonStockAndApic: 5950000 } }, settings: { incomeTax: { enabled: false, rate: 0.25 } }, transactions: [{ id: 't1', kind: 'estimateCreditLosses', expectedLossRate: 0.1 }] } });
  await page.evaluate((x) => { localStorage.clear(); localStorage.setItem('spire:accounting.lab.v2', x); }, v2doc);
  await page.reload({ waitUntil: 'networkidle0' });
  await openLab();
  check('a schema 2 document opens with its transaction: assets 59,000.00 after raising the allowance to 1,000', (await historyCount()) === 2 && /Assets \$59,000\.00 = Liabilities \$0\.00 \+ Equity \$59,000\.00/.test(await status()), await status());
  const stored2 = await page.evaluate(() => ({ v2: localStorage.getItem('spire:accounting.lab.v2'), backup: localStorage.getItem('spire:accounting.lab.v2-backup'), v3: localStorage.getItem('spire:accounting.lab.v3') }));
  check('the schema 2 original is untouched, backed up once, and the document is saved under the schema 3 key',
    stored2.v2 === v2doc && stored2.backup === v2doc && !!stored2.v3 && JSON.parse(stored2.v3).labSchema === 3 && JSON.parse(stored2.v3).data.transactions.length === 1);
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle0' });
  await openLab();

  // ---- scenarios: rebuild quickly, save, reset, load
  log('Saved scenarios');
  await step('equity', async () => { await kind('issueEquity'); await type('Cash raised', 25000); });
  await clickButton('Scenarios');
  await page.type('#al-scenarios input[type=text]', 'Raised 25k');
  await clickButton('Save scenario');
  check('saving a scenario lists it', (await text('#al-scenarios')).includes('Raised 25k'));
  await clickButton('Reset to opening');
  check('reset returns to the opening position', (await historyCount()) === 1 && /Assets \$100,000\.00/.test(await status()));
  await clickButton('Load');
  check('loading the scenario restores its transaction', (await historyCount()) === 2 && /Assets \$125,000\.00/.test(await status()));
  // Phase 5E.2 (D15): loading over work asks first.
  await step('more equity', async () => { await kind('issueEquity'); await type('Cash raised', 1000); });
  await clickButton('Load');
  check('loading a scenario over work asks first, naming the business and its transactions', (await text('#al-scenarios .al-exp-confirm')).includes('and its 2 transactions') && (await historyCount()) === 3);
  await clickButton('Keep my business');
  check('declining keeps the work', (await historyCount()) === 3 && !(await page.$('#al-scenarios .al-exp-confirm')));
  await clickButton('Load');
  await page.click('#al-scenarios .al-exp-confirm .al-btn--primary');
  check('confirming loads the scenario', (await historyCount()) === 2 && /Assets \$125,000\.00/.test(await status()));

  // ---- the sample business and a linked opening record
  log('Sample business and manual entry');
  const tabs = await page.$$('[role=tab]');
  for (const t of tabs) if ((await t.evaluate((e) => e.textContent)) === 'Opening position') await t.click();
  const sampleBtns = await page.$$('button');
  for (const b of sampleBtns) if ((await b.evaluate((e) => e.textContent)).startsWith('Harbor Street Bikes')) { await b.click(); break; }
  // 5E.2 (D15): a sample now asks before replacing work, as experiments did.
  check('starting from the sample over work asks first', !!(await page.$('.al-opening .al-exp-confirm')));
  await clickButton('Start from Harbor Street Bikes');
  await page.waitForFunction(() => document.querySelector('.al-statusbar')?.textContent.includes('101,000.00'));
  check('the sample business opens at assets $101,000.00 = $37,000.00 + $64,000.00', /Assets \$101,000\.00 = Liabilities \$37,000\.00 \+ Equity \$64,000\.00/.test(await status()));
  await step('pay old dividend', async () => { await kind('payDividend'); await record('Declaration', 'Last year’s dividend'); await type('Cash paid', 2000); });
  check('paying last year’s dividend (an opening record) lowers cash and dividends payable by 2,000', /Assets \$99,000\.00 = Liabilities \$35,000\.00/.test(await status()));
  await page.click('.al-form-head input[type=checkbox]');
  await kind('journal');
  await page.type('.al-manual input[type=text]', 'Write down damaged stock');
  await page.select('select[aria-label="Line 1 account"]', 'costOfGoodsSold');
  await page.select('select[aria-label="Line 2 account"]', 'inventory');
  await page.select('select[aria-label="Line 2 side"]', 'credit');
  for (const n of [1, 2]) await typeInto(await page.$(`input[aria-label="Line ${n} amount"]`), 500);
  check('the manual entry shows it is balanced', (await text('.al-balance')).includes('balanced') && !(await text('.al-balance')).includes('not balanced'));
  const manual = await submit();
  check('the manual write-down is accepted: assets fall by 500.00', manual.ok && /Assets \$98,500\.00/.test(await status()));
  await shot('05-sample-manual');

  // ---- Phase 5E.2: a template and every Tier 1 form not covered by the experiments
  log('Templates and Tier 1 forms');
  const tabTo = async (name) => { for (const t of await page.$$('[role=tab]')) if ((await t.evaluate((e) => e.textContent)) === name) { await t.click(); return; } };
  await tabTo('Opening position');
  const beforeTpl = await status();
  await clickButton('Ridgeline Consulting: a consulting firm (services)');
  check('a template asks before replacing work', !!(await page.$('.al-opening .al-exp-confirm')) && (await status()) === beforeTpl);
  await clickButton('Keep my business');
  check('declining keeps the business', (await status()) === beforeTpl);
  const assumptionsBtns = await page.$$('.al-template-list button[aria-expanded]');
  await assumptionsBtns[1].click();
  check('a template’s assumptions open on request', (await text('.al-template-list')).includes('There is no unbilled work') && (await assumptionsBtns[1].evaluate((e) => e.getAttribute('aria-expanded'))) === 'true');
  await clickButton('Ridgeline Consulting: a consulting firm (services)');
  await clickButton('Start from Ridgeline Consulting');
  await page.waitForFunction(() => document.querySelector('.al-statusbar')?.textContent.includes('92,000.00'));
  check('Ridgeline opens at assets $92,000.00 = $12,000.00 + $80,000.00 with all 18 checks (5E.3: was 15)',
    /Assets \$92,000\.00 = Liabilities \$12,000\.00 \+ Equity \$80,000\.00/.test(await status()) && (await status()).includes('18 of 18 checks hold'));
  check('the banner says the template is illustrative, not a benchmark', (await text('.al-banner')).includes('not industry benchmarks'));
  const openingText = await text('.al-opening');
  check('the opening editor shows its allowance and wages owed under More accounts', openingText.includes('Wages owed (accrued)') && openingText.includes('Allowance for credit losses'), `name field: ${await page.$eval('.al-opening input[type=text]', (e) => e.value)}; ${openingText.slice(openingText.indexOf('More accounts'), openingText.indexOf('More accounts') + 120)}`);
  await step('accrue wages', async () => { await kind('accrueExpense'); await type('Amount owed', 2000); });
  await step('pay wages owed', async () => { await kind('payAccrued'); await type('Cash paid', 10000); });
  await step('pay wages', async () => { await kind('payWages'); await type('Wages paid', 3000); });
  const refusedCollect = await (async () => { await kind('collectReceivable'); await type('Cash collected', 44000); return submit(); })();
  check('collecting 44,000 of 45,000 against a 2,000 allowance is refused, naming the 1,000 to release', !refusedCollect.ok && refusedCollect.text.includes('Release at least 1,000.00 of the allowance'), refusedCollect.text);
  await type('Allowance to release', 1000);
  const okCollect = await submit();
  check('with an explicit release of 1,000 the collection is accepted', okCollect.ok, okCollect.text);
  await step('dispose of computers', async () => { await kind('disposeAsset'); await record('Equipment', 'Computers'); await type('Cash received for it', 7000); });
  await step('buy back shares', async () => { await kind('repurchaseShares'); await type('Cash paid', 5000); });
  await step('reissue below cost', async () => { await kind('reissueTreasuryShares'); await type('What the company paid', 5000); await type('Cash received now', 4000); });
  await step('take a deposit', async () => { await kind('receiveDeposit'); await type('Deposit received', 3000); });
  await step('deliver against it', async () => { await kind('applyDeposit'); await type('Part of the deposit used', 3000); await type('Cost of the goods delivered', 0); });
  // By hand: ACCOUNTING_LAB_SPEC §15.8.
  check('after the nine Tier 1 transactions: assets $81,000.00 = liabilities $4,000.00 + equity $77,000.00, all 18 checks (5E.3: was 15)',
    /Assets \$81,000\.00 = Liabilities \$4,000\.00 \+ Equity \$77,000\.00/.test(await status()) && (await status()).includes('18 of 18 checks hold'), await status());
  const isText = await cardText('Income statement');
  check('the income statement shows the 1,000 disposal loss apart from revenue', isText.includes('Gain (loss) on disposal of assets') && /(−|-|\()1,000\.00/.test(isText), isText.slice(0, 400));
  check('the retained earnings statement names the 1,000 treasury charge', (await cardText('Balance sheet')).includes('Less treasury shares reissued below cost'));
  await tabTo('Records');
  const recText = await text('.al-details');
  check('the records tab lists the disposal, the deposit, wages owed, credit losses and treasury stock',
    ['Equipment disposed of', 'Customer deposits', 'Wages and expenses owed', 'Credit losses', 'Treasury stock'].every((x) => recText.includes(x)));
  await shot('09-tier1');

  // ---- keyboard and layout
  log('Keyboard and layout');
  const firstTab = await page.$('[role=tab]');
  await firstTab.focus(); await page.keyboard.press('ArrowRight');
  check('arrow keys move between detail tabs', await page.evaluate(() => document.activeElement?.getAttribute('role') === 'tab' && document.activeElement.textContent === 'Records'));
  await page.setViewport({ width: 390, height: 844 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const offenders = overflow > 1 ? await page.evaluate(() => [...document.querySelectorAll('.al *')].filter((e) => e.getBoundingClientRect().right > document.documentElement.clientWidth + 1 && e.getBoundingClientRect().width > 0).slice(0, 6).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 30)}`).join(', ')) : '';
  check('on a 390px-wide screen the page does not scroll sideways', overflow <= 1, `overflow ${overflow}px: ${offenders}`);
  await shot('06-mobile');

  // ---- optional explanations (ACCOUNTING_LAB_SPEC §13)
  log('Explanations');
  await page.setViewport({ width: 1440, height: 900 });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle0' });
  await openLab();
  const openCount = () => page.$$eval('.al .lx-trigger[aria-expanded="true"]', (x) => x.length);
  check('no explanation opens by itself', (await openCount()) === 0 && !(await page.$('.al .lx-body')));
  await step('equipment', async () => { await kind('purchaseEquipment'); await type('Cost', 36000); await type('Expected value', 6000); await type('Useful life', 5); await choose('Cash now'); });
  await step('depreciate', async () => { await kind('depreciate'); await type('Months of use', 12); });
  const trigger = async (label) => {
    for (const b of await page.$$('.al .lx-trigger')) if ((await b.evaluate((e) => e.textContent.replace(/^[+−]/, '').trim())) === label) return b;
    throw new Error(`no explanation "${label}"`);
  };
  const why = await trigger('Why did it change?');
  await why.focus();
  await page.keyboard.press('Enter');
  const whyText = await text('.al-change .lx-body');
  check('"Why did it change?" opens with the keyboard and shows what changed, the driver and why it matters',
    whyText.includes('Net income down $6,000.00') && whyText.includes('No cash moved.') && whyText.includes('What drove it') && whyText.includes('Why it matters'), whyText.slice(0, 300));
  check('it says the depreciation add-back brings in no cash', whyText.includes('Adding depreciation back does not bring in cash'));
  await page.keyboard.press('Escape');
  check('Escape closes it and keeps focus on the button', (await openCount()) === 0 && (await page.evaluate(() => document.activeElement?.classList.contains('lx-trigger'))));
  await (await trigger('Direct and indirect cash flow')).click();
  const methods = await text('.al-slot-rest > .lx .lx-body');
  check('the cash-method explanation quotes the engine: 0.00 by both views', methods.includes('$0.00 by the indirect view and $0.00 by the direct'), methods.slice(0, 200));
  for (const t of await page.$$('[role=tab]')) if ((await t.evaluate((e) => e.textContent)) === 'Concepts') await t.click();
  check('the Concepts tab offers nineteen ideas, all closed (5E.2: was eleven; 5E.3: was fifteen)', (await page.$$('.al-concepts .lx-trigger')).length === 19 && !(await page.$('.al-concepts .lx-body')));
  await (await trigger('Capital expenditure and depreciation')).click();
  check('opening one shows its fields', (await text('.al-concepts')).includes('Where the usual reading stops'));
  await step('overspend', async () => { await kind('payOperatingExpense'); await type('Expense paid', 200000); });
  for (const t of await page.$$('[role=tab]')) if ((await t.evaluate((e) => e.textContent)) === 'Checks') await t.click();
  await (await trigger('Distress or an accounting error?')).click();
  const distress = await text('.al-details .lx-body');
  check('negative cash is called distress, not an accounting error, with all 18 checks holding (5E.3: was 15)',
    distress.includes('Financial distress is not an accounting error') && distress.includes('all 18 checks still hold') && (await status()).includes('18 of 18 checks hold'), distress.slice(0, 300));
  await shot('07-explanations');

  // ---- experiments
  log('Experiments');
  const tryIt = async (title) => { await page.click(`button[aria-label="Try: ${title}"]`); };
  // A suggestion fills the form in an effect after the click, so wait until
  // the form has stopped changing before typing or submitting.
  const settle = () => page.evaluate(async () => {
    const snap = () => document.querySelector('.al-form').innerHTML + document.querySelector('.al-form select').value;
    let prev = null;
    for (let i = 0; i < 50; i++) {
      await new Promise((r) => setTimeout(r, 60));
      const now = snap();
      if (now === prev) return;
      prev = now;
    }
  });
  const fillStep = async (label) => { await clickButton(`Fill in: ${label}`); await settle(); };
  await clickButton('Experiments');
  const before = await status();
  await tryIt('The depreciation effect');
  check('starting an experiment over work asks first', !!(await page.$('.al-exp-confirm')) && (await status()) === before);
  await clickButton('Keep my business');
  check('declining keeps the business as it was', !(await page.$('.al-exp-confirm')) && (await status()) === before && (await historyCount()) === 4);
  await tryIt('The depreciation effect');
  await clickButton('Replace and start');
  check('confirming replaces it with the experiment’s opening', (await historyCount()) === 1 && /Assets \$100,000\.00/.test(await status()));
  check('the experiment records nothing by itself', (await historyCount()) === 1);
  await clickButton('Leave experiment');
  await clickButton('Reset to opening').catch(() => {});

  const play = async (title, steps, expect) => {
    await tryIt(title);
    if (await page.$('.al-exp-confirm')) await clickButton('Replace and start');
    for (const label of steps) { await fillStep(label); const r = await submit(); check(`${title}: “${label}” fills the form and is accepted`, r.ok, r.text); }
    const st = await status();
    check(`${title}: ${expect.name}`, expect.re.test(st) && st.includes('18 of 18 checks hold'), st); // 5E.3: was 15 of 15
    await clickButton('Leave experiment');
  };
  await play('Profitable but cash-poor', ['Stock up on account', 'Make a credit sale', 'Pay the supplier', 'Pay running costs', 'Collect part of the money'],
    { name: 'assets 40,000.00 = equity 40,000.00 (profit 10,000 on 30,000 of shares)', re: /Assets \$40,000\.00 = Liabilities \$0\.00 \+ Equity \$40,000\.00/ });
  await play('The depreciation effect', ['Buy equipment', 'Record a year of depreciation'],
    { name: 'assets 94,000.00 after 6,000.00 of depreciation', re: /Assets \$94,000\.00/ });
  await play('Borrowing isn’t revenue', ['Borrow', 'Record a year of interest', 'Pay the interest', 'Repay part of the loan'],
    { name: 'debt 40,000.00, equity 96,000.00', re: /Liabilities \$40,000\.00 \+ Equity \$96,000\.00/ });
  await play('Pay now, expense later', ['Pay for cover in advance', 'Use three months', 'Use the rest'],
    { name: 'equity 88,000.00 once all of it is expensed', re: /Equity \$88,000\.00/ });
  await play('Where did the profits go?', ['Buy stock for cash', 'Make a cash sale', 'Declare a dividend', 'Pay the dividend'],
    { name: 'assets 112,000.00, no dividend owed', re: /Assets \$112,000\.00 = Liabilities \$0\.00/ });
  // Phase 5E.2 experiments.
  await play('Customers who may not pay', ['Bill customers on credit', 'Estimate credit losses', 'Write off one customer', 'Collect from the others', 'A written-off customer pays after all'],
    { name: 'assets 48,000.00 = equity 48,000.00 (revenue 40,000 less 2,000 expected losses)', re: /Assets \$48,000\.00 = Liabilities \$0\.00 \+ Equity \$48,000\.00/ });
  await play('Cash first, revenue later', ['Receive a year of subscription fees', 'Provide three months of service', 'Take a deposit for an order', 'Refund the deposit'],
    { name: 'assets 22,000.00 = liabilities 9,000.00 + equity 13,000.00', re: /Assets \$22,000\.00 = Liabilities \$9,000\.00 \+ Equity \$13,000\.00/ });
  await tryIt('Customers who may not pay');
  if (await page.$('.al-exp-confirm')) await clickButton('Replace and start');
  check('the credit loss experiment shows the direct write-off method only as a labelled comparison', (await text('#al-experiments')).includes('For comparison only') && (await text('#al-experiments')).includes('not US GAAP'));
  await clickButton('Leave experiment');
  await shot('08-experiments');

  // Assumptions stay the student's: change the dividend and the suggestion follows.
  await tryIt('Where did the profits go?');
  await clickButton('Replace and start');
  for (const label of ['Buy stock for cash', 'Make a cash sale']) { await fillStep(label); await submit(); }
  await fillStep('Declare a dividend'); await type('Dividend', 5000); await submit();
  await fillStep('Pay the dividend');
  check('a changed dividend is what the payment step suggests', (await (await field('Cash paid')).$eval('input', (e) => e.value)) === '5,000');
  await clickButton('Leave experiment');

  // ---- Phase 5E.3: Lantern Books by the unit, a return, the cost flow policy and impairment.
  // Figures by hand: ACCOUNTING_LAB_SPEC §16 (books 2,500 at 10 and 2,500 at 14; fittings carrying 18,000, 72 months left).
  log('Tier 2: units, a return, the cost flow policy and impairment');
  await page.setViewport({ width: 1440, height: 900 });
  await tabTo('Opening position');
  await clickButton('Lantern Books: a bookshop (retail)');
  if (await page.$('.al-opening .al-exp-confirm')) await clickButton('Start from Lantern Books');
  await page.waitForFunction(() => document.querySelector('.al-statusbar')?.textContent.includes('118,000.00'));
  check('Lantern Books opens at assets 118,000.00 = liabilities 55,000.00 + equity 63,000.00, all 18 checks',
    /Assets \$118,000\.00 = Liabilities \$55,000\.00 \+ Equity \$63,000\.00/.test(await status()) && (await status()).includes('18 of 18 checks hold'), await status());
  await kind('sale');
  const saleLabels = await page.$$eval('.al-form label.al-field .al-label', (xs) => xs.map((x) => x.textContent.trim()));
  check('a business tracking units asks for units sold, not a stated cost of goods', saleLabels.some((l) => l.startsWith('Units sold')) && !saleLabels.some((l) => l.startsWith('Cost of the goods sold')), saleLabels.join(' | '));
  await step('sell 3,000 books for cash', async () => { await type('Selling price', 90000); await type('Units sold', 3000); await choose('Cash now'); });
  check('FIFO: 2,500 at 10 and 500 at 14 = cost of goods 32,000.00; assets 176,000.00 = 55,000.00 + 121,000.00',
    /Assets \$176,000\.00 = Liabilities \$55,000\.00 \+ Equity \$121,000\.00/.test(await status()) && (await cardText('Income statement')).includes('32,000.00'), await status());
  await kind('returnSale');
  const saleSel = await (await field('Sale')).$('select');
  const saleIds = await saleSel.$$eval('option', (os) => os.map((o) => o.value).filter(Boolean));
  check('the sale by units can be chosen for a return', saleIds.length === 1);
  await saleSel.select(saleIds[0]);
  await type('Units returned', 100);
  const refundShown = await (await field('Cash refunded')).$eval('input', (e) => e.value);
  check('a cash sale’s refund is suggested at the revenue 100 books carried: 3,000', refundShown.replace(/,/g, '') === '3000', refundShown); // focused after Tab, so shown without grouping
  const ret = await submit();
  check('the return comes back at the cost it left at, 32,000 × 100 ÷ 3,000 = 1,066.67: assets 174,066.67 = 55,000.00 + 119,066.67',
    ret.ok && /Assets \$174,066\.67 = Liabilities \$55,000\.00 \+ Equity \$119,066\.67/.test(await status()), ret.text ?? await status());
  const isRet = await cardText('Income statement');
  check('the income statement shows sales returns of 3,000.00 against revenue 90,000.00, cost of goods 30,933.33 and gross profit 56,066.67',
    /Sales returns and discounts\D*3,000\.00/.test(isRet) && isRet.includes('90,000.00') && isRet.includes('30,933.33') && /Gross profit\D*1,933\.33\D*56,066\.67/.test(isRet), isRet.slice(0, 300));
  await page.click('input[name="al-method"][value="direct"]');
  const cashFifo = await cardText('Cash flow statement');
  check('direct cash flows: 90,000.00 received, 3,000.00 refunded, closing cash 127,000.00', cashFifo.includes('90,000.00') && cashFifo.includes('−3,000.00') && cashFifo.includes('127,000.00'), cashFifo.slice(0, 300));

  await tabTo('Assumptions');
  const flowSel = await page.$('.al-field--inline select');
  const flowOptions = await flowSel.$$eval('option', (os) => os.map((o) => o.textContent));
  check('the Assumptions tab offers FIFO, LIFO and moving average, LIFO labelled US GAAP only and prohibited under IFRS',
    flowOptions.length === 3 && flowOptions.some((o) => o.includes('LIFO') && o.includes('US GAAP only, prohibited under IFRS')), flowOptions.join(' | '));
  const beforeFlow = await status();
  await flowSel.select('lifo');
  check('choosing LIFO with a sale recorded asks first and changes nothing yet', !!(await page.$('[role=alertdialog][aria-label^="Change the cost flow"]')) && (await status()) === beforeFlow);
  await clickButton('Keep FIFO');
  check('keeping FIFO leaves the business and the choice as they were', (await status()) === beforeFlow && (await flowSel.evaluate((e) => e.value)) === 'fifo' && !(await page.$('[role=alertdialog]')));
  await flowSel.select('lifo');
  await clickButton('Change the policy');
  await page.waitForFunction((b) => document.querySelector('.al-statusbar')?.textContent.replace(/\s+/g, ' ') !== b, { timeout: 4000 }, beforeFlow);
  check('LIFO re-measures the sale: 2,500 at 14 and 500 at 10 = 40,000, less 1,333.33 returned: assets 166,333.33 = 55,000.00 + 111,333.33',
    /Assets \$166,333\.33 = Liabilities \$55,000\.00 \+ Equity \$111,333\.33/.test(await status()), await status());
  check('…and every cash flow is identical to FIFO', (await cardText('Cash flow statement')) === cashFifo);
  check('the history is unchanged by the policy (2 transactions)', (await historyCount()) === 3);
  await clickButton('Undo');
  check('undo brings FIFO back', (await status()) === beforeFlow && (await (await page.$('.al-field--inline select')).evaluate((e) => e.value)) === 'fifo', await status());
  await clickButton('Redo');
  check('redo applies LIFO again', /Assets \$166,333\.33/.test(await status()));

  await step('test the fittings: recoverable', async () => { await kind('testImpairment'); await record('Asset', 'Shop fittings'); await type('Future cash flows', 20000); await type('Fair value now', 15000); });
  check('a recoverable test (20,000 covers the 18,000 carrying amount) is accepted with no change', /Assets \$166,333\.33/.test(await status()) && (await historyCount()) === 4);
  await step('test the fittings again: impaired', async () => { await kind('testImpairment'); await record('Asset', 'Shop fittings'); await type('Future cash flows', 15000); await type('Fair value now', 12000); });
  check('15,000 no longer covers 18,000: written down to fair value 12,000, loss 6,000: assets 160,333.33', /Assets \$160,333\.33 = Liabilities \$55,000\.00 \+ Equity \$105,333\.33/.test(await status()), await status());
  await step('a year of depreciation after impairment', async () => { await kind('depreciate'); await record('Equipment', 'Shop fittings'); await type('Months of use', 12); });
  check('depreciation follows the new carrying amount: 12,000 × 12 ÷ 72 = 2,000: assets 158,333.33', /Assets \$158,333\.33/.test(await status()) && (await status()).includes('18 of 18 checks hold'), await status());
  await tabTo('Records');
  const t2rec = await text('.al-details');
  check('the records show the LIFO layers, the sale and return, and both impairment tests',
    ['Inventory by units (cost layers, LIFO)', 'Sales by units', 'Impairment tests', 'Recoverable: no impairment'].every((x) => t2rec.includes(x)), t2rec.slice(0, 400));
  await shot('10-tier2');

  // ---- Phase D14: the visual hierarchy and usability pass. Discoverability, reading order, impact, detail access,
  // validation, keyboard and narrow layouts, on Lantern Books after the Tier 2 steps above.
  log('D14 hierarchy and usability');
  await page.setViewport({ width: 1440, height: 900 });
  await tabTo('Journal');
  // Discoverability: every area is a visible button; together they reach every kind, each through the select of its area.
  const areas = await page.$$eval('.al-chip', (xs) => xs.map((x) => ({ name: x.textContent.trim(), kinds: x.dataset.kinds.split(' ') })));
  const allKinds = areas.flatMap((a) => a.kinds);
  check('the activity picker shows ten areas as buttons, none empty', areas.length === 10 && areas.every((a) => a.kinds.length > 0), areas.map((a) => a.name).join(' | '));
  check('the areas reach all 39 standard kinds exactly once', allKinds.length === 39 && new Set(allKinds).size === 39, String(allKinds.length));
  let reachable = true, detail = '';
  for (const a of areas) {
    await clickButton(a.name);
    const opts = await page.$$eval('.al-form > label.al-field select option', (os) => os.map((o) => o.value));
    if (JSON.stringify(opts) !== JSON.stringify(a.kinds)) { reachable = false; detail += `${a.name}: ${opts.join(',')}; `; }
    if (!(await page.$('.al-form button[type=submit]')) || !(await page.$('.al-summary'))) { reachable = false; detail += `${a.name}: no form; `; }
    if ((await page.$eval('.al-chip.is-active', (e) => e.textContent.trim())) !== a.name || (await page.$$('.al-chip[aria-pressed="true"]')).length !== 1) { reachable = false; detail += `${a.name}: pressed state; `; }
  }
  check('choosing each area lists exactly its activities, each with its form, and one area is marked pressed', reachable, detail);
  let kindsOk = true;
  for (const k of allKinds) {
    await kind(k);
    if ((await page.$eval('.al-form > label.al-field select', (e) => e.value)) !== k) kindsOk = false;
  }
  check('all 39 kinds can be chosen one after another', kindsOk);
  await page.click('.al-form-head input[type=checkbox]');
  check('turning Advanced on adds the manual journal entry as an eleventh area', (await page.$$('.al-chip')).length === 11 && (await page.$$eval('.al-chip', (xs) => xs.some((x) => x.dataset.kinds === 'journal'))));
  await page.click('.al-form-head input[type=checkbox]');
  check('…and turning it off removes it', (await page.$$('.al-chip')).length === 10);

  // Keyboard: an area is a button reached by Tab, changed by Enter or Space, and keeps focus.
  await page.focus('.al-chip');
  await page.keyboard.press('Tab');
  const focused = await page.evaluate(() => document.activeElement?.className ?? '');
  await page.keyboard.press('Enter');
  const afterEnter = await page.evaluate(() => ({ cls: document.activeElement?.className ?? '', pressed: document.activeElement?.getAttribute('aria-pressed') }));
  check('Tab moves between areas; Enter chooses one and focus stays on it', focused.includes('al-chip') && afterEnter.cls.includes('al-chip') && afterEnter.pressed === 'true', `${focused} / ${JSON.stringify(afterEnter)}`);
  await page.keyboard.press('Tab'); await page.keyboard.press('Space');
  check('Space chooses an area too', (await page.evaluate(() => document.activeElement?.getAttribute('aria-pressed'))) === 'true');
  const tabbables = await page.evaluate(() => { const f = document.querySelector('.al-form'); return [...f.querySelectorAll('button, select, input')].filter((e) => !e.disabled && e.tabIndex >= 0).length; });
  check('every control in the form can be reached by keyboard', tabbables > 12, String(tabbables));

  // Recording and impact: the latest activity's effect is the first thing after the form, and is separate from the statements.
  await kind('purchaseInventory');
  await type('Cost of the goods', 1500); await type('Units bought', 100); await choose('Cash now');
  const rec = await submit();
  check('a representative transaction records (bought 100 books for 1,500 cash)', rec.ok, rec.text);
  const kicker = await text('.al-change .al-kicker');
  const chg = await text('.al-change');
  check('the effect of the latest activity is labelled as such and names what moved', kicker === 'Effect of the latest activity' && chg.includes('Cash moved') && /Cash\s*▼ down \$1,500\.00/.test(chg) || /down \$1,500\.00/.test(chg), chg.slice(0, 220));
  check('the effect is stated apart from the cumulative statements: it says the statements below are cumulative', chg.includes('alone') && chg.includes('cumulative position, not this change'));
  check('the statements have their own cumulative heading', (await text('.al-section-title')).startsWith('Where the business stands'));
  check('changes carry no gain or loss wording: only up and down with the real amount', !/gain|loss|good|bad/i.test(await text('.al-effects')), await text('.al-effects'));
  const order = await page.evaluate(() => {
    const y = (s) => document.querySelector(s)?.getBoundingClientRect().top ?? -1;
    return { form: y('.al-form'), change: y('.al-change'), stmts: y('.al-statements'), details: y('.al-details'), history: y('.al-slot-history') };
  });
  check('on a wide screen the effect comes first in the main column, above the statements and then the detail', order.change < order.stmts && order.stmts < order.details, JSON.stringify(order));

  // Validation: a refusal is shown beside the form, in an alert, and nothing changes.
  const beforeBad = await status();
  await kind('sale');
  await type('Selling price', 100); await type('Units sold', 999999);
  const bad = await submit();
  check('selling more books than are on hand is refused in an alert, saying nothing changed', !bad.ok && bad.text.includes('Not recorded') && bad.text.includes('Nothing in the business has changed.'), bad.text);
  check('…and the alert is announced (role alert) while the statements are unchanged', !!(await page.$('.al-form [role=alert]')) && (await status()) === beforeBad);

  // Full statements and supporting detail remain reachable.
  const names = ['Income statement', 'Balance sheet', 'Cash flow statement'];
  check('the three full statements are present, each as its own labelled section', (await Promise.all(names.map((a) => page.$(`section[aria-label="${a}"]`)))).every(Boolean));
  const tabsFound = await page.$$eval('[role=tab]', (xs) => xs.map((x) => x.textContent.replace(/ ✗$/, '')));
  check('all six detail tabs are present', JSON.stringify(tabsFound) === JSON.stringify(['Journal', 'Records', 'Checks', 'Concepts', 'Assumptions', 'Opening position']), tabsFound.join(' | '));
  let panels = true;
  for (const name of tabsFound) { await tabTo(name); const p = await text('#al-tabpanel'); if (p.length < 20) panels = false; if ((await page.$eval('[role=tab][aria-selected=true]', (e) => e.textContent)) !== name) panels = false; }
  check('each detail tab opens a panel with content', panels);
  await tabTo('Checks');
  check('the checks stay one click away from the status bar badge', (await text('#al-tabpanel')).includes('inventory-conservation') || (await text('#al-tabpanel')).toLowerCase().includes('inventory'));
  await tabTo('Journal');
  check('the detail area is labelled as supporting detail', (await text('.al-details > .al-kicker')) === 'Supporting detail');

  // Explore controls: the Explore group holds only the working Experiments and Scenarios buttons.
  const explore = await page.$$eval('[role=group][aria-label="Explore"] button', (xs) => xs.map((x) => x.textContent.replace(/\s*\(\d+\)/, '').trim()));
  check('the Explore group holds only working controls (Experiments, Scenarios)', JSON.stringify(explore) === JSON.stringify(['Experiments', 'Scenarios']), explore.join(' | '));
  check('no control in the header is disabled-looking placeholder text', !(await text('.al-header')).toLowerCase().includes('coming soon'));

  // Layouts: 1280×800 and 390 wide, with the opening editor open.
  const noSideways = async () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const clipped = async () => page.evaluate(() => {
    const card = document.querySelector('.al-details')?.getBoundingClientRect(); if (!card) return 'no card';
    return [...document.querySelectorAll('.al-details input, .al-details select, .al-details button')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > card.right + 1 || r.left < card.left - 1); }).length;
  });
  await page.setViewport({ width: 1280, height: 800 });
  await tabTo('Opening position');
  check('at 1280×800 there is no sideways scroll and nothing in the opening editor is clipped', (await noSideways()) <= 1 && (await clipped()) === 0, `${await noSideways()} / ${await clipped()}`);
  await shot('11-d14-1280');
  await page.setViewport({ width: 390, height: 844 });
  check('at 390 the opening editor does not scroll the page sideways', (await noSideways()) <= 1, String(await noSideways()));
  check('at 390 no field or button of the opening editor spills past its card (record rows included)', (await clipped()) === 0, String(await clipped()));
  // The known 5E.2 issue: record rows with several fields clipped their later fields at 390. Load a business that has them.
  const startsWith = async (prefix) => { for (const bt of await page.$$('button')) if ((await bt.evaluate((e) => e.textContent.trim())).startsWith(prefix)) { await bt.click(); return; } throw new Error(`no button ${prefix}`); };
  await startsWith('Harbor Street');
  await startsWith('Start from Harbor');
  await page.waitForFunction(() => document.querySelector('.al-statusbar')?.textContent.includes('Assets'));
  await tabTo('Opening position');
  const rowWidths = await page.$$eval('.al-recordrow .al-input', (xs) => xs.map((x) => Math.round(x.getBoundingClientRect().width)));
  check('at 390 every field in an opening record row is at least 120px wide (none squeezed or clipped)', rowWidths.length >= 8 && rowWidths.every((w) => w >= 120), rowWidths.join(','));
  check('…and the record rows do not scroll the page sideways', (await noSideways()) <= 1 && (await clipped()) === 0, `${await noSideways()} / ${await clipped()}`);
  await shot('12-d14-390-opening');
  await tabTo('Journal');
  const order390 = await page.evaluate(() => {
    const y = (s) => document.querySelector(s)?.getBoundingClientRect().top + window.scrollY * 0 ?? -1;
    const q = (s) => document.querySelector(s).getBoundingClientRect().top;
    return { form: q('.al-slot-form'), change: q('.al-slot-impact'), history: q('.al-slot-history'), rest: q('.al-slot-rest') };
  });
  check('at 390 the order is activity, effect, history, then the statements and detail', order390.form < order390.change && order390.change < order390.history && order390.history < order390.rest, JSON.stringify(order390));
  check('at 390 the journal and statements do not scroll the page sideways', (await noSideways()) <= 1, String(await noSideways()));
  await shot('13-d14-390');
  await page.setViewport({ width: 1440, height: 900 });

  log('Isolation and errors');
  check('nothing was requested from outside the server under test', external.length === 0, external.slice(0, 3).join(' '));
  check('no console errors during the whole session', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
} catch (e) {
  failed++;
  failures.push({ section, name: 'aborted', detail: String(e) });
  console.error('ABORTED in', section, e);
} finally {
  if (failed > 0) await save('failure');
  if (failed > 0) {
    writeFileSync(join(ARTIFACTS, 'console.log'), [...consoleErrors, ...external.map((u) => `blocked ${u}`)].join('\n'));
    console.log(`\nFailures (artifacts in ${ARTIFACTS}/):`);
    for (const f of failures) console.log(`  [${f.section}] ${f.name}${f.detail ? `: ${f.detail}` : ''}`);
  }
  await browser.close();
  await server?.close();
}
console.log(`\nbrowser checks ${passed + failed}   passed ${passed}   failed ${failed}`);
process.exit(failed === 0 ? 0 : 1);
