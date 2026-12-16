// ============================================================
// ScenarioPanel.tsx -- save, load, rename and delete named Lab scenarios.
//
// A saved scenario is validated again (document.ts loadScenario) before
// it is loaded, so one changed or corrupted in storage is refused with a
// message instead of being reconstructed.
// ============================================================
import { useState } from 'react';
import { savedAgo } from '../../lib/presets';
import { LAB_NAME_MAX, replacesBusiness, type LabDocument, type LabScenario } from '../../lib/accountingLab';
import { ReplaceConfirm } from './ReplaceConfirm';

type Props = {
  scenarios: LabScenario[];
  currentName: string;
  /** The business now, so loading over work asks first (D15, Phase 5E.2). */
  doc: LabDocument;
  onSave: (name: string) => void;
  /** Returns null when loaded, or why it could not be. */
  onLoad: (s: LabScenario) => string | null;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  dropped: number;
};

export function ScenarioPanel({ scenarios, currentName, doc, onSave, onLoad, onRename, onDelete, dropped }: Props) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const [name, setName] = useState(currentName);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameTo, setRenameTo] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const exists = scenarios.some((s) => s.name.trim().toLowerCase() === name.trim().toLowerCase());
  const load = (s: LabScenario) => { setConfirming(null); setMessage(onLoad(s) ?? `Loaded “${s.name}”. Undo returns to what you had.`); };

  return (
    <div className="al-scenarios">
      <form className="al-scenario-save" onSubmit={(e) => { e.preventDefault(); if (!name.trim()) return; onSave(name); setMessage(`Saved “${name.trim()}”.`); }}>
        <label className="al-field">
          <span className="al-label">Save the current business and transactions as</span>
          <input className="al-input" type="text" maxLength={LAB_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <button type="submit" className="al-btn al-btn--small" disabled={!name.trim()}>{exists ? 'Update saved scenario' : 'Save scenario'}</button>
      </form>
      {message && <p className="al-ok" role="status">{message}</p>}
      {dropped > 0 && <p className="al-note al-note--warn">{dropped} saved scenario{dropped === 1 ? '' : 's'} could not be read and {dropped === 1 ? 'was' : 'were'} left out.</p>}
      {scenarios.length === 0 ? <p className="al-empty">No saved scenarios yet.</p> : (
        <ul className="al-scenario-list">
          {scenarios.map((s) => (
            <li key={s.id}>
              {renaming === s.id ? (
                <form onSubmit={(e) => { e.preventDefault(); onRename(s.id, renameTo); setRenaming(null); }} className="al-scenario-rename">
                  <input className="al-input" type="text" maxLength={LAB_NAME_MAX} value={renameTo} onChange={(e) => setRenameTo(e.target.value)} aria-label={`New name for ${s.name}`} autoFocus />
                  <button type="submit" className="al-btn al-btn--small">Rename</button>
                  <button type="button" className="al-btn al-btn--small" onClick={() => setRenaming(null)}>Cancel</button>
                </form>
              ) : confirming === s.id ? (
                <ReplaceConfirm doc={doc} what={s.name} confirmLabel={`Load “${s.name}”`} onConfirm={() => load(s)} onCancel={() => setConfirming(null)} />
              ) : (
                <>
                  <span className="al-scenario-name">{s.name}</span>
                  <span className="al-scenario-meta">{s.state.transactions.length} transactions · saved {savedAgo(s.savedAt)}</span>
                  <span className="al-scenario-actions">
                    <button type="button" className="al-btn al-btn--small" onClick={() => (replacesBusiness(doc) ? setConfirming(s.id) : load(s))}>Load</button>
                    <button type="button" className="al-btn al-btn--small" onClick={() => { setRenaming(s.id); setRenameTo(s.name); }}>Rename</button>
                    <button type="button" className="al-btn al-btn--small" onClick={() => { onDelete(s.id); setMessage(`Deleted “${s.name}”.`); }} aria-label={`Delete ${s.name}`}>Delete</button>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
