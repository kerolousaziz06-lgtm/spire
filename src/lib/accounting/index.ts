// ============================================================
// Accounting Lab engine (ACCOUNTING_LAB_SPEC §2, Phase 5A).
//
// A pure, journal-driven engine: opening balances + an ordered list of
// transactions + settings in; journal, trial balance, three statements,
// retained earnings reconciliation and invariant checks out. No React,
// no clock, no randomness.
//
//   money.ts         integer cents, rounding policy
//   chart.ts         chart of accounts, cash flow line catalogue
//   journal.ts       journal entries and their structural rules
//   transactions.ts  the Phase 5A foundational transaction set
//   statements.ts    statements and invariants derived from the ledger
//   ledger.ts        opening position, posting, rejection, replay
// ============================================================
export * from './money';
export * from './chart';
export * from './journal';
export * from './transactions';
export * from './statements';
export * from './ledger';
