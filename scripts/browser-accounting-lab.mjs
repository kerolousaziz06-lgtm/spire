// ============================================================
// browser-accounting-lab.mjs -- drive the Accounting Lab in a real browser.
//
//   npm run dev -- --port 5179        (in another terminal)
//   node scripts/browser-accounting-lab.mjs [http://localhost:5179]
//
// Local only: it needs a Chrome installation (CHROME_PATH, or the usual
// macOS / Linux locations) and a running dev server. It is not part of CI:
// TESTING_STRATEGY.md lists browser tests in CI as needing approval.
//
// It types a full business year into the forms the way a student would
// (debt, equipment, prepaid, inventory, credit sales, collections,
// depreciation, interest, reclassification, repayment, dividends and tax),
// then checks the screen against figures derived by hand in
// ACCOUNTING_LAB_SPEC.md §11.9, and exercises refusal, undo and redo,
// selecting an earlier step, the direct method, reload persistence,
// saved scenarios, reset and a manual journal entry.
// ============================================================
import puppeteer from 'puppeteer-core';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.argv[2] ?? 'http://localhost:5179';
const SHOTS = process.env.SHOT_DIR ?? null;
const CHROME = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium-browser', '/usr/bin/chromium']
  .find((p) => p && existsSync(p));
if (!CHROME) { console.error('No Chrome found. Set CHROME_PATH.'); process.exit(2); }

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok === true) passed++; else failed++;
  console.log(`  ${ok === true ? 'PASS' : 'FAIL'}  ${name}${ok === true || !detail ? '' : `   [${detail}]`}`);
};

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(String(e)));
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
async function kind(value) { await page.select('.al-form > label.al-field select', value); }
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
  console.log('Opening');
  check('the Lab opens on the simple company: assets $100,000.00 = liabilities $0.00 + equity $100,000.00',
    /Assets \$100,000\.00 = Liabilities \$0\.00 \+ Equity \$100,000\.00/.test(await status()));
  check('12 of 12 checks hold at the opening', (await status()).includes('12 of 12 checks hold'));

  // ---- income tax on at 25%
  await page.click('.al-tax input[type=checkbox]');
  await page.waitForSelector('.al-tax-rate input');
  check('turning income tax on shows the 25% rate', (await page.$eval('.al-tax-rate input', (e) => e.value)) === '25');

  // ---- the integrated year (ACCOUNTING_LAB_SPEC §11.9), typed into the forms
  console.log('A business year through the forms');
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
  check('12 of 12 checks hold after the year', s.includes('12 of 12 checks hold'));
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
  console.log('Refusal');
  const beforeRefusal = await status();
  await kind('collectReceivable'); await type('Cash collected', 20000);
  const refused = await submit();
  check('collecting 20,000 when customers owe 15,000 is refused with the engine figure', !refused.ok && refused.text.includes('$15,000.00') && refused.text.includes('Nothing in the business has changed.'), refused.text);
  check('after the refusal the statements and history are unchanged', (await status()) === beforeRefusal && (await historyCount()) === 17);
  await shot('03-refused');

  // ---- selecting an earlier step shows that position and its change
  console.log('Selecting a step');
  const items = await page.$$('.al-history-item');
  await items[8].click(); // #8 depreciation
  await page.waitForFunction(() => document.querySelector('.al-statusbar')?.textContent.includes('after #8'));
  const ch = await text('.al-change');
  check('selecting #8 shows the depreciation change: expense up $12,000.00, no cash moved', ch.includes('Record depreciation') && ch.includes('up $12,000.00') && ch.includes('No cash moved.'), ch.slice(0, 200));
  check('the status bar says "after #8" and later transactions are noted as not included', (await status()).includes('after #8') && ch.includes('Viewing the position after #8 of 16'));
  await shot('04-step8');
  await clickButton('Show the latest position');

  // ---- undo, redo
  console.log('Undo and redo');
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
  console.log('Persistence');
  await page.reload({ waitUntil: 'networkidle0' });
  await openLab();
  check('after a reload the year is still there: 16 transactions, same totals',
    (await historyCount()) === 17 && /Assets \$172,800\.00 = Liabilities \$70,800\.00 \+ Equity \$102,000\.00/.test(await status()));
  await page.evaluate(() => localStorage.setItem('spire:accounting.lab', JSON.stringify({ version: 1, data: { name: 'x', transactions: [{ kind: 'mint' }] } })));
  await page.reload({ waitUntil: 'networkidle0' });
  await openLab();
  check('a corrupted stored document falls back to the simple company with a notice', /Assets \$100,000\.00/.test(await status()) && (await historyCount()) === 1 && (await page.content()).includes('could not be restored'));

  // ---- scenarios: rebuild quickly, save, reset, load
  console.log('Saved scenarios');
  await step('equity', async () => { await kind('issueEquity'); await type('Cash raised', 25000); });
  await clickButton('Scenarios');
  await page.type('#al-scenarios input[type=text]', 'Raised 25k');
  await clickButton('Save scenario');
  check('saving a scenario lists it', (await text('#al-scenarios')).includes('Raised 25k'));
  await clickButton('Reset to opening');
  check('reset returns to the opening position', (await historyCount()) === 1 && /Assets \$100,000\.00/.test(await status()));
  await clickButton('Load');
  check('loading the scenario restores its transaction', (await historyCount()) === 2 && /Assets \$125,000\.00/.test(await status()));

  // ---- the sample business and a linked opening record
  console.log('Sample business and manual entry');
  const tabs = await page.$$('[role=tab]');
  for (const t of tabs) if ((await t.evaluate((e) => e.textContent)) === 'Opening position') await t.click();
  const sampleBtns = await page.$$('button');
  for (const b of sampleBtns) if ((await b.evaluate((e) => e.textContent)).startsWith('Harbor Street Bikes')) { await b.click(); break; }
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

  // ---- keyboard and layout
  console.log('Keyboard and layout');
  const firstTab = await page.$('[role=tab]');
  await firstTab.focus(); await page.keyboard.press('ArrowRight');
  check('arrow keys move between detail tabs', await page.evaluate(() => document.activeElement?.getAttribute('role') === 'tab' && document.activeElement.textContent === 'Records'));
  await page.setViewport({ width: 390, height: 844 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check('on a 390px-wide screen the page does not scroll sideways', overflow <= 1, `overflow ${overflow}px`);
  await shot('06-mobile');

  check('no console errors during the whole session', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
} catch (e) {
  failed++;
  console.error('ABORTED:', e);
  await shot('error');
} finally {
  await browser.close();
}
console.log(`\nbrowser checks ${passed + failed}   passed ${passed}   failed ${failed}`);
process.exit(failed === 0 ? 0 : 1);
