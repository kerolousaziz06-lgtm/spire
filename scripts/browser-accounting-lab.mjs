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
// D14 corrective pass: the transaction list and the journal are two tabs of the activity workspace; the list is the default, and every
// helper that counts or clicks transactions makes sure it is the one showing (before: the history was always on screen).
async function showTransactions() {
  const tb = await page.$('#al-activity-tab-transactions');
  if (tb && (await tb.evaluate((e) => e.getAttribute('aria-selected'))) !== 'true') await tb.click();
}
const historyCount = async () => { await showTransactions(); return page.$$eval('.al-history-item', (xs) => xs.length); };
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
  const chip = await page.evaluateHandle((v) => [...document.querySelectorAll('.al-chip[data-kinds]')].find((c) => c.dataset.kinds.split(' ').includes(v)) ?? null, value);
  const el = chip.asElement();
  if (el && (await el.evaluate((e) => e.getAttribute('aria-pressed'))) !== 'true') await el.click();
  await page.select('.al-form > label.al-field select', value);
}
async function record(label, id) { const sel = await (await field(label)).$('select'); await sel.select(id); }
async function submit() {
  await showTransactions();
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
// D14 corrective pass: one full statement is shown at a time, under a tab bar (before: all three side by side, found by aria-label).
// The helper opens the statement's tab first, so every earlier statement check reads the same section it always did.
const STATEMENT_TAB = { 'Income statement': 'Income statement', 'Balance sheet': 'Balance sheet', 'Cash flow statement': 'Cash flow' };
const cardText = async (aria) => {
  if (STATEMENT_TAB[aria]) for (const t of await page.$$('[role=tab]')) if ((await t.evaluate((e) => e.textContent)) === STATEMENT_TAB[aria]) { await t.click(); break; }
  return text(`section[aria-label="${aria}"]`);
};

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
  // D14 corrective pass: the opening position is a panel opened from the header (before: the "Opening position" tab).
  for (const bt of await page.$$('.al-toolbar button')) if ((await bt.evaluate((e) => e.textContent)).startsWith('Opening position')) { await bt.click(); break; }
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
  // D14 corrective pass: Journal, Records and Checks are tabs; the opening position, assumptions and concepts are panels opened from the header
  // (before: all six were tabs of one Details card). The helper reaches either by its visible name.
  const tabTo = async (name) => {
    for (const t of await page.$$('[role=tab]')) if ((await t.evaluate((e) => e.textContent.replace(/ ✗$/, ''))).startsWith(name)) { await t.click(); return; }
    for (const bt of await page.$$('.al-toolbar button')) {
      if ((await bt.evaluate((e) => e.textContent.trim())).startsWith(name)) { if ((await bt.evaluate((e) => e.getAttribute('aria-expanded'))) !== 'true') await bt.click(); return; }
    }
    throw new Error(`no tab or header button named ${name}`);
  };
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
  // D14 corrective pass: the single six-tab row became three small tablists, so the arrow keys are checked in each (before: the first tab, then ArrowRight, landed on "Records").
  await page.focus('#al-support-tab-records'); await page.keyboard.press('ArrowRight');
  check('arrow keys move between the supporting tabs', await page.evaluate(() => document.activeElement?.id === 'al-support-tab-checks' && document.activeElement.getAttribute('aria-selected') === 'true'));
  await page.focus('#al-stmt-tab-income'); await page.keyboard.press('ArrowRight');
  check('arrow keys move between the statement tabs and select the one they land on', await page.evaluate(() => document.activeElement?.id === 'al-stmt-tab-balance' && document.activeElement.getAttribute('aria-selected') === 'true'));
  await page.keyboard.press('End');
  check('End goes to the last statement tab and Home to the first', await page.evaluate(() => document.activeElement?.id === 'al-stmt-tab-cash'));
  await page.keyboard.press('Home');
  check('…Home returns to the first', await page.evaluate(() => document.activeElement?.id === 'al-stmt-tab-income'));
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
  await tabTo('Cash flow'); // D14 corrective pass: the explanation belongs to the cash flow statement's panel
  await (await trigger('Direct and indirect cash flow')).click();
  const methods = await text('.al-statements .lx-body'); // was '.al-slot-rest > .lx .lx-body'
  check('the cash-method explanation quotes the engine: 0.00 by both views', methods.includes('$0.00 by the indirect view and $0.00 by the direct'), methods.slice(0, 200));
  await tabTo('Concepts');
  check('the Concepts tab offers nineteen ideas, all closed (5E.2: was eleven; 5E.3: was fifteen)', (await page.$$('.al-concepts .lx-trigger')).length === 19 && !(await page.$('.al-concepts .lx-body')));
  await (await trigger('Capital expenditure and depreciation')).click();
  check('opening one shows its fields', (await text('.al-concepts')).includes('Where the usual reading stops'));
  await step('overspend', async () => { await kind('payOperatingExpense'); await type('Expense paid', 200000); });
  await tabTo('Checks');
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
  // 5E.4A: Experiments opens the comparison workspace; the step-by-step walk-throughs of 5D are its "Guided walk-throughs" choice.
  await clickButton('Guided walk-throughs');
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
  await tabTo('Cash flow'); // D14 corrective pass: the method switch is part of the cash flow tab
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
  const areas = await page.$$eval('.al-chip[data-kinds]', (xs) => xs.map((x) => ({ name: x.textContent.trim(), kinds: x.dataset.kinds.split(' ') })));
  const allKinds = areas.flatMap((a) => a.kinds);
  check('the activity picker shows ten areas as buttons, none empty', areas.length === 10 && areas.every((a) => a.kinds.length > 0), areas.map((a) => a.name).join(' | '));
  check('the areas reach all 39 standard kinds exactly once', allKinds.length === 39 && new Set(allKinds).size === 39, String(allKinds.length));
  let reachable = true, detail = '';
  for (const a of areas) {
    await clickButton(a.name);
    const opts = await page.$$eval('.al-form > label.al-field select option', (os) => os.map((o) => o.value));
    if (JSON.stringify(opts) !== JSON.stringify(a.kinds)) { reachable = false; detail += `${a.name}: ${opts.join(',')}; `; }
    if (!(await page.$('.al-form button[type=submit]')) || !(await page.$('.al-summary'))) { reachable = false; detail += `${a.name}: no form; `; }
    if ((await page.$eval('.al-chip[data-kinds].is-active', (e) => e.textContent.trim())) !== a.name || (await page.$$('.al-chip[data-kinds][aria-pressed="true"]')).length !== 1) { reachable = false; detail += `${a.name}: pressed state; `; }
  }
  check('choosing each area lists exactly its activities, each with its form, and one area is marked pressed', reachable, detail);
  let kindsOk = true;
  for (const k of allKinds) {
    await kind(k);
    if ((await page.$eval('.al-form > label.al-field select', (e) => e.value)) !== k) kindsOk = false;
  }
  check('all 39 kinds can be chosen one after another', kindsOk);
  await page.click('.al-form-head input[type=checkbox]');
  check('turning Advanced on adds the manual journal entry as an eleventh area', (await page.$$('.al-chip[data-kinds]')).length === 11 && (await page.$$eval('.al-chip[data-kinds]', (xs) => xs.some((x) => x.dataset.kinds === 'journal'))));
  await page.click('.al-form-head input[type=checkbox]');
  check('…and turning it off removes it', (await page.$$('.al-chip[data-kinds]')).length === 10);

  // Keyboard: an area is a button reached by Tab, changed by Enter or Space, and keeps focus.
  await page.focus('.al-chip[data-kinds]');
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
  const kicker = await text('.al-change .al-kicker-inline'); // D14 corrective pass: was '.al-change .al-kicker'
  await page.evaluate(() => [...document.querySelectorAll('.al-change .lx-trigger')].find((b) => b.textContent.includes('How to read these figures'))?.click()); // closed by default (progressive disclosure); its text is checked once opened
  const chg = await text('.al-change');
  check('the effect of the latest activity is labelled as such and names what moved', kicker === 'Effect of the latest activity' && chg.includes('Cash moved') && /Cash\s*▼ down \$1,500\.00/.test(chg) || /down \$1,500\.00/.test(chg), chg.slice(0, 220));
  // D14 corrective pass: was chg.includes('cumulative position, not this change'); the sentence now names the two columns.
  check('the effect is stated apart from the cumulative statements: "This activity" is the change alone and "Total" the cumulative position', chg.includes('alone') && chg.includes('cumulative position') && chg.includes('This activity') && chg.includes('Total'));
  check('the statements are labelled cumulative', (await text('.al-stmt-bar .al-section-sub')).startsWith('cumulative')); // was: .al-section-title starting "Where the business stands"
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
  let allThree = true;
  for (const a of names) { await cardText(a); if (!(await page.$(`section[aria-label="${a}"]`))) allThree = false; }
  check('the three full statements are each one click away, each as its own labelled section', allThree);
  // D14 corrective pass: was one row of six tabs ['Journal','Records','Checks','Concepts','Assumptions','Opening position'].
  const tabLabel = (x) => x.textContent.replace(/ ✗$/, '');
  const tabsFound = await page.$$eval('[role=tab]', (xs) => xs.map((x) => x.textContent.replace(/ ✗$/, '')));
  check('the tabs are the activity pair, the three statements and the two supporting tabs',
    JSON.stringify(tabsFound) === JSON.stringify(['Transactions', 'Journal', 'Income statement', 'Balance sheet', 'Cash flow', 'Records', 'Checks and trial balance']), tabsFound.join(' | '));
  let panels = true;
  for (const name of tabsFound) {
    await tabTo(name);
    const info = await page.evaluate((n) => {
      const tb = [...document.querySelectorAll('[role=tab]')].find((x) => x.textContent.replace(/ ✗$/, '') === n);
      const panel = tb && document.getElementById(tb.getAttribute('aria-controls'));
      return { selected: tb?.getAttribute('aria-selected'), len: panel ? panel.textContent.replace(/\s+/g, ' ').trim().length : 0 };
    }, name);
    if (info.selected !== 'true' || info.len < 20) panels = false;
  }
  void tabLabel;
  check('each tab opens a panel with content', panels);
  const panelsOpened = [];
  for (const name of ['Opening position', 'Assumptions', 'Concepts']) { await tabTo(name); panelsOpened.push(`${name}:${(await text('#al-panel')).length > 40}`); }
  check('the opening position, assumptions and concepts each open a panel from the header, one at a time', panelsOpened.every((x) => x.endsWith('true')) && (await page.$$('#al-panel')).length === 1, panelsOpened.join(' '));
  await tabTo('Checks');
  check('the checks stay one click away from the status bar badge', (await text('#al-support-panel')).includes('inventory-conservation') || (await text('#al-support-panel')).toLowerCase().includes('inventory'));
  await tabTo('Journal');
  check('the supporting card is labelled as supporting information and holds only records and verification', (await page.$eval('.al-details', (e) => e.getAttribute('aria-label'))) === 'Supporting information' && !(await text('.al-details')).includes('Concepts'));

  // Explore controls: the Explore group holds only working buttons. 5E.4B adds Analysis (was: Experiments, Scenarios).
  const explore = await page.$$eval('[role=group][aria-label="Explore"] button', (xs) => xs.map((x) => x.textContent.replace(/\s*\(\d+\)/, '').trim()));
  check('the Explore group holds only working controls (Experiments, Scenarios, Analysis)', JSON.stringify(explore) === JSON.stringify(['Experiments', 'Scenarios', 'Analysis']), explore.join(' | '));
  check('no control in the header is disabled-looking placeholder text', !(await text('.al-header')).toLowerCase().includes('coming soon'));

  // Layouts: 1280×800 and 390 wide, with the opening editor open.
  const noSideways = async () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const clipped = async () => page.evaluate(() => {
    const card = document.querySelector('#al-panel')?.getBoundingClientRect(); if (!card) return 'no card'; // D14 corrective pass: was '.al-details' (the opening editor now opens in the header panel)
    return [...document.querySelectorAll('#al-panel input, #al-panel select, #al-panel button')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > card.right + 1 || r.left < card.left - 1); }).length;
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

  // ============================================================================================================================
  // D14 corrective pass: the journal entry beside the impact, three simultaneous summaries, one statement at a time at a fixed
  // place, the old "details" separated by purpose, explanations on request, and no coupling between unrelated components.
  // ============================================================================================================================
  log('D14 corrective pass');
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(BASE, { waitUntil: 'networkidle0' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle0' });
  await openLab();
  const toTop = () => page.evaluate(() => { document.querySelector('.app-content').scrollTop = 0; });
  const docTop = (sel) => page.$eval(sel, (e) => Math.round(e.getBoundingClientRect().top + document.querySelector('.app-content').scrollTop));
  const num = (s) => parseFloat(String(s).replace(/,/g, ''));

  // Before anything is recorded the summaries already stand, and nothing explanatory is open or showing.
  const visibleHelp = () => page.$$eval('.al .al-help', (xs) => xs.filter((e) => { const s = getComputedStyle(e); const r = e.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0 && r.height > 2; }).length);
  check('at the opening the three statement summaries are already on screen', (await page.$$('.al-tile')).length === 3);
  check('no help paragraph is showing and no explanation is open until asked for (progressive disclosure)', (await visibleHelp()) === 0 && (await page.$$eval('.al .lx-trigger[aria-expanded="true"]', (x) => x.length)) === 0);

  await kind('purchaseInventory');
  await type('Cost of the goods', 1500); await type('Units bought', 100); await choose('Cash now');
  const rec2 = await submit();
  check('a purchase of inventory for cash records', rec2.ok, rec2.text);
  await toTop();

  // 1. The engine's debit and credit entry is on screen by default, beside the impact.
  const je = await page.$$eval('.al-change .al-journal tbody tr:not(.al-journal-memo)', (rows) => rows.map((r) => [...r.children].map((c) => c.textContent.trim())));
  check('the engine-generated journal entry is shown without opening anything: Inventory debited and Cash credited 1,500.00',
    je.some((r) => r[0].startsWith('Inventory') && r[1] === '1,500.00' && r[2] === '') && je.some((r) => r[0].startsWith('Cash') && r[1] === '' && r[2] === '1,500.00'), JSON.stringify(je));
  const dr = je.reduce((s, r) => s + (r[1] ? num(r[1]) : 0), 0), cr = je.reduce((s, r) => s + (r[2] ? num(r[2]) : 0), 0);
  check('…its debits equal its credits', dr === cr && dr === 1500, `${dr} / ${cr}`);
  const geo = await page.evaluate(() => {
    const j = document.querySelector('.al-change-journal').getBoundingClientRect(), t = document.querySelector('.al-change-tiles').getBoundingClientRect();
    return { jRight: j.right, tLeft: t.left, jTop: j.top, tTop: t.top, jBottom: j.bottom };
  });
  check('…and sits beside the statement summaries in the same card (journal left, summaries right, level at the top)', geo.jRight <= geo.tLeft + 1 && Math.abs(geo.jTop - geo.tTop) < 40, JSON.stringify(geo));
  const memo = await text('.al-change .al-journal-memo th');
  await tabTo('Journal');
  check('the same entry is in the Journal tab of the activity workspace', (await text('#al-activity-panel-journal')).includes(memo.replace(/engine, no cash|manual entry/, '').trim()), memo);
  await showTransactions();

  // 2. Three compact summaries at once, with signs and the cumulative totals, in the first screen.
  const tiles = await page.$$eval('.al-tile', (xs) => xs.map((x) => { const r = x.getBoundingClientRect(); return { title: x.querySelector('h3').textContent, text: x.textContent.replace(/\s+/g, ' ').trim(), inView: r.top >= 0 && r.bottom <= innerHeight }; }));
  check('three summaries (income statement, balance sheet, cash flow) are on screen together at 1440×900', tiles.map((x) => x.title).join('|') === 'Income statement|Balance sheet|Cash flow' && tiles.every((x) => x.inView), JSON.stringify(tiles.map((x) => x.inView)));
  check('the cash flow summary shows this purchase with its sign: operating and the change in cash are down 1,500.00',
    /Operating\s*▼\s*[−-]1,500\.00\s*[−-]1,500\.00/.test(tiles[2].text) && /Change in cash\s*▼\s*[−-]1,500\.00\s*[−-]1,500\.00/.test(tiles[2].text), tiles[2].text);
  check('the balance sheet summary shows assets unchanged (inventory up, cash down) and the income statement no change: no arrows, totals as before',
    !tiles[1].text.includes('▲') && !tiles[1].text.includes('▼') && tiles[1].text.includes('100,000.00') && !tiles[0].text.includes('▲') && !tiles[0].text.includes('▼'), `${tiles[0].text} / ${tiles[1].text}`);
  // The summaries open the full statements, and the figures agree with them.
  await page.click('.al-tile:nth-child(3) .al-link');
  check('"Full statement" on the cash flow summary opens that statement and puts focus on its tab', await page.evaluate(() => document.activeElement?.id === 'al-stmt-tab-cash' && document.activeElement.getAttribute('aria-selected') === 'true'));
  const cfFull = await cardText('Cash flow statement');
  check('the full cash flow statement agrees with the summary: net change in cash −1,500.00 and closing cash 98,500.00', /Net change in cash\D*[−-]1,500\.00/.test(cfFull) && cfFull.includes('98,500.00'), cfFull.slice(-300));
  await page.click('.al-tile:nth-child(2) .al-link');
  const bsFull = await cardText('Balance sheet');
  check('the full balance sheet agrees with its summary: total assets 100,000.00 = liabilities 0.00 + equity 100,000.00', /Total assets\D*100,000\.00/.test(bsFull) && /Total liabilities and equity\D*100,000\.00/.test(bsFull), bsFull.slice(0, 200));

  // 3. Every full statement is directly reachable; expanding one does not move the access to the others.
  const barY = [];
  for (const name of ['Income statement', 'Balance sheet', 'Cash flow']) {
    await tabTo(name);
    barY.push(await docTop('#al-stmt-tab-cash'));
  }
  check('the cash flow tab stays put while the income statement, balance sheet and cash flow are shown in turn', new Set(barY).size === 1, barY.join(','));
  await tabTo('Balance sheet');
  const cashTabBefore = await docTop('#al-stmt-tab-cash');
  const panelHeightBefore = await page.$eval('#al-stmt-panel', (e) => Math.round(e.getBoundingClientRect().height));
  const zeroToggle = await page.evaluateHandle(() => [...document.querySelectorAll('.al-stmt-bar .al-toggle')].find((l) => l.textContent.includes('Show zero lines')).querySelector('input'));
  await zeroToggle.asElement().click();
  const panelHeightAfter = await page.$eval('#al-stmt-panel', (e) => Math.round(e.getBoundingClientRect().height));
  check('showing every zero line makes the balance sheet longer but the cash flow tab does not move down', panelHeightAfter > panelHeightBefore && (await docTop('#al-stmt-tab-cash')) === cashTabBefore, `${panelHeightBefore}→${panelHeightAfter}; tab ${cashTabBefore}→${await docTop('#al-stmt-tab-cash')}`);
  const sideBefore = await page.evaluate(() => ({ form: Math.round(document.querySelector('.al-form').getBoundingClientRect().height), history: Math.round(document.querySelector('.al-slot-history').getBoundingClientRect().top) }));
  await tabTo('Cash flow');
  const sideAfter = await page.evaluate(() => ({ form: Math.round(document.querySelector('.al-form').getBoundingClientRect().height), history: Math.round(document.querySelector('.al-slot-history').getBoundingClientRect().top) }));
  check('changing the statement does not resize or move the form or the transaction list beside it', JSON.stringify(sideBefore) === JSON.stringify(sideAfter), `${JSON.stringify(sideBefore)} / ${JSON.stringify(sideAfter)}`);
  await zeroToggle.asElement().click();
  const impactBefore = await page.$eval('.al-change', (e) => Math.round(e.getBoundingClientRect().height));
  await tabTo('Income statement');
  check('…nor the effect card above', (await page.$eval('.al-change', (e) => Math.round(e.getBoundingClientRect().height))) === impactBefore);

  // 4. The old details are separated by purpose.
  const groups = await page.$$eval('.al-toolbar [role=group]', (gs) => gs.map((g) => `${g.getAttribute('aria-label')}: ${[...g.querySelectorAll('button')].map((b) => b.textContent.replace(/\s*\(\d+\)/, '').trim()).join(' / ')}`));
  check('the header groups are your changes, the business (opening position and templates, assumptions), explore and reference (concepts)',
    JSON.stringify(groups) === JSON.stringify(['Your changes: Undo / Redo / Reset to opening', 'Business: Opening position and templates / Assumptions', 'Explore: Experiments / Scenarios / Analysis', 'Reference: Concepts']), groups.join(' | '));
  await tabTo('Opening position');
  check('opening position and templates open as business setup: the panel holds the template list and the editor', (await text('#al-panel')).includes('Lantern Books') && !!(await page.$('#al-panel .al-opening')));
  await tabTo('Assumptions');
  check('assumptions open as model configuration and methodology, replacing the setup panel (one at a time)', (await text('#al-panel-title')) === 'Assumptions and methods' && !(await page.$('#al-panel .al-opening')) && (await text('#al-panel')).includes('FIFO'));
  await tabTo('Concepts');
  check('concepts open as independent reference: nineteen closed ideas', (await page.$$('#al-panel .lx-trigger')).length === 19 && (await page.$$('#al-panel .lx-body')).length === 0);
  await clickButton('Close');
  check('Close removes the panel and the page returns to the activity and impact', !(await page.$('#al-panel')) && !!(await page.$('.al-change')));
  await tabTo('Checks');
  const verify = await page.$$eval('.al-verify .al-journal tr.is-total td', (tds) => tds.map((t) => t.textContent.trim()));
  check('trial balance and checks sit together as accounting verification: balanced totals and every check listed', verify.length === 2 && verify[0] === verify[1] && verify[0] !== '' && (await page.$$('.al-verify .al-checks li')).length === 18, verify.join(' / '));
  await tabTo('Records');
  const recordsText = await text('#al-support-panel');
  check('records are supporting business information on their own tab (loans, equipment, prepaid expenses, dividends)', ['Equipment', 'Loans', 'Prepaid expenses', 'Dividends declared'].every((x) => recordsText.includes(x)));

  // 5. Explanations on request; nothing is lost.
  await kind('borrow');
  const helpState = await page.$eval('.al-form .al-choice .al-help', (e) => ({ opacity: getComputedStyle(e).opacity, text: e.textContent, id: e.id }));
  check('a field’s help is in the page (and linked to its field) but not showing until the field is used', helpState.text.includes('the Lab has no maturity dates') && helpState.opacity === '0' && !!helpState.id);
  await page.focus('.al-form .al-choice input[type=radio]');
  check('…it appears while the field has focus', (await page.$eval('.al-form .al-choice .al-help', (e) => getComputedStyle(e).opacity)) === '1');
  check('…and showing it does not move the Record button (no layout shift between pressing and releasing a click)', await (async () => {
    await page.evaluate(() => document.activeElement.blur());
    const a = await page.$eval('.al-form button[type=submit]', (e) => Math.round(e.getBoundingClientRect().top));
    await page.focus('.al-form .al-choice input[type=radio]');
    const b = await page.$eval('.al-form button[type=submit]', (e) => Math.round(e.getBoundingClientRect().top));
    return a === b;
  })());

  // 6. First-screen layout at 1280×800 and 390: the journal and the three summaries are reachable at once.
  await page.setViewport({ width: 1280, height: 800 });
  await toTop();
  const first1280 = await page.$$eval('.al-change-journal, .al-tile', (xs) => xs.map((x) => Math.round(x.getBoundingClientRect().top)));
  check('at 1280×800 the journal entry and all three summaries start within the first screen', first1280.length === 4 && first1280.every((y) => y < 800), first1280.join(','));
  await shot('14-d14b-1280');
  await page.setViewport({ width: 1440, height: 900 });
  await shot('15-d14b-1440');
  await page.setViewport({ width: 390, height: 844 });
  check('at 390 the effect card (journal then summaries) does not scroll the page sideways', (await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1);
  await shot('16-d14b-390');
  await page.setViewport({ width: 1440, height: 900 });

  // 7. Persistence and workflows still work through the new structure: undo, redo, reset, a scenario round trip.
  await toTop();
  await clickButton('Undo');
  check('undo removes the purchase (history shows the opening only) and the summaries return to the opening', (await historyCount()) === 1 && /Assets \$100,000\.00/.test(await status()));
  await clickButton('Redo');
  check('redo brings it back with its journal entry', (await historyCount()) === 2 && (await page.$$('.al-change .al-journal')).length === 1);
  await page.reload({ waitUntil: 'networkidle0' });
  await openLab();
  check('after a reload the purchase and its journal entry are still there (persistence)', (await historyCount()) === 2 && (await page.$$('.al-change .al-journal')).length === 1);

  // ---- Phase 5E.4A: the experiments workspace (ACCOUNTING_LAB_SPEC §19). Figures derived by hand there:
  // 100 units at $10 then 100 at $10 × (1 + change); 150 sold. At +20%: FIFO 1,600, moving average 1,650, LIFO 1,700.
  log('Phase 5E.4A: accounting experiments');
  await page.setViewport({ width: 1440, height: 900 });
  await toTop();
  const xwOpen = async () => {
    const b = await page.$('button[aria-controls="al-experiments"]');
    if ((await b.evaluate((e) => e.getAttribute('aria-expanded'))) !== 'true') await b.click();
    await page.waitForSelector('.al-xw');
  };
  const xwSettle = async () => {
    await new Promise((r) => setTimeout(r, 250));
    await page.waitForFunction(() => !document.querySelector('.al-xw-status')?.textContent.includes('Updating'), { timeout: 4000 });
  };
  const xwTable = () => page.evaluate(() => {
    const ids = [...document.querySelectorAll('.al-xw-table thead th[data-variant]')].map((t) => t.dataset.variant);
    const rows = {};
    for (const tr of document.querySelectorAll('.al-xw-table tbody tr')) rows[tr.dataset.output] = Object.fromEntries([...tr.querySelectorAll('td')].map((td, i) => [ids[i], td.textContent.replace(/\s+/g, ' ').trim()]));
    return { ids, rows, base: document.querySelector('.al-xw-table th.is-baseline')?.dataset.variant ?? null };
  });
  const numField = (label) => page.$(`input[aria-label^="${label}, exact value"]`);
  const pick = async (id) => { await page.click(`button[data-experiment="${id}"]`); await page.waitForSelector(`.al-xw-run[data-experiment="${id}"]`); await xwSettle(); };
  const xwHistory = await historyCount();
  const xwStatus = await status();
  await xwOpen();
  await pick('inventory');
  let t = await xwTable();
  check('Experiments opens the workspace: the preview is labelled not recorded and names its baseline (FIFO)',
    (await text('.al-xw-status')).startsWith('Preview: not recorded.') && t.base === 'fifo' && (await text('#al-xw-title')) === 'Experiments', await text('.al-xw-status'));
  check('…the inventory comparison at its defaults: cost of goods sold 1,600 / 1,650 / 1,700, with the difference from FIFO',
    t.rows.cogs.fifo === '$1,600.00' && t.rows.cogs.movingAverage.startsWith('$1,650.00') && /▲ \+\$50\.00/.test(t.rows.cogs.movingAverage) && /▲ \+\$100\.00/.test(t.rows.cogs.lifo), JSON.stringify(t.rows.cogs));
  check('…only the primary figures are shown at first (four rows), the rest one click away', Object.keys(t.rows).length === 4 && (await text('.al-xw-showall')).includes('Show all figures'));
  // The slider, by keyboard as a person can: End takes the price change to its maximum, +30%.
  await page.focus('#al-xw-var-priceChange');
  await page.keyboard.press('End');
  await xwSettle();
  t = await xwTable();
  check('moving the price slider to +30% updates the number field and the comparison: 1,650 / 1,725 / 1,800',
    (await (await numField('Change in purchase price')).evaluate((e) => e.value)) === '30' && t.rows.cogs.fifo === '$1,650.00' && t.rows.cogs.movingAverage.startsWith('$1,725.00') && t.rows.cogs.lifo.startsWith('$1,800.00'), JSON.stringify(t.rows.cogs));
  check('…the slider announces its value in words', (await page.$eval('#al-xw-var-priceChange', (e) => e.getAttribute('aria-valuetext'))) === '30%');
  // The precise number field.
  await typeInto(await numField('Change in purchase price'), 0);
  await xwSettle();
  t = await xwTable();
  check('typing 0% in the number field makes every cost flow equal: 1,500 in each column and “same” beside it',
    ['fifo', 'movingAverage', 'lifo'].every((id) => t.rows.cogs[id].startsWith('$1,500.00')) && t.rows.cogs.lifo.includes('same') && (await page.$eval('#al-xw-var-priceChange', (e) => e.value)) === '0', JSON.stringify(t.rows.cogs));
  // An invalid value: the last valid preview stays, clearly marked, and Apply is refused.
  await typeInto(await numField('Change in purchase price'), 99);
  await new Promise((r) => setTimeout(r, 250));
  t = await xwTable();
  // Phase 6C.2A.1 (audit X-01): was +9% and 1,545, the first digit of 99. The refused entry now returns to the 0% typed above, where
  // FIFO is 1,500. The label names those values, so what is on screen is never mistaken for 99%.
  check('typing 99% is refused with the bounds in words; the last valid preview stays on screen, labelled with the values it is for',
    (await text('.al-xw-var[data-variable="priceChange"] .al-xw-varerror')).includes('between') && (await text('.al-xw-status')).startsWith('Last valid preview (for change in purchase price 0%') && t.rows.cogs.fifo === '$1,500.00', `${await text('.al-xw-status')} ${t.rows.cogs.fifo}`);
  check('…and Apply is disabled while the assumptions are invalid', await page.$eval('.al-xw-apply .al-btn--primary', (e) => e.disabled));
  await clickButton('Reset assumptions');
  await xwSettle();
  t = await xwTable();
  check('Reset assumptions returns every control to its default and clears the error (FIFO 1,600 again)',
    (await (await numField('Change in purchase price')).evaluate((e) => e.value)) === '20' && !(await page.$('.al-xw-varerror')) && t.rows.cogs.fifo === '$1,600.00' && (await text('.al-xw-status')).startsWith('Preview: not recorded.'));
  // The baseline.
  await page.select('select[aria-describedby="al-xw-baseline-help"]', 'lifo');
  await xwSettle();
  t = await xwTable();
  check('choosing LIFO as the baseline moves the Baseline mark and measures every difference from it (FIFO ▼ −100)',
    t.base === 'lifo' && /▼ −\$100\.00/.test(t.rows.cogs.fifo) && /▼ −\$50\.00/.test(t.rows.cogs.movingAverage) && (await text('.al-xw-status')).includes('Compared with: LIFO'), JSON.stringify(t.rows.cogs));
  check('none of the previews recorded anything: the same transactions and the same statements as before', (await historyCount()) === xwHistory && (await status()) === xwStatus);
  // Apply: one step, reversed by one Undo.
  await page.select('.al-xw-apply select', 'lifo');
  await page.click('.al-xw-apply .al-btn--primary');
  if (await page.$('.al-xw-apply .al-exp-confirm')) {
    check('applying over recorded work asks first, naming what it replaces', (await text('.al-xw-apply .al-exp-confirm')).includes('This replaces'));
    await page.click('.al-xw-apply .al-exp-confirm .al-btn--primary');
  }
  await page.waitForFunction(() => document.querySelector('.al-xw-apply [role=status]')?.textContent.includes('Undo'));
  check('Apply opens the LIFO version as the business: its three transactions recorded as one step', (await historyCount()) === 4 && (await status()) !== xwStatus, `${await historyCount()}`);
  await clickButton('Undo');
  check('…one Undo brings back exactly the business before it', (await historyCount()) === xwHistory && (await status()) === xwStatus);
  await clickButton('Redo');
  check('…Redo applies it again', (await historyCount()) === 4);
  await clickButton('Undo');
  // Comparison only and counterfactual columns.
  await pick('creditLosses');
  check('the direct write-off column is labelled comparison only, not GAAP',
    (await text('.al-xw-table th[data-variant="directWriteOff"]')).includes('Comparison only, not GAAP'));
  check('…and it is not among the versions Apply offers', !(await page.$$eval('.al-xw-apply select option', (xs) => xs.map((x) => x.value))).includes('directWriteOff') && (await text('.al-xw-apply')).includes('cannot be applied'));
  await pick('revenue');
  check('the immediate revenue column is labelled incorrect and counterfactual, and is not offered for Apply',
    (await text('.al-xw-table th[data-variant="immediate"]')).includes('All at receipt (incorrect)') && (await text('.al-xw-run')).includes('Counterfactual comparison') && !(await page.$$eval('.al-xw-apply select option', (xs) => xs.map((x) => x.value))).includes('immediate'));
  await pick('taxTiming');
  t = await xwTable();
  check('tax timing: the same 7,500 of tax expense, 3,750 less tax paid and 3,750 more operating cash when half is paid',
    t.rows.taxExpense?.partlyPaid?.includes('same') && /\+\$3,750\.00/.test(t.rows.operating?.partlyPaid ?? ''), JSON.stringify(t.rows));
  // Cancel leaves without recording; the choices are kept across a reload.
  await pick('inventory');
  await typeInto(await numField('Units sold'), 100);
  await xwSettle();
  await clickButton('Cancel');
  check('Cancel closes the workspace and records nothing', !(await page.$('.al-xw')) && (await historyCount()) === xwHistory && (await status()) === xwStatus);
  await page.reload({ waitUntil: 'networkidle0' });
  await openLab();
  await xwOpen();
  await xwSettle();
  t = await xwTable();
  check('after a reload the workspace comes back to the same experiment, values and baseline (100 sold: FIFO 1,000, LIFO 1,200 as baseline)',
    (await page.$eval('button[data-experiment="inventory"]', (e) => e.getAttribute('aria-pressed'))) === 'true' && (await (await numField('Units sold')).evaluate((e) => e.value)) === '100' && t.base === 'lifo' && t.rows.cogs.fifo.startsWith('$1,000.00') && t.rows.cogs.lifo === '$1,200.00', JSON.stringify(t));
  await shot('18-experiments-1440');
  await page.setViewport({ width: 390, height: 844 });
  await new Promise((r) => setTimeout(r, 200));
  check('at 390 the workspace does not scroll the page sideways', (await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1);
  await shot('19-experiments-390');
  await page.setViewport({ width: 1440, height: 900 });
  await clickButton('Reset assumptions');
  check('the guided walk-throughs of 5D stay one choice away', !!(await page.$$eval('.al-xw-nav button', (xs) => xs.some((x) => x.textContent.trim() === 'Guided walk-throughs'))));
  await clickButton('Close experiments');
  check('Close experiments leaves the business as it was', !(await page.$('.al-xw')) && (await historyCount()) === xwHistory && (await status()) === xwStatus);

  // ---- Phase 5E.4B: the financial analysis workspace (ACCOUNTING_LAB_SPEC §20). The figures themselves are checked by
  // hand in verify:accounting-lab section U; here the page must show them consistently, read only, by keyboard and at 390.
  log('Phase 5E.4B: financial analysis');
  const money = (t) => { const m = t.replace(/\s+/g, '').match(/([+−-]?)\$([\d,]+\.\d\d)/); return m ? (m[1] === '' || m[1] === '+' ? 1 : -1) * Math.round(Number(m[2].replace(/,/g, '')) * 100) : NaN; };
  // A known activity first: an expense of 2,000 paid in cash, so net income and cash both move.
  await step('an expense for the analysis', async () => { await kind('payOperatingExpense'); await type('Expense paid', 2000); });
  const faHistory = await historyCount();
  const faStatus = await status();
  await toTop();
  await page.click('button[aria-controls="al-analysis"]');
  await page.waitForSelector('#al-analysis .al-fa');
  check('Analysis opens a distinct read-only workspace on observations, comparing the opening with now',
    (await text('#al-fa-title')) === 'Financial analysis' && (await text('#al-analysis .al-summary')).includes('Read only:')
    && (await page.$eval('#al-fa-panel', (e) => e.dataset.view)) === 'observations' && /Compared with: the opening position\. Current: now/.test(await text('.al-fa-scope')), await text('.al-fa-scope'));
  const cards = await page.$$eval('#al-fa-panel > .al-fa-findings > .al-fa-finding', (xs) => xs.map((x) => ({ parts: [...x.querySelectorAll('.al-fa-part')].map((p) => p.dataset.kind), open: !!x.querySelector('details[open]') })));
  check('…at most three observations first, each starting with what the figures show, their figures behind a closed disclosure',
    cards.length >= 1 && cards.length <= 3 && cards.every((c) => c.parts[0] === 'observation' && !c.open), JSON.stringify(cards));
  // Tabs by keyboard: ArrowRight moves to Drivers and focuses it; End goes to Compare; Home back to Observations.
  await page.focus('#al-fa-tab-observations');
  await page.keyboard.press('ArrowRight');
  check('the views are tabs: ArrowRight selects and focuses Drivers',
    (await page.$eval('#al-fa-panel', (e) => e.dataset.view)) === 'drivers' && (await page.evaluate(() => document.activeElement?.id)) === 'al-fa-tab-drivers'
    && (await page.$eval('#al-fa-tab-drivers', (e) => e.getAttribute('aria-selected'))) === 'true');
  const drv = await page.evaluate(() => ({
    headline: document.querySelector('.al-fa-headline')?.textContent ?? '',
    bars: [...document.querySelectorAll('.al-fa-bar:not(.is-other) .al-fa-barvalue')].map((x) => x.textContent),
    other: document.querySelector('.al-fa-bar.is-other .al-fa-barvalue')?.textContent ?? null,
    closure: document.querySelector('.al-fa-closure')?.className ?? '',
  }));
  const change = money(drv.headline.split('change')[1] ?? '');
  const barSum = [...drv.bars, ...(drv.other ? [drv.other] : [])].reduce((t, x) => t + money(x), 0);
  check('Drivers: the contribution bars for net income add up to the change in the headline (the 2,000 expense among them), and the closure line says so',
    drv.bars.length > 0 && change < 0 && barSum === change && drv.closure.includes('is-ok'), `${barSum} vs ${change}: ${JSON.stringify(drv)}`);
  await page.select('.al-fa-controls select', 'cash');
  const cashHead = await text('.al-fa-headline');
  check('…choosing cash re-attributes the change to the transactions that moved cash', cashHead.startsWith('Cash:') && (await page.$eval('.al-fa-closure', (e) => e.className)).includes('is-ok'), cashHead);
  await page.focus('#al-fa-tab-drivers');
  await page.keyboard.press('ArrowRight');
  await page.waitForSelector('#al-fa-panel[data-view="ratios"]');
  const ratioRows = await page.$$eval('.al-fa-table tbody tr', (xs) => xs.map((x) => x.dataset.metric));
  const ratioText = await page.$eval('.al-fa-table', (e) => e.textContent);
  check('Ratios: profitability first, each with its formula and basis, no rating, verdict or guideline', ratioRows.includes('grossMargin') && ratioRows.includes('roeAverage')
    && !/healthy|verdict|rating:|guideline/i.test(ratioText), `${ratioRows.join(' ')} ${(ratioText.match(/.{30}(healthy|verdict|rating:|guideline).{30}/i) ?? [''])[0]}`);
  await page.click('.al-fa-groups button[data-group="liquidity"]');
  await page.waitForSelector('.al-fa-table tr[data-metric="currentRatio"]');
  const crBtn = await page.$('.al-fa-table tr[data-metric="currentRatio"] .al-linkbtn');
  await crBtn.click();
  await page.waitForSelector('.al-fa-decomp');
  const dec = await page.evaluate(() => {
    const row = (r) => document.querySelector(`.al-fa-dtable tr[data-row="${r}"] td`)?.textContent ?? null;
    return { r0: row('r0'), n: row('numerator'), d: row('denominator'), total: row('total'), r1: row('r1'), refused: document.querySelector('.al-fa-decomp .al-note--warn')?.textContent ?? null };
  });
  const ratioNum = (x) => Number((x ?? '').replace(/[×+]/g, '').replace('−', '-'));
  check('…Explain the change on the current ratio: either a split whose two effects add to the total, or a refusal in words (no current liabilities at the opening)',
    dec.refused ? /not defined|Not split/.test(dec.refused) : Math.abs(ratioNum(dec.n) + ratioNum(dec.d) - ratioNum(dec.total)) <= 0.011 && Math.abs(ratioNum(dec.r1) - ratioNum(dec.r0) - ratioNum(dec.total)) <= 0.011, JSON.stringify(dec));
  await page.focus('#al-fa-tab-ratios');
  await page.keyboard.press('ArrowRight');
  await page.waitForSelector('#al-fa-panel[data-view="bridges"]');
  const bridgeIds = await page.$$eval('.al-fa-groups button[data-bridge]', (xs) => xs.map((x) => x.dataset.bridge));
  const bridgeBad = [];
  for (const id of bridgeIds) {
    await page.click(`.al-fa-groups button[data-bridge="${id}"]`);
    await page.waitForSelector(`table.al-fa-bridge[data-bridge="${id}"]`);
    const b = await page.evaluate(() => ({
      start: document.querySelector('.al-fa-bridge tr[data-row="start"] td')?.textContent ?? '',
      lines: [...document.querySelectorAll('.al-fa-bridge tr[data-row="line"] td:nth-of-type(1)')].map((x) => x.textContent),
      end: document.querySelector('.al-fa-bridge tr[data-row="end"] td')?.textContent ?? '',
      ok: document.querySelector('.al-fa-closure')?.classList.contains('is-ok'),
    }));
    if (id === 'netIncomeByTransaction') { if (!b.ok) bridgeBad.push(id); continue; }
    if (!b.ok || money(b.start) + b.lines.reduce((t, x) => t + money(x), 0) !== money(b.end)) bridgeBad.push(`${id}: ${JSON.stringify(b)}`);
  }
  check(`Bridges: all ${bridgeIds.length} reconcile on the page, start plus each line equals the end`, bridgeIds.length === 6 && bridgeBad.length === 0, bridgeBad.join(' | '));
  await page.focus('#al-fa-tab-bridges');
  await page.keyboard.press('End');
  await page.waitForSelector('#al-fa-panel[data-view="compare"]');
  const cmp = await page.evaluate(() => ({ scope: document.querySelector('#al-fa-panel .al-fa-scope')?.textContent ?? '', kind: document.querySelector('#al-fa-panel .al-xw-kind')?.textContent ?? '', rows: document.querySelectorAll('#al-fa-panel .al-fa-table tbody tr').length, warn: document.querySelector('#al-fa-panel .al-note--warn')?.textContent ?? null }));
  check('Compare: End reaches the last tab; two experiment columns with a named baseline, the kind of difference stated, the main metrics side by side',
    (await page.evaluate(() => document.activeElement?.id)) === 'al-fa-tab-compare' && (cmp.warn !== null || (/^Baseline: /.test(cmp.scope) && cmp.kind.length > 0 && cmp.rows > 0)), JSON.stringify(cmp));
  const radios = await page.$$('#al-fa-panel input[name="al-fa-source"]');
  await radios[1].click();
  const scen = await page.evaluate(() => ({ scope: document.querySelector('#al-fa-panel .al-fa-scope')?.textContent ?? '', warn: document.querySelector('#al-fa-panel .al-note--warn')?.textContent ?? null, select: !!document.querySelector('#al-fa-panel select') }));
  check('…your business against a saved scenario: compared with the scenario as baseline, or a plain note when none is saved', (scen.warn !== null && /scenario/i.test(scen.warn)) || /^Baseline: /.test(scen.scope), JSON.stringify(scen));
  check('looking through every view recorded nothing and changed nothing', (await historyCount()) === faHistory && (await status()) === faStatus);
  await page.focus('#al-fa-tab-compare');
  await page.keyboard.press('Home');
  await shot('20-analysis-1440');
  await page.setViewport({ width: 390, height: 844 });
  await new Promise((r) => setTimeout(r, 200));
  check('at 390 the analysis does not scroll the page sideways', (await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1);
  await page.focus('#al-fa-tab-observations');
  await page.keyboard.press('ArrowRight');
  check('…and at 390 the drivers view does not either', (await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1);
  await shot('21-analysis-390');
  await page.setViewport({ width: 1440, height: 900 });
  await clickButton('Close analysis');
  check('Close analysis leaves the business as it was', !(await page.$('#al-analysis')) && (await historyCount()) === faHistory && (await status()) === faStatus);

  // 8. MonteVue: expanding the retirement simulator must not stretch the correlation matrix or the frontier.
  log('D14 corrective pass: MonteVue layout coupling');
  await page.goto(BASE, { waitUntil: 'networkidle0' });
  if (await page.$('button[aria-label="MonteVue"]')) await page.click('button[aria-label="MonteVue"]');
  else for (const b of await page.$$('.ed-module')) if ((await b.evaluate((e) => e.textContent)).includes('MonteVue')) { await b.click(); break; }
  await page.waitForSelector('.area-widechart .heat-grid');
  const sizes = () => page.evaluate(() => {
    const h = (s) => Math.round(document.querySelector(s).getBoundingClientRect().height);
    return { corr: h('.area-widechart > .card'), frontier: h('.area-sidechart > .card'), fan: h('.area-fan > .card'), risk: h('.area-risk > .card'), money: h('.area-money > .card'), heat: h('.area-widechart .heat-grid') };
  });
  const mv0 = await sizes();
  await page.evaluate(() => [...document.querySelectorAll('.ret-toggle')].find((b) => b.textContent.trim() === 'Adjust').click());
  await page.waitForSelector('.ret-controls');
  const mv1 = await sizes();
  check('expanding the retirement simulator grows only its own card', mv1.money > mv0.money, `${mv0.money} → ${mv1.money}`);
  check('…and the correlation matrix keeps its size (card and grid)', mv1.corr === mv0.corr && mv1.heat === mv0.heat, `${JSON.stringify(mv0)} / ${JSON.stringify(mv1)}`);
  check('…and the frontier, the fan chart and the risk card do not resize either', mv1.frontier === mv0.frontier && mv1.fan === mv0.fan && mv1.risk === mv0.risk, `${JSON.stringify(mv0)} / ${JSON.stringify(mv1)}`);
  await shot('17-montevue-retirement-open');

  // ---- Phase 6C.2A.2 (A-01): a disposal gain is not a timing difference (ACCOUNTING_LAB_SPEC §20).
  log('Phase 6C.2A.2: why operating cash differs from net income');
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle0' });
  await openLab();
  await tabTo('Opening position');
  await clickButton('Lantern Books: a bookshop (retail)');
  if (await page.$('.al-opening .al-exp-confirm')) await clickButton('Start from Lantern Books');
  await page.waitForFunction(() => document.querySelector('.al-statusbar')?.textContent.includes('118,000.00'));
  await step('sell the fittings at a gain', async () => { await kind('disposeAsset'); await record('Equipment', 'Shop fittings'); await type('Cash received for it', 40000); });
  await step('pay costs', async () => { await kind('payOperatingExpense'); await type('Expense paid', 5000); });
  await toTop();
  await page.click('button[aria-controls="al-analysis"]');
  await page.waitForSelector('#al-analysis .al-fa');
  const gapText = await text('#al-fa-panel');
  check('Lantern Books: net income 17,000 with 5,000 of operating cash used is put down to the 22,000 gain, whose cash is investing',
    gapText.includes('Net income was $17,000.00 while operating activities used $5,000.00') && /gain of \$22,000\.00/.test(gapText) && gapText.includes('investing activities'), gapText.slice(0, 700));
  check('…and it is not called timing', gapText.includes('not a timing difference') && !gapText.includes('the timing, not the profit'), gapText.slice(0, 700));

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
