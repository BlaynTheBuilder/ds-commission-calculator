/*
 * DS Commission Calculator — pure calculation functions.
 * No DOM access: works in the browser (window.DSCalc) and in Node (module.exports).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DSCalc = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const BOOKINGS_WEIGHT = 0.8;
  const CVA_WEIGHT = 0.2;
  const CVA_CAP = 1.5;
  const DEFAULT_CVA_TARGET = 50;

  // Tier limits are fractions of quota. Tier 5's rate is intentionally lower than Tier 4's.
  const TIERS = Object.freeze([
    { name: 'Base', from: 0, to: 1.0, rate: 0.025228 },
    { name: 'Tier 1', from: 1.0, to: 1.2, rate: 0.037842 },
    { name: 'Tier 2', from: 1.2, to: 1.4, rate: 0.06307 },
    { name: 'Tier 3', from: 1.4, to: 1.6, rate: 0.070638 },
    { name: 'Tier 4', from: 1.6, to: 1.8, rate: 0.08073 },
    { name: 'Tier 5', from: 1.8, to: Infinity, rate: 0.050456 },
  ]);

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function round2(x) {
    return Math.round((x + Number.EPSILON) * 100) / 100;
  }

  function num(x) {
    const n = Number(x);
    return Number.isFinite(n) ? n : 0;
  }

  /** Marginal (tiered) bookings commission on $ booked against a quarterly quota. */
  function bookingsCommission(booked, quota) {
    booked = Math.max(0, num(booked));
    quota = Math.max(0, num(quota));
    const attainment = quota > 0 ? booked / quota : 0;
    let currentTier = 0;
    const tiers = TIERS.map((t, i) => {
      const fromUsd = quota * t.from;
      const toUsd = t.to === Infinity ? Infinity : quota * t.to;
      const dollars = quota > 0 ? Math.max(0, Math.min(booked, toUsd) - fromUsd) : 0;
      if (dollars > 0) currentTier = i;
      return { ...t, index: i, fromUsd, toUsd, dollars, commission: round2(dollars * t.rate) };
    });
    const total = round2(tiers.reduce((s, t) => s + t.dollars * t.rate, 0));
    return { booked, quota, attainment, tiers, total, currentTier };
  }

  /** CVA payout = quarterly variable × 20% × attainment, attainment capped at 150%. */
  function cvaPayout(completed, target, quarterlyVariable) {
    completed = Math.max(0, num(completed));
    target = num(target);
    const qv = Math.max(0, num(quarterlyVariable));
    const attainment = target > 0 ? completed / target : 0;
    const capped = attainment > CVA_CAP;
    const paidAttainment = Math.min(attainment, CVA_CAP);
    const maxPayout = round2(qv * CVA_WEIGHT * CVA_CAP);
    return {
      completed,
      target,
      attainment,
      paidAttainment,
      capped,
      payout: round2(qv * CVA_WEIGHT * paidAttainment),
      maxPayout,
    };
  }

  /** Overall attainment weighted by plan mix: 80% bookings + 20% CVAs (CVA side capped at 150%). */
  function combinedAttainment(bookingsAttainment, cvaAttainment) {
    const b = Math.max(0, num(bookingsAttainment));
    const c = Math.min(Math.max(0, num(cvaAttainment)), CVA_CAP);
    return BOOKINGS_WEIGHT * b + CVA_WEIGHT * c;
  }

  /**
   * Half-year roll-up. Each quarter is paid on its own (tiers and CVA cap reset per quarter);
   * the half adds the two quarters together. In the first quarter of a half, prev is ignored.
   */
  function halfYear({ quarterOfHalf, quota, cvaTarget, quarterlyVariable, prevBooked, prevCvas, booked, cvas }) {
    quota = Math.max(0, num(quota));
    cvaTarget = num(cvaTarget);
    const qv = Math.max(0, num(quarterlyVariable));
    const hasPrev = num(quarterOfHalf) === 2;
    const pB = hasPrev ? Math.max(0, num(prevBooked)) : 0;
    const pC = hasPrev ? Math.max(0, num(prevCvas)) : 0;
    const prev = {
      booked: pB,
      cvas: pC,
      bookingsCommission: hasPrev ? bookingsCommission(pB, quota).total : 0,
      cvaPayout: hasPrev ? cvaPayout(pC, cvaTarget, qv).payout : 0,
    };
    const cur = {
      booked: Math.max(0, num(booked)),
      cvas: Math.max(0, num(cvas)),
      bookingsCommission: bookingsCommission(booked, quota).total,
      cvaPayout: cvaPayout(cvas, cvaTarget, qv).payout,
    };
    const halfQuota = quota * 2;
    const halfCvaTarget = cvaTarget * 2;
    const totalBooked = prev.booked + cur.booked;
    const totalCvas = prev.cvas + cur.cvas;
    const bookingsAttainment = halfQuota > 0 ? totalBooked / halfQuota : 0;
    const cvaAttainment = halfCvaTarget > 0 ? totalCvas / halfCvaTarget : 0;
    const bookingsTotal = round2(prev.bookingsCommission + cur.bookingsCommission);
    const cvaTotal = round2(prev.cvaPayout + cur.cvaPayout);
    return {
      hasPrev,
      prev,
      current: cur,
      halfQuota,
      halfCvaTarget,
      booked: totalBooked,
      cvas: totalCvas,
      bookingsAttainment,
      cvaAttainment,
      combinedAttainment: combinedAttainment(bookingsAttainment, cvaAttainment),
      bookingsRemaining: Math.max(0, halfQuota - totalBooked),
      cvasRemaining: Math.max(0, Math.ceil(halfCvaTarget - totalCvas)),
      bookingsCommission: bookingsTotal,
      cvaPayout: cvaTotal,
      total: round2(bookingsTotal + cvaTotal),
      halfVariable: round2(qv * 2),
    };
  }

  /** What's still needed to reach 100% of target for each component. */
  function gapToTarget({ booked, quota, cvas, cvaTarget, quarterlyVariable }) {
    booked = Math.max(0, num(booked));
    quota = Math.max(0, num(quota));
    cvas = Math.max(0, num(cvas));
    cvaTarget = Math.max(0, num(cvaTarget));
    const qv = Math.max(0, num(quarterlyVariable));
    return {
      bookingsRemaining: round2(Math.max(0, quota - booked)),
      bookingsReached: quota > 0 && booked >= quota,
      bookingsCommissionAtTarget: bookingsCommission(quota, quota).total,
      cvasRemaining: Math.max(0, Math.ceil(cvaTarget - cvas)),
      cvasReached: cvaTarget > 0 && cvas >= cvaTarget,
      cvaPayoutAtTarget: round2(qv * CVA_WEIGHT),
    };
  }

  /** Validates the "CVAs completed" field: whole numbers ≥ 0, no maximum. */
  function validateWholeNumber(raw, { min = 0, label = 'Value' } = {}) {
    const s = String(raw ?? '').trim();
    if (s === '') return { valid: false, value: null, error: `${label} is required.` };
    if (!/^\d+$/.test(s)) {
      if (/^-/.test(s)) return { valid: false, value: null, error: `${label} can't be negative.` };
      return { valid: false, value: null, error: `${label} must be a whole number.` };
    }
    const value = parseInt(s, 10);
    if (value < min) return { valid: false, value: null, error: `${label} must be at least ${min}.` };
    return { valid: true, value, error: null };
  }

  /** Parses a currency string like "$1,250,000.50". Returns NaN for invalid input. */
  function parseCurrency(raw) {
    const s = String(raw ?? '').replace(/[$,\s]/g, '');
    if (s === '') return 0;
    if (!/^-?\d*\.?\d*$/.test(s) || s === '.' || s === '-') return NaN;
    return Number(s);
  }

  function utcDays(d) {
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5;
  }
  function daysBetweenInclusive(a, b) {
    return utcDays(b) - utcDays(a) + 1;
  }

  /**
   * Fiscal calendar for a date. fyStartMonth is 0–11 (0 = January).
   * FY is labelled by the calendar year it ends in (e.g. Jul 2026–Jun 2027 = FY27).
   */
  function fiscalPeriod(date, fyStartMonth) {
    const m0 = ((num(fyStartMonth) % 12) + 12) % 12;
    const today = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const y = today.getFullYear();
    const m = today.getMonth();
    const monthsIn = (m - m0 + 12) % 12;
    const fiscalMonth = monthsIn + 1;
    const fiscalQuarter = Math.floor(monthsIn / 3) + 1;
    const fyStartYear = m < m0 ? y - 1 : y;
    const fiscalYear = m0 === 0 ? fyStartYear : fyStartYear + 1;

    const monthStart = new Date(y, m, 1);
    const monthEnd = new Date(y, m + 1, 0);
    const qStartMonth = m - (monthsIn % 3);
    const quarterStart = new Date(y, qStartMonth, 1);
    const quarterEnd = new Date(y, qStartMonth + 3, 0);

    const quarterMonths = [0, 1, 2].map((i) => MONTHS[(qStartMonth + i + 12) % 12]);
    const fiscalHalf = fiscalQuarter <= 2 ? 1 : 2;
    const quarterOfHalf = ((fiscalQuarter - 1) % 2) + 1;
    const halfStartMonth = qStartMonth - (quarterOfHalf - 1) * 3;
    const halfMonths = [MONTHS[(halfStartMonth + 12) % 12], MONTHS[(halfStartMonth + 5 + 12) % 12]];
    const prevQuarterMonths = [0, 1, 2].map((i) => MONTHS[(qStartMonth - 3 + i + 12) % 12]);

    return {
      fiscalYear,
      fiscalQuarter,
      fiscalMonth,
      monthOfQuarter: (monthsIn % 3) + 1,
      monthName: MONTHS[m],
      quarterMonths,
      fiscalHalf,
      quarterOfHalf,
      halfMonths,
      prevQuarterMonths,
      monthStart,
      monthEnd,
      quarterStart,
      quarterEnd,
      daysElapsedMonth: daysBetweenInclusive(monthStart, today),
      daysInMonth: daysBetweenInclusive(monthStart, monthEnd),
      daysElapsedQuarter: daysBetweenInclusive(quarterStart, today),
      daysInQuarter: daysBetweenInclusive(quarterStart, quarterEnd),
      quarterDaysToMonthEnd: daysBetweenInclusive(quarterStart, monthEnd),
    };
  }

  /** Pro-rata run-rate projection: value ÷ days elapsed × days in period. */
  function projectRunRate(value, daysElapsed, daysTotal) {
    value = num(value);
    if (daysElapsed <= 0) return value;
    return (value / daysElapsed) * daysTotal;
  }

  function periodTotals(qtdBooked, cvas, inputs, quarterlyVariable) {
    const bookings = bookingsCommission(qtdBooked, inputs.quota);
    const cva = cvaPayout(cvas, inputs.cvaTarget, quarterlyVariable);
    return { bookings, cva, total: round2(bookings.total + cva.payout) };
  }

  /**
   * Full model for the UI.
   * inputs: { annualOte, quota, mtd, qtd, cvas, cvaTarget, fyStartMonth, extraBookings, extraCvas }
   */
  function computeAll(inputs, date) {
    const i = {
      annualOte: Math.max(0, num(inputs.annualOte)),
      quota: Math.max(0, num(inputs.quota)),
      mtd: Math.max(0, num(inputs.mtd)),
      qtd: Math.max(0, num(inputs.qtd)),
      cvas: Math.max(0, num(inputs.cvas)),
      cvaTarget: num(inputs.cvaTarget),
      fyStartMonth: num(inputs.fyStartMonth),
      extraBookings: Math.max(0, num(inputs.extraBookings)),
      extraCvas: Math.max(0, num(inputs.extraCvas)),
    };
    const quarterlyVariable = i.annualOte / 4;
    const fp = fiscalPeriod(date, i.fyStartMonth);

    // Bookings closed before this month, within the quarter.
    const priorBooked = Math.max(0, i.qtd - i.mtd);
    const priorCommission = bookingsCommission(priorBooked, i.quota).total;

    const qtd = periodTotals(i.qtd, i.cvas, i, quarterlyVariable);

    const monthlyQuota = i.quota / 3;
    const mtd = {
      booked: i.mtd,
      monthlyQuota,
      attainment: monthlyQuota > 0 ? i.mtd / monthlyQuota : 0,
      // Commission attributable to this month's dollars at their marginal tier rates.
      commission: round2(qtd.bookings.total - priorCommission),
    };

    function projections(extraB, extraC) {
      const monthBooked = projectRunRate(i.mtd, fp.daysElapsedMonth, fp.daysInMonth) + extraB;
      const monthQtd = priorBooked + monthBooked;
      const monthCvas =
        projectRunRate(i.cvas, fp.daysElapsedQuarter, fp.quarterDaysToMonthEnd) + extraC;
      const monthEnd = periodTotals(monthQtd, monthCvas, i, quarterlyVariable);
      monthEnd.monthBooked = monthBooked;
      monthEnd.qtdBooked = monthQtd;
      monthEnd.cvas = monthCvas;
      monthEnd.monthCommission = round2(monthEnd.bookings.total - priorCommission);

      const quarterBooked = projectRunRate(i.qtd, fp.daysElapsedQuarter, fp.daysInQuarter) + extraB;
      const quarterCvas = projectRunRate(i.cvas, fp.daysElapsedQuarter, fp.daysInQuarter) + extraC;
      const quarterEnd = periodTotals(quarterBooked, quarterCvas, i, quarterlyVariable);
      quarterEnd.qtdBooked = quarterBooked;
      quarterEnd.cvas = quarterCvas;
      return { monthEnd, quarterEnd };
    }

    const baseline = projections(0, 0);
    const whatIf = projections(i.extraBookings, i.extraCvas);

    return {
      inputs: i,
      quarterlyVariable,
      bookingsTarget: round2(quarterlyVariable * BOOKINGS_WEIGHT),
      cvaTargetPayout: round2(quarterlyVariable * CVA_WEIGHT),
      fiscal: fp,
      qtd,
      mtd,
      projection: { baseline, whatIf },
    };
  }

  return {
    TIERS,
    MONTHS,
    combinedAttainment,
    halfYear,
    BOOKINGS_WEIGHT,
    CVA_WEIGHT,
    CVA_CAP,
    DEFAULT_CVA_TARGET,
    round2,
    bookingsCommission,
    cvaPayout,
    gapToTarget,
    validateWholeNumber,
    parseCurrency,
    fiscalPeriod,
    projectRunRate,
    computeAll,
  };
});
