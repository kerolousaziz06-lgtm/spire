// ============================================================
// storage.ts -- where the Accounting Lab keeps its work, and how stored
// work from earlier versions is read (Phase 5E.2, decision D12; schema 3
// in Phase 5E.3 by the same rules).
//
// Rules (ACCOUNTING_LAB_PERIODS_SPEC §8, as amended in Phase 5E.2):
//
//   - The global SCHEMA_VERSION in persist.ts is never bumped for the Lab:
//     that would discard every module's data.
//   - Each Lab schema is written under its own keys: schema 3 (Phase
//     5E.3) under `…lab.v3` and `…scenarios.v3`. The schema 1 and 2 keys
//     are never written by this version, so an older deployment opened
//     later can neither read nor overwrite schema 3 work, and the earlier
//     data stays where it was.
//   - The schema 1 and 2 readers are permanent: a payload is revived by
//     the whitelist of the schema it was written with and passed through
//     the named migrations (migrateV1toV2, migrateV2toV3), pure functions.
//     The first time earlier data is read, its raw text is copied once to
//     a backup key, which is never overwritten. The newest stored schema
//     wins: schema 2 data is read only when there is no schema 3 data, and
//     schema 1 only when there is neither.
//   - Nothing is ever replaced silently. Stored schema 3 data that cannot
//     be read is copied to a quarantine key before anything else is
//     written; if that copy fails, saving is paused (the Lab still works on
//     screen) so the stored data cannot be overwritten.
//   - Every write is a single setItem. A failed write (storage full,
//     private mode) leaves the previous stored value as it was and is
//     reported, never thrown.
//
// Pure apart from the KeyValueStore passed in, so it is tested with an
// in-memory store, including failing writes.
// ============================================================
import {
  LAB_SCHEMA_VERSION, migrateToCurrent, reviveLabDocument, reviveScenarios,
  type LabDocument, type LabScenario,
} from './document';

/** The part of the Web Storage API the Lab uses. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const LAB_STORAGE_KEYS = {
  /** Schema 3 (this version). 5E.3: was 'spire:accounting.lab.v2' / 'spire:accounting.scenarios.v2'. */
  document: 'spire:accounting.lab.v3',
  scenarios: 'spire:accounting.scenarios.v3',
  /** Schema 2 (Phase 5E.2): read, never written. */
  v2Document: 'spire:accounting.lab.v2',
  v2Scenarios: 'spire:accounting.scenarios.v2',
  /** Schema 1 (Phases 5C–5E.1): read, never written. */
  v1Document: 'spire:accounting.lab',
  v1Scenarios: 'spire:accounting.scenarios',
  /** One-time copies of the raw schema 1 and schema 2 text, made when each is first migrated. */
  v1DocumentBackup: 'spire:accounting.lab.v1-backup',
  v1ScenariosBackup: 'spire:accounting.scenarios.v1-backup',
  v2DocumentBackup: 'spire:accounting.lab.v2-backup',
  v2ScenariosBackup: 'spire:accounting.scenarios.v2-backup',
  /** Stored schema 3 data that could not be read, kept before anything is written over it. 5E.3: was '….v2-unreadable'. */
  unreadableDocument: 'spire:accounting.lab.v3-unreadable',
  unreadableScenarios: 'spire:accounting.scenarios.v3-unreadable',
} as const;

/** Where the loaded document came from. 5E.3: 'v3' was 'v2' (the current schema, read directly). */
export type LoadSource = 'new' | 'v3' | 'migrated' | 'unreadable';

export interface LoadedDocument {
  doc: LabDocument;
  source: LoadSource;
  /** False when stored data could not be read and could not be set aside: saving would overwrite it. */
  canSave: boolean;
  notices: string[];
}

export interface LoadedScenarios {
  scenarios: LabScenario[];
  dropped: number;
  source: LoadSource;
  canSave: boolean;
  notices: string[];
}

export type SaveResult = { ok: true } | { ok: false; reason: 'paused' | 'write-failed'; message: string };

interface Envelope { labSchema: number; data: unknown }

function read(store: KeyValueStore | null, key: string): string | null {
  if (!store) return null;
  try { return store.getItem(key); } catch { return null; }
}

function write(store: KeyValueStore | null, key: string, value: string): boolean {
  if (!store) return false;
  try { store.setItem(key, value); return true; } catch { return false; }
}

function parse(text: string): unknown {
  try { return JSON.parse(text); } catch { return undefined; }
}

/** The schema 1 envelope persist.ts wrote: { version: 1, data }. */
function v1Data(text: string): unknown {
  const p = parse(text) as { version?: unknown; data?: unknown } | undefined;
  return p && typeof p === 'object' && p.version === 1 ? p.data : undefined;
}

/** The Lab envelope { labSchema, data } of one schema (2 or the current one). */
function labData(text: string, schema: number): unknown {
  const p = parse(text) as Partial<Envelope> | undefined;
  return p && typeof p === 'object' && p.labSchema === schema ? p.data : undefined;
}

/** Copies `text` to an empty `key`; true if the copy is there now. A different value already there is never replaced. */
function keepCopy(store: KeyValueStore | null, key: string, text: string): boolean {
  const existing = read(store, key);
  if (existing === text) return true;
  if (existing !== null) return false;
  return write(store, key, text);
}

