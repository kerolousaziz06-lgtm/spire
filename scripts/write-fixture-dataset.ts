// ============================================================
// write-fixture-dataset.ts -- write the synthetic dataset to disk.
//
//   npm run fixture:dataset -- <dir> [--fault <name>]
//
// Writes screener.json, sectors.json, growth.json, universe.json,
// companies/*.json, plus universe.csv and cases.json for validate-data's
// --universe and --cases.
// The CI publication-gate job (.github/workflows/verify.yml) runs the
// refresh workflow's validation command on these files: a valid set must
// pass and a deliberately broken one must be refused, with no database,
// no network and nothing written to public/data.
//
// Faults (each one a failure the refresh workflow has to stop):
//   market-outage  every price, market cap and company-file price missing,
//                  as after a failed Yahoo fetch
//   negative-de    a negative-equity company exported with a negative D/E
//   silent-drop    a company missing from the export with no recorded
//                  outcome (neither quarantined nor inactive)
// ============================================================
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { type Dataset } from './verify/data-checks';
import { CASES, dataset, registryOf } from './verify/fixture-dataset';

const FAULTS: Record<string, (d: Dataset) => void> = {
  'market-outage': (d) => {
    for (const r of d.screener.rows) {
      r.price_as_of = null; r.market_cap = null; r.pe = null; r.ps = null;
      r.ev_ebitda = null; r.ev_revenue = null; r.enterprise_value = null;
      r.cheapness_pct_in_sector = null;
    }
    for (const c of d.companies.values()) c.meta.price = null;
  },
  'negative-de': (d) => {
    const r = d.screener.rows[0];
    r.equity = -500;
    r.debt_to_equity = r.total_debt / r.equity;
  },
  'silent-drop': (d) => {
    const t = d.screener.rows.pop()!.ticker;
    d.companies.delete(t);
  },
};

const args = process.argv.slice(2);
const fi = args.indexOf('--fault');
const fault = fi >= 0 ? args.splice(fi, 2)[1] : undefined;
const dir = args[0];
if (!dir || (fault && !FAULTS[fault])) {
  console.error(`usage: write-fixture-dataset <dir> [--fault ${Object.keys(FAULTS).join('|')}]`);
  process.exit(2);
}
const out = resolve(dir);
if (out.includes(`${resolve('public')}`)) {
  console.error('refusing to write a fixture dataset inside public/');
  process.exit(2);
}

const d = dataset();
const registry = registryOf(d);          // written before any fault
if (fault) FAULTS[fault](d);
mkdirSync(join(out, 'companies'), { recursive: true });
const write = (f: string, v: unknown) => writeFileSync(join(out, f), JSON.stringify(v, null, 1));
write('screener.json', { ...d.screener, count: d.screener.rows.length });
write('sectors.json', { generated: d.screener.generated, count: d.sectors.sectors.length,
  min_peers: 3, small_sample_below: 10, sectors: d.sectors.sectors });
write('growth.json', { generated: d.screener.generated, rows: d.growth.rows });
for (const c of d.companies.values()) write(join('companies', `${c.ticker}.json`), c);
write('universe.json', d.universe);
writeFileSync(join(out, 'universe.csv'), ['cik,ticker,status,since,reason,evidence,former_tickers',
  ...registry.map((e) => `${e.cik},${e.ticker},${e.status},,,,`)].join('\n') + '\n');
write('cases.json', { cases: CASES });
console.log(`wrote ${d.screener.rows.length} companies to ${out}${fault ? ` with fault ${fault}` : ''}`);
