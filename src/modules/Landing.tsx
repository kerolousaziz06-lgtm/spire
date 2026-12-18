// ============================================================
// Landing.tsx — editorial suite home, dark edition.
//
// Giant wordmark ABOVE a square map image; the image carries a
// circular focus-lens (sharp center, blurred surround). Dark
// background, all text light-on-dark, editorial marginalia.
// ============================================================
import { HeroStage } from '../components/HeroStage';
import { useReveal } from '../lib/hooks';
import './Landing.css';

type Props = { onEnter: (module: string) => void; brand?: string };

export function Landing({ onEnter, brand = 'SPIRE' }: Props) {
  return (
    <div className="ed">
      <div className="ed-topbar">
        <span>EST. 2026</span>
        <span>NEW YORK</span>
        <span>FINANCIAL ANALYSIS</span>
      </div>

      <section className="ed-hero">
        {/* The map flanked by two marginalia rails. The rails are flex
            siblings of the frame and stretch to its height, which is what
            pins each label to the frame's top, middle and bottom edge.
            They were absolutely positioned before, against percentages of
            the hero that drifted whenever the hero's height changed. */}
        <div className="ed-hero-mid">
          <div className="ed-rail ed-rail--l">
            <span className="ed-margin">40.7069° N</span>
            <span className="ed-margin ed-margin--up">TRADE</span>
            <span className="ed-margin">VALUATION</span>
          </div>

          {/* Wordmark, panel and lens are one svg: the arch has to cut the
              type exactly, and two separate elements drift apart. */}
          <h1 className="ed-stage">
            <span className="ed-sr">{brand}</span>
            <HeroStage brand={brand} />
          </h1>

          <div className="ed-rail ed-rail--r">
            <span className="ed-margin">74.0113° W</span>
            <span className="ed-margin ed-margin--down">RISK</span>
            <span className="ed-margin">NYSE</span>
          </div>
        </div>

        <div className="ed-frame-caption">
          <span>WALL STREET</span>
          <span>—</span>
          <span>DOWNTOWN MANHATTAN</span>
        </div>

        <p className="ed-tagline">Portfolio risk, company valuation, deals, personal finance, accounting and economics.</p>
      </section>

      <section className="ed-modules">
        <ModuleCard index={0} num="01" name="MonteVue" kind="PORTFOLIO RISK"
          desc="Simulate thousands of futures. Replay real crashes. Map the frontier."
          onEnter={() => onEnter('stress')} />
        <ModuleCard index={1} num="02" name="Vantage" kind="COMPANY ANALYSIS"
          desc="Statements in. Health, valuation, and a verdict out."
          onEnter={() => onEnter('vantage')} />
        <ModuleCard index={2} num="03" name="M&amp;A" kind="DEAL ANALYSIS"
          desc="Two companies, one deal. Watch the earnings per share move."
          onEnter={() => onEnter('mna')} />
        <ModuleCard index={3} num="04" name="Ledger" kind="PERSONAL FINANCE"
          desc="Where the money went, and whether it lasts."
          onEnter={() => onEnter('ledger')} />
        <ModuleCard index={4} num="05" name="Screener" kind="THE UNIVERSE"
          desc="Rank 189 companies at once. Filter on the ratios, see where each sits in its sector."
          onEnter={() => onEnter('screener')} />
        <ModuleCard index={5} num="06" name="Accounting Lab" kind="HOW STATEMENTS MOVE"
          desc="Run a small business one transaction at a time. Watch all three statements respond."
          onEnter={() => onEnter('accounting')} />
        <ModuleCard index={6} num="07" name="Economics" kind="MARKETS, RATES AND PRICES"
          desc="Shift supply and demand, change a price, move interest rates and inflation. See what a simple model implies."
          onEnter={() => onEnter('economics')} />
      </section>

      <footer className="ed-footer">
        <span>{brand}</span>
        <span>©{new Date().getFullYear()}</span>
      </footer>
    </div>
  );
}

function ModuleCard({ index, num, name, kind, desc, onEnter }:
  { index: number; num: string; name: string; kind: string; desc: string; onEnter: () => void }) {
  const { ref, visible } = useReveal<HTMLButtonElement>();
  return (
    <button ref={ref} className={`ed-module reveal ${visible ? 'is-visible' : ''}`}
      style={{ animationDelay: `${index * 120}ms` }} onClick={onEnter}>
      <div className="ed-module-num">{num}</div>
      <div className="ed-module-body">
        <div className="ed-module-kind">{kind}</div>
        <div className="ed-module-name">{name}</div>
        <p className="ed-module-desc">{desc}</p>
      </div>
      <div className="ed-module-arrow">→</div>
    </button>
  );
}
