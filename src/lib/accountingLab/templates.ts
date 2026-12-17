// ============================================================
// templates.ts -- optional starting businesses (ACCOUNTING_LAB_EXPANSION_SPEC
// §5, Phase 5E.2).
//
// Each template is an opening position and nothing else: no transactions,
// no score, no order to follow. The figures are round illustrative amounts
// chosen so the opening balances balance. They are not industry benchmarks
// and not claims about typical businesses; the screen says so.
//
// A template uses only what the Lab supports. Since Phase 5E.3 Lantern
// Books tracks its books by units in two cost layers bought at different
// prices, so the cost flow policy matters (5E.2: it held inventory at a
// single stated cost). No template needs leases or periods. Every opening balance
// with a subledger has its records, so each template replays with every
// check holding; the test suite asserts every figure stated here.
// ============================================================
import { ILLUSTRATIVE_TAX_RATE } from '../accounting';
import type { LabDocument } from './document';

export interface BusinessTemplate {
  id: 'lanternBooks' | 'ridgelineConsulting' | 'tidepoolSoftware';
  title: string;
  /** What kind of business, in a few words. */
  kind: string;
  /** The supported transactions it lends itself to. Suggestions, not steps. */
  invites: string;
  /** Every assumption behind the opening figures. */
  assumptions: readonly string[];
  document: LabDocument;
}

const TAX_OFF = { incomeTax: { enabled: false, rate: ILLUSTRATIVE_TAX_RATE } };
const usd = (d: number) => d * 100;

export const TEMPLATE_NOTE = 'Illustrative starting points with round, made-up figures. They are not industry benchmarks or typical results, and nothing has to be done with them.';

