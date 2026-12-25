// ============================================================
// browser-inputs.mjs -- the numeric editing contract in a real browser
// (Phase 6C.2A.1, audit finding X-01; CALCULATION_SPEC §8.1.1).
//
//   npm run build && npm run browser:inputs   (serves dist/ itself)
//   node scripts/browser-inputs.mjs http://localhost:5191   (against a dev server)
//   DIST=<dir> node scripts/browser-inputs.mjs   (another build, e.g. one without the fix)
//
// Same rules as the other browser suites: Chrome from CHROME_PATH or a local
// install; every request leaving the server under test is blocked and fails
// the run; no timing delays; on failure the screenshot, page and console go
// to ARTIFACT_DIR.
//
// The contract: while a field is edited the model holds either the number on
// screen, when that is a valid value for the field, or the value from before
// the edit. Nothing else, at any keystroke. So a refused or unfinished entry
// always leaves the earlier value, in the model, in storage and downstream.
// ============================================================
import puppeteer from 'puppeteer-core';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { preview } from 'vite';
import { join } from 'node:path';

const ARTIFACTS = process.env.ARTIFACT_DIR ?? 'browser-artifacts';
const DIST = process.env.DIST ?? 'dist';
/** A run with fewer checks than this did not cover the contract. */
const MIN_CHECKS = 216;
let server = null;
let BASE = process.argv[2];
if (!BASE) {
  if (!existsSync(join(DIST, 'index.html'))) { console.error(`No ${DIST}/: run \`npm run build\` first, or pass the URL of a running server.`); process.exit(2); }
  server = await preview({ build: { outDir: DIST }, preview: { port: 4199, strictPort: false, host: '127.0.0.1' } });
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
page.setDefaultTimeout(8000);
await page.setViewport({ width: 1440, height: 900 });
const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(String(e)));
const external = [];
await page.setRequestInterception(true);
// A test can hold a company file open, to edit while a company is loading.
let hold = null;
const held = [];
page.on('request', (r) => {
  const u = r.url();
  if (hold && u.endsWith(`/data/companies/${hold}.json`)) held.push(r);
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
const store = (key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null')?.data ?? null, key);
const writes = (key) => page.evaluate((k) => window.__writes.filter(([x]) => x === k).length, key);
const byLabel = async (label) => {
  const el = await page.$(`input[type="text"][aria-label^="${label}"]`);
  if (!el) throw new Error(`no field "${label}"`);
  return el;
};
const shown = (el) => el.evaluate((e) => e.value);
const invalid = (el) => el.evaluate((e) => e.getAttribute('aria-invalid') === 'true');
/** The message a screen reader is given for the field: announced (role alert) and tied to it. */
const message = (el) => el.evaluate((e) => (e.getAttribute('aria-describedby') ?? '').split(' ')
  .map((id) => id && document.getElementById(id)).filter((x) => x && x.getAttribute('role') === 'alert').map((x) => x.textContent).join(' '));
const type = (s) => page.keyboard.type(s);
const press = async (k) => { await page.keyboard.press(k); await settle(); };
const paste = (s) => page.keyboard.sendCharacter(s); // one input event with the whole text, as a paste is
const focused = (el) => el.evaluate((e) => document.activeElement === e);
/** Focus (which selects the value), type over it, and leave with `end`: Tab, Enter or Escape. */
async function enter(el, s, end = 'Tab') { await el.focus(); await type(s); if (end) await press(end); }
async function clear(el) { await el.focus(); await page.keyboard.press('Backspace'); }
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
const button = async (label, root = 'body') => {
  const h = await page.evaluateHandle((l, r) => [...document.querySelectorAll(`${r} button`)].find((b) => b.textContent.trim().startsWith(l) && !b.disabled) ?? null, label, root);
  const el = h.asElement();
  if (!el) throw new Error(`no enabled button "${label}"`);
  return el;
};
const clickButton = async (label, root) => { await (await button(label, root)).click(); await settle(); };
const save = async (name) => {
  mkdirSync(ARTIFACTS, { recursive: true });
  await page.screenshot({ path: join(ARTIFACTS, `${name}.png`), fullPage: true }).catch(() => {});
  writeFileSync(join(ARTIFACTS, `${name}.html`), await page.content().catch(() => ''));
};
/** One group of checks. A group that stops is a failure, and the next one still runs. */
async function group(title, fn) {
  section = title;
  console.log(title);
  try { await fn(); }
  catch (e) { check(`${title}: ran to the end`, false, e?.message ?? e); await save(`inputs-${failed}`); }
}

const offerField = () => byLabel('Offer per share');
const deal = async () => (await store('spire:mna.deal'))?.deal ?? null;
const offer = async () => (await deal())?.offerPricePerShare ?? null;
const result = () => text('.mna-result');
/** A known committed value to start from. */
async function setOffer(v) { await enter(await offerField(), String(v)); }

try {
  await page.goto(BASE, { waitUntil: 'networkidle0' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE, { waitUntil: 'networkidle0' });

  await group('M&A: the audit example (X-01)', async () => {
    await open('M&A');
    const el = await offerField();
    await setOffer(40);
    const before = await result();
    same('an offer of 40 is stored', await offer(), 40);
    await enter(el, '1e9');
    same('X-01: typing 1e9 over 40 leaves the offer at 40, never 1', await offer(), 40);
    same('…the field shows 40 again', await shown(el), '40');
    check('…the message says why and names 40 as the value in use', /Couldn't read this number.*Still using 40\./.test(await message(el)), await message(el));
    check('…the field is marked invalid for assistive technology', await invalid(el));
    same('…every figure of the deal result is as it was', await result(), before);
    await reload('M&A');
    same('…and 40 is what a reload brings back', [await offer(), await shown(await offerField())], [40, '40']);
    same('…with the same deal result', await result(), before);
  });

  await group('Every keystroke: the model holds the number on screen or the earlier value', async () => {
    const el = await offerField();
    const walk = async (keys) => { const out = []; await el.focus(); for (const k of keys) { await type(k); out.push(await offer()); } return out; };
    same('1e9: the preview of 1 ends as soon as the text stops being a number', await walk('1e9'), [1, 40, 40]);
    await press('Tab');
    same('12x: valid digits then a letter', await walk('12x'), [1, 12, 40]);
    await press('Tab');
    same('…40 stays after leaving', await offer(), 40);
    same('45.5: valid digits preview live, a trailing point included', await walk('45.5'), [4, 45, 45, 45.5]);
    await press('Tab');
    same('…and 45.5 is committed on leaving', [await offer(), await shown(el), await message(el)], [45.5, '45.5', '']);
    await setOffer(40);
    same('1,250: no half-typed group reaches the model', await walk('1,250'), [1, 40, 40, 40, 1250]);
    await press('Tab');
    same('…1,250 is committed', [await offer(), await shown(el)], [1250, '1,250']);
    await setOffer(40);
    same('1,2 left unfinished', [await walk('1,2'), (await press('Tab'), await offer())], [[1, 40, 40], 40]);
    check('…is refused with a reason', (await message(el)).includes('Still using 40.'), await message(el));
    same('a lone point is not zero', [await walk('.'), (await press('Tab'), await offer())], [[40], 40]);
    same('a lone minus is not zero', [await walk('-'), (await press('Tab'), await offer())], [[40], 40]);
    same('−5 in a field that cannot be negative', [await walk('-5'), (await press('Tab'), await offer())], [[40, 40], 40]);
    check('…says so', (await message(el)).startsWith('Cannot be negative.') && (await message(el)).includes('Still using 40.'), await message(el));
    same('correcting a refused entry in place works: 1e9, back to 1, then 15',
      [(await el.focus(), await type('1e9'), await offer()), (await page.keyboard.press('Backspace'), await page.keyboard.press('Backspace'), await offer()), (await type('5'), await offer())], [40, 1, 15]);
    same('…and its message has gone', await message(el), '');
    await press('Tab');
    await setOffer(40);
  });

  await group('Pasting, selecting and rapid typing', async () => {
    const el = await offerField();
    let n = await writes('spire:mna.deal');
    await el.focus(); await paste('1e9'); await press('Tab');
    same('pasting 1e9 leaves 40', await offer(), 40);
    same('…and writes nothing to storage at any point', (await writes('spire:mna.deal')) - n, 0);
    await el.focus(); await paste('$1,234.50'); await press('Tab');
    same('pasting “$1,234.50” is read whole', [await offer(), await shown(el)], [1234.5, '1,234.5']);
    await setOffer(40);
    await el.focus(); await paste('  52.25 '); await press('Tab');
    same('pasting a number with spaces around it', await offer(), 52.25);
    await setOffer(40);
    // Select the last digit only and replace it.
    await el.focus(); await page.keyboard.press('End');
    await page.keyboard.down('Shift'); await page.keyboard.press('ArrowLeft'); await page.keyboard.up('Shift');
    await type('8');
    same('replacing a selected part of the text: 40 → 48', [await shown(el), await offer()], ['48', 48]);
    await type('x'); await press('Tab');
    same('…a letter after it brings back 40, not 48', await offer(), 40);
    // Keys sent without waiting between them.
    await el.focus();
    await Promise.all([...'123.45'].map((k) => page.keyboard.type(k)));
    await press('Tab');
    same('rapid typing ends at exactly what was typed', await offer(), 123.45);
    await setOffer(40);
    for (const v of ['7', '1e9', '88', 'abc', '40']) await enter(el, v);
    same('repeated focus and replacement, good and bad in turn', await offer(), 40);
    await enter(el, '55'); await enter(el, '1e9');
    same('…and a refusal goes back to the last committed value, 55', [await offer(), await shown(el)], [55, '55']);
    await setOffer(40);
    n = await writes('spire:mna.deal');
    await el.focus(); await press('Tab');
    same('focusing and leaving writes nothing', (await writes('spire:mna.deal')) - n, 0);
    await enter(el, '40');
    same('…a refused entry afterwards costs at most the preview and its undoing', await (async () => { const m = await writes('spire:mna.deal'); await enter(el, '1e9'); return (await writes('spire:mna.deal')) - m; })(), 2);
    n = await writes('spire:mna.deal');
    await el.focus(); await type('4'); const afterFour = await writes('spire:mna.deal'); await type('.00'); await press('Tab');
    same('…“4.00” writes once: the value does not change after the 4', [afterFour - n, (await writes('spire:mna.deal')) - n], [1, 1]);
    await setOffer(40);
  });

  await group('Enter, Escape and leaving', async () => {
    const el = await offerField();
    await enter(el, '61', 'Enter');
    same('Enter commits a valid edit and leaves the field', [await offer(), await focused(el), await shown(el)], [61, false, '61']);
    await enter(el, '1e9', 'Enter');
    same('Enter on an invalid edit keeps 61', [await offer(), await shown(el)], [61, '61']);
    check('…and says so', (await message(el)).includes('Still using 61.'), await message(el));
    await enter(el, '75', null);
    same('(75 previews live)', await offer(), 75);
    await press('Escape');
    same('Escape after a valid preview restores 61', [await offer(), await shown(el)], [61, '61']);
    same('…with no error', [await message(el), await invalid(el)], ['', false]);
    await press('Tab');
    same('…and leaving afterwards changes nothing', await offer(), 61);
    await enter(el, '1e', null); await press('Escape');
    same('Escape after an invalid edit restores 61 and clears the message', [await offer(), await shown(el), await message(el)], [61, '61', '']);
    await press('Tab');
    await reload('M&A');
    same('…61 after a reload', await offer(), 61);
    await setOffer(40);
  });

  await group('An edit cut short: the module closes, or the page reloads', async () => {
    // A script's click does not move focus, so the field is removed with its draft still open.
    const go = async (name) => { await page.evaluate((n) => document.querySelector(`button[aria-label="${n}"]`).click(), name); await settle(); };
    for (const draft of ['1e', '1,2', '-']) {
      await enter(await offerField(), draft, null);
      await go('Ledger');
      same(`“${draft}” on screen when M&A closes: 40 is kept`, await offer(), 40);
      await go('M&A');
      same('…and shown on return', await shown(await offerField()), '40');
    }
    await enter(await offerField(), '1e', null);
    await reload('M&A');
    same('“1e” on screen when the page reloads: 40 is kept', [await offer(), await shown(await offerField())], [40, '40']);
  });

  await group('Required fields, explicit zero, negatives and percentages', async () => {
    const el = await offerField();
    await clear(el);
    same('emptying a required field keeps the value in the model', await offer(), 40);
    await press('Tab');
    same('…and leaving it empty is refused', [await offer(), await shown(el)], [40, '40']);
    check('…with “A value is required”', (await message(el)).startsWith('A value is required.') && (await message(el)).includes('Still using 40.'), await message(el));
    await el.focus(); await type('7'); await page.keyboard.press('Backspace'); await press('Tab');
    same('typing 7, deleting it and leaving keeps 40, not 7', await offer(), 40);
    await enter(el, '0');
    same('an explicit 0 is a value', [await offer(), await shown(el), await message(el)], [0, '0', '']);
    await enter(el, '1e9');
    same('…and is what a refused entry returns to', [await offer(), await shown(el)], [0, '0']);
    await setOffer(40);
    const syn = await byLabel('Annual synergies');
    await enter(syn, '(4,200)');
    same('accounting parentheses are negative: (4,200)', [(await deal()).synergies, await shown(syn)], [-4200, '-4,200']);
    await enter(syn, '(5');
    same('…an unclosed one is refused and −4,200 stays', (await deal()).synergies, -4200);
    await enter(syn, '-1.5');
    same('−1.5 is accepted where a negative is', (await deal()).synergies, -1.5);
    await enter(syn, '0');
    const rate = (await page.$$('.mna-pct input'))[0];
    await enter(rate, '7.5%');
    same('a percentage field takes 7.5% as 0.075', [(await deal()).debtRate, await shown(rate)], [0.075, '7.5']);
    await enter(rate, '150');
    same('…150% over it keeps 7.5%, not 15%', [(await deal()).debtRate, await shown(rate)], [0.075, '7.5']);
    await enter(rate, '$5');
    same('…a currency symbol there is refused', (await deal()).debtRate, 0.075);
    const shares = await byLabel('Target shares outstanding');
    const had = (await store('spire:mna.deal')).target.company.sharesOutstanding;
    await enter(shares, '0');
    same('0 shares is refused by the field’s own rule', (await store('spire:mna.deal')).target.company.sharesOutstanding, had);
  });

  await group('M&A: a company arriving during an edit', async () => {
    await page.click('button.topbar-reset'); await settle();
    const side = (await page.$$('.mna-side'))[1];
    const startLoad = async (t) => {
      hold = t;
      await (await side.$('.mna-source-btn')).click();
      await page.waitForSelector('.mna-source-ticker input');
      await (await side.$('.mna-source-ticker input')).focus();
      await type(t); await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelector('.mna-source-ticker button')?.textContent === '…');
      while (!held.length) await settle();
    };
    const arrive = async (name) => {
      hold = null; held.splice(0).forEach((r) => r.continue());
      await page.waitForFunction((n) => document.querySelectorAll('.mna-label')[1].value.toLowerCase().includes(n), {}, name.toLowerCase());
      await settle();
    };
    await startLoad('AAPL');
    const syn = await byLabel('Annual synergies');
    await enter(syn, '3');
    const el = await offerField();
    await enter(el, '77', null);
    await arrive('Apple');
    const s = await store('spire:mna.deal');
    check('the offer being typed (77) gives way to the loaded company’s price', s.deal.offerPricePerShare === s.target.company.sharePrice && s.target.company.sharePrice > 100, JSON.stringify(s.deal));
    same('…the field shows it at once, ready to edit', [Number(await shown(el)), await focused(el)], [s.target.company.sharePrice, true]);
    await press('Tab');
    same('…leaving the field does not bring the old draft back', await offer(), s.target.company.sharePrice);
    same('…synergies entered while it loaded are kept', s.deal.synergies, 3);
    await el.focus(); await type('9'); await press('Escape'); await press('Tab');
    same('…and Escape now restores the new company’s price', await offer(), s.target.company.sharePrice);
    await startLoad('MSFT');
    await el.focus(); await type('1e');
    await arrive('Microsoft');
    const m = await store('spire:mna.deal');
    await press('Tab');
    same('an invalid draft open when a company arrives is dropped, with its message', [await offer(), await message(el)], [m.target.company.sharePrice, '']);
    // The number on screen happens to be the new company's own: still a new record, so Escape must not bring the old one back.
    const price = m.target.company.sharePrice;
    await setOffer(40);
    await startLoad('MSFT');
    await enter(el, String(price), null);
    same('(the draft equals the price about to load)', await offer(), price);
    await arrive('Microsoft');
    await press('Escape'); await press('Tab');
    same('a draft equal to the loaded value is dropped too: Escape does not restore the old 40', await offer(), price);
    await enter(el, '1e9');
    await page.click('button.topbar-reset'); await settle();
    same('Reset deal after a refused entry shows the default', [await offer(), await message(await offerField())], [25, '']);
  });

  const company = () => store('spire:vantage.company');
  const side = (key) => page.$(`.isb-input[aria-describedby~="hint-${key}"], .isb-input[data-field="${key}"]`);
  const sideMessage = () => text('.isb-flag--error').catch(() => '');
  const sideGroup = async (name) => { await page.evaluate((n) => [...document.querySelectorAll('.isb-group-tab')].find((b) => b.textContent.startsWith(n)).click(), name); await settle(); };
  const fill = async (t, name) => {
    await page.waitForSelector('.tf-input');
    await page.evaluate(() => document.activeElement?.blur());
    await page.focus('.tf-input'); await type(t); await page.keyboard.press('Enter');
    if (name) { await page.waitForFunction((n) => document.querySelector('.tf-name')?.textContent.toLowerCase().includes(n), {}, name.toLowerCase()); await settle(); }
  };

  await group('Vantage: company figures', async () => {
    await open('Vantage');
    await fill('AAPL', 'Apple');
    await sideGroup('Income');
    let el = await side('revenue');
    const rev = (await company()).revenue;
    const healthBefore = await text('.health');
    await enter(el, '1e9');
    same('revenue: 1e9 over the filed figure keeps the filed figure', (await company()).revenue, rev);
    el = await side('revenue');
    check('…the message names the value still in use', (await sideMessage()).includes('Still using'), await sideMessage());
    same('…and the Health tab is unchanged', await text('.health'), healthBefore);
    await enter(el, '12abc');
    same('…12abc too', (await company()).revenue, rev);
    await enter(el, '500', null);
    same('a valid figure previews live', (await company()).revenue, 500);
    await press('Escape');
    same('Escape restores the filed figure exactly', (await company()).revenue, rev);
    await press('Tab');
    await enter(el, '500', 'Enter');
    same('Enter commits', [(await company()).revenue, await focused(el)], [500, false]);
    const ie = await side('interestExpense');
    await enter(ie, '0');
    same('an explicit 0', (await company()).interestExpense, 0);
    await clear(ie); await press('Tab');
    same('…and a cleared field is no value', (await company()).interestExpense, null);
    await enter(ie, '1e9');
    same('…to which a refused entry returns', [(await company()).interestExpense, await shown(ie)], [null, '']);
    await enter(ie, '5'); await clear(ie); await type('-'); await press('Tab');
    same('clearing 5 and leaving an unfinished “-” keeps 5: the clearing was never finished', (await company()).interestExpense, 5);
    // Another company arrives while a figure is being typed.
    hold = 'MSFT';
    await fill('MSFT');
    while (!held.length) await settle();
    el = await side('revenue');
    await enter(el, '123', null);
    hold = null; held.splice(0).forEach((r) => r.continue());
    await page.waitForFunction(() => document.querySelector('.tf-name')?.textContent.toLowerCase().includes('microsoft'));
    await settle();
    const ms = (await company()).revenue;
    check('a company loaded during an edit replaces the draft', ms !== 123 && ms > 200, ms);
    await press('Tab');
    same('…and leaving the field does not write 123 over it', (await company()).revenue, ms);
    await page.evaluate(() => document.activeElement?.blur());
    await enter(await side('revenue'), '1e9');
    await fill('AAPL', 'Apple');
    same('a message about one company does not stay for the next', await sideMessage(), '');
    await enter(await side('revenue'), '1e9');
    await reload('Vantage');
    same('after a reload the filed revenue is back', (await company()).revenue, rev);
  });

  await group('Vantage: DCF, LBO and rate assumptions', async () => {
    await fill('MSFT', 'Microsoft');
    await page.evaluate(() => [...document.querySelectorAll('.vantage-tab')].find((b) => b.textContent.includes('Valuation')).click()); await settle();
    let el = await byLabel('Tax rate for the interest');
    await enter(el, '21');
    const dcfBefore = await text('.val-hero');
    await enter(el, '2x');
    same('DCF tax rate: 2x keeps 21%', [(await store('spire:vantage.dcf')).taxRate, await text('.val-hero')], [0.21, dcfBefore]);
    await clear(el); await press('Tab');
    same('…clearing it returns to the derived rate, as before', (await store('spire:vantage.dcf')).taxRate, null);
    el = await byLabel('Normalised starting');
    await enter(el, '1e9');
    same('DCF starting cash flow: a refused entry over an empty field leaves it empty', (await store('spire:vantage.dcf'))?.normalizedFcf ?? null, null);
    // A DCF assumption changed while the next company loads is not put back when it arrives.
    await enter(await byLabel('Tax rate for the interest'), '21');
    hold = 'AAPL';
    await fill('AAPL');
    while (!held.length) await settle();
    await page.focus('.val-range'); await press('ArrowRight');
    const growth = (await store('spire:vantage.dcf')).growth;
    hold = null; held.splice(0).forEach((r) => r.continue());
    await page.waitForFunction(() => document.querySelector('.tf-name')?.textContent.toLowerCase().includes('apple')); await settle();
    const dcf = await store('spire:vantage.dcf');
    check('loading a company clears the last one’s tax rate but keeps the growth rate set meanwhile', dcf.taxRate === null && dcf.growth === growth && growth !== 0.06, JSON.stringify(dcf));
    await page.evaluate(() => [...document.querySelectorAll('.vantage-tab')].find((b) => b.textContent.includes('LBO')).click()); await settle();
    await page.evaluate(() => { document.querySelector('.lbo-advanced').open = true; });
    el = await byLabel('Entry EBITDA');
    await enter(el, '130'); await enter(el, '1e9');
    same('LBO entry EBITDA: 130 survives 1e9', (await store('spire:vantage.lbo')).ebitdaOverride, 130);
    await page.evaluate(() => [...document.querySelectorAll('.vantage-tab')].find((b) => b.textContent.includes('Health')).click()); await settle();
    await page.evaluate(() => [...document.querySelectorAll('.lx-trigger')].find((b) => b.textContent.includes('Interest rate experiment')).click());
    await page.waitForSelector('[data-experiment="vantage-rates"] .rx-controls');
    el = await byLabel('Share of debt at a floating rate');
    const scen = async () => (await store('spire:economics.scenarios')).vantage;
    await enter(el, '30'); await enter(el, '30x');
    same('rate experiment: 30% survives 30x', (await scen()).floatingShare, 0.3);
    await enter(el, '250');
    same('…and 250%, whose first digits are valid', (await scen()).floatingShare, 0.3);
    await enter(el, '45', null); await press('Escape');
    same('Escape restores 30% and leaves the experiment open', [(await scen()).floatingShare, !!(await page.$('[data-experiment="vantage-rates"]'))], [0.3, true]);
    const shock = await byLabel('Benchmark rate change, exact');
    await enter(shock, '900');
    same('…a 900 bp change is refused and 100 bp stays, not 90', (await scen()).shockBp, 100);
  });

  await group('MonteVue: portfolio and retirement plan', async () => {
    await open('MonteVue');
    await page.click('button.ps-open'); await page.waitForSelector('.pe-modal');
    const el = (await page.$$('.pe-input'))[0];
    const amount = () => shown(el);
    const total = await text('.pe-total-amount');
    await enter(el, '1e9');
    same('a holding: 1e9 keeps the amount and the total', [await amount(), await text('.pe-total-amount')], ['50,000', total]);
    await enter(el, '60000', null);
    await press('Escape');
    same('Escape undoes the amount without closing the editor and losing the rest', [!!(await page.$('.pe-modal')), await text('.pe-total-amount')], [true, total]);
    await press('Escape');
    check('…a second Escape, with nothing to undo, closes it as before', !(await page.$('.pe-modal')));
    await page.click('button.ps-open'); await page.waitForSelector('.pe-modal');
    const el2 = (await page.$$('.pe-input'))[0];
    await enter(el2, '60000'); await enter(el2, '6e'); await clickButton('Save', '.pe-modal');
    same('what Save stores is the last valid amount', (await store('spire:montevue.portfolio'))[0].dollars, 60000);
    await page.evaluate(() => [...document.querySelectorAll('.ret-toggle')].find((b) => b.textContent.trim() === 'Adjust').click()); await settle();
    const plan = () => store('spire:retirement.plan');
    const spend = await byLabel('Spending / year');
    await enter(spend, '48,000');
    const rate = await text('.ret-rate');
    await enter(spend, '1e9');
    same('retirement spending: 48,000 survives, and so does the projection', [(await plan()).annualSpending, await text('.ret-rate')], [48000, rate]);
    const years = await byLabel('Years to retire');
    const had = Number(await shown(years));
    await enter(years, '99');
    same('years to retire: 99 is out of range and the earlier value stays, not 9', [Number(await shown(years)), (await plan()).yearsToRetire], [had, had]);
    await clear(spend); await press('Tab');
    same('clearing spending links it to the Ledger again', (await plan()).annualSpending, null);
    await enter(spend, '1e9');
    same('…and a refused entry leaves the link in place', (await plan()).annualSpending, null);
  });

  await group('Ledger', async () => {
    await open('Ledger');
    const el = (await page.$$('.be-fields input'))[0];
    await enter(el, '5,000');
    const cur = async () => (await store('spire:ledger.budget')).months.map((m) => m.income);
    const base = await cur();
    await enter(el, '5e3');
    same('income: 5e3 over 5,000 keeps 5,000', [await cur(), await shown(el)], [base, '5,000']);
    await enter(el, '-50');
    same('…−50 is refused', await cur(), base);
    await clear(el); await press('Tab');
    check('clearing removes the entry, distinct from 0', JSON.stringify(await cur()) !== JSON.stringify(base) && (await shown(el)) === '');
    await enter(el, '0');
    same('…an explicit 0 shows as 0', await shown(el), '0');
    await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.startsWith('Goals')).click()); await settle();
    const cash = await byLabel('Cash on hand');
    await enter(cash, '9000'); await enter(cash, '9.0.0');
    same('cash on hand: 9.0.0 keeps 9,000', (await store('spire:ledger.budget')).cashOnHand, 9000);
  });

  await group('Screener', async () => {
    await open('Screener');
    await page.waitForSelector('.scr-num');
    const rows = () => page.$$eval('.scr table tbody tr', (r) => r.length);
    const all = await rows();
    const min = await page.$('.scr-num[aria-label*="margin minimum"]');
    await enter(min, '15');
    const at15 = await rows();
    check('a 15% floor filters', at15 > 0 && at15 < all, `${at15} of ${all}`);
    await enter(min, '1.5.0');
    same('an unreadable floor keeps 15% and the same companies', [await shown(min), await rows()], ['15', at15]);
    await enter(min, '20', null); await press('Escape'); await press('Tab');
    same('Escape restores 15%', [await shown(min), await rows()], ['15', at15]);
    await clear(min); await press('Tab');
    same('clearing the limit removes it', await rows(), all);
    await enter(min, '9x');
    same('…a refused entry does not add one', [await shown(min), await rows()], ['', all]);
  });

  await group('Economics', async () => {
    await open('Economics');
    await page.waitForSelector('.ec-card');
    const slider = () => page.$eval('#ec-market-price', (e) => Number(e.value));
    const el = await page.$('.ec-control[data-variable="price"] input.ec-num');
    await enter(el, '45');
    const figures = await text('.ec-figures');
    await enter(el, '250');
    same('250 in a field up to 100 keeps 45, not 25', [await slider(), await text('.ec-figures')], [45, figures]);
    await enter(el, '4e1');
    same('4e1 keeps 45', await slider(), 45);
    await page.focus('#ec-market-price'); await press('ArrowRight');
    check('moving the slider afterwards works and clears the message', (await slider()) > 45 && (await message(el)) === '', await message(el));
  });

  await group('Accounting Lab', async () => {
    await open('Accounting Lab');
    await page.waitForSelector('.al-form');
    const field = (label) => page.evaluateHandle((l) => [...document.querySelectorAll('.al-form label.al-field')].find((f) => f.querySelector('.al-label')?.textContent.trim().startsWith(l))?.querySelector('input,select') ?? null, label).then((h) => h.asElement());
    const history = () => page.$$eval('.al-history-item', (x) => x.length);
    const kind = async (v) => {
      await page.evaluate((k) => { const c = [...document.querySelectorAll('.al-chip[data-kinds]')].find((x) => x.dataset.kinds.split(' ').includes(k)); if (c.getAttribute('aria-pressed') !== 'true') c.click(); }, v);
      await settle(); await page.select('.al-form > label.al-field select', v); await settle();
    };
    const openPosition = async () => { const b = await button('Opening position'); if ((await b.evaluate((e) => e.getAttribute('aria-expanded'))) !== 'true') await b.click(); await settle(); };
    await kind('issueEquity');
    let el = await field('Cash raised');
    await enter(el, '70,000'); await enter(el, '7e4');
    same('a transaction amount: 7e4 keeps 70,000', await shown(el), '70,000');
    const n0 = await history();
    await enter(el, '8e4', 'Enter');
    same('Enter on an invalid amount records nothing', await history(), n0);
    await page.click('.al-tax input[type=checkbox]'); await page.waitForSelector('.al-tax-rate input');
    const lab = async () => JSON.parse(await page.evaluate(() => localStorage.getItem('spire:accounting.lab.v3')) ?? 'null');
    const rateOf = (o) => JSON.stringify(o).match(/"rate":([\d.]+)/)?.[1];
    el = await page.$('.al-tax-rate input');
    await enter(el, '30');
    same('the income tax rate takes 30', rateOf(await lab()), '0.3');
    await enter(el, '2x');
    same('…2x keeps 30%, not 2%', [rateOf(await lab()), await shown(el)], ['0.3', '30']);
    await clickButton('Undo');
    same('…and left no steps of its own: one Undo takes back the change to 30%', await shown(await page.$('.al-tax-rate input')), '25');
    // The sale by units, whose units suggest the refund.
    await openPosition();
    await clickButton('Lantern Books: a bookshop (retail)');
    if (await page.$('.al-opening .al-exp-confirm')) await clickButton('Start from Lantern Books');
    await page.waitForFunction(() => document.querySelector('.al-statusbar')?.textContent.includes('118,000.00'));
    await kind('sale');
    await enter(await field('Selling price'), '90000'); await enter(await field('Units sold'), '3000');
    await page.evaluate(() => [...document.querySelectorAll('.al-form label.al-radio')].find((r) => r.textContent.trim().startsWith('Cash now')).click());
    await page.click('.al-form button[type=submit]'); await settle();
    await kind('returnSale');
    const sale = await field('Sale');
    await sale.select(await sale.$$eval('option', (o) => o.map((x) => x.value).filter(Boolean)[0]));
    await enter(await field('Units returned'), '100');
    await enter(await field('Cash refunded'), '2500');
    await enter(await field('Units returned'), '1e2');
    same('units returned: a refused entry keeps 100 and the refund typed beside it (2,500)', [await shown(await field('Units returned')), (await shown(await field('Cash refunded'))).replace(',', '')], ['100', '2500']);
    // Opening position.
    await openPosition();
    el = (await page.$$('.al-opening-grid input'))[0];
    const cash = await shown(el);
    await enter(el, '1e9');
    same('an opening balance: 1e9 keeps the balance', await shown(el), cash);
    check('…and the opening position still balances', (await text('.al-opening-status')).includes('balances'), await text('.al-opening-status'));
    // The experiment workspace.
    await clickButton('Experiments'); await page.waitForSelector('button[data-experiment="inventory"], .al-xw-pick, [data-variable]');
    if (!(await page.$('.al-xw-var[data-variable="priceChange"]'))) {
      await page.evaluate(() => [...document.querySelectorAll('#al-experiments button')].find((b) => /inventory|FIFO/i.test(b.textContent)).click()); await settle();
    }
    el = await page.waitForSelector('.al-xw-var[data-variable="priceChange"] input[type=text]');
    const sv = () => page.$eval('#al-xw-var-priceChange', (e) => e.value);
    const was = await sv();
    await enter(el, '99');
    same('an experiment assumption: 99% is refused and the earlier value stays, not 9%', await sv(), was);
  });

  // ---- Settings: asset return and volatility (Phase 6C.2A.1 supplement). Any input type, so the same checks run on the build before it.
  const RET = 'S&P 500 (US Large Cap) expected return', VOL = 'S&P 500 (US Large Cap) volatility';
  const cell = async (label) => {
    const el = await page.evaluateHandle((l) => [...document.querySelectorAll('.set-table input')].find((e) => (e.getAttribute('aria-label') ?? '').startsWith(l)) ?? null, label);
    if (!el.asElement()) throw new Error(`no cell "${label}"`);
    return el.asElement();
  };
  /** The saved overrides, in a fixed key order: the order they were entered in means nothing. */
  const ordered = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, typeof o[k] === 'object' ? ordered(o[k]) : o[k]]));
  const overrides = async () => ordered((await store('spire:settings'))?.assumptions.assetOverrides ?? {});
  const sp = async () => (await overrides()).us_stocks ?? null;
  const openAssets = async () => { await open('Settings'); await clickButton('Assets', '.set-rail'); };
  /** Select what the cell shows, then type (or paste) over it. */
  const put = async (label, s, end = 'Tab', how = type) => {
    const el = await cell(label);
    await el.focus(); await el.evaluate((e) => e.select()); await how(s); await settle();
    if (end) await press(end);
    return el;
  };
  const rowReset = (name) => page.evaluateHandle((n) => [...document.querySelectorAll('.set-table tr')].find((r) => r.textContent.includes(n))?.querySelector('.set-rowreset') ?? null, name);
  /** Everything MonteVue shows from these assumptions: simulation, risk, frontier, retirement; and the Ledger's projection. */
  const downstream = async () => {
    await open('MonteVue'); await page.waitForSelector('.risk-value');
    const a = await page.$eval('#root', (e) => e.textContent + [...e.querySelectorAll('svg path')].map((x) => x.getAttribute('d')).join('|'));
    await open('Ledger');
    return `${a}\n${await page.$eval('#root', (e) => e.textContent)}`;
  };

  await group('Settings: a refused return keeps the saved one', async () => {
    await openAssets();
    await put(RET, '8');
    same('a return of 8% is stored', await sp(), { expReturn: 0.08 });
    const at8 = await downstream();
    await openAssets();
    let el = await put(RET, '1e9');
    same('1e9 over a saved 8%: 8% stays, not the 30% maximum', await sp(), { expReturn: 0.08 });
    same('…and the cell shows 8', await shown(el), '8');
    check('…with the reason and the value in use', /Couldn't read this number.*Still using 8\./.test(await message(el)) && await invalid(el), await message(el));
    check('…every simulation, risk, frontier, retirement and Ledger figure is as it was', (await downstream()) === at8);
    await openAssets();
    el = await put(RET, '1e');
    same('1e over a saved 8%: the override is not deleted', [await sp(), await shown(await cell(RET))], [{ expReturn: 0.08 }, '8']);
    check('…with a message', /Still using 8\./.test(await message(el)), await message(el));
    check('…and every downstream figure is as it was', (await downstream()) === at8);
    await reload('Settings'); await clickButton('Assets', '.set-rail');
    same('…and 8% is what a reload brings back', [await sp(), await shown(await cell(RET))], [{ expReturn: 0.08 }, '8']);
    await put(RET, '9');
    check('(a valid 9% does change the downstream figures, so the comparison can fail)', (await downstream()) !== at8);
    await openAssets(); await put(RET, '8');
    for (const t of ['-', '.', '1.2.3', '8x', '7,5', '$8']) {
      await put(RET, t);
      same(`“${t}” over 8%: 8% stays`, await sp(), { expReturn: 0.08 });
    }
    await put(RET, '1e', null);
    await page.reload({ waitUntil: 'networkidle0' });
    same('a reload with “1e” still on screen keeps 8%', await sp(), { expReturn: 0.08 });
    await openAssets();
  });

  await group('Settings: ranges, zero and volatility', async () => {
    await openAssets();
    for (const [t, v] of [['-20', -0.2], ['30', 0.3], ['0', 0], ['7.5', 0.075], ['6.25%', 0.0625], ['-3', -0.03]]) {
      await put(RET, t);
      same(`return ${t} is accepted`, (await sp()).expReturn, v);
    }
    await put(RET, '0');
    same('an entered 0% return is an override, not a blank', [await sp(), await shown(await cell(RET))], [{ expReturn: 0 }, '0']);
    await put(RET, '8');
    for (const t of ['30.1', '-20.1', '31', '150', '-25']) {
      const el = await put(RET, t);
      same(`return ${t} is refused and 8% stays, not the nearest limit`, await sp(), { expReturn: 0.08 });
      check('…naming the range', (await message(el)).includes('Must be between -20% and 30%. Still using 8.'), await message(el));
    }
    for (const [t, v] of [['0.1', 0.001], ['100', 1], ['0.05', 1], ['0', 1], ['-5', 1], ['100.1', 1], ['12.5', 0.125], ['1e1', 0.125], ['12.5.1', 0.125], ['250', 0.125]]) {
      await put(VOL, t);
      same(`volatility ${t}: ${v * 100}% is stored`, await sp(), { expReturn: 0.08, volatility: v });
    }
    const vol = await put(VOL, '0');
    check('a volatility of 0 is refused with the range', (await message(vol)).includes('Must be between 0.1% and 100%. Still using 12.5.'), await message(vol));
    const cash = await put('Cash (Checking) volatility', '0');
    check('a refused entry in a blank cell names the built-in value it still uses', (await message(cash)).includes('Still using the built-in 0.0%.'), await message(cash));
    same('…and stores nothing for that asset', (await overrides()).cash ?? null, null);
  });

  await group('Settings: clearing and restoring', async () => {
    await openAssets();
    await put(RET, '8'); await put(VOL, '12.5');
    let el = await cell(RET);
    await el.focus(); await el.evaluate((e) => e.select()); await page.keyboard.press('Backspace'); await press('Tab');
    same('clearing the return and leaving removes that override only', await sp(), { volatility: 0.125 });
    same('…the cell is blank over the built-in 7.0, with no complaint', [await shown(el), await el.evaluate((e) => e.placeholder), await invalid(el)], ['', '7.0', false]);
    await put(RET, '8');
    el = await cell(RET);
    await el.focus(); await el.evaluate((e) => e.select()); await page.keyboard.press('Backspace'); await type('1e'); await press('Tab');
    same('clearing and then leaving “1e” is not a clearing: 8% stays', await sp(), { expReturn: 0.08, volatility: 0.125 });
    el = await cell(RET);
    await el.focus(); await el.evaluate((e) => e.select()); await page.keyboard.press('Backspace'); await press('Escape');
    same('clearing and then Escape brings 8% back', await sp(), { expReturn: 0.08, volatility: 0.125 });
    await press('Escape');
    // A real click on Reset while another row holds an unfinished entry: the message must not move the button away.
    await put('Nasdaq 100 (QQQ) expected return', '9');
    await put(RET, '-', null);
    const nq = (await rowReset('Nasdaq 100')).asElement(); await nq.click(); await settle();
    same('Reset on one row works on the first click during an edit on another, and touches only its own row', await overrides(), { us_stocks: { expReturn: 0.08, volatility: 0.125 } });
    await press('Tab');
    await put(RET, '1e9', null);
    await (await rowReset('S&P 500')).asElement().click(); await settle();
    same('Reset on the row being edited restores the built-in values', await overrides(), {});
    el = await cell(RET);
    same('…and drops the refused draft and its message', [await shown(el), await invalid(el)], ['', false]);
    await press('Tab');
    same('…leaving the cell does not bring anything back', await overrides(), {});
    await put(RET, '8'); await put(VOL, '20');
    await clickButton('Data', '.set-rail'); await clickButton('Reset to defaults');
    same('Reset to defaults removes every override', await overrides(), {});
    await clickButton('Assets', '.set-rail');
    same('…and the cells are blank', [await shown(await cell(RET)), await shown(await cell(VOL))], ['', '']);
  });

  await group('Settings: keys, pasting, rapid replacement and formats', async () => {
    await openAssets();
    await put(RET, '8');
    const el = await put(RET, '9', 'Enter');
    same('Enter commits a valid 9%', [await sp(), await focused(el)], [{ expReturn: 0.09 }, false]);
    await put(RET, '9e', 'Enter');
    same('Enter refuses 9e and keeps 9%', await sp(), { expReturn: 0.09 });
    await put(RET, '12', null); await press('Escape');
    same('Escape after a valid 12 restores 9% and stays in the cell', [await sp(), await shown(el), await focused(el)], [{ expReturn: 0.09 }, '9', true]);
    await press('Tab');
    const n = await writes('spire:settings');
    await put(RET, '1e9', 'Tab', paste);
    same('a pasted 1e9 is refused without a single write', [await sp(), (await writes('spire:settings')) - n], [{ expReturn: 0.09 }, 0]);
    await put(RET, '11.5%', 'Tab', paste);
    same('a pasted 11.5% is stored', await sp(), { expReturn: 0.115 });
    for (const t of ['10', '1e9', '6', '45', '7.25', '7.25.']) await put(RET, t);
    same('ten, refused, six, refused, 7.25, refused: 7.25% remains', [await sp(), await shown(el)], [{ expReturn: 0.0725 }, '7.25']);
    await clickButton('Display', '.set-rail'); await page.evaluate(() => [...document.querySelectorAll('.set-choice')].find((b) => /1\.234/.test(b.textContent)).click()); await settle();
    await clickButton('Assets', '.set-rail');
    const eu = await cell(RET);
    same('European format: 7,25 is shown, over a 15,5 placeholder for volatility', [await shown(eu), await (await cell(VOL)).evaluate((e) => e.placeholder)], ['7,25', '15,5']);
    await put(RET, '8,5');
    same('8,5 is 8.5%', await sp(), { expReturn: 0.085 });
    await put(RET, '9.5');
    same('9.5 is refused in that format and 8,5 stays', [await sp(), await shown(eu)], [{ expReturn: 0.085 }, '8,5']);
    check('…with the European example', (await message(eu)).includes('7,5 format') && (await message(eu)).includes('Still using 8,5.'), await message(eu));
    const v = await put(VOL, '0,05');
    check('…and a range written the same way', (await message(v)).includes('Must be between 0,1% and 100%.'), await message(v));
    await clickButton('Data', '.set-rail'); await clickButton('Reset to defaults');
  });

  await group('Settings: Reset to defaults keeps the display preferences (Phase 6C.2A.2)', async () => {
    await openAssets(); await put(RET, '8');
    await clickButton('Display', '.set-rail');
    /** Press one choice of a Display group by its label. */
    const pick = async (re) => { await page.evaluate((r) => [...document.querySelectorAll('.set-choice')].find((b) => new RegExp(r).test(b.textContent.trim())).click(), re); await settle(); };
    for (const re of ['^Millions', '^European', '^€$', '^On$']) await pick(re);
    const before = (await store('spire:settings')).display;
    check('(preferences differ from the defaults: millions, European format, €, reduced motion)', before.units === 'millions' && before.numberFormat === 'eu' && before.currencySymbol === '€' && before.reduceMotion === true, JSON.stringify(before));
    await clickButton('Data', '.set-rail'); await clickButton('Reset to defaults');
    const after = await store('spire:settings');
    same('Reset to defaults returns the assumptions', ordered(after.assumptions.assetOverrides), {});
    same('…and leaves units, number format, currency symbol and reduced motion as they were', after.display, before);
    await reload('Settings');
    same('…after a reload too', (await store('spire:settings')).display, before);
    await clickButton('Display', '.set-rail');
    for (const re of ['^Billions', '^US', '^\\$$', '^Follow']) await pick(re); // back through the page, so saved figures convert with it
  });

  await group('Vantage: what the figures can and cannot show (Phase 6C.2A.2)', async () => {
    const FAULT = /cannot be right|contradict|does not balance|is wrong/i, PRAISE = /impressive|high-quality|fat margins|a lot of debt/i;
    const tab = async (n) => { await page.evaluate((x) => [...document.querySelectorAll('.vantage-tab')].find((b) => b.querySelector('.vantage-tab-label').textContent === x).click(), n); await settle(); };
    const main = () => page.$eval('#root', (e) => e.textContent.replace(/\s+/g, ' '));
    await open('Vantage');
    await fill('KMI', 'Kinder'); await tab('Health');
    let t = await main();
    check('KMI Health: the gap is stated, with noncontrolling interests as a possibility, and the filing is not called wrong', t.includes('$32.8B') && t.includes('$31.6B') && /could account for/.test(t) && !FAULT.test(t), t.slice(0, 600));
    check('…and the verdict is still withheld', t.includes('Verdict withheld'));
    await tab('Summary'); t = await main();
    check('KMI Summary: the same notice; the figures are not reported as missing', t.includes('$32.8B') && /withheld/.test(t) && !/Not enough data for a combined/i.test(t) && !FAULT.test(t), t.slice(0, 600));
    await fill('SO', 'Southern'); await tab('Health'); t = await main();
    check('SO: the filed dates differ and both are named', t.includes('2025-12-31') && t.includes('2026-03-31') && /filed dates also differ/.test(t), t.slice(0, 600));
    await reload('Vantage'); await tab('Health');
    check('…after a reload too', /filed dates also differ/.test(await main()));
    await sideGroup('Balance');
    await enter(await side('totalAssets'), '500'); t = await main();
    check('…an edited balance sheet figure drops the filed dates', !/filed dates also differ/.test(t) && !(await store('spire:vantage.profile'))?.balanceDates, JSON.stringify(await store('spire:vantage.profile')));
    await fill('BA', 'Boeing'); await tab('Health'); t = await main();
    check('BA: operating income above gross profit is worth checking, not impossible', /worth checking/.test(t) && /A gain or other operating income/.test(t) && !FAULT.test(t), t.slice(0, 600));
    await fill('GILD', 'Gilead'); await tab('Health'); t = await main();
    check('GILD: a loss is explained as a loss, without praise or good-news colour', /Net income is negative/.test(t) && !PRAISE.test(t) && !(await page.$('.dupont-driver--good')), t.slice(-900));
    await fill('CME', 'CME'); await tab('Health'); t = await main();
    check('CME: 7.2× assets to equity is all liabilities, not called borrowing', /counts all liabilities, not only borrowing/.test(t) && !PRAISE.test(t));
  });

  await group('European number format', async () => {
    await open('Settings');
    await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith('Display'))?.click()); await settle();
    await page.evaluate(() => [...document.querySelectorAll('.set-choice')].find((b) => /1\.234/.test(b.textContent)).click()); await settle();
    same('(the format is set)', (await store('spire:settings')).display.numberFormat, 'eu');
    await open('M&A');
    const el = await offerField();
    await enter(el, '1.234,5');
    same('1.234,5 is 1234.5', [await offer(), await shown(el)], [1234.5, '1.234,5']);
    await enter(el, '1,234.5');
    same('1,234.5 is refused and 1.234,5 stays', [await offer(), await shown(el)], [1234.5, '1.234,5']);
    check('…with the European example in the message', (await message(el)).includes('1.234,5 format') && (await message(el)).includes('Still using 1.234,5.'), await message(el));
    await enter(el, '€40,25');
    same('€40,25 is 40.25', [await offer(), await shown(el)], [40.25, '40,25']);
    const rate = (await page.$$('.mna-pct input'))[0];
    await enter(rate, '6,25%'); await enter(rate, '6,2,5');
    same('6,25% survives 6,2,5', (await deal()).debtRate, 0.0625);
  });

  await group('Isolation and errors', async () => {
    check('nothing was requested from outside the server under test', external.length === 0, external.slice(0, 3).join(' '));
    check('no console errors during the whole session', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
  });
} catch (e) {
  failed++;
  failures.push({ section, name: 'aborted', detail: String(e) });
  console.error('ABORTED in', section, e);
} finally {
  if (failed > 0) {
    await save('inputs-failure');
    writeFileSync(join(ARTIFACTS, 'inputs-console.log'), [...consoleErrors, ...external.map((u) => `blocked ${u}`)].join('\n'));
    console.log(`\nFailures (artifacts in ${ARTIFACTS}/):`);
    for (const f of failures) console.log(`  [${f.section}] ${f.name}${f.detail ? `: ${f.detail}` : ''}`);
  }
  await browser.close();
  await server?.close();
}
if (passed + failed < MIN_CHECKS) { console.log(`only ${passed + failed} checks ran; at least ${MIN_CHECKS} are expected`); failed++; }
console.log(`\nbrowser checks ${passed + failed}   passed ${passed}   failed ${failed}`);
process.exit(failed === 0 ? 0 : 1);
