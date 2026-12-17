// ============================================================
// Statements.tsx -- the Accounting Lab's three statements and the
// retained earnings reconciliation, as the engine reported them.
//
// Every amount shown is a field of the engine's report. The "Change"
// column is the difference between the engine's report after the
// selected transaction and before it (view.ts changes()); nothing here
// adds lines up. Lines that are zero before and after are hidden unless
// the student asks for every line, so a figure never disappears while it
// is non-zero or changing.
// ============================================================
import { account, type Cents, type InvariantId, type Report } from '../../lib/accounting';
import { figures, fmtCents, type Figures } from '../../lib/accountingLab';

type Level = 'line' | 'subtotal' | 'total' | 'heading';
interface Row { key: string; label: string; amount?: Cents; level: Level }

export interface StatementView {
  after: Report;
  /** Null at the opening position (no transaction selected). */
  before: Report | null;
  delta: Figures | null;
  showBefore: boolean;
  showAll: boolean;
  /** "#3" or "opening". */
  step: string;
}

function holds(r: Report, id: InvariantId): boolean {
  return r.invariants.find((i) => i.id === id)?.ok ?? false;
}

function Check({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <p className={`al-tie ${ok ? 'is-ok' : 'is-bad'}`}>
      <span aria-hidden="true">{ok ? '✓' : '✗'}</span> {children}
      <span className="al-sr">{ok ? ' (holds)' : ' (does not hold)'}</span>
    </p>
  );
}

export function Change({ c }: { c: Cents }) {
  if (c === 0) return <span className="al-chg is-none" aria-label="no change">{'–'}</span>;
  return (
    <span className={`al-chg ${c > 0 ? 'is-up' : 'is-down'}`}>
      <span aria-hidden="true">{c > 0 ? '▲' : '▼'} </span>
      {fmtCents(c, { signed: true })}
    </span>
  );
}

