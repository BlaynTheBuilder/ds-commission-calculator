/* Runs under `node --test tests/` and in the browser via tests.html. */
(function () {
  const isNode = typeof module !== 'undefined' && module.exports;
  const calc = isNode ? require('../calc.js') : window.DSCalc;
  const test = isNode ? require('node:test') : window.__test;
  const assert = isNode ? require('node:assert/strict') : window.__assert;

  const QUOTA = 1_000_000;

  test('$800k booked → $20,182.40 (all in Base)', () => {
    const r = calc.bookingsCommission(800_000, QUOTA);
    assert.equal(r.total, 20182.4);
    assert.equal(r.attainment, 0.8);
    assert.equal(r.tiers[0].dollars, 800_000);
    assert.equal(r.currentTier, 0);
  });

  test('$1.1M booked → $25,228 + $3,784.20 = $29,012.20', () => {
    const r = calc.bookingsCommission(1_100_000, QUOTA);
    assert.equal(r.tiers[0].commission, 25228);
    assert.equal(r.tiers[1].commission, 3784.2);
    assert.equal(r.tiers[2].dollars, 0);
    assert.equal(r.total, 29012.2);
    assert.equal(r.currentTier, 1);
  });

  test('$2M booked → $85,775.20 across all six tiers', () => {
    const r = calc.bookingsCommission(2_000_000, QUOTA);
    assert.deepEqual(
      r.tiers.map((t) => t.commission),
      [25228, 7568.4, 12614, 14127.6, 16146, 10091.2]
    );
    assert.equal(r.total, 85775.2);
    assert.equal(r.currentTier, 5);
  });

  test('exact tier boundary ($1.2M) puts nothing in Tier 2', () => {
    const r = calc.bookingsCommission(1_200_000, QUOTA);
    assert.equal(r.tiers[1].dollars, 200_000);
    assert.equal(r.tiers[2].dollars, 0);
  });

  test('zero quota returns zero commission instead of dividing by zero', () => {
    const r = calc.bookingsCommission(500_000, 0);
    assert.equal(r.total, 0);
    assert.equal(r.attainment, 0);
  });

  test('60 CVAs vs target 50 → 120% attainment, not capped', () => {
    const r = calc.cvaPayout(60, 50, 40_000);
    assert.equal(r.attainment, 1.2);
    assert.equal(r.capped, false);
    assert.equal(r.payout, 9600); // 40,000 × 20% × 1.2
  });

  test('80 CVAs vs target 50 → capped at 150%', () => {
    const r = calc.cvaPayout(80, 50, 40_000);
    assert.equal(r.attainment, 1.6);
    assert.equal(r.paidAttainment, 1.5);
    assert.equal(r.capped, true);
    assert.equal(r.payout, 12000); // 40,000 × 20% × 1.5
  });

  test('CVA count validation accepts whole numbers ≥ 0 only, with no maximum', () => {
    assert.equal(calc.validateWholeNumber('0').valid, true);
    assert.equal(calc.validateWholeNumber('100000').value, 100000);
    for (const bad of ['', '-1', '2.5', 'abc', '1e3']) {
      assert.equal(calc.validateWholeNumber(bad).valid, false, `"${bad}" should be invalid`);
    }
  });

  test('fiscal period with a July FY start labels Nov 27 2026 as FY27 Q2, month 5', () => {
    const fp = calc.fiscalPeriod(new Date(2026, 10, 27), 6);
    assert.equal(fp.fiscalYear, 2027);
    assert.equal(fp.fiscalQuarter, 2);
    assert.equal(fp.fiscalMonth, 5);
    assert.deepEqual(fp.quarterMonths, ['Oct', 'Nov', 'Dec']);
    assert.equal(fp.daysElapsedMonth, 27);
    assert.equal(fp.daysInMonth, 30);
    assert.equal(fp.daysElapsedQuarter, 31 + 27);
    assert.equal(fp.daysInQuarter, 92);
  });

  test('fiscal quarter spanning the calendar year (Feb FY start, January date)', () => {
    const fp = calc.fiscalPeriod(new Date(2027, 0, 10), 1);
    assert.equal(fp.fiscalQuarter, 4);
    assert.equal(fp.fiscalYear, 2027);
    assert.deepEqual(fp.quarterMonths, ['Nov', 'Dec', 'Jan']);
    assert.equal(fp.quarterStart.getFullYear(), 2026);
  });

  test('MTD commission is the marginal commission on this month’s dollars', () => {
    const r = calc.computeAll(
      { annualOte: 160_000, quota: QUOTA, mtd: 300_000, qtd: 1_100_000, cvas: 0, cvaTarget: 50, fyStartMonth: 6 },
      new Date(2026, 10, 15)
    );
    // QTD $1.1M = 29,012.20; prior $800k = 20,182.40
    assert.equal(r.mtd.commission, 8829.8);
  });

  test('projection is pro-rata by days elapsed and what-if adds on top', () => {
    const inputs = { annualOte: 160_000, quota: QUOTA, mtd: 150_000, qtd: 500_000, cvas: 25, cvaTarget: 50, fyStartMonth: 0 };
    // Jan 1 FY start; Feb 15 2026 → Q1 day 46 of 90; month day 15 of 28.
    const date = new Date(2026, 1, 15);
    const r = calc.computeAll(inputs, date);
    const qe = r.projection.baseline.quarterEnd;
    assert.equal(Math.round(qe.qtdBooked), Math.round((500_000 / 46) * 90));
    assert.equal(Math.round(r.projection.baseline.monthEnd.monthBooked), Math.round((150_000 / 15) * 28));

    const w = calc.computeAll({ ...inputs, extraBookings: 100_000, extraCvas: 5 }, date);
    assert.equal(Math.round(w.projection.whatIf.quarterEnd.qtdBooked), Math.round(qe.qtdBooked + 100_000));
    assert.equal(w.projection.whatIf.quarterEnd.cvas, qe.cvas + 5);
    assert.equal(w.projection.baseline.quarterEnd.total, qe.total);
  });

  test('gap to 100% target for bookings and CVAs', () => {
    const g = calc.gapToTarget({ booked: 350_000, quota: 500_000, cvas: 20, cvaTarget: 50, quarterlyVariable: 26_000 });
    assert.equal(g.bookingsRemaining, 150_000);
    assert.equal(g.cvasRemaining, 30);
    assert.equal(g.bookingsCommissionAtTarget, 12614);
    assert.equal(g.cvaPayoutAtTarget, 5200);
    const done = calc.gapToTarget({ booked: 600_000, quota: 500_000, cvas: 60, cvaTarget: 50, quarterlyVariable: 26_000 });
    assert.equal(done.bookingsRemaining, 0);
    assert.equal(done.cvasRemaining, 0);
    assert.ok(done.bookingsReached && done.cvasReached);
  });

  test('combined attainment weights bookings 80% and CVAs 20%, CVA capped at 150%', () => {
    assert.ok(Math.abs(calc.combinedAttainment(1.1, 1.2) - 1.12) < 1e-9);
    assert.ok(Math.abs(calc.combinedAttainment(1.1, 1.6) - 1.18) < 1e-9);
    assert.equal(calc.combinedAttainment(0, 0), 0);
  });

  test('half year adds both quarters, each paid on its own tiers', () => {
    const h = calc.halfYear({ quarterOfHalf: 2, quota: 1_000_000, cvaTarget: 50, quarterlyVariable: 26_000, prevBooked: 1_100_000, prevCvas: 80, booked: 800_000, cvas: 30 });
    assert.equal(h.bookingsCommission, 49194.6);
    assert.equal(h.cvaPayout, 10920);
    assert.equal(h.booked, 1_900_000);
    assert.ok(Math.abs(h.bookingsAttainment - 0.95) < 1e-9);
    assert.equal(h.bookingsRemaining, 100_000);
    assert.equal(h.cvasRemaining, 0);
    const first = calc.halfYear({ quarterOfHalf: 1, quota: 1_000_000, cvaTarget: 50, quarterlyVariable: 26_000, prevBooked: 999, prevCvas: 9, booked: 800_000, cvas: 30 });
    assert.equal(first.booked, 800_000);
    assert.equal(first.total, 23302.4);
  });

  test('fiscal half from a July fiscal year', () => {
    const nov = calc.fiscalPeriod(new Date(2026, 10, 30), 6);
    assert.equal(nov.fiscalHalf, 1);
    assert.equal(nov.quarterOfHalf, 2);
    assert.deepEqual(nov.halfMonths, ['Jul', 'Dec']);
    const feb = calc.fiscalPeriod(new Date(2027, 1, 1), 6);
    assert.equal(feb.fiscalHalf, 2);
    assert.equal(feb.quarterOfHalf, 1);
    assert.deepEqual(feb.halfMonths, ['Jan', 'Jun']);
  });
})();
