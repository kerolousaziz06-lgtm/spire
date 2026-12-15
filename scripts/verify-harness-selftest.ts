// ============================================================
// verify-harness-selftest.ts -- does the harness fail when it should?
//
//   npm run verify:harness
//
// The math harness is only useful if a failing assertion fails the build.
// This checks the exit-code logic in scripts/verify/harness.ts directly,
// with throwaway harness instances, so the real financial suite never has
// to contain a deliberately failing check.
//
// The uncaught-exception path (exit 2) lives in verify-math.ts itself and
// is a process-level behaviour; it was verified end to end when the
// harness was introduced (see docs/finance/TESTING_STRATEGY.md section 3).
// ============================================================
import { createHarness, EXIT_FAIL, EXIT_PASS } from './verify/harness';

let failures = 0;
const expect = (name: string, cond: boolean) => {
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}`);
  if (!cond) failures++;
};

console.log('harness self-test');

{
  const h = createHarness();
  h.section('t');
  h.check('a', true);
  h.check('b', true);
  const s = h.finish(2);
  expect('all assertions pass -> exit 0', s.exitCode === EXIT_PASS && s.passed === 2 && s.failed === 0);
}

{
  const h = createHarness();
  h.check('a', true);
  h.check('b', false);
  const s = h.finish(2);
  expect('one failing assertion -> exit 1', s.exitCode === EXIT_FAIL && s.failed === 1);
  expect('failing assertion is named in the summary', s.lines.some((l) => l.includes('] b')));
}

{
  const h = createHarness();
  expect('check() returns the pass text', h.check('a', true, 'ok!', 'bad!') === 'ok!');
  expect('check() returns the fail text', h.check('b', false, 'ok!', 'bad!') === 'bad!');
}

{
  // Only a literal true passes: a broken expression must not pass by accident.
  const h = createHarness();
  h.check('NaN', NaN as unknown as boolean);
  h.check('undefined', undefined as unknown as boolean);
  h.check('truthy number', 1 as unknown as boolean);
  const s = h.finish(3);
  expect('NaN, undefined and truthy non-booleans count as failures', s.failed === 3 && s.exitCode === EXIT_FAIL);
}

{
  const h = createHarness();
  h.check('a', true);
  const s = h.finish(5);
  expect('fewer assertions than the minimum -> exit 1', s.exitCode === EXIT_FAIL && s.belowMinimum);
}

{
  const h = createHarness();
  const s = h.finish(0);
  expect('zero assertions -> exit 1', s.exitCode === EXIT_FAIL);
}

{
  // Diagnostics are plain console output and never reach the harness.
  const h = createHarness();
  console.log('    (diagnostic line containing the word FAIL, printed without check())');
  h.check('a', true);
  const s = h.finish(1);
  expect('diagnostic output does not affect the result', s.exitCode === EXIT_PASS && s.total === 1);
}

console.log(failures === 0 ? 'harness self-test: PASS' : `harness self-test: FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