function Table({ title, caption, rows, v, valueHead }: { title: string; caption: string; rows: Row[]; v: StatementView; valueHead: React.ReactNode }) {
  const before = v.before ? figures(v.before) : null;
  const shown = rows.filter((r) => {
    if (r.level !== 'line' || v.showAll) return true;
    const b = before?.[r.key] ?? 0;
    return (r.amount ?? 0) !== 0 || b !== 0;
  });
  const withChange = v.delta !== null;
  return (
    <table className="al-stmt">
      <caption><span className="al-stmt-title">{title}</span><span className="al-stmt-cap">{caption}</span></caption>
      <thead>
        <tr>
          <th scope="col" className="al-col-line"><span className="al-sr">Line</span></th>
          {withChange && v.showBefore && <th scope="col" className="al-num">Before<br />{v.step}</th>}
          {withChange && <th scope="col" className="al-num">Change<br />from {v.step}</th>}
          <th scope="col" className="al-num">{valueHead}</th>
        </tr>
      </thead>
      <tbody>
        {shown.map((r) => {
          if (r.level === 'heading') {
            return <tr key={r.key} className="al-row is-heading"><th scope="rowgroup" colSpan={withChange ? (v.showBefore ? 4 : 3) : 2}>{r.label}</th></tr>;
          }
          const d = v.delta?.[r.key] ?? 0;
          return (
            <tr key={r.key} className={`al-row is-${r.level}${d !== 0 ? ' is-changed' : ''}`}>
              <th scope="row">{r.label}</th>
              {withChange && v.showBefore && <td className="al-num tabular">{fmtCents(before?.[r.key] ?? 0)}</td>}
              {withChange && <td className="al-num tabular"><Change c={d} /></td>}
              <td className="al-num tabular">{fmtCents(r.amount ?? 0)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function IncomeStatement({ v }: { v: StatementView }) {
  const is = v.after.incomeStatement;
  const line = (prefix: string) => (l: { key: string; label: string; amount: Cents }) => ({ key: `${prefix}:${l.key}`, label: l.label, amount: l.amount, level: 'line' as const });
  const rows: Row[] = [
    ...is.revenue.map(line('is')),
    ...is.costOfSales.map(line('is')),
    { key: 'is=grossProfit', label: 'Gross profit', amount: is.grossProfit, level: 'subtotal' },
    ...is.operatingExpenses.map(line('is')),
    { key: 'is=totalOperatingExpenses', label: 'Total operating expenses', amount: is.totalOperatingExpenses, level: 'subtotal' },
    // Phase 5E.2: a gain (+) or loss (−) on disposing of equipment, inside operating income but apart from revenue.
    ...is.otherOperating.map(line('is')),
    { key: 'is=operatingIncome', label: 'Operating income', amount: is.operatingIncome, level: 'subtotal' },
    ...is.nonOperatingExpenses.map(line('is')),
    { key: 'is=pretaxIncome', label: 'Income before tax', amount: is.pretaxIncome, level: 'subtotal' },
    ...is.incomeTax.map(line('is')),
    { key: 'is=netIncome', label: 'Net income', amount: is.netIncome, level: 'total' },
  ];
  return (
    <section className="al-card" aria-label="Income statement">
      <Table title="Income statement" caption={is.otherOperating.length ? 'Year to date. Expenses are shown as positive amounts and subtracted; a gain on disposal is positive and a loss negative.' : 'Year to date. Expenses are shown as positive amounts and subtracted.'} rows={rows} v={v} valueHead={<>Year to date<br />{v.step === 'opening' ? 'at opening' : `after ${v.step}`}</>} />
    </section>
  );
}

export function BalanceSheet({ v }: { v: StatementView }) {
  const bs = v.after.balanceSheet;
  const re = v.after.retainedEarnings;
  const sec = (s: string) => (l: { key: string }) => account(l.key as never).section === s;
  const line = (l: { key: string; label: string; amount: Cents }) => ({ key: `bs:${l.key}`, label: l.label, amount: l.amount, level: 'line' as const });
  const rows: Row[] = [
    { key: 'h-ca', label: 'Current assets', level: 'heading' },
    ...bs.assets.filter(sec('currentAsset')).map(line),
    { key: 'bs=totalCurrentAssets', label: 'Total current assets', amount: bs.totalCurrentAssets, level: 'subtotal' },
    { key: 'h-nca', label: 'Noncurrent assets', level: 'heading' },
    ...bs.assets.filter(sec('noncurrentAsset')).map(line),
    { key: 'bs=totalNoncurrentAssets', label: 'Total noncurrent assets', amount: bs.totalNoncurrentAssets, level: 'subtotal' },
    { key: 'bs=totalAssets', label: 'Total assets', amount: bs.totalAssets, level: 'total' },
    { key: 'h-cl', label: 'Current liabilities', level: 'heading' },
    ...bs.liabilities.filter(sec('currentLiability')).map(line),
    { key: 'bs=totalCurrentLiabilities', label: 'Total current liabilities', amount: bs.totalCurrentLiabilities, level: 'subtotal' },
    { key: 'h-ncl', label: 'Noncurrent liabilities', level: 'heading' },
    ...bs.liabilities.filter(sec('noncurrentLiability')).map(line),
    { key: 'bs=totalNoncurrentLiabilities', label: 'Total noncurrent liabilities', amount: bs.totalNoncurrentLiabilities, level: 'subtotal' },
    { key: 'bs=totalLiabilities', label: 'Total liabilities', amount: bs.totalLiabilities, level: 'subtotal' },
    { key: 'h-eq', label: 'Equity', level: 'heading' },
    ...bs.equity.map(line),
    { key: 'bs=totalEquity', label: 'Total equity', amount: bs.totalEquity, level: 'subtotal' },
    { key: 'bs=totalLiabilitiesAndEquity', label: 'Total liabilities and equity', amount: bs.totalLiabilitiesAndEquity, level: 'total' },
  ];
  const reRows: Row[] = [
    ...(re.openingAdjustments !== 0 ? [
      { key: 're=openingAsStated', label: 'Opening, as stated', amount: re.openingAsStated, level: 'line' as const },
      { key: 're=openingAdjustments', label: 'Opening adjustments (disclosed)', amount: re.openingAdjustments, level: 'line' as const },
    ] : []),
    { key: 're=opening', label: 'Opening retained earnings', amount: re.opening, level: 'subtotal' },
    { key: 're=netIncome', label: 'Plus net income', amount: re.netIncome, level: 'line' },
    { key: 're=dividendsDeclared', label: 'Less dividends declared', amount: re.dividendsDeclared, level: 'line' },
    ...(re.treasuryReissuanceCharges !== 0 || (v.before?.retainedEarnings.treasuryReissuanceCharges ?? 0) !== 0
      ? [{ key: 're=treasuryReissuanceCharges', label: 'Less treasury shares reissued below cost (beyond earlier treasury gains)', amount: re.treasuryReissuanceCharges, level: 'line' as const }] : []),
    { key: 're=closing', label: 'Closing retained earnings', amount: re.closing, level: 'total' },
  ];
  const head = <>Balance<br />{v.step === 'opening' ? 'at opening' : `after ${v.step}`}</>;
  return (
    <section className="al-card" aria-label="Balance sheet">
      <Table title="Balance sheet" caption="A snapshot of what the business owns and owes." rows={rows} v={v} valueHead={head} />
      <Check ok={holds(v.after, 'accounting-equation')}>Assets {fmtCents(bs.totalAssets)} = liabilities {fmtCents(bs.totalLiabilities)} + equity {fmtCents(bs.totalEquity)}</Check>
      <Table title="Retained earnings" caption="How profit and dividends move equity." rows={reRows} v={{ ...v, showAll: true }} valueHead={head} />
      <Check ok={holds(v.after, 'earnings-link')}>Closing retained earnings equal the balance sheet figure</Check>
    </section>
  );
}

export type CashMethod = 'indirect' | 'direct';

export function CashFlowStatement({ v, method }: { v: StatementView; method: CashMethod }) {
  const cf = v.after.cashFlow;
  const line = (prefix: string) => (l: { key: string; label: string; amount: Cents }) => ({ key: `${prefix}:${l.key}`, label: l.label, amount: l.amount, level: 'line' as const });
  const operating: Row[] = method === 'indirect'
    ? [
      { key: 'h-op', label: 'Operating activities (indirect method)', level: 'heading' },
      { key: 'cf=netIncome', label: 'Net income', amount: cf.operatingIndirect.netIncome, level: 'line' },
      ...cf.operatingIndirect.noncashAdjustments.map(line('cf-adj')),
      ...cf.operatingIndirect.workingCapital.map(line('cf-wc')),
      { key: 'cf=operatingIndirect', label: 'Net cash from operating activities', amount: cf.operatingIndirect.total, level: 'subtotal' },
    ]
    : [
      { key: 'h-op', label: 'Operating activities (direct method)', level: 'heading' },
      ...cf.operatingDirect.lines.map(line('cf-dir')),
      { key: 'cf=operatingDirect', label: 'Net cash from operating activities', amount: cf.operatingDirect.total, level: 'subtotal' },
    ];
  const rows: Row[] = [
    ...operating,
    { key: 'h-inv', label: 'Investing activities', level: 'heading' },
    ...cf.investing.lines.map(line('cf-inv')),
    { key: 'cf=investing', label: 'Net cash from investing activities', amount: cf.investing.total, level: 'subtotal' },
    { key: 'h-fin', label: 'Financing activities', level: 'heading' },
    ...cf.financing.lines.map(line('cf-fin')),
    { key: 'cf=financing', label: 'Net cash from financing activities', amount: cf.financing.total, level: 'subtotal' },
    { key: 'cf=netChange', label: 'Net change in cash', amount: cf.netChange, level: 'subtotal' },
    { key: 'cf=openingCash', label: 'Cash at the start of the year', amount: cf.openingCash, level: 'line' },
    { key: 'cf=closingCash', label: 'Cash now', amount: cf.closingCash, level: 'total' },
  ];
  const head = <>Year to date<br />{v.step === 'opening' ? 'at opening' : `after ${v.step}`}</>;
  const div = cf.dividends;
  return (
    <section className="al-card" aria-label="Cash flow statement">
      <Table title="Cash flow statement" caption="Only cash in and out. Accruals, depreciation and tax owed are not cash." rows={rows} v={v} valueHead={head} />
      <Check ok={holds(v.after, 'cash-link')}>Cash now ({fmtCents(cf.closingCash)}) equals cash on the balance sheet</Check>
      <Check ok={holds(v.after, 'method-agreement')}>Operating cash flow is the same by the indirect ({fmtCents(cf.operatingIndirect.total)}) and direct ({fmtCents(cf.operatingDirect.total)}) methods</Check>
      {(cf.noncash.items.length > 0 || div.declared > 0) && (
        <div className="al-supp">
          <h4>Noncash activity (not in the cash flows above)</h4>
          <ul>
            {cf.noncash.items.map((i) => (
              <li key={i.entryId}>{i.memo}: {i.investing !== 0 && <>investing {fmtCents(i.investing, { signed: true })}</>}{i.investing !== 0 && i.financing !== 0 && ', '}{i.financing !== 0 && <>financing {fmtCents(i.financing, { signed: true })}</>}</li>
            ))}
            {div.declared > 0 && (
              <li>Dividends declared this year {fmtCents(div.declared)}: paid in cash {fmtCents(div.paidInCash)}, still owed {fmtCents(div.unpaidAtEnd)} (dividends payable). Only the cash paid is a financing cash flow.</li>
            )}
          </ul>
        </div>
      )}
    </section>
  );
}
