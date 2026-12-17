// ============================================================
// Accounting Lab engine (ACCOUNTING_LAB_SPEC §2; Phases 5A and 5B).
//
// A pure, journal-driven engine: opening balances + an ordered list of
// transactions + settings in; journal, trial balance, three statements,
// retained earnings reconciliation and invariant checks out. No React,
// no clock, no randomness.
//
//   money.ts         integer cents, rounding policy
//   chart.ts         chart of accounts, cash flow line catalogue
//   balances.ts      account balances from journal lines
//   journal.ts       journal entries and their structural rules
//   records.ts       subledger records (assets, loans, prepayments, dividends)
//   transactions.ts  the transaction catalogue (Phase 5B)
//   inventory.ts     inventory cost layers and cost flows (Phase 5E.3)
//   depreciation.ts  depreciation methods (Phase 5E.3)
//   statements.ts    statements and invariants derived from the ledger
//   ledger.ts        opening position, posting, rejection, replay
// ============================================================
export * from './money';
export * from './chart';
export * from './balances';
export * from './journal';
export * from './records';
export * from './transactions';
export * from './inventory';
export * from './depreciation';
export * from './statements';
export * from './ledger';
