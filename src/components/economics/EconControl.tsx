// ============================================================
// EconControl.tsx — one adjustable assumption: a labelled slider and a
// typed number field for the same value. The slider is keyboard operable
// (arrows, Page Up/Down, Home, End) and announces its value in words; the
// number field accepts exact values the slider steps cannot reach and
// refuses anything outside the bounds, naming them.
// ============================================================
import { NumericInput } from '../NumericInput';
import { fmtVariableValue, trimNumber, unitLabel, validate, type EconVariable } from '../../lib/economics';

type Props = { v: EconVariable; value: number; onChange: (x: number) => void; idPrefix: string };

export function EconControl({ v, value, onChange, idPrefix }: Props) {
  const id = `${idPrefix}-${v.key}`;
  const percent = v.unit === 'percent';
  return (
    <div className="ec-control" data-variable={v.key}>
      <div className="ec-control-head">
        <label className="ec-control-label" htmlFor={id}>{v.label}</label>
        <span className="ec-control-value tabular" aria-hidden="true">{fmtVariableValue(v, value)}</span>
      </div>
      <div className="ec-control-row">
        <input id={id} type="range" min={v.min} max={v.max} step={v.step} value={value}
          aria-valuetext={fmtVariableValue(v, value)} aria-describedby={`${id}-help`}
          onChange={(e) => onChange(Number(e.target.value))} />
        <span className="ec-control-num">
          <NumericInput className="ec-num" value={value} onCommit={(x) => { if (x !== null) onChange(x); }} percent={percent} ariaLabel={`${v.label}, exact value`}
            format={(x) => trimNumber(percent ? x * 100 : x)}
            validate={(x) => validate([v], { [v.key]: x })[v.key] ?? null} />
          <span className="ec-unit" aria-hidden="true">{unitLabel(v)}</span>
        </span>
      </div>
      <p className="ec-help" id={`${id}-help`}>{v.help}</p>
    </div>
  );
}
