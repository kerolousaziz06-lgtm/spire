// ============================================================
// harness.ts -- assertion bookkeeping for the verification scripts.
//
// The harness used to print PASS or FAIL and then always exit 0, so a
// failing check could never fail a build. This records every assertion
// by name, keeps the existing inline PASS/FAIL text, and turns the
// result into an exit code:
//
//   0  every assertion passed, and at least `minAssertions` ran
//   1  any assertion failed, or fewer than `minAssertions` ran
//   2  an unexpected exception stopped verification (set by the caller)
//
// Diagnostics are not assertions. Informational output (for example the
// pre-repair Cholesky table) is printed with console.log and never goes
// through check(), so it cannot fail a run and a failure cannot hide in it.
//
// No dependencies, no I/O of its own: finish() returns the summary lines
// and the exit code, and the caller prints and exits. That keeps the exit
// logic testable in-process (scripts/verify-harness-selftest.ts).
// ============================================================

export type Outcome = { section: string; name: string; ok: boolean };

export type Summary = {
  total: number;
  passed: number;
  failed: number;
  failures: Outcome[];
  belowMinimum: boolean;
  exitCode: 0 | 1;
  lines: string[];
};

export const EXIT_PASS = 0;
export const EXIT_FAIL = 1;
export const EXIT_ABORTED = 2;

export function createHarness() {
  const outcomes: Outcome[] = [];
  let currentSection = '';

  return {
    /** Name the section that subsequent assertions belong to. */
    section(title: string): void {
      currentSection = title;
    },

    /**
     * Record one assertion and return the text to print inline.
     * Only a literal `true` passes: NaN, undefined or a truthy number
     * count as failures, so a broken expression cannot pass by accident.
     */
    check(name: string, ok: boolean, passText = 'PASS', failText = 'FAIL'): string {
      const passed = ok === true;
      outcomes.push({ section: currentSection, name, ok: passed });
      return passed ? passText : failText;
    },

    outcomes(): readonly Outcome[] {
      return outcomes;
    },

    /**
     * Summarise. `minAssertions` guards against checks silently
     * disappearing: a run that records fewer than that is a failure even
     * if every recorded check passed.
     */
    finish(minAssertions: number): Summary {
      const total = outcomes.length;
      const failures = outcomes.filter((o) => !o.ok);
      const failed = failures.length;
      const passed = total - failed;
      const belowMinimum = total < minAssertions;
      const exitCode: 0 | 1 = failed === 0 && !belowMinimum && total > 0 ? EXIT_PASS : EXIT_FAIL;

      const lines: string[] = [];
      lines.push('='.repeat(74));
      lines.push('SUMMARY');
      lines.push('='.repeat(74));

      const bySection = new Map<string, { passed: number; failed: number }>();
      for (const o of outcomes) {
        const s = bySection.get(o.section) ?? { passed: 0, failed: 0 };
        if (o.ok) s.passed++; else s.failed++;
        bySection.set(o.section, s);
      }
      for (const [name, s] of bySection) {
        lines.push(`  ${(name || '(no section)').padEnd(60)} ${String(s.passed).padStart(4)} pass  ${String(s.failed).padStart(3)} fail`);
      }

      lines.push('');
      lines.push(`assertions  ${total}   passed ${passed}   failed ${failed}   (minimum expected ${minAssertions})`);
      if (failed > 0) {
        lines.push('');
        lines.push('FAILED ASSERTIONS:');
        for (const o of failures) lines.push(`  [${o.section}] ${o.name}`);
      }
      if (belowMinimum) {
        lines.push('');
        lines.push(`TOO FEW ASSERTIONS: ${total} ran, at least ${minAssertions} expected. A check was removed or skipped.`);
      }
      lines.push('');
      lines.push(exitCode === EXIT_PASS ? 'RESULT: PASS' : 'RESULT: FAIL');

      return { total, passed, failed, failures, belowMinimum, exitCode, lines };
    },
  };
}
