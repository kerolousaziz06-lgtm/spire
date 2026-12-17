// ============================================================
// depreciation.ts -- depreciation methods (Phase 5E.3, ACCOUNTS_SPEC §4.8).
//
// Every method is a cumulative schedule D(t): the depreciation from the
// start of the asset's current schedule to t months (or units). A
// transaction takes D(t + n) − D(t), so the parts always add up exactly to
// the depreciable base, with no rounding residue, and can never pass it.
//
//   Straight line       D(m) = round(base × m ÷ N)                 (records.ts scheduleShare)
//   Units of production D(u) = round(base × u ÷ U)
//   Declining balance   by life-years of the schedule. In year i, with V
//                       the carrying amount at its start, R the months
//                       left and M = min(12, R) the months in it:
//                         declining  = round(V × factor × M ÷ N)   (rate = factor ÷ life in years)
//                         straight   = round((V − salvage) × M ÷ R)
//                         year i     = min(max(declining, straight), V − salvage)
//                       so the method switches to straight line once that
//                       gives more, never goes below salvage, and reaches
//                       it exactly in the last year. Within a year, months
//                       take round(year × months ÷ M), cumulatively.
//
// A new schedule starts at purchase, after a change of estimate (ASC
// 250-10-45-17) and after an impairment (ASC 360-10-35-20), from the
// carrying amount then: nothing recorded before is recalculated.
// ============================================================
import { prorate, type Cents } from './money';

/** Declining balance amounts for each life-year of a schedule. */
export function decliningBalanceYears(startCarrying: Cents, salvage: Cents, scheduleMonths: number, factorPpm: number): Cents[] {
  const years: Cents[] = [];
  let v = startCarrying;
  let left = scheduleMonths;
  while (left > 0) {
    const m = Math.min(12, left);
    const declining = prorate(v, factorPpm * m, scheduleMonths * 1_000_000);
    const straight = prorate(v - salvage, m, left);
    const year = Math.max(0, Math.min(Math.max(declining, straight), v - salvage));
    years.push(year);
    v -= year;
    left -= m;
  }
  return years;
}

/** Declining balance depreciation from the schedule start to `months` months. */
export function decliningBalanceCumulative(startCarrying: Cents, salvage: Cents, scheduleMonths: number, factorPpm: number, months: number): Cents {
  const years = decliningBalanceYears(startCarrying, salvage, scheduleMonths, factorPpm);
  let total = 0;
  let passed = 0;
  for (let i = 0; i < years.length; i++) {
    const m = Math.min(12, scheduleMonths - 12 * i);
    if (months >= passed + m) { total += years[i]; passed += m; continue; }
    return total + prorate(years[i], months - passed, m);
  }
  return total;
}

/** Units of production depreciation from the schedule start to `units` units. */
export function unitsOfProductionCumulative(base: Cents, scheduleUnits: number, units: number): Cents {
  return prorate(base, units, scheduleUnits);
}
