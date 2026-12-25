// ============================================================
// ReconNotice.tsx — "these figures do not fit together".
//
// Errors are failed arithmetic checks on the figures given (gross profit
// above revenue; assets, liabilities and equity that do not reconcile):
// ratings that use them are withheld. They are not findings about a
// filing. Cautions are unusual but possible and never suppress anything.
// Information is a real condition worth knowing, such as negative equity,
// and is not a fault. Each names its fields, so the user can check them.
// ============================================================
import { FIELD_LABELS, type ReconIssue } from '../lib/analysis';
import './ReconNotice.css';

export function ReconNotice({ issues }: { issues: ReconIssue[] }) {
  if (issues.length === 0) return null;
  const errors = issues.filter((i) => i.severity === 'error');
  const cautions = issues.filter((i) => i.severity === 'caution');
  const infos = issues.filter((i) => i.severity === 'info');
  const kind = errors.length ? 'error' : cautions.length ? 'caution' : 'info';

  return (
    <div className={`recon recon--${kind}`} role={kind === 'info' ? 'note' : 'alert'}>
      <div className="recon-title">
        {errors.length > 0
          ? `${errors.length === 1 ? 'A check on these figures does' : `${errors.length} checks on these figures do`} not reconcile`
          : cautions.length > 0
            ? `${cautions.length === 1 ? 'One relationship' : `${cautions.length} relationships`} worth checking`
            : `${infos.length === 1 ? 'A note' : `${infos.length} notes`} on these figures`}
      </div>
      <ul className="recon-list">
        {[...errors, ...cautions, ...infos].map((i) => (
          <li key={i.id} className={`recon-item recon-item--${i.severity}`}>
            <span className="recon-fields">
              {i.fields.map((f) => FIELD_LABELS[f]).join(' · ')}
            </span>
            <span className="recon-message">{i.message}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
