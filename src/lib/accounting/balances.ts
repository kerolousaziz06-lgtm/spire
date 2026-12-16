// ============================================================
// balances.ts -- account balances from journal lines.
//
// Balances are in normal-balance terms: positive means the account's
// normal side (a debit for Cash, a credit for Notes payable).
// ============================================================
import { ACCOUNTS, account, type AccountId } from './chart';
import type { JournalEntry } from './journal';
import type { Cents } from './money';

export type Balances = Readonly<Record<AccountId, Cents>>;

export function zeroBalances(): Record<AccountId, Cents> {
  const b = {} as Record<AccountId, Cents>;
  for (const a of ACCOUNTS) b[a.id] = 0;
  return b;
}

/** The change one line makes to its account, in normal-balance terms. */
export function normalDelta(accountId: AccountId, side: 'debit' | 'credit', amount: Cents): Cents {
  return account(accountId).normal === side ? amount : -amount;
}

export function applyEntries(start: Balances, entries: readonly JournalEntry[]): Record<AccountId, Cents> {
  const b = { ...start } as Record<AccountId, Cents>;
  for (const e of entries) for (const l of e.lines) b[l.account] += normalDelta(l.account, l.side, l.amount);
  return b;
}

/** Normal-balance amount to signed debit (debit-positive). */
export const asDebit = (id: AccountId, normalAmount: Cents): Cents => (account(id).normal === 'debit' ? normalAmount : -normalAmount);
