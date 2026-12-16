// ingest/export_static.mjs — freeze the database into static files.
//
//   node ingest/dev  api.mjs        (running, with DATABASE_URL)
//   node ingest/export_static.mjs
//
// WHY STATIC. The figures come from quarterly filings and do not change
// between ingests, so serving them from a live database means paying a
// query, a connection and an outage risk on every page load for data that
// is frozen for three months. As files they are cached at the edge, cost
// nothing, need no credentials, and cannot be down.
//
// It also restores most of the property the project is built on: the
// browser fetches a static asset from its own origin, not a service.
//
// The export goes THROUGH the running API rather than re-reading the
// database, so the shape is produced by the same mapCompany.ts the live
// route uses. Reimplementing that mapping here is exactly the duplicated
// contract that keeping ingest/ in this repo was meant to avoid.
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';

const API = process.env.API ?? 'http://127.0.0.1:3001';
// DATA_OUT redirects the export (default public/data), so a candidate
// dataset can be produced and validated without touching committed files.
const OUT = `${process.env.DATA_OUT ?? 'public/data'}/companies`;

const list = await (await fetch(`${API}/api/tickers`)).json();
if (!Array.isArray(list.tickers) || list.tickers.length === 0) {
  console.error('no tickers from the API -- is dev:api running with DATABASE_URL?');
  process.exit(1);
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const index = [];
let bytes = 0, skipped = 0;

for (const { ticker } of list.tickers) {
  const res = await fetch(`${API}/api/company?ticker=${encodeURIComponent(ticker)}`);
  if (!res.ok) { console.error(`  ${ticker}: HTTP ${res.status}, skipped`); skipped++; continue; }
  const body = await res.json();

  // Every processed company is published (decision C9, Phase 3I): the
  // Screener, the company files and the index hold exactly the processed
  // companies, and the publication gate checks that they do. A company with
  // no current revenue and no current net income -- a missing annual figure
  // (CLX), a fiscal-year change (FERG) -- gets its file with those fields
  // blank and the reason for each in meta.blanked, never a guess and never
  // a silent omission. Shells and successor CIKs are held back upstream by
  // the history guard (ingest.py), with their reason in universe.json.
  //
  // A company with no balance sheet at all is not a blank but a broken
  // identity: it is left out, which the gate's published = processed rule
  // then refuses, so the dataset fails closed rather than publishing it.
  if (body.input.totalAssets === null) {
    console.error(`  ${ticker}: no balance sheet, NOT published -- the publication gate will refuse this dataset`);
    skipped++; continue;
  }
  const filled = Object.values(body.input).filter((v) => v !== null).length;

  const json = JSON.stringify(body);
  writeFileSync(`${OUT}/${ticker}.json`, json);
  bytes += json.length;
  // Other share classes are aliases of this file, never files of their own:
  // one company, one set of statements (Phase 3I).
  const aliases = Array.isArray(body.otherTickers) ? body.otherTickers : [];
  index.push({ ticker, name: body.name, filled, aliases });
}

index.sort((a, b) => a.ticker.localeCompare(b.ticker));
const idx = JSON.stringify({
  generated: new Date().toISOString().slice(0, 10),
  count: index.length,
  tickers: index.map(({ ticker, name, aliases }) => (aliases.length ? { ticker, name, aliases } : { ticker, name })),
});
writeFileSync(`${OUT}/index.json`, idx);

console.log(`${index.length} companies -> ${OUT}`);
console.log(`  ${(bytes / 1024).toFixed(0)} KB total, ${(bytes / index.length / 1024).toFixed(1)} KB each`);
console.log(`  index.json ${(idx.length / 1024).toFixed(1)} KB`);
if (skipped) console.log(`  ${skipped} skipped`);
