// ============================================================
// journal.ts -- double-entry journal entries and their structural rules.
//
// A journal entry is a list of lines; each line debits or credits one
// account by a positive number of cents. These rules are identities or
// bookkeeping structure, and an entry that breaks one is rejected:
//
//   - at least two lines; every account known; every amount a positive
//     safe integer no larger than MAX_LINE_CENTS (a negative line is
//     written as the opposite side, so the sign is never ambiguous);
//   - total debits = total credits;
//   - a line on Cash names its cash flow statement line, and no other
//     line does;
//   - no transaction posts to a system-only account (income tax expense
//     and income tax receivable are written by the engine,
//     ACCOUNTING_LAB_SPEC §4.3, §10.11), and retained earnings is debited
//     only by a dividend declaration (§5.10), so every change in it is
//     either net income or a declared dividend;
//   - a line on a subledger account (PP&E, accumulated depreciation, notes
//     payable, interest payable, prepaid expenses, dividends payable)
//     names the record it belongs to (`ref`); no other line does;
//   - a cash line's side matches its cash flow line's direction (an
//     inflow line debits Cash), and the entry posts to one of that line's
//     counterpart accounts (interest paid needs interest payable or
//     expense), so a cash flow cannot be labelled as something it is not;
//   - a raw journal entry (the advanced capability, origin 'raw') posts
//     only to accounts marked `raw` in the chart: never to a subledger or
//     engine account, so it cannot bypass a record or the tax policy;
//   - cash classification is consistent with the accounts in the entry
//     (entryFlows below);
//   - a line may name an activity (`activity`) only where the chart allows
//     that account to be tagged, never on a cash line and never in a raw
//     entry; a tag on accumulated depreciation must be the removal of an
//     asset's depreciation in the same entry as the removal of its cost
//     (a disposal), so a tag cannot move operating cash between activities
//     in any other way (Phase 5E.2).
//
// Cash classification. Each line on a non-cash account implies a cash
// effect of minus its signed debit, assigned to the line's activity: its
// tag, else the account's lineActivity, else the activity of the account's
// cash-flow role (chart.ts). Because debits equal credits, the
// implied effects sum to the change in Cash, which is how the indirect
// method works. The direct effects are the cash lines, by the activity of
// the line they name. For each entry:
//
//   operating:            direct = implied exactly. Otherwise the indirect
//                         and direct methods would disagree.
//   investing, financing: direct lies between 0 and implied. The part of
//                         the implied effect not settled in cash is a
//                         noncash investing or financing activity (an
//                         asset bought with a note), disclosed, never a
//                         cash flow. Cash reported in an activity the
//                         entry's accounts do not support is rejected.
// ============================================================
import {
  account, activityOfRole, cashFlowLine, isAccountId, isCashFlowLineId,
  type AccountId, type Activity, type CashFlowLineId, type Side,
} from './chart';
import { isCents, MAX_LINE_CENTS, type Cents } from './money';

export interface JournalLine {
  account: AccountId;
  side: Side;
  /** Positive integer cents. */
  amount: Cents;
  /** Required on a Cash line, forbidden elsewhere. */
  cashFlow?: CashFlowLineId;
  /** The subledger record (asset, loan, prepayment, declaration) this line belongs to. */
  ref?: string;
  /** Phase 5E.2: the line's cash flow activity where it differs from its account's (allowed tags only, chart.ts). */
  activity?: Activity;
}

/** Why an entry exists. Only the engine writes `incomeTax` and `taxReclassification`. */
export type EntryPurpose = 'transaction' | 'dividendDeclaration' | 'incomeTax' | 'taxReclassification' | 'treasuryReissuance';

/** Who wrote it: a catalogue transaction, a raw journal entry, or the engine. */
export type EntryOrigin = 'transaction' | 'raw' | 'system';

export interface JournalEntry {
  id: string;
  /** The transaction that produced it; null for an engine (system) entry. */
  transactionId: string | null;
  memo: string;
  purpose: EntryPurpose;
  origin: EntryOrigin;
  lines: readonly JournalLine[];
}

export type IssueCode =
  | 'ENTRY_TOO_FEW_LINES'
  | 'UNKNOWN_ACCOUNT'
  | 'INVALID_SIDE'
  | 'INVALID_AMOUNT'
  | 'NONPOSITIVE_LINE'
  | 'AMOUNT_TOO_LARGE'
  | 'UNBALANCED_ENTRY'
  | 'CASH_LINE_UNCLASSIFIED'
  | 'UNKNOWN_CASH_FLOW_LINE'
  | 'NONCASH_LINE_CLASSIFIED'
  | 'SYSTEM_ACCOUNT'
  | 'RETAINED_EARNINGS_POSTING'
  | 'SYSTEM_PURPOSE'
  | 'OPERATING_CASH_MISCLASSIFIED'
  | 'CASH_ACTIVITY_MISCLASSIFIED'
  | 'REF_REQUIRED'
  | 'REF_NOT_ALLOWED'
  | 'RAW_ACCOUNT_NOT_ALLOWED'
  | 'CASH_FLOW_DIRECTION'
  | 'CASH_FLOW_COUNTERPART'
  | 'ACTIVITY_OVERRIDE_NOT_ALLOWED'
  | 'ACTIVITY_OVERRIDE_CONTEXT';