export const BUSINESS_TEMPLATES: readonly BusinessTemplate[] = [
  {
    id: 'lanternBooks',
    title: 'Lantern Books',
    kind: 'A bookshop (retail)',
    invites: 'Buying books on account, cash and credit sales by the unit, returns, comparing FIFO, LIFO and moving average, wages owed at the end of a month, interest on the bank note.',
    assumptions: [
      'Assets 118,000 = liabilities 55,000 + equity 63,000.',
      'Shop fittings cost 30,000 with a 10-year life and no salvage value; 4 years are used, so accumulated depreciation is 12,000 and 72 months of life remain.',
      'The bank note of 40,000 is due after more than a year and carries 7% interest a year; no interest is owed at the start.',
      // 5E.3: was 'Inventory of 60,000 is held at a single cost: the Lab does not yet track units or cost layers.'
      'Inventory of 60,000 is 5,000 books in two cost layers: 2,500 bought earlier at 10 each (25,000) and 2,500 bought more recently at 14 each (35,000). One kind of book, for simplicity.',
      'The cost flow starts as FIFO; it can be changed under Assumptions, which re-measures the year’s sales.',
      'No sales tax.',
    ],
    document: {
      name: 'Lantern Books',
      opening: {
        balances: {
          cash: usd(40_000), inventory: usd(60_000), propertyPlantEquipment: usd(30_000), accumulatedDepreciation: usd(12_000),
          accountsPayable: usd(15_000), notesPayableNoncurrent: usd(40_000), commonStockAndApic: usd(50_000), retainedEarnings: usd(13_000),
        },
        assets: [{ id: 'Shop fittings', cost: usd(30_000), accumulatedDepreciation: usd(12_000), salvage: 0, remainingLifeMonths: 72 }],
        loans: [{ id: 'Bank note', current: 0, noncurrent: usd(40_000), annualRate: 0.07, accruedInterest: 0 }],
        inventoryLayers: [{ id: 'Earlier books', units: 2_500, cost: usd(25_000) }, { id: 'Recent books', units: 2_500, cost: usd(35_000) }],
      },
      settings: TAX_OFF,
      transactions: [],
    },
  },
  {
    id: 'ridgelineConsulting',
    title: 'Ridgeline Consulting',
    kind: 'A consulting firm (services)',
    invites: 'Billing clients on credit, slow collections, estimating credit losses, writing off a client balance, paying wages owed.',
    assumptions: [
      'Assets 92,000 = liabilities 12,000 + equity 80,000.',
      'Receivables of 45,000 carry an allowance for credit losses of 2,000 from last year’s estimate. The expected loss rate from now on is yours to choose.',
      'Insurance of 6,000 was paid in advance and covers the next 6 months.',
      'Computers cost 12,000 with a 3-year life and no salvage value; 1 year is used, so accumulated depreciation is 4,000 and 24 months remain.',
      'Wages of 8,000 were earned by staff and not yet paid (accrued wages).',
      'There is no unbilled work: everything done has been billed.',
    ],
    document: {
      name: 'Ridgeline Consulting',
      opening: {
        balances: {
          cash: usd(35_000), accountsReceivable: usd(45_000), allowanceForCreditLosses: usd(2_000), prepaidExpenses: usd(6_000),
          propertyPlantEquipment: usd(12_000), accumulatedDepreciation: usd(4_000),
          accruedLiabilities: usd(8_000), accountsPayable: usd(4_000), commonStockAndApic: usd(20_000), retainedEarnings: usd(60_000),
        },
        assets: [{ id: 'Computers', cost: usd(12_000), accumulatedDepreciation: usd(4_000), salvage: 0, remainingLifeMonths: 24 }],
        prepaids: [{ id: 'Professional insurance', remaining: usd(6_000), remainingMonths: 6 }],
        accrued: { wages: usd(8_000), other: 0 },
      },
      settings: TAX_OFF,
      transactions: [],
    },
  },
  {
    id: 'tidepoolSoftware',
    title: 'Tidepool Software',
    kind: 'A subscription software company',
    invites: 'Providing service already paid for, new annual plans paid in advance, wages, development costs paid as expenses.',
    assumptions: [
      'Assets 296,000 = liabilities 70,000 + equity 226,000; earlier losses leave an accumulated deficit of 74,000.',
      'Deferred revenue of 60,000 is service customers have paid for and not yet received: annual plans with 48,000 left over the next 8 months, and a team plan with 12,000 left over the next 3 months.',
      'Service under each plan is provided evenly over its months, so its revenue is recognised month by month. That follows from these plans; it is not a rule for every contract.',
      'Computers cost 24,000 with a 3-year life and no salvage value; 1 year is used, so accumulated depreciation is 8,000 and 24 months remain.',
      'Wages of 10,000 were earned by staff and not yet paid (accrued wages).',
      'Software development costs are recorded as expenses when paid. Capitalising internal-use software (US GAAP ASC 350-40) is outside the Lab.',
    ],
    document: {
      name: 'Tidepool Software',
      opening: {
        balances: {
          cash: usd(250_000), accountsReceivable: usd(30_000), propertyPlantEquipment: usd(24_000), accumulatedDepreciation: usd(8_000),
          deferredRevenue: usd(60_000), accruedLiabilities: usd(10_000), commonStockAndApic: usd(300_000), retainedEarnings: usd(-74_000),
        },
        assets: [{ id: 'Computers', cost: usd(24_000), accumulatedDepreciation: usd(8_000), salvage: 0, remainingLifeMonths: 24 }],
        contracts: [
          { id: 'Annual plans', remaining: usd(48_000), remainingMonths: 8 },
          { id: 'Team plan', remaining: usd(12_000), remainingMonths: 3 },
        ],
        accrued: { wages: usd(10_000), other: 0 },
      },
      settings: TAX_OFF,
      transactions: [],
    },
  },
];

export function businessTemplate(id: BusinessTemplate['id']): BusinessTemplate {
  const t = BUSINESS_TEMPLATES.find((x) => x.id === id);
  if (!t) throw new Error(`No template ${id}`);
  return t;
}
