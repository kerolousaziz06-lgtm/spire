// ============================================================
// storage.ts -- where the Accounting Lab keeps its work, and how stored
// work from earlier versions is read (Phase 5E.2, decision D12).
//
// Rules (ACCOUNTING_LAB_PERIODS_SPEC §8, as amended in Phase 5E.2):
//
//   - The global SCHEMA_VERSION in persist.ts is never bumped for the Lab:
//     that would discard every module's data.
//   - Lab schema 2 is written under its own keys (`…lab.v2`,
//     `…scenarios.v2`). The schema 1 keys are never written by this
//     version, so an older deployment opened later can neither read nor
//     overwrite schema 2 work, and the original schema 1 data stays where
//     it was.
//   - The schema 1 reader is permanent: a schema 1 payload is revived by
//     the same whitelist as before and passed through migrateV1toV2, a
//     pure function. The first time schema 1 data is read, its raw text is
//     copied once to a backup key, which is never overwritten.
//   - Nothing is ever replaced silently. Stored schema 2 data that cannot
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
  LAB_SCHEMA_VERSION, migrateV1toV2, reviveLabDocument, reviveScenarios,
  type LabDocument, type LabScenario,
} from './document';

/** The part of the Web Storage API the Lab uses. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const LAB_STORAGE_KEYS = {
  /** Schema 2 (this version). */
  document: 'spire:accounting.lab.v2',
  scenarios: 'spire:accounting.scenarios.v2',
  /** Schema 1 (Phases 5C–5E.1): read, never written. */
  v1Document: 'spire:accounting.lab',
  v1Scenarios: 'spire:accounting.scenarios',
  /** One-time copies of the raw schema 1 text, made when it is first migrated. */
  v1DocumentBackup: 'spire:accounting.lab.v1-backup',
  v1ScenariosBackup: 'spire:accounting.scenarios.v1-backup',
  /** Stored schema 2 data that could not be read, kept before anything is written over it. */
  unreadableDocument: 'spire:accounting.lab.v2-unreadable',
  unreadableScenarios: 'spire:accounting.scenarios.v2-unreadable',
} as const;

/** Where the loaded document came from. */
export type LoadSource = 'new' | 'v2' | 'migrated' | 'unreadable';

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

function v2Data(text: string): unknown {
  const p = parse(text) as Partial<Envelope> | undefined;
  return p && typeof p === 'object' && p.labSchema === LAB_SCHEMA_VERSION ? p.data : undefined;
}

/** Copies `text` to an empty `key`; true if the copy is there now. A different value already there is never replaced. */
function keepCopy(store: KeyValueStore | null, key: string, text: string): boolean {
  const existing = read(store, key);
  if (existing === text) return true;
  if (existing !== null) return false;
  return write(store, key, text);
}

/**
 * The working document: schema 2 if stored; otherwise schema 1, migrated;
 * otherwise `fallback`. Never throws and never writes over unread data.
 */
export function loadLabDocument(store: KeyValueStore | null, fallback: LabDocument): LoadedDocument {
  const k = LAB_STORAGE_KEYS;
  const v2 = read(store, k.document);
  if (v2 !== null) {
    const doc = reviveLabDocument(v2Data(v2));
    if (doc) return { doc, source: 'v2', canSave: true, notices: [] };
    const kept = keepCopy(store, k.unreadableDocument, v2);
    return {
      doc: fallback, source: 'unreadable', canSave: kept,
      notices: [kept
        ? 'Your saved Accounting Lab work could not be read, so the Lab starts from the simple company. The stored copy has been set aside, not deleted.'
        : 'Your saved Accounting Lab work could not be read, and it could not be set aside (storage is full, or an earlier unreadable copy is already kept). Saving is paused so it is not overwritten; your work on screen is not being saved. Clearing all data in Settings removes the stored copies.'],
    };
  }
  const v1 = read(store, k.v1Document);
  if (v1 === null) return { doc: fallback, source: 'new', canSave: true, notices: [] };
  keepCopy(store, k.v1DocumentBackup, v1);
  const old = reviveLabDocument(v1Data(v1), 1);
  if (!old) {
    return {
      doc: fallback, source: 'unreadable', canSave: true,
      notices: ['Your saved Accounting Lab work from an earlier version could not be restored (it was incomplete or changed), so the Lab starts from the simple company. The original is still kept in this browser.'],
    };
  }
  const doc = migrateV1toV2(old);
  // Written once now, so the next load reads schema 2; if this fails the schema 1 data is still there to migrate again.
  write(store, k.document, JSON.stringify({ labSchema: LAB_SCHEMA_VERSION, data: doc }));
  return { doc, source: 'migrated', canSave: true, notices: [] };
}

export function loadLabScenarios(store: KeyValueStore | null): LoadedScenarios {
  const k = LAB_STORAGE_KEYS;
  const v2 = read(store, k.scenarios);
  if (v2 !== null) {
    const data = v2Data(v2);
    if (Array.isArray(data)) {
      const r = reviveScenarios(data);
      return { ...r, source: 'v2', canSave: true, notices: [] };
    }
    const kept = keepCopy(store, k.unreadableScenarios, v2);
    return {
      scenarios: [], dropped: 0, source: 'unreadable', canSave: kept,
      notices: [kept
        ? 'Your saved scenarios could not be read. The stored copy has been set aside, not deleted.'
        : 'Your saved scenarios could not be read, and they could not be set aside (storage is full, or an earlier unreadable copy is already kept). Saving scenarios is paused so they are not overwritten.'],
    };
  }
  const v1 = read(store, k.v1Scenarios);
  if (v1 === null) return { scenarios: [], dropped: 0, source: 'new', canSave: true, notices: [] };
  keepCopy(store, k.v1ScenariosBackup, v1);
  const r = reviveScenarios(v1Data(v1), 1);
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
