// ============================================================
// EconChart.tsx — one small SVG line chart for the Economics Playground.
// Fixed viewBox and aspect ratio, so moving a slider redraws the lines but
// never resizes the chart or anything around it. Lines are drawn inside a
// clip so a curve that leaves the axes is cut at the edge, not stretched.
// The chart is labelled for screen readers; the numbers it shows are also
// in the figures beside it.
// ============================================================
import { useId } from 'react';

export type Tone = 'accent' | 'muted' | 'warn' | 'gain' | 'loss' | 'text';

export type Series = {
  id: string;
  label: string;
  points: [number, number][];
  tone: Tone;
  dash?: 'dashed' | 'dotted';
};
export type Marker = { x: number; y: number; label?: string; tone: Tone; hollow?: boolean; id?: string; labelSide?: 'right' | 'left' };
/** An arrow between two points (a curve's shift), with an optional label at its end. */
export type Arrow = { x0: number; y0: number; x1: number; y1: number; tone: Tone; label?: string; id?: string };
export type Guide = { axis: 'x' | 'y'; at: number; label?: string; tone: Tone; id?: string; labelSide?: 'right' | 'left' };
export type Span = { y: number; x0: number; x1: number; tone: Tone; label?: string; id?: string };

type Props = {
  ariaLabel: string;
  x: { min: number; max: number; ticks: number[]; label: string; fmt: (v: number) => string };
  y: { min: number; max: number; ticks: number[]; label: string; fmt: (v: number) => string };
  series: Series[];
  markers?: Marker[];
  guides?: Guide[];
  spans?: Span[];
  arrows?: Arrow[];
  id?: string;
};

const W = 640, H = 330;
const PAD = { left: 76, right: 20, top: 16, bottom: 52 };

