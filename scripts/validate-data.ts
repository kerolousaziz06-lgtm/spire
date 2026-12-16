// ============================================================
// validate-data.ts -- refuse to publish a dataset that fails integrity.
//
//   npm run validate:data -- <data dir> [--baseline <dir>] [--cases <json>]
//                                       [--universe <file>]
//
// <data dir> defaults to public/data. Run after the export and before the
// commit step (.github/workflows/refresh-data.yml): a non-zero exit stops
// the workflow, so the invalid files are never committed or deployed.
//
//   --baseline  the previous dataset; a company present there and missing
//               here fails, and per-metric coverage changes are printed
//   --cases     regression cases (default scripts/fixtures/phase1-stale-cases.json)
//   --universe  the registry (default ingest/universe.csv); a file not
//               ending in .csv is read as a plain list of active tickers.
//               --tickers is accepted as an alias.
//
// Exit codes follow scripts/verify/harness.ts: 0 pass, 1 any check failed
// or too few ran, 2 the dataset could not be read at all.
// ============================================================
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXIT_ABORTED } from './verify/harness';
import { expectedChecks, parseRegistry, validate, type Company, type Dataset } from './verify/data-checks';

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};

function load(dir: string): Dataset {
  const json = (f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
  const companies = new Map<string, Company>();
  const cdir = join(dir, 'companies');
  for (const f of readdirSync(cdir)) {
    if (!f.endsWith('.json') || f === 'index.json') continue;
    const c = JSON.parse(readFileSync(join(cdir, f), 'utf8'));
    companies.set(c.ticker, c);
  }
  const archive = new Map<string, any>();
  const adir = join(dir, 'archive');
  if (existsSync(adir)) {
    for (const f of readdirSync(adir)) {
      if (f.endsWith('.json')) archive.set(f.replace(/\.json$/, ''), JSON.parse(readFileSync(join(adir, f), 'utf8')));
    }
  }
  const idx = join(cdir, 'index.json');
  const idxBody = existsSync(idx) ? JSON.parse(readFileSync(idx, 'utf8')) : null;
  return {
    universe: existsSync(join(dir, 'universe.json')) ? json('universe.json') : null,
    archive,
    index: idxBody ? idxBody.tickers.map((t: { ticker: string }) => t.ticker) : null,
    aliases: idxBody ? Object.fromEntries(idxBody.tickers.map((t: { ticker: string; aliases?: string[] }) => [t.ticker, t.aliases ?? []])) : null,
    screener: json('screener.json'),
    sectors: json('sectors.json'),
    growth: json('growth.json'),
    companies,
  };
}

try {
  const baselineDir = flag('--baseline');
  const casesFile = flag('--cases') ?? 'scripts/fixtures/phase1-stale-cases.json';
  const universeFile = flag('--universe') ?? flag('--tickers') ?? 'ingest/universe.csv';
  const dir = args[0] ?? 'public/data';

  const text = readFileSync(universeFile, 'utf8');
  const universe = universeFile.endsWith('.csv')
    ? parseRegistry(text)
    : text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const cases = existsSync(casesFile) ? JSON.parse(readFileSync(casesFile, 'utf8')).cases : [];
  const data = load(dir);
  const baseline = baselineDir ? load(baselineDir) : null;

  console.log(`validating ${dir}${baseline ? ` against ${baselineDir}` : ''}`);
  console.log(`  ${data.screener.rows.length} screener rows, ${data.companies.size} company files, generated ${data.screener.generated}`);
  const opt = { universe, baseline, cases, log: (l: string) => console.log(l) };
  const h = validate(data, opt);
  const s = h.finish(expectedChecks(opt));
  for (const l of s.lines) console.log(l);
  process.exit(s.exitCode);
} catch (e) {
  console.error('data validation could not run:', e);
  process.exit(EXIT_ABORTED);
}
