// ============================================================
// ReplaceConfirm.tsx -- the one confirmation used wherever a choice would
// replace the student's business: an experiment, a sample, a template or a
// saved scenario (decision D15, Phase 5E.2). Asked only when there is work
// to lose (replacesBusiness); undo still brings the business back.
// ============================================================
import type { LabDocument } from '../../lib/accountingLab';

type Props = {
  doc: LabDocument;
  /** What would replace it, as the student sees it. */
  what: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
};

export function ReplaceConfirm({ doc, what, confirmLabel, onConfirm, onCancel }: Props) {
  const n = doc.transactions.length;
  return (
    <div className="al-exp-confirm" role="alertdialog" aria-label={`Replace your business with ${what}?`}>
      <p>This replaces “{doc.name}” and its {n} transaction{n === 1 ? '' : 's'}. Undo brings it back, but not after a reload, so save a scenario first if you want to keep it.</p>
      <button type="button" className="al-btn al-btn--small al-btn--primary" onClick={onConfirm}>{confirmLabel}</button>
      <button type="button" className="al-btn al-btn--small" onClick={onCancel}>Keep my business</button>
    </div>
  );
}
