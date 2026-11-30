/* DS Commission Calculator — UI layer. All maths lives in calc.js (window.DSCalc). */
(function () {
  'use strict';
  const C = window.DSCalc;
  const STORAGE_KEY = 'ds-commission-calculator:v4';

  const DEFAULTS = Object.freeze({
    annualOte: '104,000',
    quota: '500,000',
    mtd: '0',
    qtd: '0',
    cvas: '0',
    cvaTarget: String(C.DEFAULT_CVA_TARGET),
    fyStartMonth: '6',
    extraBookings: '0',
    extraCvas: '0',
    htd: '0',
    prevCvas: '0',
    view: 'qtd',
    theme: 'dark',
  });
  const FIELDS = ['annualOte', 'quota', 'mtd', 'qtd', 'cvas', 'cvaTarget', 'fyStartMonth', 'extraBookings', 'extraCvas', 'htd', 'prevCvas'];
  const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const LABELS = { annualOte: 'Annual OTE', quota: 'Quota', mtd: 'Booked MTD', qtd: 'Booked QTD', htd: 'Booked HTD' };

  let state = load();
  const lastValid = {};

  // ---------- formatting ----------
  const usd2 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  const usdCompact = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 });
  const plain = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
  const money = (x) => usd2.format(x || 0);
  const money0 = (x) => usd0.format(x || 0);
  const pct = (x, d = 2) => `${((x || 0) * 100).toFixed(d)}%`;
  const rate = (r) => `${+(r * 100).toFixed(4)}%`;
  const one = (x) => (Math.round(x * 10) / 10).toLocaleString('en-US');

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }
  function icon(name, size = 16, cls = '') {
    const p = window.OCTICONS[name] || '';
    return `<svg class="octicon ${cls}" width="${size}" height="${size}" viewBox="0 0 16 16" aria-hidden="true">${p}</svg>`;
  }
  function tip(text, cls = '') {
    return `<button type="button" class="tip ${cls}" data-tip="${esc(text)}" aria-label="${esc(text)}">${icon('info', 14)}</button>`;
  }
  function label(text, mod = '') {
    return `<span class="Label ${mod ? 'Label--' + mod : ''}">${text}</span>`;
  }

  // ---------- storage ----------
  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      // Earlier version stored the previous quarter's bookings directly; convert to half to date.
      if (saved.htd === undefined && saved.prevBooked !== undefined) {
        const prev = C.parseCurrency(saved.prevBooked) || 0;
        const q = C.parseCurrency(saved.qtd ?? DEFAULTS.qtd) || 0;
        saved.htd = String(prev + q);
      }
      delete saved.prevBooked;
      return { ...DEFAULTS, ...saved };
    } catch {
      return { ...DEFAULTS };
    }
  }
  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* storage unavailable (private mode) — app still works */
    }
  }

  // ---------- validation ----------
  function validate(field) {
    const el = document.getElementById(field);
    const kind = el.dataset.kind;
    const raw = state[field];
    if (kind === 'currency') {
      const v = C.parseCurrency(raw);
      if (Number.isNaN(v)) return { error: `${LABELS[field]}: enter a dollar amount, e.g. 250,000.` };
      if (v < 0) return { error: `${LABELS[field]} can't be negative.` };
      if (field === 'quota' && v === 0) return { error: 'Quota must be greater than $0.' };
      return { value: v };
    }
    if (kind === 'whole') {
      const r = C.validateWholeNumber(raw, { min: Number(el.dataset.min), label: el.dataset.label });
      return r.valid ? { value: r.value } : { error: r.error };
    }
    return { value: Number(raw) || 0 };
  }

  function readInputs() {
    const out = {};
    const errors = {};
    for (const f of FIELDS) {
      const r = validate(f);
      if (r.error) {
        errors[f] = r.error;
        // Keep calculating with the last good value while the field shows its error.
        out[f] = lastValid[f] ?? (C.parseCurrency(DEFAULTS[f]) || 0);
      } else {
        out[f] = r.value;
        lastValid[f] = r.value;
      }
    }
    if (!errors.mtd && !errors.qtd && out.mtd > out.qtd) {
      errors.mtd = 'Booked MTD can’t be more than booked QTD. QTD should include this month.';
    }
    const fp = C.fiscalPeriod(new Date(), out.fyStartMonth);
    if (fp.quarterOfHalf === 2 && !errors.htd && !errors.qtd && out.htd < out.qtd) {
      errors.htd = 'Booked HTD can’t be less than booked QTD. HTD should include this quarter.';
    }
    return { inputs: out, errors };
  }

  function showErrors(errors) {
    for (const f of ['annualOte', 'quota', 'mtd', 'qtd', 'cvas', 'cvaTarget', 'htd', 'prevCvas']) {
      const el = document.getElementById(f);
      const box = document.getElementById(`${f}-err`);
      if (errors[f]) {
        el.setAttribute('aria-invalid', 'true');
        box.innerHTML = `${icon('alert', 14)}<span>${esc(errors[f])}</span>`;
        box.hidden = false;
      } else {
        el.removeAttribute('aria-invalid');
        box.hidden = true;
      }
    }
  }

  // ---------- render ----------
  function render() {
    const { inputs, errors } = readInputs();
    showErrors(errors);
    const m = C.computeAll(inputs, new Date());
    const qBook = m.qtd.bookings;
    const fp = m.fiscal;
    const qe = m.projection.whatIf.quarterEnd;
    const me = m.projection.whatIf.monthEnd;

    // Note under OTE
    document.getElementById('annualOte-note').innerHTML =
      `Quarterly variable: <span class="num">${money(m.quarterlyVariable)}</span>`;

    // Period bar
    const fyShort = `FY${String(fp.fiscalYear).slice(-2)}`;
    document.getElementById('periodBar').innerHTML = `
      ${icon('calendar')}
      <span><strong>${fyShort} · Q${fp.fiscalQuarter}</strong> (${fp.quarterMonths[0]}–${fp.quarterMonths[2]})</span>
      <span><strong>Fiscal month ${fp.fiscalMonth}</strong> (${fp.monthName})</span>
      <span class="num">Month day ${fp.daysElapsedMonth}/${fp.daysInMonth}</span>
      <span class="num">Quarter day ${fp.daysElapsedQuarter}/${fp.daysInQuarter}</span>`;

    // Slider ranges follow the quota
    const sb = document.getElementById('extraBookings');
    const sbMax = Math.max(100000, Math.ceil((inputs.quota || 0) / 100000) * 100000);
    const sbStep = Math.max(1000, Math.round(sbMax / 200 / 1000) * 1000);
    if (Number(sb.max) !== sbMax) sb.max = sbMax;
    if (Number(sb.step) !== sbStep) sb.step = sbStep;
    const sc = document.getElementById('extraCvas');
    const scMax = Math.max(100, (inputs.cvaTarget || 50) * 2);
    if (Number(sc.max) !== scMax) sc.max = scMax;
    if (Number(sb.value) !== inputs.extraBookings) sb.value = inputs.extraBookings;
    if (Number(sc.value) !== inputs.extraCvas) sc.value = inputs.extraCvas;
    document.getElementById('extraBookingsOut').textContent = `+${money0(inputs.extraBookings)}`;
    document.getElementById('extraCvasOut').textContent = `+${inputs.extraCvas}`;

    renderCards(m, inputs);
    renderFlash(m, inputs);
    renderGap(m, inputs);
    renderHalf(m, inputs, qe);
    renderAttainment(m);
    renderTierTable(qBook);
    renderCva(m);
    renderProjection(m, fp, me, qe, inputs);
    renderComponentChart(m, qe);
    renderCurve(m, qe);
  }

  function renderCards(m, inputs) {
    const view = state.view;
    document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
    document.getElementById('bookingsPeriod').value = view;
    const secondQ = m.fiscal.quarterOfHalf === 2;
    document.getElementById('mtdGroup').hidden = view !== 'mtd';
    // In the first quarter of a half, half to date is the same as quarter to date.
    document.getElementById('qtdGroup').hidden = !(view === 'qtd' || (view === 'htd' && !secondQ));
    document.getElementById('htdGroup').hidden = !(view === 'htd' && secondQ);
    const qb = m.qtd.bookings;
    const cva = m.qtd.cva;
    const h = computeHalf(m, inputs);
    if (secondQ) {
      document.getElementById('htd-note').innerHTML =
        `${h.prevName}: <span class="num">${money0(h.prev.booked)}</span> · ${h.curName} so far: <span class="num">${money0(h.current.booked)}</span>`;
    }
    if (view === 'htd') {
      renderCardList(halfCards(h));
      return;
    }
    const tierName = C.TIERS[qb.currentTier].name;
    const tierMod = qb.attainment > 1 ? 'success' : 'accent';
    const cards = [];

    if (view === 'mtd') {
      cards.push({
        label: 'Bookings attainment · MTD',
        tip: 'Month-to-date bookings ÷ monthly quota (⅓ of the quarterly quota). Tiers are still set on the quarter.',
        value: pct(m.mtd.attainment),
        cls: m.mtd.attainment >= 1 ? 'c-green' : 'c-blue',
        sub: `<span class="num">${money0(m.mtd.booked)}</span> of <span class="num">${money0(m.mtd.monthlyQuota)}</span>`,
      });
      cards.push({
        label: 'Bookings commission · MTD',
        tip: 'Commission earned by this month’s dollars at their marginal tier rates = commission(QTD) − commission(QTD − MTD).',
        value: money(m.mtd.commission),
        cls: 'c-blue',
        sub: 'Marginal rates on this month’s $',
      });
    } else {
      cards.push({
        label: 'Bookings attainment · QTD',
        tip: 'QTD bookings ÷ quarterly quota.',
        value: pct(qb.attainment),
        cls: qb.attainment >= 1 ? 'c-green' : 'c-blue',
        sub: `${label(tierName, tierMod)} <span class="num">${money0(qb.booked)}</span>`,
      });
      cards.push({
        label: 'Bookings commission · QTD',
        tip: 'Sum of (dollars in each tier × that tier’s rate). See the tier table below.',
        value: money(qb.total),
        cls: 'c-blue',
        sub: '80% component',
      });
    }
    cards.push({
      label: 'CVA attainment · QTD',
      tip: 'CVAs completed ÷ CVA target. CVAs are measured quarterly, so MTD and QTD show the same value.',
      value: pct(cva.attainment),
      cls: 'c-purple',
      sub: `<span class="num">${cva.completed}</span> of <span class="num">${cva.target}</span> ${cva.capped ? label('Capped', 'attention') : ''}`,
    });
    cards.push({
      label: 'CVA payout · QTD',
      tip: `Quarterly variable × 20% × min(attainment, 150%)\n= ${money(m.quarterlyVariable)} × 20% × ${pct(cva.paidAttainment)}`,
      value: money(cva.payout),
      cls: 'c-purple',
      sub: `Max <span class="num">${money0(cva.maxPayout)}</span> at 150%`,
    });
    const combined = C.combinedAttainment(qb.attainment, cva.attainment);
    cards.push({
      label: 'Combined attainment · QTD',
      tip: `Weighted by plan mix: 80% × bookings attainment + 20% × CVA attainment (CVA side capped at 150%)\n= 80% × ${pct(qb.attainment)} + 20% × ${pct(cva.paidAttainment)}`,
      value: pct(combined),
      cls: combined >= 1 ? 'c-green' : '',
      wide: true,
      sub: `<span class="c-blue num">${pct(qb.attainment)}</span> bookings · <span class="c-purple num">${pct(cva.attainment)}</span> CVAs`,
    });
    if (view === 'mtd') {
      cards.push({
        label: 'Total commission · MTD',
        tip: 'Bookings commission earned this month + CVA payout earned so far (CVAs are counted for the whole quarter).',
        value: money(C.round2(m.mtd.commission + cva.payout)),
        total: true,
        sub: `<span class="c-blue num">${money0(m.mtd.commission)}</span> + <span class="c-purple num">${money0(cva.payout)}</span>`,
      });
    } else {
      cards.push({
        label: 'Total quarterly commission',
        tip: 'Bookings commission + CVA payout, quarter to date.',
        value: money(m.qtd.total),
        total: true,
        sub: `<span class="c-blue num">${money0(qb.total)}</span> + <span class="c-purple num">${money0(cva.payout)}</span>`,
      });
    }

    renderCardList(cards);
  }

  function halfCards(h) {
    const split = (a, b, f) =>
      h.hasPrev ? `<span class="num">${f(a)}</span> + <span class="num">${f(b)}</span>` : 'First quarter of the half';
    return [
      {
        label: 'Bookings attainment · HTD',
        tip: 'Booked half to date ÷ half-year quota (2 × quarterly quota).',
        value: pct(h.bookingsAttainment),
        cls: h.bookingsAttainment >= 1 ? 'c-green' : 'c-blue',
        sub: `<span class="num">${money0(h.booked)}</span> of <span class="num">${money0(h.halfQuota)}</span>`,
      },
      {
        label: 'Bookings commission · HTD',
        tip: 'Each quarter’s bookings commission at its own marginal tier rates, added together. Tiers reset every quarter.',
        value: money(h.bookingsCommission),
        cls: 'c-blue',
        sub: split(h.prev.bookingsCommission, h.current.bookingsCommission, money0),
      },
      {
        label: 'CVA attainment · HTD',
        tip: 'CVAs done in the half ÷ half-year CVA target (2 × quarterly target).',
        value: pct(h.cvaAttainment),
        cls: 'c-purple',
        sub: `<span class="num">${h.cvas}</span> of <span class="num">${h.halfCvaTarget}</span>`,
      },
      {
        label: 'CVA payout · HTD',
        tip: 'Each quarter’s CVA payout (capped at 150% per quarter), added together.',
        value: money(h.cvaPayout),
        cls: 'c-purple',
        sub: split(h.prev.cvaPayout, h.current.cvaPayout, money0),
      },
      {
        label: 'Combined attainment · HTD',
        tip: `80% × half-year bookings attainment + 20% × half-year CVA attainment (CVA side capped at 150%)\n= 80% × ${pct(h.bookingsAttainment)} + 20% × ${pct(Math.min(h.cvaAttainment, 1.5))}`,
        value: pct(h.combinedAttainment),
        cls: h.combinedAttainment >= 1 ? 'c-green' : '',
        wide: true,
        sub: `<span class="c-blue num">${pct(h.bookingsAttainment)}</span> bookings · <span class="c-purple num">${pct(h.cvaAttainment)}</span> CVAs`,
      },
      {
        label: 'Total commission · HTD',
        tip: 'Bookings commission + CVA payout for both quarters of the half so far.',
        value: money(h.total),
        total: true,
        sub: `<span class="c-blue num">${money0(h.bookingsCommission)}</span> + <span class="c-purple num">${money0(h.cvaPayout)}</span>`,
      },
    ];
  }

  function renderCardList(cards) {
    document.getElementById('cards').innerHTML = cards
      .map(
        (c, i) => `
      <div class="Box card ${c.total ? 'total' : ''} ${c.wide ? 'wide' : ''}">
        <div class="card-label">${c.label} ${tip(c.tip, i >= 3 ? 'tip-left' : i === 0 ? 'tip-right' : '')}</div>
        <div class="card-value num ${c.cls || ''}">${c.value}</div>
        <div class="card-sub">${c.sub}</div>
      </div>`
      )
      .join('');
  }

  function nextBoundary(att) {
    return C.TIERS.find((t) => t.from > att + 1e-12);
  }

  function renderGap(m, inputs) {
    const qv = (inputs.annualOte || 0) / 4;
    const g = C.gapToTarget({ booked: m.qtd.bookings.booked, quota: inputs.quota, cvas: inputs.cvas, cvaTarget: inputs.cvaTarget, quarterlyVariable: qv });
    const bookings = g.bookingsReached
      ? `<dd>${label('Target reached', 'success')}</dd>`
      : `<dd class="num c-blue gap-big">${money0(g.bookingsRemaining)}</dd>`;
    const cvas = g.cvasReached
      ? `<dd>${label('Target reached', 'success')}</dd>`
      : `<dd class="num c-purple gap-big">${g.cvasRemaining} CVA${g.cvasRemaining === 1 ? '' : 's'}</dd>`;
    document.getElementById('gapPanel').innerHTML = `
      <div class="proj-grid">
        <div>
          <h3>Component 1 · Bookings ${label('80%', 'accent')}</h3>
          <dl class="kv">
            <dt>Still to book this quarter</dt>${bookings}
            <dt>Booked QTD</dt><dd class="num">${money0(m.qtd.bookings.booked)} of ${money0(inputs.quota)}</dd>
            <dt>Commission at 100% ${tip('Quota × 2.5228% (Base rate).')}</dt><dd class="num">${money(g.bookingsCommissionAtTarget)}</dd>
          </dl>
        </div>
        <div>
          <h3>Component 2 · CVAs ${label('20%', 'done')}</h3>
          <dl class="kv">
            <dt>Still to complete this quarter</dt>${cvas}
            <dt>CVAs done</dt><dd class="num">${inputs.cvas} of ${inputs.cvaTarget}</dd>
            <dt>Payout at 100% ${tip('Quarterly variable × 20%.')}</dt><dd class="num">${money(g.cvaPayoutAtTarget)}</dd>
          </dl>
        </div>
      </div>`;
  }

  function computeHalf(m, inputs) {
    const fp = m.fiscal;
    const qLabel = (q, months) => `Q${q} (${months[0]}–${months[2]})`;
    const h = C.halfYear({
      quarterOfHalf: fp.quarterOfHalf,
      quota: inputs.quota,
      cvaTarget: inputs.cvaTarget,
      quarterlyVariable: m.quarterlyVariable,
      prevBooked: Math.max(0, (inputs.htd || 0) - m.qtd.bookings.booked),
      prevCvas: inputs.prevCvas,
      booked: m.qtd.bookings.booked,
      cvas: inputs.cvas,
    });
    h.prevName = qLabel(fp.fiscalQuarter - 1, fp.prevQuarterMonths);
    h.curName = qLabel(fp.fiscalQuarter, fp.quarterMonths);
    return h;
  }

  function renderHalf(m, inputs, qe) {
    const fp = m.fiscal;
    const fyShort = `FY${String(fp.fiscalYear).slice(-2)}`;
    const prevQ = fp.fiscalQuarter - 1;
    document.getElementById('prevQtrGroup').hidden = fp.quarterOfHalf !== 2;
    document.getElementById('prevQtrTitle').textContent = `Q${prevQ} results (${fp.prevQuarterMonths[0]}–${fp.prevQuarterMonths[2]})`;
    document.getElementById('halfTitle').textContent = `Half year · H${fp.fiscalHalf} ${fyShort} (${fp.halfMonths[0]}–${fp.halfMonths[1]})`;

    const h = computeHalf(m, inputs);
    const projected = C.round2(h.prev.bookingsCommission + h.prev.cvaPayout + qe.total);
    document.getElementById('halfBadge').innerHTML = label(`Quarter ${fp.quarterOfHalf} of 2`, 'accent');

    const { prevName, curName } = h;
    const prevRow = (text, v) => (h.hasPrev ? `<dt>${prevName}</dt><dd class="num">${text(v)}</dd>` : '');
    const remaining = (reached, text, cls) => (reached ? `<dd>${label('Target reached', 'success')}</dd>` : `<dd class="num ${cls}">${text}</dd>`);

    document.getElementById('halfPanel').innerHTML = `
      <div class="half-stats">
        <div class="stat">
          <div class="stat-label">Bookings attainment ${tip('Booked in the half ÷ (2 × quarterly quota).', 'tip-right')}</div>
          <div class="stat-value num ${h.bookingsAttainment >= 1 ? 'c-green' : 'c-blue'}">${pct(h.bookingsAttainment)}</div>
          <div class="stat-sub num">${money0(h.booked)} of ${money0(h.halfQuota)}</div>
        </div>
        <div class="stat">
          <div class="stat-label">CVA attainment ${tip('CVAs done in the half ÷ (2 × quarterly CVA target).')}</div>
          <div class="stat-value num c-purple">${pct(h.cvaAttainment)}</div>
          <div class="stat-sub num">${h.cvas} of ${h.halfCvaTarget}</div>
        </div>
        <div class="stat">
          <div class="stat-label">Combined attainment ${tip('80% × half-year bookings attainment + 20% × half-year CVA attainment (CVA side capped at 150%).', 'tip-left')}</div>
          <div class="stat-value num ${h.combinedAttainment >= 1 ? 'c-green' : ''}">${pct(h.combinedAttainment)}</div>
          <div class="stat-sub">Weighted 80 / 20</div>
        </div>
      </div>
      <div class="proj-grid">
        <div>
          <h3>Component 1 · Bookings ${label('80%', 'accent')}</h3>
          <dl class="kv">
            <dt>Still to book this half</dt>${remaining(h.bookingsRemaining <= 0, money0(h.bookingsRemaining), 'c-blue gap-big')}
            ${prevRow(money0, h.prev.booked)}
            <dt>${curName} so far</dt><dd class="num">${money0(h.current.booked)}</dd>
            <dt>Commission in the half ${tip('Each quarter’s bookings commission at its own marginal tier rates, added together.')}</dt><dd class="num">${money(h.bookingsCommission)}</dd>
          </dl>
        </div>
        <div>
          <h3>Component 2 · CVAs ${label('20%', 'done')}</h3>
          <dl class="kv">
            <dt>Still to complete this half</dt>${remaining(h.cvasRemaining <= 0, `${h.cvasRemaining} CVA${h.cvasRemaining === 1 ? '' : 's'}`, 'c-purple gap-big')}
            ${prevRow(String, h.prev.cvas)}
            <dt>${curName} so far</dt><dd class="num">${h.current.cvas}</dd>
            <dt>Payout in the half ${tip('Each quarter’s CVA payout (capped at 150% per quarter), added together.')}</dt><dd class="num">${money(h.cvaPayout)}</dd>
          </dl>
        </div>
      </div>
      <dl class="kv" style="margin-top: 16px">
        <dt class="total-row">Total commission this half ${tip(h.hasPrev ? `${prevName} commission + ${curName} commission to date.` : 'Only the first quarter of this half has started.')}</dt>
        <dd class="total-row num c-green">${money(h.total)}</dd>
        <dt>Projected at half-year end ${tip(`${h.hasPrev ? prevName + ' commission + ' : ''}${curName} projected at the current run-rate, including what-ifs.${h.hasPrev ? '' : ' The second quarter isn’t included yet.'}`)}</dt>
        <dd class="num">${money(projected)}</dd>
      </dl>`;
  }

  function renderFlash(m, inputs) {
    const qb = m.qtd.bookings;
    const next = nextBoundary(qb.attainment);
    let html = '';
    if (next && inputs.quota > 0) {
      const gap = next.from * inputs.quota - qb.booked;
      const near = next.from - qb.attainment <= 0.05;
      const extra = next.name === 'Tier 5' ? ' (Tier 5’s rate is intentionally lower than Tier 4’s)' : '';
      html = `<div class="flash ${near ? 'flash-warn' : 'flash-success'}">${icon(near ? 'alert' : 'goal')}
        <span><strong class="num">${money0(gap)}</strong> to reach <strong>${next.name}</strong> (${pct(next.from, 0)} of quota). Dollars above it earn <span class="num">${rate(next.rate)}</span>${extra}.</span></div>`;
    }
    document.getElementById('flash').innerHTML = html;
  }

  function renderAttainment(m) {
    const att = m.qtd.bookings.attainment;
    const proj = m.projection.whatIf.quarterEnd.bookings.attainment;
    const scale = Math.max(2, Math.ceil((Math.max(att, proj) + 0.1) * 10) / 10);
    const x = (v) => `${Math.min(100, (v / scale) * 100)}%`;
    const tier = C.TIERS[m.qtd.bookings.currentTier];
    document.getElementById('tierBadge').innerHTML = label(tier.name + ' · ' + rate(tier.rate), att > 1 ? 'success' : 'accent');

    const blueEnd = Math.min(att, 1);
    let fills = `<span class="fill-blue" style="left:0;width:${x(blueEnd)}"></span>`;
    if (att > 1) fills += `<span class="fill-green" style="left:${x(1)};width:calc(${x(att)} - ${x(1)})"></span>`;
    if (proj > att) fills += `<span class="fill-ghost" style="left:${x(att)};width:calc(${x(proj)} - ${x(att)})"></span>`;

    const markers = C.TIERS.slice(1)
      .map((t) => {
        const near = att < t.from && t.from - att <= 0.05;
        return `<div class="marker ${near ? 'near' : ''}" style="left:${x(t.from)}">
          <span class="marker-label num">${pct(t.from, 0)}</span>
          <span class="marker-tier">${t.name.replace('Tier ', 'T')}</span>
        </div>`;
      })
      .join('');

    document.getElementById('attainmentChart').innerHTML = `
      <div class="progress-wrap" role="img" aria-label="Bookings attainment ${pct(att)}; projected quarter end ${pct(proj)}">
        <div class="progress">${fills}</div>
        ${markers}
        <span class="pin" style="left:${x(att)}" title="Now: ${pct(att)}"></span>
        ${proj > att ? `<span class="pin projected" style="left:${x(proj)}" title="Projected: ${pct(proj)}"></span>` : ''}
      </div>
      <div class="legend">
        <span><i style="background:var(--blue)"></i>To quota</span>
        <span><i style="background:var(--green)"></i>Above 100%</span>
        <span><i class="fill-ghost" style="background:repeating-linear-gradient(45deg,transparent 0 3px,var(--muted) 3px 4px)"></i>Projected quarter end</span>
        <span class="num" style="margin-left:auto">Now <strong style="color:var(--fg)">${pct(att)}</strong> · Projected <strong style="color:var(--fg)">${pct(proj)}</strong></span>
      </div>`;
  }

  function renderTierTable(b) {
    const rows = b.tiers
      .map((t) => {
        const fromPct = t.index === 0 ? '0.00%' : `${(t.from * 100 + 0.01).toFixed(2)}%`;
        const toPct = t.to === Infinity ? '+' : `–${(t.to * 100).toFixed(2)}%`;
        const usdRange = t.to === Infinity ? `${money0(t.fromUsd)}+` : `${money0(t.fromUsd)} – ${money0(t.toUsd)}`;
        const isCur = t.index === b.currentTier && b.booked > 0;
        return `<tr class="${isCur ? 'current' : ''} ${t.dollars === 0 ? 'empty' : ''}">
          <td>${label(t.name, isCur ? (t.index > 0 ? 'success' : 'accent') : '')}</td>
          <td class="num">${fromPct}${toPct}</td>
          <td class="num">${usdRange}</td>
          <td class="num">${money(t.dollars)}</td>
          <td class="num">${rate(t.rate)}</td>
          <td class="num">${money(t.commission)}</td>
        </tr>`;
      })
      .join('');
    document.getElementById('tierTable').innerHTML = `
      <table>
        <thead><tr>
          <th scope="col">Tier</th><th scope="col">% to quota</th><th scope="col">$ range</th>
          <th scope="col">$ in tier</th><th scope="col">Rate</th><th scope="col">Commission</th>
        </tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr>
          <td>Total</td><td class="num">${pct(b.attainment)}</td><td></td>
          <td class="num">${money(b.booked)}</td><td></td>
          <td class="num c-blue">${money(b.total)}</td>
        </tr></tfoot>
      </table>`;
  }

  function renderCva(m) {
    const c = m.qtd.cva;
    const scale = Math.max(1.6, Math.ceil((c.attainment + 0.1) * 10) / 10);
    const x = (v) => `${Math.min(100, (v / scale) * 100)}%`;
    document.getElementById('cvaBadge').innerHTML = c.capped ? label(`${icon('alert', 12)} Capped at 150%`, 'attention') : label(pct(c.attainment, 0), 'done');
    document.getElementById('cvaPanel').innerHTML = `
      <div class="progress-wrap" role="img" aria-label="CVA attainment ${pct(c.attainment)}">
        <div class="progress"><span class="fill-purple" style="left:0;width:${x(c.attainment)}"></span></div>
        <div class="marker" style="left:${x(1)}"><span class="marker-label num">100%</span><span class="marker-tier">Target</span></div>
        <div class="marker ${c.capped ? 'near' : ''}" style="left:${x(1.5)}"><span class="marker-label num">150%</span><span class="marker-tier">Cap</span></div>
      </div>
      <dl class="kv">
        <dt>CVAs completed ÷ target ${tip('CVA attainment = CVAs completed ÷ CVA target.')}</dt>
        <dd class="num">${c.completed} ÷ ${c.target} = <span class="c-purple">${pct(c.attainment)}</span></dd>
        <dt>Quarterly variable × 20% ${tip('Annual OTE variable ÷ 4, then the 20% CVA weighting. This is the payout at 100% attainment.')}</dt>
        <dd class="num">${money(m.quarterlyVariable)} × 20% = ${money(m.cvaTargetPayout)}</dd>
        <dt>Paid attainment ${tip('Attainment used for payout: min(attainment, 150%).')}</dt>
        <dd class="num">${pct(c.paidAttainment)} ${c.capped ? label('Capped', 'attention') : ''}</dd>
        <dt class="total-row">CVA payout</dt>
        <dd class="total-row num c-purple">${money(c.payout)}</dd>
      </dl>`;
  }

  function delta(now, base) {
    const d = Math.round((now - base) * 100) / 100;
    return d > 0 ? `<div class="delta num">+${money(d)} from what-ifs</div>` : '';
  }

  function renderProjection(m, fp, me, qe, inputs) {
    const base = m.projection.baseline;
    const capM = me.cva.capped ? label('Capped', 'attention') : '';
    const capQ = qe.cva.capped ? label('Capped', 'attention') : '';
    document.getElementById('projection').innerHTML = `
      <div class="proj-grid">
        <div class="proj-col">
          <h3>Month end ${label(`FM${fp.fiscalMonth} · ${fp.monthName}`, 'accent')}</h3>
          <dl class="kv">
            <dt>Projected month bookings ${tip(`MTD ÷ ${fp.daysElapsedMonth} days elapsed × ${fp.daysInMonth} days in month${inputs.extraBookings ? ' + what-if' : ''}.`)}</dt>
            <dd class="num">${money0(me.monthBooked)}</dd>
            <dt>Quarter bookings at month end</dt><dd class="num">${money0(me.qtdBooked)}</dd>
            <dt>Attainment</dt><dd class="num">${pct(me.bookings.attainment)}</dd>
            <dt>Bookings commission</dt><dd class="num c-blue">${money(me.bookings.total)}</dd>
            <dt>Earned in month ${tip('Bookings commission attributable to this month’s dollars at their marginal rates.')}</dt><dd class="num">${money(me.monthCommission)}</dd>
            <dt>CVAs at month end ${tip(`QTD CVAs ÷ ${fp.daysElapsedQuarter} quarter days elapsed × ${fp.quarterDaysToMonthEnd} quarter days to month end.`)}</dt>
            <dd class="num">${one(me.cvas)} ${capM}</dd>
            <dt>CVA payout</dt><dd class="num c-purple">${money(me.cva.payout)}</dd>
            <dt class="total-row">Total commission (QTD)</dt>
            <dd class="total-row"><span class="proj-total num">${money(me.total)}</span>${delta(me.total, base.monthEnd.total)}</dd>
          </dl>
        </div>
        <div class="proj-col">
          <h3>Quarter end ${label(`${'FY' + String(fp.fiscalYear).slice(-2)} Q${fp.fiscalQuarter}`, 'accent')}</h3>
          <dl class="kv">
            <dt>Projected bookings ${tip(`QTD ÷ ${fp.daysElapsedQuarter} days elapsed × ${fp.daysInQuarter} days in quarter${inputs.extraBookings ? ' + what-if' : ''}.`)}</dt>
            <dd class="num">${money0(qe.qtdBooked)}</dd>
            <dt>Attainment</dt><dd class="num">${pct(qe.bookings.attainment)}</dd>
            <dt>Tier reached</dt><dd>${label(C.TIERS[qe.bookings.currentTier].name, qe.bookings.attainment > 1 ? 'success' : 'accent')}</dd>
            <dt>Bookings commission</dt><dd class="num c-blue">${money(qe.bookings.total)}</dd>
            <dt>Projected CVAs ${tip(`QTD CVAs ÷ ${fp.daysElapsedQuarter} days elapsed × ${fp.daysInQuarter} days in quarter${inputs.extraCvas ? ' + what-if' : ''}.`, 'tip-left')}</dt>
            <dd class="num">${one(qe.cvas)} ${capQ}</dd>
            <dt>CVA payout</dt><dd class="num c-purple">${money(qe.cva.payout)}</dd>
            <dt class="total-row">Total quarterly commission</dt>
            <dd class="total-row"><span class="proj-total num">${money(qe.total)}</span>${delta(qe.total, base.quarterEnd.total)}</dd>
          </dl>
        </div>
      </div>`;
  }

  // ---------- SVG charts ----------
  function niceStep(max, ticks = 4) {
    if (max <= 0) return 1;
    const raw = max / ticks;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / mag;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
  }

  function renderComponentChart(m, qe) {
    const rows = [
      { name: 'QTD actual', b: m.qtd.bookings.total, c: m.qtd.cva.payout },
      { name: 'Projected Q end', b: qe.bookings.total, c: qe.cva.payout },
    ];
    const W = 520, H = 190, L = 112, R = 24, T = 12, rowH = 56, barH = 28;
    const max = Math.max(1, ...rows.map((r) => r.b + r.c));
    const step = niceStep(max);
    const top = Math.ceil(max / step) * step;
    const sx = (v) => L + (v / top) * (W - L - R);
    let svg = '';
    for (let v = 0; v <= top + 1e-6; v += step) {
      svg += `<line class="grid" x1="${sx(v)}" x2="${sx(v)}" y1="${T}" y2="${T + rows.length * rowH}"/>`;
      svg += `<text x="${sx(v)}" y="${T + rows.length * rowH + 16}" text-anchor="middle">${usdCompact.format(v)}</text>`;
    }
    rows.forEach((r, i) => {
      const y = T + i * rowH + (rowH - barH) / 2;
      svg += `<text x="${L - 10}" y="${y + barH / 2 + 4}" text-anchor="end">${r.name}</text>`;
      svg += `<rect class="s-blue" x="${sx(0)}" y="${y}" width="${Math.max(0, sx(r.b) - sx(0))}" height="${barH}" rx="3"><title>Bookings: ${money(r.b)}</title></rect>`;
      svg += `<rect class="s-purple" x="${sx(r.b)}" y="${y}" width="${Math.max(0, sx(r.b + r.c) - sx(r.b))}" height="${barH}" rx="3"><title>CVA: ${money(r.c)}</title></rect>`;
      const total = r.b + r.c;
      const tx = sx(total) + 6;
      const inside = tx > W - 70;
      svg += `<text class="label-strong" x="${inside ? sx(total) - 6 : tx}" y="${y + barH / 2 + 4}" text-anchor="${inside ? 'end' : 'start'}" ${inside ? 'style="fill:#fff"' : ''}>${money0(total)}</text>`;
    });
    document.getElementById('componentChart').innerHTML = `
      <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Commission by component">${svg}</svg>
      <div class="legend" style="margin-top:8px">
        <span><i style="background:var(--blue)"></i>Bookings <span class="num">${money0(m.qtd.bookings.total)}</span></span>
        <span><i style="background:var(--purple)"></i>CVA <span class="num">${money0(m.qtd.cva.payout)}</span></span>
        <span>Bookings share <span class="num">${m.qtd.total > 0 ? pct(m.qtd.bookings.total / m.qtd.total, 0) : '—'}</span></span>
      </div>`;
  }

  let curveCtx = null;
  function renderCurve(m, qe) {
    const quota = m.inputs.quota;
    const att = m.qtd.bookings.attainment;
    const proj = qe.bookings.attainment;
    const cvaNow = m.qtd.cva.payout;
    const xMax = Math.max(2.2, Math.ceil((Math.max(att, proj) + 0.1) * 10) / 10);
    const W = 520, H = 260, L = 60, R = 16, T = 16, B = 34;
    const f = (a) => C.bookingsCommission(a * quota, quota).total;
    const yTopRaw = f(xMax) + cvaNow;
    const step = niceStep(Math.max(1, yTopRaw));
    const yTop = Math.ceil(yTopRaw / step) * step || 1;
    const sx = (a) => L + (a / xMax) * (W - L - R);
    const sy = (v) => T + (1 - v / yTop) * (H - T - B);

    let svg = '';
    for (let v = 0; v <= yTop + 1e-6; v += step) {
      svg += `<line class="grid" x1="${L}" x2="${W - R}" y1="${sy(v)}" y2="${sy(v)}"/>`;
      svg += `<text x="${L - 8}" y="${sy(v) + 4}" text-anchor="end">${usdCompact.format(v)}</text>`;
    }
    C.TIERS.slice(1).forEach((t) => {
      svg += `<line class="tier-line" x1="${sx(t.from)}" x2="${sx(t.from)}" y1="${T}" y2="${H - B}"/>`;
      svg += `<text x="${sx(t.from)}" y="${H - B + 14}" text-anchor="middle">${pct(t.from, 0)}</text>`;
    });
    svg += `<text x="${sx(0)}" y="${H - B + 14}" text-anchor="middle">0%</text>`;
    svg += `<line class="axis" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/>`;
    svg += `<text x="${(L + W - R) / 2}" y="${H - 4}" text-anchor="middle">Bookings attainment</text>`;

    // Piecewise linear: vertices at tier boundaries are exact.
    const pts = [0, 1, 1.2, 1.4, 1.6, 1.8, xMax].filter((a) => a <= xMax);
    const path = (arr, off = 0) => arr.map((a, i) => `${i ? 'L' : 'M'}${sx(a).toFixed(1)},${sy(f(a) + off).toFixed(1)}`).join('');
    svg += `<path class="area-blue" d="${path([0, 1])}L${sx(1)},${sy(0)}L${sx(0)},${sy(0)}Z"/>`;
    svg += `<path class="line-blue" d="${path([0, 1])}"/>`;
    svg += `<path class="line-green" d="${path(pts.filter((a) => a >= 1))}"/>`;
    if (cvaNow > 0) svg += `<path class="line-purple" d="${path(pts, cvaNow)}"/>`;
    if (proj > att + 1e-9) {
      svg += `<circle class="dot-proj" cx="${sx(proj)}" cy="${sy(f(proj))}" r="6"><title>Projected quarter end: ${pct(proj)} → ${money(f(proj))}</title></circle>`;
    }
    svg += `<circle class="dot-current" cx="${sx(att)}" cy="${sy(f(att))}" r="6"><title>Now: ${pct(att)} → ${money(f(att))}</title></circle>`;
    svg += `<text class="label-strong halo" x="${sx(att) + (sx(att) > W - 120 ? -10 : 10)}" y="${sy(f(att)) - 10}" text-anchor="${sx(att) > W - 120 ? 'end' : 'start'}">You · ${money0(f(att))}</text>`;
    svg += `<line class="hover-line" id="curveHover" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/>`;

    const box = document.getElementById('curveChart');
    box.innerHTML = `
      <svg class="chart" id="curveSvg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Payout curve: bookings commission versus attainment. You are at ${pct(att)}.">${svg}</svg>
      <div class="chart-tip num" id="curveTip" hidden></div>
      <div class="legend" style="margin-top:8px">
        <span><i style="background:var(--blue)"></i>Bookings to 100%</span>
        <span><i style="background:var(--green)"></i>Above 100%</span>
        ${cvaNow > 0 ? '<span><i style="background:var(--purple)"></i>+ current CVA payout</span>' : ''}
        <span><i class="dot" style="background:var(--fg)"></i>Now</span>
        ${proj > att + 1e-9 ? '<span><i class="dot" style="border:2px solid var(--fg);background:transparent"></i>Projected</span>' : ''}
      </div>`;
    curveCtx = { W, L, R, xMax, sx, sy, f, cvaNow };
  }

  function onCurveMove(e) {
    const svg = document.getElementById('curveSvg');
    if (!svg || !curveCtx) return;
    const r = svg.getBoundingClientRect();
    const k = r.width / curveCtx.W;
    const vx = (e.clientX - r.left) / k;
    const tipEl = document.getElementById('curveTip');
    const line = document.getElementById('curveHover');
    if (vx < curveCtx.L || vx > curveCtx.W - curveCtx.R) {
      tipEl.hidden = true;
      line.setAttribute('visibility', 'hidden');
      return;
    }
    const a = ((vx - curveCtx.L) / (curveCtx.W - curveCtx.L - curveCtx.R)) * curveCtx.xMax;
    const v = curveCtx.f(a);
    line.setAttribute('x1', vx);
    line.setAttribute('x2', vx);
    line.setAttribute('visibility', 'visible');
    const box = document.getElementById('curveChart').getBoundingClientRect();
    tipEl.style.left = `${r.left - box.left + vx * k}px`;
    tipEl.style.top = `${r.top - box.top + curveCtx.sy(v) * k}px`;
    tipEl.innerHTML = `${pct(a, 1)} → ${money0(v)}${curveCtx.cvaNow > 0 ? ` (+CVA ${money0(v + curveCtx.cvaNow)})` : ''}`;
    tipEl.hidden = false;
  }

  // ---------- wiring ----------
  function syncFieldsFromState() {
    for (const f of FIELDS) {
      const el = document.getElementById(f);
      if (!el) continue;
      el.value = el.dataset.kind === 'currency' ? formatCurrencyInput(state[f]) : state[f];
    }
  }

  function formatCurrencyInput(raw) {
    const v = C.parseCurrency(raw);
    if (Number.isNaN(v) || v < 0 || String(raw).trim() === '') return raw;
    return plain.format(v);
  }

  function applyTheme() {
    document.documentElement.dataset.theme = state.theme;
    document.getElementById('themeIcon').innerHTML = icon(state.theme === 'dark' ? 'sun' : 'moon');
    document.getElementById('themeToggle').setAttribute('aria-label', `Switch to ${state.theme === 'dark' ? 'light' : 'dark'} mode`);
  }

  function init() {
    // Static icons and tooltips declared in HTML.
    document.querySelectorAll('[data-icon]').forEach((el) => {
      el.outerHTML = icon(el.dataset.icon, Number(el.dataset.size) || 16, el.className);
    });
    document.querySelectorAll('span[data-tip]').forEach((el) => {
      el.outerHTML = tip(el.dataset.tip, el.className);
    });

    const sel = document.getElementById('fyStartMonth');
    sel.innerHTML = FULL_MONTHS.map((n, i) => `<option value="${i}">${n}</option>`).join('');

    syncFieldsFromState();
    applyTheme();

    document.getElementById('inputsForm').addEventListener('submit', (e) => e.preventDefault());
    for (const f of FIELDS) {
      const el = document.getElementById(f);
      const evt = el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(evt, () => {
        state[f] = el.value;
        save();
        render();
      });
      if (el.dataset.kind === 'currency') {
        el.addEventListener('blur', () => {
          el.value = formatCurrencyInput(el.value);
          state[f] = el.value;
          save();
        });
      }
    }

    document.querySelectorAll('[data-view]').forEach((b) =>
      b.addEventListener('click', () => {
        state.view = b.dataset.view;
        save();
        render();
      })
    );

    document.getElementById('bookingsPeriod').addEventListener('change', (e) => {
      state.view = e.target.value;
      save();
      render();
    });

    document.getElementById('themeToggle').addEventListener('click', () => {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
      save();
      applyTheme();
    });

    document.getElementById('clearWhatIf').addEventListener('click', () => {
      state.extraBookings = '0';
      state.extraCvas = '0';
      syncFieldsFromState();
      save();
      render();
    });

    document.getElementById('resetBtn').addEventListener('click', () => {
      if (!confirm('Reset all inputs to their defaults? Your saved values will be cleared.')) return;
      const theme = state.theme;
      state = { ...DEFAULTS, theme };
      for (const k of Object.keys(lastValid)) delete lastValid[k];
      save();
      syncFieldsFromState();
      render();
    });

    const curve = document.getElementById('curveChart');
    curve.addEventListener('mousemove', onCurveMove);
    curve.addEventListener('mouseleave', () => {
      const t = document.getElementById('curveTip');
      if (t) t.hidden = true;
      const l = document.getElementById('curveHover');
      if (l) l.setAttribute('visibility', 'hidden');
    });

    render();
  }

  init();
})();
