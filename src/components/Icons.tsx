// ============================================================
// Icons.tsx — small, consistent SVG icons (stroke width 1.75).
// The design skill requires vector icons, never emoji, and one
// consistent stroke width across the set. Each icon is a tiny
// React component that takes a size and inherits text color.
// ============================================================
import type { CSSProperties } from 'react';

type IconProps = { size?: number; style?: CSSProperties };

// A shared wrapper so every icon has identical stroke settings.
function Svg({ size = 20, style, children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={style}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

// The MonteVue brand mark: a prism splitting one line into a fan.
// (Name + logo + core feature all reinforce each other.)
export function LogoMark({ size = 28, style }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" style={style} aria-hidden="true">
      {/* incoming single beam */}
      <path d="M3 16 H12" stroke="var(--text-secondary)" strokeWidth="1.75" strokeLinecap="round" />
      {/* the prism triangle */}
      <path d="M12 8 L20 16 L12 24 Z" stroke="var(--accent-bright)" strokeWidth="1.75" strokeLinejoin="round" fill="var(--accent-dim)" />
      {/* the fan of outgoing futures */}
      <path d="M20 16 L29 9"  stroke="var(--accent)" strokeWidth="1.75" strokeLinecap="round" opacity="0.85" />
      <path d="M20 16 L29 16" stroke="var(--accent)" strokeWidth="1.75" strokeLinecap="round" opacity="0.55" />
      <path d="M20 16 L29 23" stroke="var(--accent)" strokeWidth="1.75" strokeLinecap="round" opacity="0.30" />
    </svg>
  );
}

export const IconDashboard = (p: IconProps) => (
  <Svg {...p}><rect x="3" y="3" width="7" height="9" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" /><rect x="14" y="12" width="7" height="9" rx="1.5" /><rect x="3" y="16" width="7" height="5" rx="1.5" /></Svg>
);
export const IconStress = (p: IconProps) => (
  <Svg {...p}><path d="M3 12h3l3 7 4-14 3 7h5" /></Svg>
);
export const IconScreener = (p: IconProps) => (
  <Svg {...p}><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></Svg>
);
export const IconValuation = (p: IconProps) => (
  <Svg {...p}><path d="M12 2v20" /><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" /></Svg>
);
// Two entities combining — the shape of the question M&A asks.
export const IconMerge = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="4.5" /><circle cx="16" cy="8" r="4.5" />
    <path d="M12 12.5 V17" /><path d="M8.5 17 H15.5" /><path d="M12 17 v3.5" />
  </Svg>
);

// One trunk splitting into branches: the Sankey, reduced to a glyph.
export const IconFlow = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 12 H8" />
    <path d="M8 12 C12 12, 12 5, 16 5 H21" />
    <path d="M8 12 C12 12, 12 12, 16 12 H21" />
    <path d="M8 12 C12 12, 12 19, 16 19 H21" />
  </Svg>
);

// An open ledger: two pages with ruled lines, for the Accounting Lab.
export const IconLedgerBook = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 5.5 C6 4.5, 9 4.5, 12 6 C15 4.5, 18 4.5, 21 5.5 V19 C18 18, 15 18, 12 19.5 C9 18, 6 18, 3 19 Z" />
    <path d="M12 6 V19.5" />
    <path d="M5.5 9 H9.5 M5.5 12 H9.5 M14.5 9 H18.5 M14.5 12 H18.5" />
  </Svg>
);

// Two crossing lines, supply and demand, for the Economics Playground.
export const IconEconomics = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 4 C9 9, 14 14, 20 19" />
    <path d="M4 19 C9 14, 14 9, 20 4" />
    <circle cx="12" cy="11.5" r="1.6" />
  </Svg>
);

export const IconSettings = (p: IconProps) => (
  <Svg {...p}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></Svg>
);
export const IconArrowUp = (p: IconProps) => (
  <Svg {...p}><path d="M12 19V5" /><path d="m5 12 7-7 7 7" /></Svg>
);
export const IconArrowDown = (p: IconProps) => (
  <Svg {...p}><path d="M12 5v14" /><path d="m19 12-7 7-7-7" /></Svg>
);