export interface Issue {
  code: string;
  message: string;
}

/** +amount for a debit, −amount for a credit. */
export function signedDebit(line: JournalLine): Cents {
  return line.side === 'debit' ? line.amount : -line.amount;
}

export type ActivityAmounts = Record<Activity, Cents>;

/** The activity a non-cash line's cash effect belongs to (null for a cash line). */
export function lineActivityOf(line: JournalLine): Activity | null {
  const def = account(line.account);
  if (def.cashFlowRole === 'cash') return null;
  return line.activity ?? def.lineActivity ?? activityOfRole(def.cashFlowRole);
}
const zeroActivities = (): ActivityAmounts => ({ operating: 0, investing: 0, financing: 0 });

/** Direct (cash lines) and implied (non-cash lines) cash effects of one entry, by activity. */
export function entryFlows(entry: JournalEntry): { direct: ActivityAmounts; implied: ActivityAmounts } {
  const direct = zeroActivities();
  const implied = zeroActivities();
  for (const line of entry.lines) {
    const def = account(line.account);
    if (def.cashFlowRole === 'cash') {
      if (line.cashFlow) direct[cashFlowLine(line.cashFlow).activity] += signedDebit(line);
    } else {
      const act = lineActivityOf(line);
      if (act) implied[act] -= signedDebit(line);
    }
  }
  return { direct, implied };
}

const between = (x: number, a: number, b: number) => x >= Math.min(a, b) && x <= Math.max(a, b);

/**
 * Structural validation, by the entry's own origin: 'system' only for
 * entries the engine writes (income tax), 'raw' for a raw journal entry.
 */