export function EconChart({ ariaLabel, x, y, series, markers = [], guides = [], spans = [], arrows = [], id }: Props) {
  const clip = useId().replace(/:/g, '');
  const sx = (v: number) => PAD.left + ((v - x.min) / (x.max - x.min || 1)) * (W - PAD.left - PAD.right);
  const sy = (v: number) => H - PAD.bottom - ((v - y.min) / (y.max - y.min || 1)) * (H - PAD.top - PAD.bottom);
  const inside = (px: number, py: number) => px >= x.min && px <= x.max && py >= y.min && py <= y.max;
  return (
    <figure className="ec-chart" id={id}>
      <ul className="ec-legend" aria-hidden="true">
        {series.map((s) => (
          <li key={s.id} className={`ec-legend-item is-${s.tone}${s.dash ? ` is-${s.dash}` : ''}`}><span className="ec-swatch" />{s.label}</li>
        ))}
      </ul>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel} preserveAspectRatio="xMidYMid meet">
        <defs><marker id={`${clip}-head`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" className="ec-arrowhead" /></marker><clipPath id={clip}><rect x={PAD.left} y={PAD.top} width={W - PAD.left - PAD.right} height={H - PAD.top - PAD.bottom} /></clipPath></defs>
        {y.ticks.map((t) => (
          <g key={`y${t}`} className="ec-tick">
            <line x1={PAD.left} x2={W - PAD.right} y1={sy(t)} y2={sy(t)} className="ec-grid" />
            <text x={PAD.left - 8} y={sy(t)} textAnchor="end" dominantBaseline="middle">{y.fmt(t)}</text>
          </g>
        ))}
        {x.ticks.map((t) => (
          <g key={`x${t}`} className="ec-tick">
            <line x1={sx(t)} x2={sx(t)} y1={H - PAD.bottom} y2={H - PAD.bottom + 5} className="ec-axisline" />
            <text x={sx(t)} y={H - PAD.bottom + 18} textAnchor="middle">{x.fmt(t)}</text>
          </g>
        ))}
        <line x1={PAD.left} x2={W - PAD.right} y1={H - PAD.bottom} y2={H - PAD.bottom} className="ec-axisline" />
        <line x1={PAD.left} x2={PAD.left} y1={PAD.top} y2={H - PAD.bottom} className="ec-axisline" />
        <text className="ec-axislabel" x={(PAD.left + W - PAD.right) / 2} y={H - 8} textAnchor="middle">{x.label}</text>
        <text className="ec-axislabel" transform={`translate(14 ${(PAD.top + H - PAD.bottom) / 2}) rotate(-90)`} textAnchor="middle">{y.label}</text>
        <g clipPath={`url(#${clip})`}>
          {guides.map((g, i) => (g.axis === 'x'
            ? <line key={`g${i}`} data-guide={g.id} className={`ec-guide is-${g.tone}`} x1={sx(g.at)} x2={sx(g.at)} y1={PAD.top} y2={H - PAD.bottom} />
            : <line key={`g${i}`} data-guide={g.id} className={`ec-guide is-${g.tone}`} x1={PAD.left} x2={W - PAD.right} y1={sy(g.at)} y2={sy(g.at)} />))}
          {spans.map((s, i) => <line key={`s${i}`} data-span={s.id} className={`ec-span is-${s.tone}`} x1={sx(s.x0)} x2={sx(s.x1)} y1={sy(s.y)} y2={sy(s.y)} />)}
          {series.map((s) => (
            <polyline key={s.id} data-series={s.id} className={`ec-line is-${s.tone}${s.dash ? ` is-${s.dash}` : ''}`} fill="none"
              points={s.points.map(([px, py]) => `${sx(px).toFixed(2)},${sy(py).toFixed(2)}`).join(' ')} />
          ))}
        </g>
        {guides.filter((g) => g.label).map((g, i) => (g.axis === 'x'
          ? <text key={`gl${i}`} className={`ec-guidelabel is-${g.tone}`} x={sx(g.at) + (g.labelSide === 'left' ? -5 : 5)} y={PAD.top + 12} textAnchor={g.labelSide === 'left' ? 'end' : 'start'}>{g.label}</text>
          : <text key={`gl${i}`} className={`ec-guidelabel is-${g.tone}`} x={W - PAD.right - 4} y={sy(g.at) - 6} textAnchor="end">{g.label}</text>))}
        {arrows.map((a, i) => (
          <g key={`a${i}`} data-arrow={a.id}>
            <line className={`ec-arrow is-${a.tone}`} x1={sx(a.x0)} y1={sy(a.y0)} x2={sx(a.x1)} y2={sy(a.y1)} markerEnd={`url(#${clip}-head)`} />
            {a.label && <text className="ec-markerlabel" x={(sx(a.x0) + sx(a.x1)) / 2} y={(sy(a.y0) + sy(a.y1)) / 2 - 8} textAnchor="middle">{a.label}</text>}
          </g>
        ))}
        {markers.filter((m) => inside(m.x, m.y)).map((m, i) => (
          <g key={`m${i}`} data-marker={m.id}>
            <circle cx={sx(m.x)} cy={sy(m.y)} r={5.5} className={`ec-marker is-${m.tone}${m.hollow ? ' is-hollow' : ''}`} />
            {m.label && (m.labelSide === 'left'
              ? <text className="ec-markerlabel" x={sx(m.x) - 9} y={sy(m.y) + 18} textAnchor="end">{m.label}</text>
              : <text className="ec-markerlabel" x={sx(m.x) + 9} y={sy(m.y) - 9}>{m.label}</text>)}
          </g>
        ))}
      </svg>
    </figure>
  );
}

/** Round axis bounds and 4–6 ticks covering [lo, hi]. */
export function niceAxis(lo: number, hi: number, count = 5): { min: number; max: number; ticks: number[] } {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { min: 0, max: 1, ticks: [0, 1] };
  if (lo === hi) { const d = Math.abs(lo) || 1; lo -= d * 0.1; hi += d * 0.1; }
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const min = Math.floor(lo / step) * step, max = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let t = min; t <= max + step / 2; t += step) ticks.push(Number(t.toPrecision(12)));
  return { min, max, ticks };
}