const EARLIER_UNREADABLE = 'Your saved Accounting Lab work from an earlier version could not be restored (it was incomplete or changed), so the Lab starts from the simple company. The original is still kept in this browser.';

/**
 * The working document: schema 3 if stored; otherwise schema 2, migrated;
 * otherwise schema 1, migrated; otherwise `fallback`. Never throws and never
 * writes over unread data.
 */
export function loadLabDocument(store: KeyValueStore | null, fallback: LabDocument): LoadedDocument {
  const k = LAB_STORAGE_KEYS;
  const current = read(store, k.document);
  if (current !== null) {
    const doc = reviveLabDocument(labData(current, LAB_SCHEMA_VERSION));
    if (doc) return { doc, source: 'v3', canSave: true, notices: [] };
    const kept = keepCopy(store, k.unreadableDocument, current);
    return {
      doc: fallback, source: 'unreadable', canSave: kept,
      notices: [kept
        ? 'Your saved Accounting Lab work could not be read, so the Lab starts from the simple company. The stored copy has been set aside, not deleted.'
        : 'Your saved Accounting Lab work could not be read, and it could not be set aside (storage is full, or an earlier unreadable copy is already kept). Saving is paused so it is not overwritten; your work on screen is not being saved. Clearing all data in Settings removes the stored copies.'],
    };
  }
  // Schema 2 (Phase 5E.2), then schema 1: the newest stored one is migrated. Neither key is ever written here.
  const v2 = read(store, k.v2Document);
  const v1 = v2 === null ? read(store, k.v1Document) : null;
  if (v2 === null && v1 === null) return { doc: fallback, source: 'new', canSave: true, notices: [] };
  const from = v2 !== null ? 2 : 1;
  const text = (v2 ?? v1) as string;
  keepCopy(store, from === 2 ? k.v2DocumentBackup : k.v1DocumentBackup, text);
  const old = reviveLabDocument(from === 2 ? labData(text, 2) : v1Data(text), from);
  if (!old) return { doc: fallback, source: 'unreadable', canSave: true, notices: [EARLIER_UNREADABLE] };
  const doc = migrateToCurrent(old, from);
  // Written once now, so the next load reads schema 3; if this fails the earlier data is still there to migrate again.
  write(store, k.document, JSON.stringify({ labSchema: LAB_SCHEMA_VERSION, data: doc }));
  return { doc, source: 'migrated', canSave: true, notices: [] };
}

export function loadLabScenarios(store: KeyValueStore | null): LoadedScenarios {
  const k = LAB_STORAGE_KEYS;
  const current = read(store, k.scenarios);
  if (current !== null) {
    const data = labData(current, LAB_SCHEMA_VERSION);
    if (Array.isArray(data)) {
      const r = reviveScenarios(data);
      return { ...r, source: 'v3', canSave: true, notices: [] };
    }
    const kept = keepCopy(store, k.unreadableScenarios, current);
    return {
      scenarios: [], dropped: 0, source: 'unreadable', canSave: kept,
      notices: [kept
        ? 'Your saved scenarios could not be read. The stored copy has been set aside, not deleted.'
        : 'Your saved scenarios could not be read, and they could not be set aside (storage is full, or an earlier unreadable copy is already kept). Saving scenarios is paused so they are not overwritten.'],
    };
  }
  const v2 = read(store, k.v2Scenarios);
  const v1 = v2 === null ? read(store, k.v1Scenarios) : null;
  if (v2 === null && v1 === null) return { scenarios: [], dropped: 0, source: 'new', canSave: true, notices: [] };
  const from = v2 !== null ? 2 : 1;
  const text = (v2 ?? v1) as string;
  keepCopy(store, from === 2 ? k.v2ScenariosBackup : k.v1ScenariosBackup, text);
  const r = reviveScenarios(from === 2 ? labData(text, 2) : v1Data(text), from);
  write(store, k.scenarios, JSON.stringify({ labSchema: LAB_SCHEMA_VERSION, data: r.scenarios }));
  // Scenarios that could not be revived are counted in `dropped` (the scenario panel says so); the originals stay in the backup.
  return { ...r, source: 'migrated', canSave: true, notices: [] };
}

const SAVE_FAILED = 'Your latest change could not be saved in this browser (storage may be full). It is still on screen, and what was saved before is unchanged.';
const SAVE_PAUSED = 'Saving is paused so unreadable stored work is not overwritten.';

export function saveLabDocument(store: KeyValueStore | null, doc: LabDocument, canSave = true): SaveResult {
  if (!canSave) return { ok: false, reason: 'paused', message: SAVE_PAUSED };
  return write(store, LAB_STORAGE_KEYS.document, JSON.stringify({ labSchema: LAB_SCHEMA_VERSION, data: doc }))
    ? { ok: true } : { ok: false, reason: 'write-failed', message: SAVE_FAILED };
}

export function saveLabScenarios(store: KeyValueStore | null, scenarios: LabScenario[], canSave = true): SaveResult {
  if (!canSave) return { ok: false, reason: 'paused', message: SAVE_PAUSED };
  return write(store, LAB_STORAGE_KEYS.scenarios, JSON.stringify({ labSchema: LAB_SCHEMA_VERSION, data: scenarios }))
    ? { ok: true } : { ok: false, reason: 'write-failed', message: SAVE_FAILED };
}