export function validateEntry(entry: JournalEntry): Issue[] {
  const origin = entry.origin;
  const issues: Issue[] = [];
  const where = `entry ${entry.id}`;
  if (!Array.isArray(entry.lines) || entry.lines.length < 2) {
    issues.push({ code: 'ENTRY_TOO_FEW_LINES', message: `${where}: a journal entry needs at least one debit and one credit line` });
    return issues;
  }
  if (origin !== 'system' && (entry.purpose === 'incomeTax' || entry.purpose === 'taxReclassification')) {
    issues.push({ code: 'SYSTEM_PURPOSE', message: `${where}: income tax is computed by the engine, not entered as a transaction` });
  }
  if (origin !== 'system' && origin !== 'transaction' && origin !== 'raw') {
    issues.push({ code: 'SYSTEM_PURPOSE', message: `${where}: unknown entry origin` });
    return issues;
  }
  if (origin === 'raw' && entry.purpose !== 'transaction') {
    issues.push({ code: 'SYSTEM_PURPOSE', message: `${where}: a raw journal entry cannot declare a dividend or record tax` });
  }

  let debits = 0;
  let credits = 0;
  let structurallySound = true;
  entry.lines.forEach((line, i) => {
    const at = `${where}, line ${i + 1}`;
    if (!isAccountId(line.account)) {
      issues.push({ code: 'UNKNOWN_ACCOUNT', message: `${at}: unknown account "${String(line.account)}"` });
      structurallySound = false;
      return;
    }
    if (line.side !== 'debit' && line.side !== 'credit') {
      issues.push({ code: 'INVALID_SIDE', message: `${at}: side must be "debit" or "credit"` });
      structurallySound = false;
      return;
    }
    if (!isCents(line.amount)) {
      issues.push({ code: 'INVALID_AMOUNT', message: `${at}: amount must be a whole number of cents` });
      structurallySound = false;
      return;
    }
    if (line.amount <= 0) {
      issues.push({ code: 'NONPOSITIVE_LINE', message: `${at}: a line amount must be positive; record a reduction on the opposite side` });
      structurallySound = false;
      return;
    }
    if (line.amount > MAX_LINE_CENTS) {
      issues.push({ code: 'AMOUNT_TOO_LARGE', message: `${at}: amount exceeds the largest supported line (${MAX_LINE_CENTS} cents)` });
      structurallySound = false;
      return;
    }
    const def = account(line.account);
    if (def.cashFlowRole === 'cash') {
      if (line.cashFlow === undefined) {
        issues.push({ code: 'CASH_LINE_UNCLASSIFIED', message: `${at}: a cash line must name its cash flow statement line` });
        structurallySound = false;
      } else if (!isCashFlowLineId(line.cashFlow)) {
        issues.push({ code: 'UNKNOWN_CASH_FLOW_LINE', message: `${at}: unknown cash flow line "${String(line.cashFlow)}"` });
        structurallySound = false;
      } else {
        const cf = cashFlowLine(line.cashFlow);
        if ((cf.direction === 'inflow') !== (line.side === 'debit')) {
          issues.push({ code: 'CASH_FLOW_DIRECTION', message: `${at}: "${cf.label}" is an ${cf.direction}, so it must ${cf.direction === 'inflow' ? 'debit' : 'credit'} Cash` });
        }
        if (!entry.lines.some((l) => (cf.counterparts as readonly string[]).includes(l.account))) {
          issues.push({ code: 'CASH_FLOW_COUNTERPART', message: `${at}: "${cf.label}" needs a line on ${cf.counterparts.map((c) => isAccountId(c) ? account(c).name : c).join(' or ')}` });
        }
      }
    } else if (line.cashFlow !== undefined) {
      issues.push({ code: 'NONCASH_LINE_CLASSIFIED', message: `${at}: only a cash line has a cash flow classification` });
    }
    if (def.subledger && origin !== 'system' && (typeof line.ref !== 'string' || line.ref === '')) {
      issues.push({ code: 'REF_REQUIRED', message: `${at}: a line on ${def.name} must name its ${def.subledger} record` });
    }
    if (!def.subledger && line.ref !== undefined) {
      issues.push({ code: 'REF_NOT_ALLOWED', message: `${at}: ${def.name} has no subledger, so the line cannot name a record` });
    }
    if (origin === 'raw' && !def.raw) {
      issues.push({ code: 'RAW_ACCOUNT_NOT_ALLOWED', message: `${at}: a raw journal entry cannot post to ${def.name}; use its transaction` });
    }
    if (line.activity !== undefined) {
      const allowed = origin !== 'raw' && def.cashFlowRole !== 'cash' && (def.activityOverrides ?? []).includes(line.activity);
      if (!allowed) {
        issues.push({ code: 'ACTIVITY_OVERRIDE_NOT_ALLOWED', message: `${at}: a line on ${def.name} cannot be classified as ${String(line.activity)}${origin === 'raw' ? ' in a manual entry' : ''}` });
      } else if ((def.id === 'accumulatedDepreciation' || def.id === 'accumulatedImpairment') && !(line.side === 'debit'
        && entry.lines.some((l) => l.account === 'propertyPlantEquipment' && l.side === 'credit' && l.ref === line.ref))) {
        // 5E.3: the same rule for accumulated impairment, which a disposal removes with the asset.
        issues.push({ code: 'ACTIVITY_OVERRIDE_CONTEXT', message: `${at}: ${def.name.toLowerCase()} is investing only when it is removed together with the cost of the same asset (a disposal)` });
      }
    }
    if (def.systemOnly && origin !== 'system') {
      issues.push({ code: 'SYSTEM_ACCOUNT', message: `${at}: ${def.name} is computed by the engine and cannot be posted directly` });
    }
    // Phase 5E.2: one further debit is allowed, and only in a reissue of treasury shares below cost that also credits
    // treasury stock (ASC 505-30-30-10: the shortfall beyond earlier reissuance gains goes to retained earnings).
    const treasuryCharge = entry.purpose === 'treasuryReissuance' && origin === 'transaction' && line.side === 'debit'
      && entry.lines.some((l) => l.account === 'treasuryStock' && l.side === 'credit');
    if (def.id === 'retainedEarnings' && origin !== 'system' && !(entry.purpose === 'dividendDeclaration' && line.side === 'debit') && !treasuryCharge) {
      issues.push({ code: 'RETAINED_EARNINGS_POSTING', message: `${at}: retained earnings changes only through net income, declared dividends and treasury shares reissued below cost` });
    }
    if (line.side === 'debit') debits += line.amount; else credits += line.amount;
  });

  if (!structurallySound) return issues;
  if (debits !== credits) {
    issues.push({ code: 'UNBALANCED_ENTRY', message: `${where}: debits ${debits} ≠ credits ${credits} (cents)` });
    return issues;
  }

  const { direct, implied } = entryFlows(entry);
  if (direct.operating !== implied.operating) {
    issues.push({
      code: 'OPERATING_CASH_MISCLASSIFIED',
      message: `${where}: operating cash ${direct.operating} does not match the operating accounts' implied ${implied.operating} (cents); the indirect and direct methods would disagree`,
    });
  }
  for (const act of ['investing', 'financing'] as const) {
    if (!between(direct[act], 0, implied[act])) {
      issues.push({
        code: 'CASH_ACTIVITY_MISCLASSIFIED',
        message: `${where}: ${act} cash ${direct[act]} is not supported by the entry's ${act} accounts (implied ${implied[act]} cents)`,
      });
    }
  }
  return issues;
}
