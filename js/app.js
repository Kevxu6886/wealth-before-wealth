/* Page logic: language switch and the calculator. Uses LCFPEngine, LCFPBaseCase, LCFPi18n. */
(function () {
  'use strict';

  var E = window.LCFPEngine;
  var BASE = window.LCFPBaseCase;
  var I18N = window.LCFPi18n;
  var A = window.LCFPAssumptions;
  var HORIZON = BASE.horizon;

  /* ---------- Language ---------- */

  var lang = pickLanguage();

  function pickLanguage() {
    try {
      var saved = window.localStorage.getItem('lcfp-lang');
      if (saved === 'zh' || saved === 'en') return saved;
    } catch (e) { /* storage unavailable */ }
    var nav = (navigator.language || 'zh').toLowerCase();
    return nav.indexOf('zh') === 0 ? 'zh' : 'en';
  }

  function t(key, vars) {
    var table = I18N.STRINGS[lang] || I18N.STRINGS.zh;
    // Singular forms ("1 month late") live under key + '.one'.
    if (vars && vars.n === 1 && table[key + '.one'] != null) key = key + '.one';
    var text = table[key];
    if (text == null) text = I18N.STRINGS.zh[key];
    if (text == null) return key;
    return typeof text === 'string' ? I18N.format(text, vars) : text;
  }

  function applyLanguage() {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    document.title = t('meta.title');
    each('[data-i18n]', function (el) { el.textContent = t(el.getAttribute('data-i18n')); });
    // These strings are fixed text from i18n.js, never user input.
    each('[data-i18n-html]', function (el) { el.innerHTML = t(el.getAttribute('data-i18n-html')); });
    each('[data-i18n-aria]', function (el) { el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria'))); });
    each('[data-i18n-placeholder]', function (el) { el.setAttribute('placeholder', t(el.getAttribute('data-i18n-placeholder'))); });
    each('[data-i18n-list]', function (el) {
      var items = t(el.getAttribute('data-i18n-list'));
      el.textContent = '';
      (items || []).forEach(function (item) {
        var li = document.createElement('li');
        li.textContent = item;
        el.appendChild(li);
      });
    });
    if (specs) { buildGoalRows(); buildDebtRows(); fillGoalSelects(); renderValues(); if (values.length) applyValues(false); else $('val-out').textContent = t('val.none'); }
    render();
    document.dispatchEvent(new CustomEvent('lcfp:lang', { detail: { lang: lang } }));
  }

  function each(selector, fn) {
    Array.prototype.forEach.call(document.querySelectorAll(selector), fn);
  }

  /* ---------- Formatting ---------- */

  var moneyFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function money(x) { return moneyFmt.format(Math.round(x)); }
  // Very large figures in the summary cards are shortened so they fit.
  function bigMoney(x) {
    var a = Math.abs(x);
    if (a >= 1e9) return (x < 0 ? '−' : '') + '$' + (a / 1e9).toFixed(2) + 'B';
    if (a >= 1e7) return (x < 0 ? '−' : '') + '$' + (a / 1e6).toFixed(1) + 'M';
    return money(x);
  }
  function signedMoney(x) { return (x > 0 ? '+' : x < 0 ? '−' : '') + money(Math.abs(x)); }
  // A ratio over zero income has no value; say so instead of printing Infinity.
  function pct(x) {
    if (x == null) return '—';
    if (!isFinite(x)) return t('m.noIncome');
    return (x * 100).toFixed(1) + '%';
  }
  function monthText(m) { return m == null ? '—' : t('month', { m: m }); }

  /* ---------- State ---------- */

  // specs: what the user edits (one per goal row). goals: the engine goals
  // built from them on every render (methodology § 4: templates are only
  // combinations of mechanisms).
  var specs;
  var goals;
  var debts;
  var nextId = 1;
  var lastRun = null;     // the latest valid calculation, for the report and the review
  var applied = [];       // options the user tried, in order (CFP step 4)
  var values = [];        // the values picked in the step-2 exercise
  var review = null;      // a saved plan loaded for review (CFP step 7)
  var MAX_GOALS = 10;
  var MAX_DEBTS = 6;
  var $ = function (id) { return document.getElementById(id); };

  var FIELDS = [
    { id: 'f-income', get: function (p) { return p.monthlyIncome; }, set: function (p, v) { p.monthlyIncome = v; } },
    { id: 'f-essentials', get: function (p) { return p.essentialExpenses; }, set: function (p, v) { p.essentialExpenses = v; } },
    { id: 'f-debt', get: function (p) { return p.debtPayment; }, set: function (p, v) { p.debtPayment = v; } },
    { id: 'f-savings', get: function (p) { return p.savings; }, set: function (p, v) { p.savings = v; } },
    { id: 'f-emergency', get: function (p) { return p.emergencyMonths; }, set: function (p, v) { p.emergencyMonths = v; } },
    { id: 'f-parents', get: function (p) { return p.commitments[0].amount; }, set: function (p, v) { p.commitments[0].amount = v; } },
    { id: 'f-parents-start', get: function (p) { return p.commitments[0].startMonth; }, set: function (p, v) { p.commitments[0].startMonth = clampMonth(v); } },
    { id: 'f-growth', get: function (p) { return p.incomeGrowth * 100; }, set: function (p, v) { p.incomeGrowth = v / 100; } },
    { id: 'f-rate', get: function (p) { return p.annualRate * 100; }, set: function (p, v) { p.annualRate = v / 100; } },
    { id: 'f-ess-growth', get: function (p) { return (p.essentialGrowth || 0) * 100; }, set: function (p, v) { p.essentialGrowth = v / 100; } },
    // Optional facts (audit 2026-12-06): blank means "not given".
    { id: 'f-gross', optional: 'grossMonthlyIncome', get: function (p) { return p.grossMonthlyIncome; }, set: function (p, v) { p.grossMonthlyIncome = v; } },
    { id: 'f-rent', optional: 'rentInEssentials', get: function (p) { return p.rentInEssentials; }, set: function (p, v) { p.rentInEssentials = v; } },
    { id: 'f-transport', optional: 'transportInEssentials', get: function (p) { return p.transportInEssentials; }, set: function (p, v) { p.transportInEssentials = v; } },
    { id: 'f-card-rate', optional: 'shortfallRate', get: function (p) { return p.shortfallRate == null ? null : p.shortfallRate * 100; }, set: function (p, v) { p.shortfallRate = v / 100; } }
  ];

  // Assumption values in the reader's terms, never the internal id or unit string (Gemini UI-03).
  function asmValue(a) {
    if (/^share/.test(a.unit)) return (a.value * 100).toFixed(2).replace(/\.?0+$/, '') + '%' + (/year/.test(a.unit) ? t('asm.perYear') : '');
    if (/^USD per year/.test(a.unit)) return money(a.value) + t('asm.perYear');
    if (/^USD per mile/.test(a.unit)) return '$' + a.value.toFixed(3) + t('asm.perMile');
    if (/^miles per year/.test(a.unit)) return t('asm.miles', { n: a.value.toLocaleString('en-US') });
    if (/^months/.test(a.unit)) return t('m.months', { n: a.value });
    return String(a.value);
  }
  // C-26: every module shows net worth through the same view.
  function netText(res, at) {
    var v = E.netWorthView(res, at);
    return v.complete ? money(v.value) : t('nw.known', { x: money(v.value) });
  }
  function affordText(a) {
    if (!a) return '—';
    if (a.level === 'unaffordable') return a.addedShortfall > 0.5 ? t('aff.unaffordable', { x: money(a.addedShortfall) }) : t('aff.unaffordableLate');
    if (a.level === 'strained') return a.othersLater.length ? t('aff.strainedGoals', { list: a.othersLater.map(goalName).join(lang === 'zh' ? '、' : ', ') }) : t('aff.strainedReserve');
    return t('aff.' + a.level);
  }
  // Chinese runs a goal name straight into its status; English needs a space.
  function gap() { return lang === 'zh' ? '' : ' '; }
  // BUG-18: the target, and whether the plan actually fills it.
  function reserveLine(risk) {
    if (!risk.reserveTargetOk) return t('cur.reserveLow', { n: fmtMonths(risk.reserveMonths), min: risk.reserveMin });
    if (!risk.reserveFilled) return t('cur.reserveUnfunded', { n: fmtMonths(risk.reserveMonths), x: money(risk.reserveNow) });
    if (!risk.reserveKept) return t('cur.reserveBehind', { n: fmtMonths(risk.reserveMonths), m: risk.reserveShortMonth });
    var base = t('cur.reserveOk', { n: fmtMonths(risk.reserveMonths), min: risk.reserveMin });
    return risk.reserveFundedMonth > 0 ? base + ' ' + t('cur.reserveFundedAt', { m: risk.reserveFundedMonth, x: money(risk.reserveNow) }) : base;
  }
  function fmtMonths(n) { return Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1); }
  function clampMonth(m) { return Math.min(HORIZON, Math.max(1, Math.round(m) || 1)); }
  // Inputs are validated before every calculation, so here a value is a number.
  function num(el) {
    var v = parseFloat(el.value);
    return isFinite(v) ? v : 0;
  }

  /* ---------- Input validation (audit: no silent zeros, no silent clamping) ---------- */

  var MONEY_MONTH = { min: 0, max: 1000000 };
  var RULES = {
    'f-income': MONEY_MONTH,
    'f-essentials': MONEY_MONTH,
    'f-debt': MONEY_MONTH,
    'f-savings': { min: 0, max: 100000000 },
    'f-emergency': { min: 0, max: 24, int: true },
    'f-parents': MONEY_MONTH,
    'f-parents-start': { min: 1, max: HORIZON, int: true },
    'f-growth': { min: -50, max: 50 },
    'f-rate': { min: 0, max: 20 },
    'f-gross': { min: 0, max: 1000000, optional: true },
    'f-rent': { min: 0, max: 1000000, optional: true },
    'f-transport': { min: 0, max: 1000000, optional: true },
    'f-card-rate': { min: 0, max: 60, optional: true },
    'car-dep': { min: 0, max: 60 },
    'impact-month': { min: 1, max: HORIZON, int: true },
    'impact-amount': { min: 0, max: 100000000 },
    'car-down': { min: 0, max: 100 },
    'car-apr': { min: 0, max: 40, optional: true },
    'car-tax': { min: 0, max: 20 },
    'car-own': { min: 0, max: 10000 },
    'car-transit': { min: 0, max: 5000 },
    'car-stress': { min: 0, max: 12, int: true },
    'f-ess-growth': { min: -10, max: 20 },
    'debt-extra': { min: 0, max: 100000 },
    'debt-start': { min: 0, max: 24, int: true },
    'st-months': { min: 0, max: 24, int: true },
    'st-start': { min: 1, max: HORIZON, int: true },
    'st-shock': { min: 0, max: 10000000 },
    'st-shock-month': { min: 1, max: HORIZON, int: true }
  };
  var BIG = { min: 0, max: 100000000 };
  var MONTHS = { min: 1, max: HORIZON, int: true };
  var GOAL_RULES = {
    amount: BIG, month: MONTHS,
    // template details; optional ones may be left blank
    monthly: { min: -100000, max: 100000 }, supportMonthly: { min: 0, max: 100000 }, duration: { min: 1, max: HORIZON, int: true, optional: true },
    useMonth: { min: 1, max: HORIZON, int: true, optional: true },
    months: { min: 1, max: 72, int: true }, studyIncome: MONEY_MONTH, postIncome: { min: 0, max: 1000000, optional: true },
    loanAmount: BIG, loanRate: { min: 0, max: 40 }, loanTerm: { min: 1, max: 360, int: true }, graceMonths: { min: 0, max: 36, int: true },
    downPct: { min: 0, max: 100 }, closingPct: { min: 0, max: 20 }, rate: { min: 0, max: 40 }, term: { min: 1, max: 480, int: true },
    rent: MONEY_MONTH, ownership: MONEY_MONTH, appreciation: { min: -20, max: 20 }, sellPct: { min: 0, max: 20 },
    incomeAmount: { min: 0, max: 1000000, optional: true }, incomeMonths: { min: 1, max: HORIZON, int: true, optional: true },
    assetValue: { min: 0, max: 100000000, optional: true }, assetGrowth: { min: -50, max: 20 },
    balance: BIG, apr: { min: 0, max: 60 }, minPayment: MONEY_MONTH
  };

  function ruleFor(el) {
    return RULES[el.id] || (el.dataset.field ? GOAL_RULES[el.dataset.field] : null);
  }

  function inputError(el) {
    var rule = ruleFor(el);
    if (!rule) return null;
    var raw = String(el.value).trim();
    if (raw === '' && el.validity && el.validity.badInput) return t('err.number');
    if (raw === '') return rule.optional ? null : t('err.empty');
    var v = Number(raw);
    if (!isFinite(v)) return t('err.number');
    if (rule.int && Math.floor(v) !== v) return t('err.int');
    if (v < rule.min) return t('err.min', { min: rule.min });
    if (v > rule.max) return t('err.max', { max: rule.max.toLocaleString('en-US') });
    return null;
  }

  function blank(id) { return String($(id).value).trim() === ''; }

  // Checks across fields (audit 2026-12-06, P0-02, P1-06): a saving can only
  // remove what essentials contain; gross pay cannot be below take-home pay.
  function crossError(el) {
    var ess = num($('f-essentials'));
    var rentCap = blank('f-rent') ? ess : num($('f-rent'));
    var transCap = blank('f-transport') ? ess : num($('f-transport'));
    if (el.id === 'f-rent' && !blank('f-rent') && num(el) > ess) return t('err.partOver');
    if (el.id === 'f-transport' && !blank('f-transport') && num(el) > ess) return t('err.partOver');
    if (el.id === 'f-transport' && !blank('f-rent') && !blank('f-transport') && num($('f-rent')) + num(el) > ess) return t('err.partsOver');
    if (el.id === 'f-gross' && !blank('f-gross') && num(el) < num($('f-income'))) return t('err.grossLow');
    if (el.dataset && el.dataset.field === 'rent' && el.closest && el.closest('#goal-rows') && num(el) > rentCap + 0.005) {
      return t(blank('f-rent') ? 'err.rentOverEss' : 'err.rentOver', { x: money(rentCap) });
    }
    // BUG-03: an income gap must end inside the horizon to be measured whole.
    if (el.id === 'st-start' && num($('st-months')) > 0 && num(el) + num($('st-months')) - 1 > HORIZON) {
      return t('err.stressEnd', { h: HORIZON, n: Math.max(1, HORIZON - num($('st-months')) + 1) });
    }
    // BUG-19: spending less cannot take essentials below zero.
    if (el.dataset && el.dataset.field === 'monthly' && num(el) < 0 && -num(el) > ess + 0.005) {
      return t('err.cutOverEss', { x: money(ess) });
    }
    // BUG-24: the loan pays tuition only.
    if (el.dataset && el.dataset.field === 'loanAmount' && el.dataset.goal) {
      var gsp = specById(el.dataset.goal);
      if (gsp && gsp.template === 'grad' && num(el) > (gsp.amount || 0) + 0.005) return t('err.loanOverTuition', { x: money(gsp.amount || 0) });
    }
    if (el.id === 'car-transit' && num(el) > transCap + 0.005) {
      return t(blank('f-transport') ? 'err.transitOverEss' : 'err.transitOver', { x: money(transCap) });
    }
    return null;
  }

  function markInput(el) {
    var msg = inputError(el) || crossError(el);
    var holder = el.parentNode;
    var note = holder.querySelector('.field-err');
    if (msg) {
      el.setAttribute('aria-invalid', 'true');
      if (!note) {
        note = document.createElement('small');
        note.className = 'field-err';
        note.id = el.id ? el.id + '-err' : '';
        holder.appendChild(note);
      }
      note.textContent = msg;
      if (note.id) el.setAttribute('aria-describedby', note.id);
    } else {
      el.removeAttribute('aria-invalid');
      if (note) holder.removeChild(note);
    }
    return !msg;
  }

  function validateAll() {
    var bad = 0;
    each('#prototype input[type="number"]', function (el) { if (!markInput(el)) bad += 1; });
    var banner = $('input-errors');
    if (bad > 0) {
      banner.textContent = t('err.banner', { n: bad });
      banner.hidden = false;
    } else {
      banner.hidden = true;
    }
    return bad === 0;
  }

  function freshProfile() { return JSON.parse(JSON.stringify(BASE.profile)); }

  function readProfile() {
    var p = freshProfile();
    FIELDS.forEach(function (f) {
      if (f.optional && blank(f.id)) { delete p[f.optional]; return; }
      f.set(p, num($(f.id)));
    });
    return p;
  }

  function loadBenchmark() {
    var p = freshProfile();
    FIELDS.forEach(function (f) { var v = f.get(p); $(f.id).value = v == null ? '' : round(v); });
    // The benchmark keeps its five simple goals so its published figures stay the same.
    specs = BASE.goals.map(function (g) {
      var tpl = g.kind === 'reserve' ? 'reserve' : g.id === 'car' ? 'carSimple' : 'oneoff';
      return { id: g.id, template: tpl, dimension: g.dimension, amount: g.amount, month: g.month,
               params: JSON.parse(JSON.stringify(DEFAULT_PARAMS[tpl] || {})) };
    });
    debts = [];
    nextId = 1;
    values = [];
    applied = [];
    $('bg-income').value = '';
    $('bg-household').value = '';
    $('report').hidden = true;
    $('rep-print').hidden = true;
    buildGoalRows();
    buildDebtRows();
    $('scenario').value = 'balanced';
    $('car-financing').value = 'cash';
    $('car-down').value = 20;
    $('car-apr').value = '';
    $('car-term').value = '60';
    $('car-tax').value = round(A.get('car.salesTaxRate') * 100);
    $('car-own').value = A.carOwnershipMonthly();
    $('car-transit').value = 0;
    $('car-stress').value = 3;
    $('car-dep').value = round(A.get('car.depreciationAnnual') * 100);
    $('impact-month').value = 18;
    $('impact-amount').value = 15000;
    $('impact-first').checked = true;
    $('debt-extra').value = 0;
    $('debt-method').value = 'avalanche';
    $('debt-start').value = p.emergencyMonths;
    $('debt-rollover').checked = true;
    $('debt-position').value = 'before';
    $('st-months').value = 3;
    $('st-start').value = 31;
    $('st-shock').value = 5000;
    $('st-shock-month').value = 20;
  }

  function round(x) { return Math.round(x * 100) / 100; }

  /* ---------- Goal templates (methodology § 4) ---------- */

  var ADDABLE = ['oneoff', 'pet', 'support', 'reserve', 'carSimple', 'grad', 'house', 'custom'];
  var TEMPLATE_DIM = { oneoff: 'life', pet: 'life', support: 'family', reserve: 'family', carSimple: 'life',
                       grad: 'development', house: 'wealth', custom: 'life' };
  // The main figure shown in the amount column, per template.
  var MAIN_KEY = { grad: 'tpl.mainTuition', house: 'tpl.mainPrice', support: 'tpl.mainMonthly', pet: 'tpl.mainSetup' };
  // Goals whose amount column is an input to a model (price, tuition, monthly
  // support) rather than the money to save. A car becomes one once the car
  // module is applied: its price drives fees, the loan and payments (BUG-17).
  // BUG-58, BUG-59: the amounts a budget may take are the ones the goal's own
  // input accepts, with everything else in the goal as entered: tuition no
  // lower than the loan, monthly support no more than its input allows.
  function budgetBounds(sp) {
    var b = { min: 0, max: (sp.template === 'support' ? GOAL_RULES.supportMonthly : GOAL_RULES.amount).max };
    if (sp.template === 'grad') b.min = Math.max(0, Number(sp.params && sp.params.loanAmount) || 0);
    return b;
  }

  function isTemplated(sp) {
    return sp.template === 'grad' || sp.template === 'house' || sp.template === 'support' ||
      (sp.template === 'carSimple' && !!(sp.params && sp.params.applied));
  }
  function mainKey(sp) {
    if (sp.template === 'carSimple' && sp.params && sp.params.applied) return 'tpl.mainCarPrice';
    return MAIN_KEY[sp.template];
  }
  var DETAILS = {
    oneoff: [],
    carSimple: [],
    reserve: [['useMonth', 1]],
    pet: [['monthly', 10]],
    support: [['duration', 1]],
    grad: [['months', 1], ['studyIncome', 100], ['postIncome', 100], ['loanAmount', 1000], ['loanRate', 0.1], ['loanTerm', 12], ['graceMonths', 1]],
    house: [['downPct', 1], ['closingPct', 0.5], ['rate', 0.1], ['term', 12], ['rent', 50], ['ownership', 25], ['appreciation', 0.5], ['sellPct', 0.5]],
    custom: [['kind', 0], ['monthly', 10], ['duration', 1], ['incomeAmount', 100], ['incomeMonths', 1], ['loanAmount', 1000], ['loanRate', 0.1], ['loanTerm', 12], ['assetValue', 1000], ['assetGrowth', 0.5]]
  };
  var DEFAULT_PARAMS = {
    pet: { monthly: 0 }, support: { duration: '' }, reserve: { useMonth: '' },
    grad: { months: 24, studyIncome: 0, postIncome: '', loanAmount: 0, loanRate: 0, loanTerm: 120, graceMonths: 6 },
    house: { downPct: 20, closingPct: 0, rate: 0, term: 360, rent: 0, ownership: 0, appreciation: 0, sellPct: 0 },
    custom: { kind: 'spend', monthly: 0, duration: '', incomeAmount: '', incomeMonths: '', loanAmount: 0, loanRate: 0, loanTerm: 60, assetValue: '', assetGrowth: 0 }
  };

  function opt(v) { return v === '' || v == null ? null : Number(v); }

  // Build the engine goal for one row, with its importance (rule C-21).
  function buildGoal(sp) {
    var g = buildGoalCore(sp);
    g.importance = sp.importance || 'important';
    return g;
  }

  function buildGoalCore(sp) {
    var q = sp.params || {};
    var base = { id: sp.id, dimension: sp.dimension, amount: sp.amount, month: sp.month };
    switch (sp.template) {
      case 'reserve':
        base.kind = 'reserve';
        if (opt(q.useMonth) != null) base.useMonth = opt(q.useMonth);
        return base;
      case 'pet':
        if (q.monthly) base.effects = [{ type: 'recurring', amount: Number(q.monthly) }];
        return base;
      case 'support': {
        // The amount column holds the monthly support; it starts in the chosen month.
        var fx = { type: 'recurring', amount: sp.amount, startOffset: 1 };
        if (opt(q.duration) != null) fx.durationMonths = opt(q.duration);
        return { id: sp.id, dimension: sp.dimension, amount: 0, month: Math.max(0, sp.month - 1), effects: [fx] };
      }
      case 'grad': {
        var g = E.gradGoal({ id: sp.id, tuition: sp.amount, month: sp.month, months: Number(q.months), studyIncome: Number(q.studyIncome),
          postIncome: opt(q.postIncome), loanAmount: Number(q.loanAmount), loanRate: Number(q.loanRate) / 100,
          loanTerm: Number(q.loanTerm), graceMonths: Number(q.graceMonths) });
        g.dimension = sp.dimension;
        return g;
      }
      case 'house': {
        var h = E.houseGoal({ id: sp.id, price: sp.amount, month: sp.month, downShare: Number(q.downPct) / 100,
          closingRate: Number(q.closingPct) / 100, mortgageRate: Number(q.rate) / 100, termMonths: Number(q.term),
          rentMonthly: Number(q.rent), ownershipMonthly: Number(q.ownership), appreciation: Number(q.appreciation) / 100,
          sellingCostRate: Number(q.sellPct) / 100 });
        h.dimension = sp.dimension;
        return h;
      }
      case 'custom': {
        var eff = [];
        if (Number(q.monthly)) {
          var r = { type: 'recurring', amount: Number(q.monthly) };
          if (opt(q.duration) != null) r.durationMonths = opt(q.duration);
          eff.push(r);
        }
        if (opt(q.incomeAmount) != null) {
          var inc = { type: 'income', amount: opt(q.incomeAmount) };
          if (opt(q.incomeMonths) != null) inc.durationMonths = opt(q.incomeMonths);
          eff.push(inc);
        }
        if (Number(q.loanAmount) > 0) eff.push({ type: 'loan', principal: Number(q.loanAmount), annualRate: Number(q.loanRate) / 100, termMonths: Number(q.loanTerm) });
        if (opt(q.assetValue) != null) eff.push({ type: 'asset', value: opt(q.assetValue), annualGrowth: Number(q.assetGrowth) / 100 });
        if (q.kind === 'reserve') base.kind = 'reserve';
        if (eff.length) base.effects = eff;
        return base;
      }
      case 'carSimple': {
        // The plan's car (P0-01): what the car module last applied, or just
        // the price. Either way the car is an asset that loses value (P1-05).
        var ap = q.applied;
        if (ap) {
          var cg = E.carGoal({ id: sp.id, price: sp.amount, month: sp.month, financing: ap.financing, downShare: ap.down,
            annualRate: ap.apr, termMonths: ap.term, feeRate: ap.fee, ownershipMonthly: ap.own,
            transitMonthly: ap.transit, depreciation: ap.dep });
          cg.dimension = sp.dimension;
          return cg;
        }
        base.template = 'car';
        base.effects = [{ type: 'asset', value: sp.amount, annualGrowth: -A.get('car.depreciationAnnual') }];
        return base;
      }
      default:
        return base;   // oneoff
    }
  }

  function specById(id) { return specs.filter(function (x) { return x.id === id; })[0]; }

  function goalName(id) {
    if (id === 'payoff') return t('debt.payoffName');
    var sp = specs && specById(id);
    if (sp && sp.name) return sp.name;
    if (I18N.STRINGS[lang]['goal.' + id]) return t('goal.' + id);
    return sp ? t('tpl.' + sp.template) : id;
  }

  function displayGoals() { return goals.filter(function (g) { return g.kind !== 'payoff'; }); }

  /* ---------- Goal table and selects ---------- */

  function numberInput(value, field, step, label, onValid) {
    var input = document.createElement('input');
    input.type = 'number';
    var rule = GOAL_RULES[field];
    if (rule) { input.min = String(rule.min); input.max = String(rule.max); }
    input.step = String(step);
    input.value = value == null ? '' : value;
    input.dataset.field = field;
    input.setAttribute('aria-label', label);
    input.addEventListener('input', function () {
      if (inputError(input) === null) onValid(input.value === '' ? '' : Number(input.value));
      schedule();
    });
    return input;
  }

  function buildGoalRows() {
    var body = $('goal-rows');
    body.textContent = '';
    specs.forEach(function (sp) {
      var tr = document.createElement('tr');
      var name = document.createElement('td');
      if (sp.renamable) {
        // A default name follows the language until the user types their own.
        var nameInput = document.createElement('input');
        nameInput.type = 'text';
        nameInput.className = 'goal-name-input';
        nameInput.value = goalName(sp.id);
        nameInput.maxLength = 40;
        nameInput.setAttribute('aria-label', t('tpl.nameLabel'));
        nameInput.addEventListener('input', function () { sp.name = nameInput.value.trim() || undefined; fillGoalSelects(); schedule(); });
        name.appendChild(nameInput);
      } else {
        var label = document.createElement('span');
        label.className = 'goal-name';
        label.textContent = goalName(sp.id);
        name.appendChild(label);
      }
      var chip = document.createElement('span');
      chip.className = 'chip c-' + sp.dimension;
      chip.textContent = t('dim.' + sp.dimension);
      name.appendChild(chip);
      // CFP step 2: how much this goal matters (C-21).
      var imp = document.createElement('select');
      imp.className = 'imp-select';
      imp.setAttribute('aria-label', goalName(sp.id) + ' · ' + t('imp.label'));
      ['must', 'important', 'wish'].forEach(function (k) {
        var o = document.createElement('option');
        o.value = k;
        o.textContent = t('imp.' + k);
        imp.appendChild(o);
      });
      imp.value = sp.importance || 'important';
      imp.addEventListener('change', function () { sp.importance = imp.value; schedule(); });
      name.appendChild(imp);
      if (sp.renamable || sp.template === 'reserve') {
        var kindHint = document.createElement('small');
        kindHint.className = 'cell-hint';
        kindHint.textContent = t('tpl.' + sp.template);
        name.appendChild(kindHint);
      }
      tr.appendChild(name);

      var tdA = document.createElement('td');
      tdA.setAttribute('data-label', MAIN_KEY[sp.template] ? t(MAIN_KEY[sp.template]) : t('th.amount'));
      var mainLabel = MAIN_KEY[sp.template] ? t(MAIN_KEY[sp.template]) : t('th.amount');
      var stepA = sp.template === 'support' || sp.template === 'pet' ? 50 : 500;
      // Support is money going out each month, never negative (BUG-19).
      var mainIn = numberInput(sp.amount, sp.template === 'support' ? 'supportMonthly' : 'amount', stepA, goalName(sp.id) + ' · ' + mainLabel,
        function (v) { sp.amount = v === '' ? 0 : v; });
      mainIn.dataset.goal = sp.id;
      tdA.appendChild(mainIn);
      if (MAIN_KEY[sp.template]) {
        var hint = document.createElement('small');
        hint.className = 'cell-hint';
        hint.textContent = mainLabel;
        tdA.appendChild(hint);
      }
      tr.appendChild(tdA);

      var tdM = document.createElement('td');
      tdM.setAttribute('data-label', t('th.month'));
      tdM.appendChild(numberInput(sp.month, 'month', 1, goalName(sp.id) + ' · ' + t('th.month'), function (v) { sp.month = v; }));
      tr.appendChild(tdM);

      var tdX = document.createElement('div');
      tdX.className = 'goal-actions';
      var extra = DETAILS[sp.template] || [];
      var detailRow = null;
      if (true) {
        var more = document.createElement('button');
        more.type = 'button';
        more.className = 'link-btn';
        more.textContent = t('tpl.details');
        more.setAttribute('aria-expanded', 'false');
        more.addEventListener('click', function () {
          var open = detailRow.hidden;
          detailRow.hidden = !open;
          more.setAttribute('aria-expanded', String(open));
        });
        tdX.appendChild(more);
      }
      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'link-btn';
      del.textContent = t('tpl.remove');
      del.setAttribute('aria-label', t('tpl.remove') + ' ' + goalName(sp.id));
      del.addEventListener('click', function () {
        specs = specs.filter(function (x) { return x !== sp; });
        buildGoalRows();
        fillGoalSelects();
        render();
      });
      tdX.appendChild(del);
      name.appendChild(tdX);
      body.appendChild(tr);

      if (true) {
        detailRow = document.createElement('tr');
        detailRow.className = 'goal-detail';
        detailRow.hidden = true;
        var td = document.createElement('td');
        td.colSpan = 3;
        var box = document.createElement('div');
        box.className = 'detail-fields';
        // Why this goal matters, in the user's words; it goes into the report.
        var whyLab = document.createElement('label');
        whyLab.className = 'detail-note';
        var whySpan = document.createElement('span');
        whySpan.textContent = t('why.label');
        var whyInput = document.createElement('input');
        whyInput.type = 'text';
        whyInput.className = 'goal-name-input';
        whyInput.maxLength = 120;
        whyInput.value = sp.why || '';
        whyInput.placeholder = t('why.ph');
        // BUG-23: the reason is in the report and the saved plan; refresh them.
        whyInput.addEventListener('input', function () { sp.why = whyInput.value.trim() || undefined; schedule(); });
        whyLab.appendChild(whySpan);
        whyLab.appendChild(whyInput);
        box.appendChild(whyLab);
        extra.forEach(function (d) {
          var key = d[0];
          var lab = document.createElement('label');
          var sp2 = document.createElement('span');
          sp2.textContent = t('tpl.f.' + key);
          lab.appendChild(sp2);
          if (key === 'kind') {
            var sel = document.createElement('select');
            ['spend', 'reserve'].forEach(function (k) {
              var o = document.createElement('option');
              o.value = k;
              o.textContent = t('tpl.kind.' + k);
              sel.appendChild(o);
            });
            sel.value = sp.params.kind || 'spend';
            sel.addEventListener('change', function () { sp.params.kind = sel.value; schedule(); });
            lab.appendChild(sel);
          } else {
            var pin = numberInput(sp.params[key], key, d[1], goalName(sp.id) + ' · ' + t('tpl.f.' + key),
              function (v) { sp.params[key] = v; });
            pin.dataset.goal = sp.id;   // for checks that compare it with the goal's own amount
            lab.appendChild(pin);
          }
          box.appendChild(lab);
        });
        if (sp.template === 'house' || sp.template === 'grad' || sp.template === 'custom') {
          var note = document.createElement('p');
          note.className = 'muted small detail-note';
          note.textContent = t('tpl.note.' + sp.template);
          box.appendChild(note);
        }
        td.appendChild(box);
        detailRow.appendChild(td);
        body.appendChild(detailRow);
      }
    });
    $('goal-add').disabled = specs.length >= MAX_GOALS;
    $('goal-limit').hidden = specs.length < MAX_GOALS;
  }

  function addGoal() {
    if (specs.length >= MAX_GOALS) return;
    var tpl = $('goal-template').value;
    if (tpl === 'carSimple' && specById('car')) { $('goal-limit').hidden = false; $('goal-limit').textContent = t('tpl.oneCar'); return; }
    var id = tpl === 'carSimple' ? 'car' : 'u' + (nextId++);
    var params = JSON.parse(JSON.stringify(DEFAULT_PARAMS[tpl] || {}));
    // The rent a home replaces starts at the rent essentials contain (C-17).
    if (tpl === 'house' && !blank('f-rent')) params.rent = num($('f-rent'));
    var month = Math.min(HORIZON, 24);
    var sp = { id: id, template: tpl, dimension: TEMPLATE_DIM[tpl], renamable: tpl !== 'carSimple',
               amount: 0, month: month, params: params };
    specs.push(sp);
    buildGoalRows();
    fillGoalSelects();
    render();
    var inputs = $('goal-rows').querySelectorAll('tr:not(.goal-detail)');
    var last = inputs[inputs.length - 1];
    if (last) { var f = last.querySelector('input[type="number"]'); if (f) f.focus(); }
  }

  function fillGoalSelects() {
    ['plan-goal', 'impact-goal'].forEach(function (id) {
      var sel = $(id);
      var current = sel.value;
      sel.textContent = '';
      specs.forEach(function (g) {
        var o = document.createElement('option');
        o.value = g.id;
        o.textContent = goalName(g.id);
        sel.appendChild(o);
      });
      if (specById(current)) sel.value = current;
      else if (specById('car')) sel.value = 'car';
    });
  }

  function goalById(id) {
    return goals.filter(function (g) { return g.id === id; })[0];
  }

  /* ---------- Debts (methodology § 6) ---------- */

  function buildDebtRows() {
    var body = $('debt-rows');
    body.textContent = '';
    debts.forEach(function (d) {
      var tr = document.createElement('tr');
      var tdN = document.createElement('td');
      var n = document.createElement('input');
      n.type = 'text';
      n.className = 'goal-name-input';
      n.value = d.name;
      n.maxLength = 30;
      n.setAttribute('aria-label', t('debt.name'));
      n.addEventListener('input', function () { d.name = n.value; schedule(); });
      tdN.appendChild(n);
      tr.appendChild(tdN);
      [['balance', 100], ['apr', 0.1], ['minPayment', 10]].forEach(function (f) {
        var td = document.createElement('td');
        td.setAttribute('data-label', t('debt.' + f[0]));
        td.appendChild(numberInput(d[f[0]], f[0], f[1], d.name + ' · ' + t('debt.' + f[0]), function (v) { d[f[0]] = v === '' ? 0 : v; }));
        tr.appendChild(td);
      });
      var tdX = document.createElement('td');
      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'link-btn';
      del.textContent = t('tpl.remove');
      del.addEventListener('click', function () {
        debts = debts.filter(function (x) { return x !== d; });
        buildDebtRows();
        render();
      });
      tdX.appendChild(del);
      tr.appendChild(tdX);
      body.appendChild(tr);
    });
    $('debt-add').disabled = debts.length >= MAX_DEBTS;
    $('debt-table').hidden = debts.length === 0;
  }

  function addDebt() {
    if (debts.length >= MAX_DEBTS) return;
    debts.push({ id: 'd' + (nextId++), name: t('debt.defaultName', { n: debts.length + 1 }), balance: 0, apr: 0, minPayment: 0 });
    buildDebtRows();
    render();
  }

  function profileDebts() {
    return debts.map(function (d) { return { id: d.id, balance: d.balance, annualRate: d.apr / 100, minPayment: d.minPayment }; });
  }

  function payoffGoal() {
    var extra = num($('debt-extra'));
    if (!debts.length) return null;
    return { id: 'payoff', kind: 'payoff', dimension: 'security', extraMonthly: extra, method: $('debt-method').value,
             startAfterMonths: num($('debt-start')), rollover: $('debt-rollover').checked,
             month: $('debt-position').value === 'before' ? 0 : HORIZON + 1 };
  }

  /* ---------- Rendering ---------- */

  var timer = null;
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(render, 300);
  }

  function render() {
    if (!specs) return;
    // Keep the last valid results on screen rather than computing with a wrong number,
    // and say plainly that the report no longer matches the inputs (round 2, issue 05).
    if (!validateAll()) { markReportStale(true); clearWrittenText(); return; }
    markReportStale(false);
    var profile = readProfile();
    profile.debts = profileDebts();
    goals = specs.map(buildGoal);
    var po = payoffGoal();
    if (po && po.extraMonthly > 0) goals.push(po);
    var scenario = $('scenario').value;
    var order = E.scenarioOrder(goals, scenario);
    var opts = { horizon: HORIZON, order: order, minReserveMonths: A.get('reserve.minMonths') };
    var sim = E.simulate(profile, goals, opts);

    // C-28: funded, affordable and sustainable, judged once per goal.
    var afford = {};
    goals.forEach(function (g) { if (g.kind !== 'payoff') afford[g.id] = E.goalAffordability(profile, goals, g.id, opts); });
    lastRun = { profile: profile, sim: sim, opts: opts, afford: afford };
    renderSummary(profile, sim);
    renderCurrent(profile, sim);
    renderCashflow(profile, sim);
    renderBackground();
    renderOwnership(profile, sim, opts);
    renderTimeline(sim);
    renderPlan(profile, opts);
    renderRule(profile);
    renderSheet(profile, sim);
    renderCompare(profile, scenario);
    renderImpact(profile, scenario, opts);
    renderCar(profile, opts);
    renderDebt(profile, opts, po);
    renderHousing(profile, opts);
    renderStress(profile, opts, sim);
    renderRisk(profile, opts, sim);
    renderOptions(profile, opts, sim);
    renderActions(profile, sim);
    if (review) renderReview();
    refreshWrittenText();
    // A report on screen always matches the current valid inputs (round 2, issue 05).
    if (!$('report').hidden) buildReport();
  }

  function stat(key, value, note, warn) {
    var div = document.createElement('div');
    div.className = 'stat' + (warn ? ' stat-warn' : '');
    var k = document.createElement('div'); k.className = 'k'; k.textContent = key;
    var v = document.createElement('div'); v.className = 'v'; v.textContent = value;
    var n = document.createElement('div'); n.className = 'n'; n.textContent = note;
    div.appendChild(k); div.appendChild(v); div.appendChild(n);
    return div;
  }

  function renderSummary(profile, sim) {
    var box = $('summary');
    box.textContent = '';
    // "Money to plan" is month 1's figure; say when it changes.
    var first = sim.timeline[0].surplus;
    var change = null;
    for (var i = 1; i < sim.timeline.length; i++) {
      if (Math.abs(sim.timeline[i].surplus - first) > 0.5) { change = sim.timeline[i]; break; }
    }
    var surplusNote = t('sum.surplusNote');
    if (change) {
      // Name what changed that month instead of guessing (round 4 self-audit).
      var prev = sim.timeline[change.month - 2], why = [];
      var d = function (f) { return f(change) - f(prev); };
      if (Math.abs(d(function (r) { return r.income; })) > 0.5) why.push(t(d(function (r) { return r.income; }) > 0 ? 'sum.whyIncomeUp' : 'sum.whyIncomeDown'));
      if (Math.abs(d(function (r) { return r.commitments; })) > 0.5) why.push(t('sum.whyFamily'));
      if (Math.abs(d(function (r) { return r.alloc.running; })) > 0.5) why.push(t('sum.whyRunning'));
      if (Math.abs(d(function (r) { return r.alloc.debt; })) > 0.5) why.push(t('sum.whyDebt'));
      if (Math.abs(d(function (r) { return r.alloc.essentials + r.alloc.shock; })) > 0.5) why.push(t('sum.whyEss'));
      surplusNote = why.length ? t('sum.surplusChangeWhy', { m: change.month, x: money(change.surplus), why: why.join(lang === 'zh' ? '、' : ', ') })
        : t('sum.surplusChange', { m: change.month, x: money(change.surplus) });
    }
    box.appendChild(stat(t('sum.surplus'), bigMoney(first), surplusNote, first < 0));

    // The floor is a safety status over the whole plan, not only the month it first fills.
    var floorWarn = false;
    var floorNote;
    // BUG-11: a $0 target is either a 0-month setting or nothing to cover.
    if (sim.floor <= 0 && (profile.emergencyMonths || 0) <= 0) {
      floorNote = t('sum.floorZero');
      floorWarn = true;
    } else if (sim.floor <= 0) {
      floorNote = t('sum.floorNoNeed', { n: fmtMonths(profile.emergencyMonths) });
    } else if (sim.emergencyFirstDrawMonth != null) {
      floorNote = t('sum.floorDrawn', { m: sim.emergencyFirstDrawMonth, x: money(sim.emergencyMin) });
      floorWarn = true;
    } else {
      floorNote = sim.emergencyFullMonth === 0 ? t('sum.floorNow')
        : sim.emergencyFullMonth == null ? t('sum.floorNever')
        : t('sum.floorMonth', { m: sim.emergencyFullMonth });
      floorWarn = sim.emergencyFullMonth == null;
    }
    box.appendChild(stat(t('sum.floor'), bigMoney(sim.floor), floorNote, floorWarn));
    box.appendChild(stat(t('sum.longterm', { h: HORIZON }), bigMoney(sim.longTermAtHorizon), t('sum.longtermNote')));

    var alert = $('deficit');
    if (sim.deficit > 0) {
      alert.textContent = t('sum.deficit', { m: sim.deficitFirstMonth, x: money(sim.deficit) }) + ' ' + shortfallText(profile, sim);
      alert.hidden = false;
    } else {
      alert.hidden = true;
    }
  }

  // The plan's car and its monthly ownership cost (0 when not counted).
  function planCarSpec() { var sp = specs && specById('car'); return sp && sp.template === 'carSimple' ? sp : null; }
  function planCarOwn() { var sp = planCarSpec(); return sp && sp.params.applied ? sp.params.applied.own : 0; }

  // What happens to an unpaid shortfall (P1-04, rule C-18).
  function shortfallText(profile, sim) {
    var rate = profile.shortfallRate == null ? t('short.noRate') : t('short.rate', { rate: (profile.shortfallRate * 100).toFixed(2) });
    if (sim.shortfallDebtAtHorizon > 0.5) {
      return t('short.open', { h: HORIZON, x: money(sim.shortfallDebtAtHorizon), i: money(sim.shortfallInterest), rate: rate });
    }
    return t('short.cleared', { m: sim.shortfallClearedMonth, i: money(sim.shortfallInterest), rate: rate });
  }

  // Audit P0-01: having the money for a car on time is not the same as being
  // able to keep it. Say which, next to the results.
  function renderOwnership(profile, sim, opts) {
    var box = $('scenario-note');
    box.textContent = '';
    box.className = 'note';
    var car = goalById('car');
    if (!car) { box.hidden = true; return; }
    box.hidden = false;
    var running = planCarOwn();
    if (!running) {
      box.textContent = t('note.runningOff');
      return;
    }
    var without = E.simulate(profile, goals.map(function (g) {
      if (g.id !== 'car') return g;
      return Object.assign({}, g, { effects: (g.effects || []).filter(function (f) { return !(f.type === 'recurring' && f.amount > 0); }) });
    }), opts);
    var lines = [t('note.runningOn', { x: money(running) })];
    var worse = [];
    sim.goals.forEach(function (r) {
      var b = E.findGoal(without, r.id);
      if (b.reachedMonth != null && (r.reachedMonth == null || r.reachedMonth > b.reachedMonth)) {
        worse.push(goalName(r.id) + t('note.from') + monthText(b.reachedMonth) + ' → ' +
          (r.reachedMonth == null ? t('st.notReached') : monthText(r.reachedMonth)));
      }
    });
    if (worse.length) lines.push(worse.join(lang === 'zh' ? '；' : '; '));
    var lt = sim.longTermAtHorizon - without.longTermAtHorizon;
    if (Math.abs(lt) > 0.5) lines.push(t('note.longterm', { a: money(without.longTermAtHorizon), b: money(sim.longTermAtHorizon) }));
    if (sim.emergencyFirstDrawMonth != null) lines.push(t('note.drawn', { m: sim.emergencyFirstDrawMonth }));
    if (sim.deficitFirstMonth != null) lines.push(t('note.deficitFrom', { m: sim.deficitFirstMonth, x: money(sim.deficit) }));
    var verdict;
    if (!E.isSafe(sim)) {
      verdict = t('note.unsustainable');
      box.className = 'note note-warn';
    } else if (worse.length) {
      verdict = t('note.tradeoff');
      box.className = 'note note-caution';
    } else {
      verdict = t('note.fine');
    }
    var strong = document.createElement('b');
    strong.textContent = verdict + ' ';
    box.appendChild(strong);
    box.appendChild(document.createTextNode(lines.join(lang === 'zh' ? '。' : '. ') + (lang === 'zh' ? '。' : '.')));
  }

  function statusText(g) {
    if (g.status === 'onTime') return t('st.onTime');
    if (g.status === 'late') return t('st.late', { n: g.delay });
    return t('st.notReached');
  }

  function renderTimeline(sim) {
    var box = $('timeline');
    box.textContent = '';
    sim.goals.forEach(function (r) {
      var g = goalById(r.id);
      var row = document.createElement('div');
      row.className = 'tl-row';

      var label = document.createElement('div');
      label.className = 'tl-label';
      label.textContent = goalName(r.id);
      var st = document.createElement('span');
      if (g.kind === 'payoff') {
        st.className = 'st ' + (r.reachedMonth == null ? 'st-notReached' : 'st-onTime');
        st.textContent = r.reachedMonth == null ? t('debt.notCleared') : t('debt.clearedAt', { m: r.reachedMonth });
      } else {
        st.className = 'st st-' + r.status;
        st.textContent = statusText(r);
      }
      label.appendChild(st);
      if (r.topUp > 0.5) {
        // Rule M-01: show the top-up openly, never silently.
        var tu = document.createElement('span');
        tu.className = 'st st-topup';
        tu.textContent = t('st.topUp', { x: money(r.topUp) });
        label.appendChild(tu);
      }

      var track = document.createElement('div');
      track.className = 'tl-track';
      track.setAttribute('role', 'img');
      track.setAttribute('aria-label', goalName(r.id) + ': ' + (r.targetMonth == null ? '' : t('th.month') + ' ' + r.targetMonth + ', ') + statusText(r));

      var bar = document.createElement('div');
      bar.className = 'tl-bar c-' + g.dimension;
      var end = r.reachedMonth == null ? HORIZON : r.reachedMonth;
      bar.style.width = (end / HORIZON * 100) + '%';
      if (r.reachedMonth == null) bar.style.opacity = '0.3';

      track.appendChild(bar);
      if (r.targetMonth != null && r.targetMonth <= HORIZON && g.kind !== 'payoff') {
        var target = document.createElement('div');
        target.className = 'tl-target';
        target.style.left = 'calc(' + (Math.max(0, r.targetMonth) / HORIZON * 100) + '% - 1px)';
        track.appendChild(target);
      }
      row.appendChild(label);
      row.appendChild(track);
      box.appendChild(row);
    });

    var axis = document.createElement('div');
    axis.className = 'tl-axis';
    var name = document.createElement('span');
    name.textContent = t('axis');
    var ticks = document.createElement('div');
    ticks.className = 'tl-ticks';
    for (var m = 0; m <= HORIZON; m += 12) {
      var s = document.createElement('span');
      s.textContent = m;
      ticks.appendChild(s);
    }
    axis.appendChild(name);
    axis.appendChild(ticks);
    box.appendChild(axis);
  }

  function planCell(key, value, isKey, note) {
    var div = document.createElement('div');
    div.className = 'plan-cell' + (isKey ? ' key' : '');
    var k = document.createElement('div'); k.className = 'k'; k.textContent = key;
    var v = document.createElement('div'); v.className = 'v'; v.textContent = value;
    div.appendChild(k); div.appendChild(v);
    if (note) {
      var n = document.createElement('div'); n.className = 'pn'; n.textContent = note;
      div.appendChild(n);
    }
    return div;
  }

  // Audit P0-02: three budgets with different meanings, each checkable by
  // feeding the figure back into the plan.
  function renderPlan(profile, opts) {
    var id = $('plan-goal').value;
    var g = goalById(id);
    var sp = specById(id);
    if (!g || !sp) { $('plan-out').textContent = ''; return; }
    var base = E.simulate(profile, goals, opts);
    var earliest = E.earliestMonth(profile, goals, id, opts);
    var safe, maxPlan, maxAlone, at, build;
    var templated = isTemplated(sp);
    if (templated) {
      // Solve for the row's main input (tuition, price, monthly support) so loans,
      // fees and monthly costs move with it (rule C-04).
      var builder = function (q) { var c = {}; for (var k in sp) c[k] = sp[k]; c.amount = q.x; return buildGoal(c); };
      var bud = E.templateBudgets(profile, goals, builder, { x: sp.amount }, 'x', opts, budgetBounds(sp));
      safe = bud.noHarm;
      maxPlan = bud.onTime;
      maxAlone = bud.alone;
      at = maxPlan == null ? null : E.simulate(profile, E.replaceGoal(goals, builder({ x: maxPlan })), opts);
      build = function (x) { return E.replaceGoal(goals, builder({ x: x })); };
    } else {
      safe = E.maxAmountNoHarm(profile, goals, id, opts);
      maxPlan = E.maxAmountOnTime(profile, goals, id, opts);
      maxAlone = E.maxAmountOnTime(profile, [g], id, { horizon: HORIZON }, 'theory');
      at = maxPlan == null ? null : E.simulate(profile, E.withGoal(goals, id, { amount: maxPlan }), opts);
      build = function (x) { return E.withGoal(goals, id, { amount: x }); };
    }
    // BUG-46 (round 3): warn when spending somewhat less would fail.
    var fragile = function (amt, criterion) {
      var f = E.budgetFragility(profile, build, id, opts, criterion, criterion === 'noHarm' ? build(sp.amount) : null, amt, budgetBounds(sp));
      return f == null ? '' : ' ' + t('plan.fragile', { x: money(f) });
    };
    var keyNote = mainKey(sp) ? t('plan.byKey', { key: t(mainKey(sp)) }) : '';
    // BUG-58: the loan stays as entered, so tuition is never below it.
    var loanFloor = sp.template === 'grad' ? budgetBounds(sp).min : 0;
    if (loanFloor > 0) keyNote += (keyNote ? ' ' : '') + t('plan.loanKept', { x: money(loanFloor) });
    var costs = [];
    if (at) base.goals.forEach(function (b) {
      if (b.id === id || b.reachedMonth == null) return;
      var a = E.findGoal(at, b.id);
      if (a.reachedMonth == null) costs.push(goalName(b.id) + gap() + t('st.notReached'));
      else if (a.reachedMonth > b.reachedMonth) costs.push(goalName(b.id) + gap() + t('impact.later', { n: a.reachedMonth - b.reachedMonth }));
    });
    var ltDiff = at ? at.longTermAtHorizon - base.longTermAtHorizon : 0;
    if (ltDiff < -0.5) costs.push(t('plan.ltCost', { x: money(-ltDiff) }));
    var costNote = costs.length ? t('plan.cost', { list: costs.join(lang === 'zh' ? '，' : ', ') }) : t('plan.costNone');
    // P0-03: when the plan itself is unsafe, no budget is safe; say why.
    var unsafeAt = [base.emergencyFirstDrawMonth, base.deficitFirstMonth].filter(function (x) { return x != null; });
    var risk = E.riskStatus(profile, base, opts);
    var unsafeNote = !risk.cashflow ? t('plan.unsafeBase', { m: Math.min.apply(null, unsafeAt) })
      : !risk.reserveTargetOk ? t('plan.lowReserve', { n: fmtMonths(risk.reserveMonths), min: risk.reserveMin })
      : !risk.reserveFilled ? t('plan.unfundedReserve')
      : !risk.reserveKept ? t('plan.behindReserve', { m: risk.reserveShortMonth }) : null;
    // C-31: the same after-purchase test as the car module and the goal table.
    var aff = (lastRun && lastRun.afford || {})[id];
    if (!unsafeNote && aff && aff.level === 'unaffordable') unsafeNote = t('plan.unaffordableNote');

    var box = $('plan-out');
    box.textContent = '';
    box.appendChild(planCell(t('plan.earliest'), earliest == null ? t('plan.never') : monthText(earliest), false, t('plan.earliestNote')));
    // Goals already out of reach in the baseline cannot be delayed further; say so.
    var excluded = base.goals.filter(function (b) { return b.id !== id && b.reachedMonth == null; })
      .map(function (b) { return goalName(b.id); });
    var noneNote = function () { return unsafeNote || (loanFloor > 0 ? t('plan.loanFloor', { x: money(loanFloor) }) : t('plan.noneNote')); };
    var safeNote = (safe == null ? noneNote() : t('plan.safeNote')) + (keyNote ? ' ' + keyNote : '');
    if (safe != null && excluded.length) safeNote += t('plan.safeExcl', { list: excluded.join(lang === 'zh' ? '、' : ', ') });
    if (safe != null) safeNote += fragile(safe, 'noHarm');
    var capB = budgetBounds(sp).max;
    var atCap = function (v) { return v === capB ? ' ' + t('plan.atCap', { x: money(capB) }) : ''; };
    if (safe != null) safeNote += atCap(safe);
    box.appendChild(planCell(t('plan.safe', { m: sp.month }), safe == null ? t('plan.none') : money(safe), true, safeNote));
    box.appendChild(planCell(t('plan.maxPlan', { m: sp.month }), maxPlan == null ? t('plan.none') : money(maxPlan), false,
      maxPlan == null ? noneNote() : costNote + fragile(maxPlan, 'onTime') + atCap(maxPlan)));
    var aloneNote = maxAlone === 0 && base.deficit > 0.5 ? t('plan.aloneZero') : t('plan.aloneNote');
    if (maxAlone == null && loanFloor > 0) aloneNote = t('plan.loanFloor', { x: money(loanFloor) });
    box.appendChild(planCell(t('plan.maxAlone'), maxAlone == null ? t('plan.none') : money(maxAlone), false, aloneNote + (sp.template === 'house' ? ' ' + t('plan.horizonNote') : '') + atCap(maxAlone)));
  }

  // Rule R-03 on the one ownership cost the site uses (the car module's), and
  // whether the plan counts it (P0-01).
  function renderRule(profile) {
    var out = $('rule-out');
    out.textContent = '';
    var box = $('rule-box');
    box.hidden = !goalById('car');
    if (box.hidden) return;
    var cost = num($('car-own'));
    var share = E.shareOfIncome(profile, cost);
    if (share == null) return;
    var line = document.createElement('span');
    line.textContent = t('rule.result', { x: money(cost), p: pct(share) }) + ' ';
    var verdict = document.createElement('span');
    // Take-home basis: 10% or less is comfortable, 10-15% is the upper reference band.
    var band = share <= 0.1 ? 'ok' : share <= 0.15 ? 'mid' : 'warn';
    verdict.className = band === 'mid' ? 'caution' : band;
    verdict.textContent = t('rule.' + band);
    out.appendChild(line);
    out.appendChild(verdict);
    var own = planCarOwn();
    var st = document.createElement('span');
    st.textContent = ' ' + (own ? t('rule.inPlan', { x: money(own) }) : t('rule.notInPlan'));
    out.appendChild(st);
  }

  /* ---------- Balance sheet and metrics (P1-05, P1-06; rules C-19, C-20) ---------- */

  function renderSheet(profile, sim) {
    var bs = sim.balanceSheet;
    var b0 = sim.balanceSheetStart;
    $('sheet-sub').textContent = t('sheet.sub', { h: HORIZON });
    var table = $('sheet');
    table.textContent = '';
    var thead = document.createElement('thead');
    var hr0 = document.createElement('tr');
    [ '', t('sheet.today'), monthText(HORIZON)].forEach(function (h) { hr0.appendChild(cell('th', h)); });
    thead.appendChild(hr0);
    table.appendChild(thead);
    var tb = document.createElement('tbody');
    var add = function (label, a0, a1, cls) {
      var tr = document.createElement('tr');
      tr.appendChild(cell('th', label));
      tr.appendChild(cell('td', a0 == null ? '—' : money(a0)));
      tr.appendChild(cell('td', a1 == null ? '—' : money(a1)));
      if (cls) tr.className = cls;
      tb.appendChild(tr);
    };
    var head = function (label) { var tr = document.createElement('tr'); tr.className = 'sheet-head'; tr.appendChild(cell('th', label)); tr.appendChild(cell('td', '')); tr.appendChild(cell('td', '')); tb.appendChild(tr); };
    head(t('sheet.assets'));
    add(t('sheet.emergency'), b0.assets.emergency, bs.assets.emergency);
    add(t('sheet.longTerm'), b0.assets.longTerm, bs.assets.longTerm);
    if (bs.assets.reserves > 0.5 || b0.assets.reserves > 0.5) add(t('sheet.reserves'), b0.assets.reserves, bs.assets.reserves);
    bs.assets.property.forEach(function (a) {
      add(t(a.kind === 'house' ? 'sheet.home' : a.kind === 'car' ? 'sheet.car' : 'sheet.asset', { name: goalName(a.goalId) }), null, a.value);
    });
    add(t('sheet.totalAssets'), b0.totalAssets, bs.totalAssets, 'sheet-total');
    head(t('sheet.liabilities'));
    var ids = {};
    b0.liabilities.loans.forEach(function (l) { ids[l.id] = { l: l, a0: l.balance, a1: 0 }; });
    bs.liabilities.loans.forEach(function (l) { if (ids[l.id]) ids[l.id].a1 = l.balance; else ids[l.id] = { l: l, a0: null, a1: l.balance }; });
    Object.keys(ids).forEach(function (id) {
      var x = ids[id];
      var name = x.l.source === 'profile' ? ((debts.filter(function (d) { return d.id === id; })[0] || {}).name || id)
        : t('sheet.loan', { name: goalName(x.l.source) });
      add(name, x.a0, x.a1);
    });
    if (bs.liabilities.shortfall > 0.5) add(t('sheet.shortfall'), 0, bs.liabilities.shortfall);
    if (bs.complete && !Object.keys(ids).length && bs.liabilities.shortfall <= 0.5) add(t('sheet.none'), 0, 0);
    if (!bs.complete) {
      var tru = document.createElement('tr');
      tru.appendChild(cell('th', t('sheet.unknownDebt', { x: money(bs.unknownDebtPayment) })));
      tru.appendChild(cell('td', t('sheet.notGiven')));
      tru.appendChild(cell('td', t('sheet.notGiven')));
      tb.appendChild(tru);
    }
    var trl = document.createElement('tr');
    trl.className = 'sheet-total';
    trl.appendChild(cell('th', bs.complete ? t('sheet.totalLiabilities') : t('sheet.knownLiabilities')));
    trl.appendChild(cell('td', money(b0.totalLiabilities)));
    trl.appendChild(cell('td', money(bs.totalLiabilities)));
    tb.appendChild(trl);
    var trn = document.createElement('tr');
    trn.className = 'sheet-net';
    trn.appendChild(cell('th', t('sheet.net')));
    trn.appendChild(cell('td', bs.complete ? money(b0.netWorth) : t('sheet.incomplete')));
    trn.appendChild(cell('td', bs.complete ? money(bs.netWorth) : t('sheet.incomplete')));
    tb.appendChild(trn);
    table.appendChild(tb);
    var note = $('sheet-note');
    if (note) note.textContent = bs.complete ? '' : t('sheet.noteDebt', { x: money(bs.unknownDebtPayment), a: money(bs.netWorth) });

    // Metrics: month 1 and the last month, one definition each.
    var mt = E.metrics(profile, sim);
    var first = mt.series[0];
    var last = mt.series[mt.series.length - 1];
    var mtab = $('metrics');
    mtab.textContent = '';
    var thead = document.createElement('thead');
    var hr = document.createElement('tr');
    hr.appendChild(cell('th', t('m.metric')));
    hr.appendChild(cell('th', monthText(1)));
    hr.appendChild(cell('th', monthText(HORIZON)));
    thead.appendChild(hr);
    mtab.appendChild(thead);
    var body = document.createElement('tbody');
    var ratio = function (x) { return x == null ? t('m.needGross') : x === Infinity ? '∞' : pct(x); };
    var months = function (x) { return x == null ? '—' : t('m.months', { n: x.toFixed(1) }); };
    [
      ['m.dti', ratio(first.dti), ratio(last.dti)],
      ['m.debtService', pct(first.debtService), pct(last.debtService)],
      ['m.savings', pct(first.savingsRatio), pct(last.savingsRatio)],
      ['m.totalLiquid', money(first.totalLiquid), money(last.totalLiquid)],
      ['m.emergency', money(first.emergencyReserve), money(last.emergencyReserve)],
      ['m.unrestricted', money(first.unrestricted), money(last.unrestricted)],
      ['m.committed', money(first.committed), money(last.committed)],
      ['m.liquidity', months(first.liquidity), months(last.liquidity)],
      ['m.netWorth', sim.balanceSheet.complete ? money(first.netWorth) : t('sheet.incomplete'), sim.balanceSheet.complete ? money(last.netWorth) : t('sheet.incomplete')]
    ].forEach(function (r) {
      var tr = document.createElement('tr');
      tr.appendChild(cell('th', t(r[0])));
      tr.appendChild(cell('td', r[1]));
      tr.appendChild(cell('td', r[2]));
      body.appendChild(tr);
    });
    mtab.appendChild(body);
    var dl = $('dict');
    dl.textContent = '';
    E.METRICS.concat(['totalLiquid', 'committed']).forEach(function (k) {
      var dt = document.createElement('dt'); dt.textContent = t('dict.' + k);
      var dd = document.createElement('dd'); dd.textContent = t('dict.' + k + '.def');
      dl.appendChild(dt); dl.appendChild(dd);
    });
  }

  function cell(tag, text, cls) {
    var el = document.createElement(tag);
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
  }

  function renderCompare(profile, current) {
    var results = E.compareScenarios(profile, goals, { horizon: HORIZON });
    var ids = Object.keys(E.SCENARIOS);
    var table = $('compare');
    table.textContent = '';

    var thead = document.createElement('thead');
    var hr = document.createElement('tr');
    hr.appendChild(cell('th', t('th.goal')));
    hr.appendChild(cell('th', t('compare.target')));
    ids.forEach(function (sid) { hr.appendChild(cell('th', t('sc.' + sid), sid === current ? 'best' : '')); });
    thead.appendChild(hr);
    table.appendChild(thead);

    var tbody = document.createElement('tbody');
    displayGoals().forEach(function (g) {
      var tr = document.createElement('tr');
      tr.appendChild(cell('td', goalName(g.id)));
      tr.appendChild(cell('td', monthText(specById(g.id).month)));
      ids.forEach(function (sid) {
        var r = E.findGoal(results[sid], g.id);
        var cls = (r.status !== 'onTime' ? 'late ' : '') + (sid === current ? 'best' : '');
        var text = r.reachedMonth == null ? t('st.notReached') : monthText(r.reachedMonth);
        tr.appendChild(cell('td', text, cls.trim()));
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);

    var tfoot = document.createElement('tfoot');
    var fr = document.createElement('tr');
    fr.appendChild(cell('td', t('compare.longterm')));
    fr.appendChild(cell('td', ''));
    ids.forEach(function (sid) {
      fr.appendChild(cell('td', money(results[sid].longTermAtHorizon), sid === current ? 'best' : ''));
    });
    tfoot.appendChild(fr);
    table.appendChild(tfoot);
  }

  function shiftText(c) {
    if (c.before == null && c.after == null) return t('impact.same');
    if (c.before != null && c.after == null) return t('impact.lost');
    if (c.before == null && c.after != null) return t('impact.gained');
    if (c.shift < 0) return t('impact.earlier', { n: -c.shift });
    if (c.shift > 0) return t('impact.later', { n: c.shift });
    return t('impact.same');
  }

  function renderImpact(profile, scenario, opts) {
    var id = $('impact-goal').value;
    var sp = specById(id);
    if (!sp) { $('impact').textContent = ''; $('impact-longterm').textContent = ''; return; }
    var month = clampMonth(num($('impact-month')));
    var amount = num($('impact-amount'));
    var first = $('impact-first').checked;

    var changed = {};
    for (var k in sp) changed[k] = sp[k];
    changed.month = month;
    changed.amount = amount;
    var built = buildGoal(changed);
    var cur = goalById(id);
    if (cur && cur.runningCostMonthly) built.runningCostMonthly = cur.runningCostMonthly;
    var after = E.replaceGoal(goals, built);
    var orderAfter = E.scenarioOrder(after, scenario);
    if (first) orderAfter = [id].concat(orderAfter.filter(function (x) { return x !== id; }));
    var d = E.decisionImpact(profile, goals, after, opts, { horizon: HORIZON, order: orderAfter });

    var table = $('impact');
    table.textContent = '';
    var thead = document.createElement('thead');
    var hr = document.createElement('tr');
    [t('th.goal'), t('impact.before'), t('impact.after'), t('impact.shift')].forEach(function (h) {
      hr.appendChild(cell('th', h));
    });
    thead.appendChild(hr);
    table.appendChild(thead);

    var tbody = document.createElement('tbody');
    displayGoals().forEach(function (g) {
      var c = d.changes.filter(function (x) { return x.id === g.id; })[0];
      var tr = document.createElement('tr');
      tr.appendChild(cell('td', goalName(g.id)));
      tr.appendChild(cell('td', monthText(c.before)));
      tr.appendChild(cell('td', monthText(c.after)));
      var worse = (c.shift > 0) || (c.before != null && c.after == null);
      tr.appendChild(cell('td', shiftText(c), worse ? 'late' : ''));
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);

    $('impact-longterm').textContent = t('impact.longterm', { x: signedMoney(d.longTermChange) });
  }


  /* ---------- Car module (methodology § 5) ---------- */

  function assumptionItem(id) {
    return A.items.filter(function (a) { return a.id === id; })[0];
  }

  function shortSource(id) {
    return assumptionItem(id).source.split(',')[0];
  }

  function renderCar(profile, opts) {
    var car = goalById('car');
    var table = $('car-compare');
    table.textContent = '';
    $('car-module').hidden = !car;
    if (!car) return;

    var financing = $('car-financing').value;
    var aprRaw = $('car-apr').value.trim();
    var apr = Number(aprRaw);
    var aprOk = aprRaw !== '' && isFinite(apr) && apr >= 0 && apr <= 40;
    var sp = planCarSpec();
    var base = {
      id: 'car', price: sp ? sp.amount : car.amount, month: car.month, priority: car.priority, dimension: car.dimension,
      feeRate: num($('car-tax')) / 100, ownershipMonthly: num($('car-own')), transitMonthly: num($('car-transit')),
      downShare: num($('car-down')) / 100, annualRate: apr / 100, termMonths: Number($('car-term').value),
      depreciation: num($('car-dep')) / 100
    };
    var draft = draftCar();
    var applied = sp && sp.params.applied;
    var same = applied && JSON.stringify(applied) === JSON.stringify(draft);
    var usable = function (fin) { return fin === 'cash' || aprOk; };
    var make = function (over) {
      var p = {};
      var k;
      for (k in base) p[k] = base[k];
      for (k in over) p[k] = over[k];
      return E.replaceGoal(goals, E.carGoal(p));
    };
    var other = financing === 'cash' ? 'loan' : 'cash';
    // P0-01: the first column is the plan as it stands; the others are
    // what-if variants of the settings above, not in the plan until applied.
    var cols = [
      { key: 'colPlan', goals: goals, ok: true, plan: true },
      { key: 'colDraft', goals: make({ financing: financing }), ok: usable(financing) && !same },
      { key: other === 'loan' ? 'colToLoan' : 'colToCash', goals: make({ financing: other }), ok: usable(other) },
      { key: 'colPricier', goals: make({ financing: financing, price: base.price + 10000 }), ok: usable(financing) },
      // BUG-10: never a "later" column whose month was cut at the horizon.
      // The delay shrinks to what fits and the heading says so; no room, no column.
      { key: 'colLater', delay: Math.min(12, HORIZON - car.month), goals: make({ financing: financing, month: Math.min(HORIZON, car.month + 12) }),
        ok: usable(financing) },
      { key: 'colNone', goals: E.withoutGoal(goals, 'car'), ok: true }
    ];
    if (same) cols.splice(1, 1);
    cols = cols.filter(function (c) { return c.key !== 'colLater' || c.delay > 0; });
    var status = $('car-status');
    var applyBtn = $('car-apply');
    if (same) {
      status.className = 'note';
      status.textContent = t('car.applied');
      applyBtn.hidden = true;
    } else {
      status.className = 'note note-caution';
      status.textContent = t('car.whatIf') + ' ' + (applied ? t('car.planHas', planCarText(applied)) : t('car.planSimple'));
      applyBtn.hidden = false;
      applyBtn.disabled = !usable(financing);
    }
    $('car-apr-note').hidden = !(financing === 'loan' || other === 'loan') || aprOk;
    $('car-apr-note').textContent = t('car.aprNeeded');

    var colGoals = function (r) { return cols.filter(function (c) { return c.key === r.label; })[0].goals || []; };
    var ran = E.compareVariants(profile, cols.filter(function (c) { return c.ok; }).map(function (c) {
      return { label: c.key, goals: c.goals };
    }), opts, 'car');
    var byKey = {};
    ran.forEach(function (r) { byKey[r.label] = r; });

    // Stress test: income stops the month after the car is bought (rule CAR-05).
    var n = num($('car-stress'));
    var planCar = E.findGoal(byKey.colPlan.result, 'car');
    var stressCell = function (r) {
      var g = E.findGoal(r.result, 'car');
      var done = g ? g.completedMonth : (planCar ? planCar.completedMonth : null);
      if (done == null || n <= 0) return t('car.na');
      // The whole gap must fit in the horizon to be measured (BUG-03).
      if (done + n > HORIZON) return t('car.stressPast', { h: HORIZON });
      var o = {};
      for (var k in opts) o[k] = opts[k];
      o.stress = { startMonth: done + 1, months: n, incomeFactor: 0 };
      var res = E.simulate(profile, r.goals || cols.filter(function (c) { return c.key === r.label; })[0].goals, o);
      var low = Infinity;
      res.timeline.forEach(function (row) {
        if (row.month >= done + 1 && row.month <= done + n + 1) low = Math.min(low, row.emergency);
      });
      var added = res.deficit - r.result.deficit;
      if (added > 0.5) return t('car.stressBad', { x: money(added) });
      var lt = res.longTermDrawn - r.result.longTermDrawn;
      if (lt > 0.5) return t('car.stressLt', { x: money(lt) });
      return t('car.stressOk', { x: money(low === Infinity ? res.emergencyEnd : low) });
    };

    var thead = document.createElement('thead');
    var hr = document.createElement('tr');
    hr.appendChild(cell('th', ''));
    cols.forEach(function (c) { hr.appendChild(cell('th', t('car.' + c.key, { n: c.delay }), c.plan ? 'best' : (c.key === 'colDraft' ? 'draft' : ''))); });
    thead.appendChild(hr);
    table.appendChild(thead);

    // Three dates (C-24): earliest affordable, planned, projected purchase.
    var rows = [
      ['rEarliest', function (r) {
        if (!E.findGoal(r.result, 'car')) return t('car.na');
        var m = E.earliestAffordable(profile, colGoals(r), 'car', opts);
        return m == null ? t('car.neverAfford') : monthText(m);
      }],
      ['rPlanned', function (r) {
        var g = colGoals(r).filter(function (x) { return x.id === 'car'; })[0];
        return g ? monthText(g.month) : t('car.na');
      }],
      ['rMonth', function (r) {
        var g = E.findGoal(r.result, 'car');
        if (!g) return t('car.na');
        return g.completedMonth == null ? t('st.notReached') : monthText(g.completedMonth);
      }],
      ['rAfford', function (r) {
        if (!E.findGoal(r.result, 'car')) return t('car.na');
        return affordText(E.goalAffordability(profile, colGoals(r), 'car', opts));
      }],
      ['rAfter', function (r) { return r.monthlyAfter == null ? t('car.na') : money(r.monthlyAfter); }],
      ['rInterest', function (r) { return E.findGoal(r.result, 'car') ? money(r.loanInterest) : t('car.na'); }],
      ['rHouse', function (r) {
        var h = E.findGoal(r.result, 'house');
        if (!h) return t('car.na');
        return h.completedMonth == null ? t('st.notReached') : monthText(h.completedMonth);
      }],
      ['rLong', function (r) { return money(r.longTermAtHorizon); }],
      ['rNet', function (r) { return netText(r.result); }],
      ['rStress', stressCell]
    ];
    var tbody = document.createElement('tbody');
    rows.forEach(function (row) {
      var tr = document.createElement('tr');
      tr.appendChild(cell('th', t('car.' + row[0], { h: HORIZON, n: n })));
      cols.forEach(function (c) {
        var r = byKey[c.key];
        if (r) r.goals = c.goals;
        tr.appendChild(cell('td', r ? row[1](r) : t('car.needApr'), c.plan ? 'best' : (c.key === 'colDraft' ? 'draft' : '')));
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);

    var tax = assumptionItem('car.salesTaxRate');
    $('car-assume').textContent = t('car.assume', {
      tax: round(tax.value * 100), taxSrc: shortSource('car.salesTaxRate'), taxAsOf: tax.asOf.slice(0, 7),
      own: money(A.carOwnershipMonthly()), ownSrc: shortSource('car.insuranceAnnual'),
      miles: A.get('car.milesPerYear').toLocaleString('en-US')
    });
  }


  // The car module's settings as the snapshot the plan stores when applied.
  function draftCar() {
    var aprRaw = $('car-apr').value.trim();
    var loan = $('car-financing').value === 'loan';
    return { financing: $('car-financing').value, down: loan ? num($('car-down')) / 100 : 1,
             apr: loan && aprRaw !== '' ? Number(aprRaw) / 100 : 0, term: loan ? Number($('car-term').value) : 0,
             fee: num($('car-tax')) / 100, own: num($('car-own')), transit: num($('car-transit')), dep: num($('car-dep')) / 100 };
  }
  function planCarText(ap) {
    return { fin: t(ap.financing === 'loan' ? 'car.loan' : 'car.cash'), own: money(ap.own) };
  }
  function applyCar() {
    var sp = planCarSpec();
    if (!sp) return;
    sp.params.applied = draftCar();
    render();
  }

  /* ---------- Debt module (methodology § 6, rules C-14, C-15) ---------- */

  function debtName(d) {
    if (d.source !== 'profile') return t('sheet.loan', { name: goalName(d.source) });
    var dd = debts.filter(function (x) { return x.id === d.id; })[0];
    return dd ? dd.name : d.id;
  }

  function renderDebt(profile, opts, po) {
    var table = $('debt-compare');
    var out = $('debt-burden');
    table.textContent = '';
    out.textContent = '';
    $('debt-settings').hidden = !debts.length;
    $('debt-empty').hidden = debts.length > 0;
    if (!debts.length) return;

    var base = displayGoals();
    var cmp = E.debtVsSave(profile, base, po || payoffGoal(), opts);
    var withExtra = po && po.extraMonthly > 0;
    var thead = document.createElement('thead');
    var hr = document.createElement('tr');
    hr.appendChild(cell('th', ''));
    hr.appendChild(cell('th', t('debt.colPay'), withExtra ? 'best' : ''));
    hr.appendChild(cell('th', t('debt.colSave'), withExtra ? '' : 'best'));
    thead.appendChild(hr);
    table.appendChild(thead);
    var tbody = document.createElement('tbody');
    var rows = [
      ['debt.rFree', function (x) { return x.debtFreeMonth == null ? t('debt.notCleared') : monthText(x.debtFreeMonth); }],
      ['debt.rInterest', function (x) { return money(x.interest); }],
      ['debt.rLong', function (x) { return money(x.longTermAtHorizon); }],
      ['debt.rNet', function (x) { return netText(x.result); }]
    ];
    rows.forEach(function (r) {
      var tr = document.createElement('tr');
      tr.appendChild(cell('th', t(r[0], { h: HORIZON })));
      tr.appendChild(cell('td', r[1](cmp.payDebt), withExtra ? 'best' : ''));
      tr.appendChild(cell('td', r[1](cmp.save), withExtra ? '' : 'best'));
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    var lines = [];
    if (num($('debt-extra')) <= 0) lines.push(t('debt.noExtra'));
    else lines.push(t('debt.saved', { x: money(cmp.interestSaved), n: signedMoney(cmp.netWorthDifference) }));
    if (!E.netWorthView(cmp.save.result).complete) lines.push(t('nw.diffNote'));

    // DEBT-05, C-27: a debt that grows, and what the low ratio hides.
    var sim = withExtra ? cmp.payDebt.result : cmp.save.result;
    var health = E.debtHealth(sim);
    health.debts.forEach(function (d) {
      if (d.source !== 'profile') return;
      var name = debtName(d);
      if (d.grows) lines.push(t('debt.grows', { name: name, a: money(d.startBalance), b: money(d.balanceAtHorizon), h: HORIZON, p: money(d.cashPaid), i: money(d.interestAccrued), c: money(d.interestCapitalized) }));
      else if (!d.paysInterest) lines.push(t('debt.noShrink', { name: name }));
      else if (!d.cleared) lines.push(t('debt.slow', { name: name, b: money(d.balanceAtHorizon), h: HORIZON, s: pct(d.interestShare) }));
      if (d.annualRate > 0) lines.push(t('debt.rateNote', { name: name, r: pct(d.annualRate) }));
    });
    if (health.growing.length || health.notCovering.length) lines.push(t('debt.ratioCaveat'));
    // C-15, C-20: DTI on gross income against the CFPB guideline; the
    // take-home burden is reported beside it, never compared with it.
    var b = E.debtRatios(profile, sim, { renter: A.get('debt.burdenRenter'), homeowner: A.get('debt.burdenHomeowner') });
    var lim = { r: pct(A.get('debt.burdenRenter')), h: pct(A.get('debt.burdenHomeowner')) };
    if (b.grossKnown) lines.push(t('debt.dti', { max: pct(b.dtiMax), n: b.monthsAbove, r: lim.r, h: lim.h }));
    else lines.push(t('debt.dtiNeedGross', lim));
    lines.push(isFinite(b.debtServiceMax) ? t('debt.service', { max: pct(b.debtServiceMax) }) : t('cur.dtiNoIncome'));
    lines.forEach(function (l) { var p = document.createElement('p'); p.textContent = l; out.appendChild(p); });
  }

  /* ---------- Housing: rent or buy (rule C-13) ---------- */

  function renderHousing(profile, opts) {
    var sp = specs.filter(function (x) { return x.template === 'house'; })[0];
    $('house-module').hidden = !sp;
    $('stage-house-link').hidden = !sp;
    var table = $('house-compare');
    table.textContent = '';
    if (!sp) return;
    var q = sp.params;
    var hp = { id: sp.id, price: sp.amount, month: sp.month, downShare: Number(q.downPct) / 100, closingRate: Number(q.closingPct) / 100,
               mortgageRate: Number(q.rate) / 100, termMonths: Number(q.term), rentMonthly: Number(q.rent),
               ownershipMonthly: Number(q.ownership), appreciation: Number(q.appreciation) / 100, sellingCostRate: Number(q.sellPct) / 100 };
    var res = E.rentVsBuy(profile, goals, hp, opts);
    var mort = res.buy.result.debts.filter(function (d) { return d.source === sp.id; })[0];
    $('house-name').textContent = goalName(sp.id);
    var thead = document.createElement('thead');
    var hr = document.createElement('tr');
    hr.appendChild(cell('th', ''));
    hr.appendChild(cell('th', t('house.colBuy'), 'best'));
    hr.appendChild(cell('th', t('house.colRent')));
    thead.appendChild(hr);
    table.appendChild(thead);
    var na = t('car.na');
    var rows = [
      ['house.rFunded', res.buy.fundedMonth == null ? t('st.notReached') : monthText(res.buy.fundedMonth), na],
      ['house.rMonth', res.buy.purchaseMonth == null ? t('st.notReached') : monthText(res.buy.purchaseMonth), na],
      ['house.rPayment', mort && mort.payment != null ? money(mort.payment) : na, na],
      ['house.rAfter', res.buy.monthlyAfter == null ? na : money(res.buy.monthlyAfter), res.rent.monthlyAfter == null ? na : money(res.rent.monthlyAfter)],
      ['house.rInterest', money(res.buy.mortgageInterest), na],
      ['house.rEquity', res.buy.homeEquity == null ? na : money(res.buy.homeEquity), na],
      ['house.rNet', netText(res.buy.result), netText(res.rent.result)]
    ];
    var tbody = document.createElement('tbody');
    rows.forEach(function (r) {
      var tr = document.createElement('tr');
      tr.appendChild(cell('th', t(r[0], { h: HORIZON })));
      tr.appendChild(cell('td', r[1], 'best'));
      tr.appendChild(cell('td', r[2]));
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    $('house-diff').textContent = t('house.diff', { x: signedMoney(res.netWorthDifference), h: HORIZON }) +
      (E.netWorthView(res.buy.result).complete ? '' : ' ' + t('nw.diffNote'));
  }

  /* ---------- Stress tests (rules CAR-05, C-10) ---------- */

  // One reading of the stress inputs for every module. Zero means "not tested"
  // (BUG-04): no fallback ever replaces a 0 the user typed.
  function stressSettings() {
    return {
      months: Math.max(0, Math.round(num($('st-months')))),
      start: clampMonth(num($('st-start'))),
      shock: Math.max(0, num($('st-shock'))),
      shockMonth: clampMonth(num($('st-shock-month')))
    };
  }

  function renderStress(profile, opts, sim) {
    var ss = stressSettings();
    var months = ss.months, shock = ss.shock;
    var o = {};
    for (var k in opts) o[k] = opts[k];
    if (months > 0) o.stress = { startMonth: ss.start, months: months, incomeFactor: 0 };
    if (shock > 0) o.shocks = [{ month: ss.shockMonth, amount: shock }];
    var res = E.simulate(profile, goals, o);
    var table = $('stress-compare');
    table.textContent = '';
    var thead = document.createElement('thead');
    var hr = document.createElement('tr');
    hr.appendChild(cell('th', ''));
    hr.appendChild(cell('th', t('stress.colBase')));
    hr.appendChild(cell('th', t('stress.colStress'), 'best'));
    thead.appendChild(hr);
    table.appendChild(thead);
    var low = function (r) {
      var m = Infinity;
      r.timeline.forEach(function (row) { m = Math.min(m, row.emergency); });
      return m === Infinity ? 0 : m;
    };
    var rows = [
      ['stress.rLow', money(low(sim)), money(low(res))],
      ['stress.rDraw', sim.emergencyFirstDrawMonth == null ? t('stress.never') : monthText(sim.emergencyFirstDrawMonth),
        res.emergencyFirstDrawMonth == null ? t('stress.never') : monthText(res.emergencyFirstDrawMonth)],
      ['stress.rDeficit', money(sim.deficit), money(res.deficit)],
      ['stress.rExtra', '—', money(Math.max(0, res.deficit - sim.deficit))],
      ['stress.rLtDraw', money(sim.longTermDrawn), money(res.longTermDrawn)],
      ['stress.rCard', money(sim.shortfallDebtAtHorizon), money(res.shortfallDebtAtHorizon)],
      ['stress.rCardInterest', money(sim.shortfallInterest), money(res.shortfallInterest)],
      ['stress.rLong', money(sim.longTermAtHorizon), money(res.longTermAtHorizon)],
      ['stress.rNet', netText(sim), netText(res)]
    ];
    var tbody = document.createElement('tbody');
    rows.forEach(function (r) {
      var tr = document.createElement('tr');
      tr.appendChild(cell('th', t(r[0], { h: HORIZON })));
      tr.appendChild(cell('td', r[1]));
      tr.appendChild(cell('td', r[2], 'best'));
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    var later = [];
    sim.goals.forEach(function (g) {
      if (g.kind === 'payoff') return;
      var h = E.findGoal(res, g.id);
      if (g.reachedMonth != null && (h.reachedMonth == null || h.reachedMonth > g.reachedMonth)) {
        later.push(goalName(g.id) + gap() + (h.reachedMonth == null ? t('st.notReached') : t('impact.later', { n: h.reachedMonth - g.reachedMonth })));
      }
    });
    // GPT round 3, P1-05: split the stressed shortfall into what the plan
    // already had and what the shock adds.
    var extra = Math.max(0, res.deficit - sim.deficit);
    var verdict = res.deficit > 0 ? (sim.deficit > 0.5
      ? t('stress.split', { x: money(res.deficit), b: money(sim.deficit), e: money(extra), p: pct(res.deficit > 0 ? extra / res.deficit : 0) })
      : t('stress.deficit', { x: money(res.deficit), m: res.deficitFirstMonth })) + ' ' + shortfallText(profile, res)
      : res.longTermDrawn - sim.longTermDrawn > 0.5 ? t('stress.ltUsed', { x: money(res.longTermDrawn - sim.longTermDrawn) })
      : res.emergencyFirstDrawMonth != null ? t('stress.covered') : t('stress.untouched');
    $('stress-out').textContent = verdict + (later.length ? ' ' + t('stress.later', { list: later.join(lang === 'zh' ? '，' : ', ') }) : '');
  }

  /* ---------- Step 3: the current course (CFP step 3) ---------- */

  function renderCurrent(profile, sim) {
    var box = $('current-out');
    box.textContent = '';
    var on = [], late = [], miss = [];
    sim.goals.forEach(function (g) {
      if (g.kind === 'payoff') return;
      if (g.status === 'onTime') on.push(goalName(g.id));
      else if (g.status === 'late') late.push(goalName(g.id) + t('cur.lateBy', { n: g.delay }));
      else miss.push(goalName(g.id));
    });
    var sep = lang === 'zh' ? '、' : ', ';
    var rows = [];
    var goalsTotal = on.length + late.length + miss.length;
    var goalsLine = goalsTotal ? t('cur.goals', { n: on.length, total: goalsTotal }) : t('cur.noGoals');
    if (late.length) goalsLine += ' ' + t('cur.late', { list: late.join(sep) });
    if (miss.length) goalsLine += ' ' + t('cur.miss', { list: miss.join(sep) });
    var af = lastRun.afford || {};
    var unaff = [];
    sim.goals.forEach(function (g) {
      var a = af[g.id];
      if (!a || !a.funded) return;
      if (a.level === 'unaffordable') unaff.push(goalName(g.id) + (a.addedShortfall > 0.5 ? t('cur.shortBy', { x: money(a.addedShortfall) }) : t('cur.shortLate')));
    });
    if (unaff.length) goalsLine += ' ' + t('cur.unaffordable', { list: unaff.join(sep) });
    rows.push({ k: t('cur.kGoals'), v: goalsLine, state: miss.length || unaff.length ? 'warn' : late.length ? 'mid' : 'ok' });
    // Integrated view: which goals push which others later.
    // C-23: cash flow and resilience are separate questions.
    var risk = E.riskStatus(profile, sim, lastRun.opts);
    var cashLine = risk.cashflow ? t('cur.cashOk') : sim.deficit > 0
      ? t('cur.unsafeDeficit', { m: sim.deficitFirstMonth, x: money(sim.deficit) })
      : t('cur.unsafeDraw', { m: sim.emergencyFirstDrawMonth });
    rows.push({ k: t('cur.kCash'), v: cashLine, state: risk.cashflow ? 'ok' : 'warn' });
    // Resilience (GPT round 4, BUG-02): a plan that already falls short in
    // ordinary months has no resilience, whatever a stress test adds.
    var ss = stressSettings();
    var resLine, resState;
    var reserveText = reserveLine(risk);
    if (!risk.cashflow) {
      resLine = t('cur.resBaseFail') + ' ' + reserveText;
      resState = 'warn';
    } else if (!ss.months) {
      resLine = reserveText + ' ' + t('cur.stressOff');
      resState = risk.reserve ? 'none' : 'warn';
    } else {
      var st = E.simulate(profile, goals, Object.assign({}, lastRun.opts, { stress: { startMonth: ss.start, months: ss.months, incomeFactor: 0 } }));
      var ltUsed = st.longTermDrawn - sim.longTermDrawn;
      var stressText = st.deficit > 0.5 ? t('cur.stressGap', { n: ss.months, x: money(st.deficit) })
        : ltUsed > 0.5 ? t('cur.stressLt', { n: ss.months, x: money(ltUsed) }) : t('cur.stressOk', { n: ss.months });
      resLine = reserveText + ' ' + stressText;
      resState = !risk.reserve || st.deficit > 0.5 ? 'warn' : ltUsed > 0.5 ? 'mid' : 'ok';
    }
    rows.push({ k: t('cur.kResilience'), v: resLine, state: resState });
    var b = E.debtRatios(profile, sim, { renter: A.get('debt.burdenRenter'), homeowner: A.get('debt.burdenHomeowner') });
    var debtLine, debtState;
    if (b.grossKnown) {
      debtLine = t('cur.dti', { max: pct(b.dtiMax), n: b.monthsAbove });
      debtState = b.monthsAbove > 0 ? 'warn' : 'ok';
    } else {
      debtLine = isFinite(b.debtServiceMax) ? t('cur.dtiNeed', { s: pct(b.debtServiceMax) }) : t('cur.dtiNoIncome');
      debtState = 'none';
    }
    // C-27: a low ratio is not a healthy debt when the balance keeps growing.
    var health = E.debtHealth(sim);
    if (health.growing.length) {
      debtLine = t('cur.debtGrows', { list: health.growing.map(debtName).join(lang === 'zh' ? '、' : ', '), h: HORIZON }) + ' ' + debtLine + ' ' + t('cur.ratioCaveat');
      debtState = 'warn';
    } else if (health.uncleared.length && health.uncleared.some(function (d) { return d.source === 'profile'; })) {
      debtLine += ' ' + t('cur.debtUncleared', { h: HORIZON });
      if (debtState === 'ok') debtState = 'mid';
    }
    rows.push({ k: t('cur.kDebt'), v: debtLine, state: debtState });
    var mt = E.metrics(profile, sim);
    var minLiq = mt.series.reduce(function (x, r) { return r.liquidity == null ? x : Math.min(x, r.liquidity); }, Infinity);
    var last = mt.series[mt.series.length - 1];
    // BUG-11: with nothing to cover, months of cover do not apply (not 0).
    var liqFirst = mt.series[0].liquidity;
    var liqText = minLiq === Infinity ? t('cur.liquidNA')
      : t('cur.liquid', { a: liqFirst == null ? t('cur.na') : liqFirst.toFixed(1), b: minLiq.toFixed(1) });
    rows.push({ k: t('cur.kLiquid'), v: liqText +
      (mt.series[0].committed > 0.5 ? ' ' + t('cur.committed', { x: money(mt.series[0].committed) }) : ''), state: minLiq < 1 ? 'warn' : 'none' });
    var dl = document.createElement('dl');
    dl.className = 'status-list';
    rows.forEach(function (r) {
      var dt = document.createElement('dt');
      dt.textContent = r.k;
      var dd = document.createElement('dd');
      if (r.state !== 'none') {
        var tag = document.createElement('span');
        tag.className = 'st ' + (r.state === 'ok' ? 'st-onTime' : 'st-late');
        tag.textContent = t('cur.state.' + r.state);
        dd.appendChild(tag);
        dd.appendChild(document.createTextNode(' '));
      }
      dd.appendChild(document.createTextNode(r.v));
      dl.appendChild(dt);
      dl.appendChild(dd);
    });
    box.appendChild(dl);
  }

  /* ---------- Step 1: the monthly cash-flow statement ---------- */

  function renderCashflow(profile, sim) {
    var table = $('cashflow');
    table.textContent = '';
    var tb = document.createElement('tbody');
    var add = function (label, value, cls) {
      var tr = document.createElement('tr');
      if (cls) tr.className = cls;
      tr.appendChild(cell('th', label));
      tr.appendChild(cell('td', value));
      tb.appendChild(tr);
    };
    var m1 = sim.timeline[0];
    if (profile.grossMonthlyIncome) add(t('cf.gross'), money(profile.grossMonthlyIncome));
    add(t('cf.net'), money(m1.income));
    var ess = m1.alloc.essentials;
    var parts = [];
    if (profile.rentInEssentials != null) parts.push(t('cf.rent', { x: money(profile.rentInEssentials) }));
    if (profile.transportInEssentials != null) parts.push(t('cf.transport', { x: money(profile.transportInEssentials) }));
    add(t('cf.ess') + (parts.length ? ' (' + parts.join(lang === 'zh' ? '，' : ', ') + ')' : ''), '−' + money(ess));
    if (profile.debtPayment) add(t('cf.debt'), '−' + money(profile.debtPayment));
    if (m1.commitments) add(t('cf.family'), '−' + money(m1.commitments));
    add(t('cf.free'), money(m1.surplus), 'sheet-net');
    // Commitments that start later change the figure; say when.
    (profile.commitments || []).forEach(function (c) {
      if ((c.startMonth || 1) > 1 && c.amount) add(t('cf.later', { m: c.startMonth }), '−' + money(c.amount), 'muted-row');
    });
    table.appendChild(tb);
  }

  /* ---------- Step 1: background questions (a reference range, never a default) ---------- */

  function renderBackground() {
    var inc = $('bg-income').value;
    var hh = $('bg-household').value;
    var out = $('bg-out');
    if (!inc && !hh) { out.textContent = t('bg.none'); return; }
    var more = inc === 'variable' || inc === 'freelance' || hh === 'sole';
    var cur = num($('f-emergency'));
    out.innerHTML = '';
    out.appendChild(document.createTextNode(t(more ? 'bg.more' : 'bg.base', { n: cur }) + ' '));
    var a = document.createElement('a');
    a.href = 'https://www.citi.com/banking/personal-banking-guide/savings/how-much-emergency-fund-should-i-have';
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = t('bg.src');
    out.appendChild(a);
  }

  /* ---------- Step 2: values (CFP psychology domain) ---------- */

  // Each value points to one dimension; three picks set the priority preset.
  var VALUES = [['safety', null], ['freedom', 'life'], ['experience', 'life'], ['family', 'family'], ['care', 'family'],
                ['growth', 'development'], ['career', 'development'], ['independence', 'wealth'], ['future', 'wealth'], ['stability', null]];

  function renderValues() {
    var box = $('value-chips');
    box.textContent = '';
    VALUES.forEach(function (v) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip-btn';
      b.textContent = t('val.' + v[0]);
      var on = values.indexOf(v[0]) !== -1;
      b.setAttribute('aria-pressed', String(on));
      b.disabled = !on && values.length >= 3;
      b.addEventListener('click', function () {
        var i = values.indexOf(v[0]);
        if (i === -1 && values.length < 3) values.push(v[0]);
        else if (i !== -1) values.splice(i, 1);
        applyValues(true);
      });
      box.appendChild(b);
    });
  }

  // setScenario: only when the user picks values does the suggestion become
  // the scenario. Restoring a plan or switching language keeps the scenario
  // the user chose (BUG-43).
  function applyValues(setScenario) {
    renderValues();
    var out = $('val-out');
    if (!values.length) { out.textContent = t('val.none'); return; }
    var votes = {};
    values.forEach(function (k) {
      var dim = VALUES.filter(function (v) { return v[0] === k; })[0][1];
      if (dim) votes[dim] = (votes[dim] || 0) + 1;
    });
    var best = null, top = 0, tie = false;
    Object.keys(votes).forEach(function (d) {
      if (votes[d] > top) { best = d; top = votes[d]; tie = false; } else if (votes[d] === top) tie = true;
    });
    var scenario = !best || tie ? 'balanced' : best;
    if (setScenario) $('scenario').value = scenario;
    var list = values.map(function (k) { return t('val.' + k); }).join(lang === 'zh' ? '、' : ', ');
    var current = $('scenario').value;
    out.textContent = (current === scenario ? t('val.result', { list: list, sc: t('sc.' + scenario) })
      : t('val.resultManual', { list: list, sc: t('sc.' + scenario), cur: t('sc.' + current) })) +
      (values.indexOf('safety') !== -1 || values.indexOf('stability') !== -1 ? ' ' + t('val.safetyNote') : '');
    if (setScenario) schedule();
  }

  /* ---------- Step 4: options, each with its cost (CFP step 4; never advice) ---------- */

  function simWith(profile, gs, opts) { return E.simulate(profile, gs, Object.assign({}, opts, { order: E.scenarioOrder(gs, $('scenario').value) })); }

  function optionEffects(base, res, id) {
    var out = [];
    base.goals.forEach(function (b) {
      if (b.id === id || b.kind === 'payoff' || b.reachedMonth == null) return;
      var a = E.findGoal(res, b.id);
      if (!a || a.reachedMonth == null) out.push(goalName(b.id) + gap() + t('st.notReached'));
      else if (a.reachedMonth > b.reachedMonth) out.push(goalName(b.id) + gap() + t('impact.later', { n: a.reachedMonth - b.reachedMonth }));
    });
    var lt = res.longTermAtHorizon - base.longTermAtHorizon;
    if (lt < -0.5) out.push(t('opt.ltLess', { x: money(-lt) }));
    if (!E.isSafe(res)) out.push(t('opt.unsafe'));
    return out;
  }

  function renderOptions(profile, opts, sim) {
    var box = $('options-out');
    box.textContent = '';
    var todo = sim.goals.filter(function (g) { return g.kind !== 'payoff' && g.status !== 'onTime'; }).slice(0, 2);
    if (!todo.length) {
      var p0 = document.createElement('p');
      p0.textContent = E.isSafe(sim) ? t('opt.allOn') : t('opt.allOnUnsafe');
      box.appendChild(p0);
      return;
    }
    todo.forEach(function (r) {
      var sp = specById(r.id);
      if (!sp) return;
      var list = [];
      // a. Later: the earliest month it is reached on time.
      var em = E.earliestMonth(profile, goals, r.id, opts);
      if (em != null && em > sp.month) {
        var ga = goals.map(function (g) { return g.id === r.id ? buildGoal(Object.assign({}, sp, { month: em })) : g; });
        list.push({ text: t('opt.delay', { m: em, n: em - sp.month }), res: simWith(profile, ga, opts), apply: function () { sp.month = em; } });
      }
      // b. Smaller: the conservative budget at the same month.
      var templated = isTemplated(sp);
      var safeAmt = null, buildB;
      if (templated) {
        var builder = function (q) { var c = Object.assign({}, sp); c.amount = q.x; return buildGoal(c); };
        buildB = function (x) { return E.replaceGoal(goals, builder({ x: x })); };
      } else {
        buildB = function (x) { return E.withGoal(goals, r.id, { amount: x }); };
      }
      safeAmt = E.maxValue(profile, buildB, r.id, opts, 'noHarm', goals, sp.amount, budgetBounds(sp));
      if (safeAmt != null && safeAmt > 0 && safeAmt < sp.amount) {
        var gb = goals.map(function (g) { return g.id === r.id ? buildGoal(Object.assign({}, sp, { amount: safeAmt })) : g; });
        var fr = E.budgetFragility(profile, buildB, r.id, opts, 'noHarm', goals, safeAmt, budgetBounds(sp)) != null ? t('opt.fragile') : '';
        list.push({ text: t('opt.smaller', { x: money(safeAmt), d: money(sp.amount - safeAmt) }) + fr, res: simWith(profile, gb, opts), apply: function () { sp.amount = safeAmt; } });
      }
      // c. Spend less: the smallest monthly cut in essentials that puts it on time with the plan safe.
      var ess = profile.essentialExpenses;
      var okCut = function (x) {
        var p2 = Object.assign({}, profile, { essentialExpenses: ess - x });
        var res = E.simulate(p2, goals, opts);
        return E.findGoal(res, r.id).status === 'onTime' && E.isSafe(res) ? res : null;
      };
      var cap = Math.floor(ess * 0.3);
      if (cap >= 1 && okCut(cap)) {
        var lo = 0, hi = cap;
        while (hi - lo > 1) { var mid = Math.floor((lo + hi) / 2); if (okCut(mid)) hi = mid; else lo = mid; }
        var cut = hi;
        list.push({ text: t('opt.cut', { x: money(cut), a: money(ess), b: money(ess - cut) }), res: okCut(cut),
          apply: function () { $('f-essentials').value = round(ess - cut); } });
      }
      // d. Make it a must: it moves ahead of important goals.
      if ((sp.importance || 'important') !== 'must') {
        var gd = goals.map(function (g) { return g.id === r.id ? Object.assign({}, g, { importance: 'must' }) : g; });
        list.push({ text: t('opt.must'), res: simWith(profile, gd, opts), apply: function () { sp.importance = 'must'; } });
      }
      var h = document.createElement('h4');
      h.textContent = t('opt.for', { name: goalName(r.id), st: statusText(r) });
      box.appendChild(h);
      if (!list.length) {
        var pn = document.createElement('p');
        pn.className = 'muted small';
        pn.textContent = t('opt.none');
        box.appendChild(pn);
        return;
      }
      var wrap = document.createElement('div');
      wrap.className = 'table-scroll';
      var table = document.createElement('table');
      table.className = 'compare options';
      var thead = document.createElement('thead');
      var hr = document.createElement('tr');
      ['opt.colWay', 'opt.colResult', 'opt.colCost', 'opt.colTry'].forEach(function (k) { hr.appendChild(cell('th', t(k))); });
      thead.appendChild(hr);
      table.appendChild(thead);
      var tb = document.createElement('tbody');
      list.forEach(function (o) {
        var g = E.findGoal(o.res, r.id);
        var costs = optionEffects(sim, o.res, r.id);
        var tr = document.createElement('tr');
        tr.appendChild(cell('th', o.text));
        tr.appendChild(cell('td', g ? statusText(g) : '—'));
        tr.appendChild(cell('td', costs.length ? costs.join(lang === 'zh' ? '；' : '; ') : t('opt.noCost')));
        var tdb = document.createElement('td');
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'link-btn';
        b.textContent = t('opt.try');
        b.addEventListener('click', function () {
          o.apply();
          applied.push(goalName(r.id) + t('opt.colon') + o.text);
          buildGoalRows();
          fillGoalSelects();
          render();
          $('options-panel').scrollIntoView({ block: 'start' });
        });
        tdb.appendChild(b);
        tr.appendChild(tdb);
        tb.appendChild(tr);
      });
      table.appendChild(tb);
      wrap.appendChild(table);
      box.appendChild(wrap);
    });
    if (applied.length) {
      var pa = document.createElement('p');
      pa.className = 'muted small';
      pa.textContent = t('opt.applied', { list: applied.join(lang === 'zh' ? '；' : '; ') });
      box.appendChild(pa);
    }
  }

  /* ---------- Step 6: an action checklist built from month 1 (no products) ---------- */

  var checked = {};
  try { checked = JSON.parse(window.localStorage.getItem('wbw-checks') || '{}') || {}; } catch (e) { checked = {}; }
  // Ticks are stored under a short hash of the task, so the browser keeps
  // which tasks were ticked but no amounts (BUG-27).
  function checkKey(text) {
    var h = 2166136261;
    for (var i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return 'c' + h.toString(36);
  }
  function saveChecks() {
    try { window.localStorage.setItem('wbw-checks', JSON.stringify(checked)); } catch (e) { /* storage unavailable */ }
  }

  // Phases of the monthly ledger (round 2, issue 01): a new phase starts when
  // the money to plan changes or a destination starts or stops receiving.
  // Each destination shows its amount, or its range when it moves within a phase.
  function ledgerPhases(sim) {
    var dests = function (row) {
      var a = row.alloc, d = {};
      if (a.floor > 0.5) d.floor = a.floor;
      if (a.shortfallRepay > 0.5) d.repay = a.shortfallRepay;
      if (a.extraDebt > 0.5) d.debt = a.extraDebt;
      for (var g in a.goals) if (g !== 'payoff' && a.goals[g] > 0.5) d['g:' + g] = a.goals[g];
      if (a.longTerm > 0.5) d.lt = a.longTerm;
      return d;
    };
    var phases = [];
    var cur = null;
    sim.timeline.forEach(function (row) {
      var d = dests(row);
      var keys = Object.keys(d).sort().join('|');
      var sur = Math.round(row.surplus);
      if (!cur || cur.surplus !== sur || cur.keys !== keys) {
        cur = { from: row.month, to: row.month, surplus: sur, exact: row.surplus, keys: keys, ranges: {}, first: d };
        phases.push(cur);
      }
      cur.to = row.month;
      Object.keys(d).forEach(function (k) {
        var r = cur.ranges[k] || (cur.ranges[k] = { min: Infinity, max: -Infinity });
        r.min = Math.min(r.min, d[k]);
        r.max = Math.max(r.max, d[k]);
      });
    });
    return phases;
  }

  // Whole-dollar amounts that add up exactly (GPT round 3, P1-04): largest
  // remainder rounding on the phase's first month, so the transfers a user
  // sets up never exceed the money to plan.
  // total: the whole-dollar sum to reach; cents too small to list (under
  // $0.50) are folded into the listed items so the list adds up to it.
  function wholeDollars(map, total) {
    var keys = Object.keys(map);
    if (total == null) total = Math.round(keys.reduce(function (x, k) { return x + map[k]; }, 0));
    var out = {};
    var used = 0;
    keys.forEach(function (k) { out[k] = Math.floor(map[k] + 1e-9); used += out[k]; });
    keys.slice().sort(function (a, b) { return (map[b] - Math.floor(map[b] + 1e-9)) - (map[a] - Math.floor(map[a] + 1e-9)); })
      .slice(0, Math.max(0, total - used)).forEach(function (k) { out[k] += 1; });
    return out;
  }

  function phaseLines(ph) {
    var lines = [];
    var keys = Object.keys(ph.ranges);
    var steady = keys.every(function (k) { return ph.ranges[k].max - ph.ranges[k].min < 0.5; });
    var whole = steady && keys.length ? wholeDollars(ph.first, ph.exact > 0 ? Math.round(ph.exact) : null) : null;
    var amt = function (k) {
      var r = ph.ranges[k];
      if (whole) return money(whole[k]);
      return Math.round(r.max) - Math.round(r.min) < 1 ? money(r.min) : t('act.range', { a: money(r.min), b: money(r.max) });
    };
    // BUG-39: the tick key uses plain numbers, the same in every language.
    var key = function (k) {
      var r = ph.ranges[k];
      return whole ? String(whole[k]) : Math.round(r.min) + '-' + Math.round(r.max);
    };
    keys.forEach(function (k) {
      if (k === 'floor') lines.push({ id: 'floor', amt: key(k), text: t('act.floorPh', { x: amt(k) }) });
      else if (k === 'repay') lines.push({ id: 'repay', amt: key(k), text: t('act.repayPh', { x: amt(k) }) });
      else if (k === 'debt') lines.push({ id: 'debt', amt: key(k), text: t('act.debt', { x: amt(k) }) });
      else if (k === 'lt') lines.push({ id: 'lt', amt: key(k), text: t('act.lt', { x: amt(k) }) });
      else {
        var gid = k.slice(2);
        var g = goalById(gid);
        // BUG-08: a late goal is used when it is funded, not at its target month.
        var gr = lastRun && E.findGoal(lastRun.sim, gid);
        var late = g && gr && gr.completedMonth != null && gr.completedMonth > g.month;
        lines.push({ id: k, amt: key(k) + (late ? '|' + gr.completedMonth : ''), text: late ? t('act.goalLate', { x: amt(k), name: goalName(gid), m: g.month, r: gr.completedMonth })
          : t('act.goal', { x: amt(k), name: goalName(gid), m: g ? g.month : '' }) });
      }
    });
    return { lines: lines, total: whole ? keys.reduce(function (x, k) { return x + whole[k]; }, 0) : null };
  }


  var MAX_PHASES = 8;

  // all: every phase (the report); otherwise the first MAX_PHASES (the page).
  function actionItems(profile, sim, all) {
    var items = [];
    var phases = ledgerPhases(sim);
    (all ? phases : phases.slice(0, MAX_PHASES)).forEach(function (ph) {
      var head = ph.from === ph.to ? t('act.phase1', { a: ph.from, x: money(ph.surplus) }) : t('act.phase', { a: ph.from, b: ph.to, x: money(ph.surplus) });
      if (ph.surplus < 0) head += ' ' + t('act.short', { x: money(-ph.surplus) });
      var pl = phaseLines(ph);
      var check = ph.surplus <= 0 ? null : pl.total == null ? t('act.checkRange') :
        pl.total === ph.surplus ? t('act.checkOk', { x: money(pl.total) }) : t('act.checkOff', { x: money(pl.total), y: money(ph.surplus) });
      // BUG-26: a tick belongs to one task: this phase, this destination and
      // this amount. Any change to the plan that changes the task clears it.
      items.push({ head: head, check: check, lines: pl.lines.map(function (l) {
        return { id: checkKey([ph.from, ph.to, l.id, l.amt].join('|')), text: l.text };
      }) });
    });
    var general = [{ id: checkKey('auto'), text: t('act.auto') }];
    if (goalById('car')) general.push({ id: checkKey('car'), text: t('act.car') });
    if (profile.grossMonthlyIncome == null) general.push({ id: checkKey('gross'), text: t('act.gross') });
    general.push({ id: checkKey('review'), text: t('act.review') });
    items.push({ head: t('act.general'), lines: general });
    return items;
  }

  function renderActions(profile, sim) {
    var ul = $('act-list');
    ul.textContent = '';
    var groups = actionItems(profile, sim);
    // BUG-26: forget ticks for tasks the current plan no longer has.
    var live = {};
    actionItems(profile, sim, true).forEach(function (gr) { gr.lines.forEach(function (l) { live[l.id] = true; }); });
    var dropped = false;
    Object.keys(checked).forEach(function (k) { if (!live[k]) { delete checked[k]; dropped = true; } });
    if (dropped) saveChecks();
    groups.forEach(function (gr) {
      var li = document.createElement('li');
      li.className = 'act-phase';
      var h = document.createElement('p');
      h.className = 'act-head';
      h.textContent = gr.head;
      li.appendChild(h);
      var inner = document.createElement('ul');
      gr.lines.forEach(function (it) {
        var li2 = document.createElement('li');
        var lab = document.createElement('label');
        lab.className = 'check';
        var cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = !!checked[it.id];
        cb.addEventListener('change', function () {
          checked[it.id] = cb.checked;
          saveChecks();
        });
        var span = document.createElement('span');
        span.textContent = it.text;
        lab.appendChild(cb);
        lab.appendChild(span);
        li2.appendChild(lab);
        inner.appendChild(li2);
      });
      li.appendChild(inner);
      if (gr.check) { var c = document.createElement('p'); c.className = 'muted small act-check'; c.textContent = gr.check; li.appendChild(c); }
      ul.appendChild(li);
    });
    var total = ledgerPhases(sim).length;
    var more = $('act-more');
    more.textContent = total > MAX_PHASES ? t('act.more', { n: total - MAX_PHASES, m: ledgerPhases(sim)[MAX_PHASES].from }) : '';
  }

  /* ---------- Risk gaps (CFP risk domain: the gap only, never a product) ---------- */

  function renderRisk(profile, opts, sim) {
    var box = $('risk-card');
    box.textContent = '';
    var ss = stressSettings();
    var put = function (cls, tagKey, text) {
      var p = document.createElement('p');
      var tag = document.createElement('span');
      tag.className = 'st ' + cls;
      tag.textContent = t(tagKey);
      p.appendChild(tag);
      p.appendChild(document.createTextNode(' ' + text));
      box.appendChild(p);
    };
    // Each test against the plan without it: a gap the plan already has is
    // not the risk's doing (BUG-02), and a test set to 0 is not run (BUG-04).
    var line = function (res, key, vars) {
      var extra = res.deficit - sim.deficit;
      var ltUsed = res.longTermDrawn - sim.longTermDrawn;
      if (sim.deficit > 0.5) {
        put('st-late', 'risk.gap', t(key, vars) + ' ' + t('risk.baseGap', { b: money(sim.deficit), e: money(Math.max(0, extra)) }));
      } else if (extra > 0.5) {
        put('st-late', 'risk.gap', t(key, vars) + ' ' + t('risk.short', { x: money(res.deficit), m: res.deficitFirstMonth }));
      } else if (ltUsed > 0.5) {
        put('st-late', 'risk.mid', t(key, vars) + ' ' + t('risk.ltUsed', { x: money(ltUsed) }));
      } else {
        put('st-onTime', 'risk.ok', t(key, vars) + ' ' + t('risk.covered'));
      }
    };
    var h = document.createElement('h4');
    h.textContent = t('risk.title');
    box.appendChild(h);
    if (ss.months > 0) {
      line(E.simulate(profile, goals, Object.assign({}, opts, { stress: { startMonth: ss.start, months: ss.months, incomeFactor: 0 } })),
        'risk.income', { n: ss.months, m: ss.start });
    } else put('st-none', 'risk.off', t('risk.incomeOff'));
    if (ss.shock > 0) {
      line(E.simulate(profile, goals, Object.assign({}, opts, { shocks: [{ month: ss.shockMonth, amount: ss.shock }] })),
        'risk.shock', { x: money(ss.shock), m: ss.shockMonth });
    } else put('st-none', 'risk.off', t('risk.shockOff'));
    var note = document.createElement('p');
    note.className = 'muted small';
    note.textContent = t('risk.note');
    box.appendChild(note);
  }

  /* ---------- Step 5: a one-page report, built in the browser ---------- */

  function buildReport() {
    if (!lastRun) return;
    var profile = lastRun.profile, sim = lastRun.sim;
    var rep = $('report');
    rep.textContent = '';
    var el = function (tag, text, cls) { var e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; rep.appendChild(e); return e; };
    var table = function (head, rows) {
      var tb = document.createElement('table');
      tb.className = 'compare sheet';
      if (head) {
        var th = document.createElement('thead');
        var tr = document.createElement('tr');
        head.forEach(function (h) { tr.appendChild(cell('th', h)); });
        th.appendChild(tr);
        tb.appendChild(th);
      }
      var body = document.createElement('tbody');
      rows.forEach(function (r) {
        var tr = document.createElement('tr');
        r.forEach(function (c, i) { tr.appendChild(cell(i === 0 ? 'th' : 'td', c)); });
        body.appendChild(tr);
      });
      tb.appendChild(body);
      rep.appendChild(tb);
      return tb;
    };
    var now = new Date();
    var stamp = now.toISOString().slice(0, 10) + ' ' + now.toTimeString().slice(0, 5);
    var stale = el('p', t('rep.stale'), 'alert report-stale');
    stale.id = 'report-stale';
    stale.hidden = true;
    el('h4', t('rep.h'), 'report-title');
    el('p', t('rep.meta', { d: stamp, v: E.VERSION, h: HORIZON }), 'muted small');
    // Data integrity (round 2, issue 05): what is missing, assumed or unresolved.
    var issues = [];
    var risk = E.riskStatus(profile, sim, lastRun.opts);
    if (!sim.balanceSheet.complete) issues.push(t('rep.iDebt', { x: money(sim.balanceSheet.unknownDebtPayment) }));
    if (profile.grossMonthlyIncome == null) issues.push(t('rep.iGross'));
    if (profile.shortfallRate == null && sim.deficit > 0) issues.push(t('rep.iRate'));
    if (!risk.reserveTargetOk) issues.push(t('rep.iReserve', { n: fmtMonths(risk.reserveMonths), min: risk.reserveMin }));
    else if (!risk.reserveFilled) issues.push(t('rep.iUnfunded', { n: fmtMonths(risk.reserveMonths) }));
    else if (!risk.reserveKept) issues.push(t('rep.iBehind', { n: fmtMonths(risk.reserveMonths), m: risk.reserveShortMonth }));
    if (!risk.cashflow) issues.push(t('rep.iCash'));
    E.debtHealth(sim).growing.forEach(function (d) { issues.push(t('rep.iGrows', { name: debtName(d), a: money(d.startBalance), b: money(d.balanceAtHorizon) })); });
    A.items.forEach(function (a) { if (a.status === 'draft') issues.push(t('rep.iDraft', { id: t('asm.' + a.id) })); });
    el('h5', t('rep.s0'));
    el('p', issues.length ? t('rep.iCount', { n: issues.length }) : t('rep.iNone'), 'small');
    if (issues.length) {
      var ulI = document.createElement('ul');
      issues.forEach(function (x) { var li = document.createElement('li'); li.textContent = x; ulI.appendChild(li); });
      rep.appendChild(ulI);
    }
    el('p', t('rep.snapshot'), 'small');
    var snap = [];
    FIELDS.forEach(function (f) {
      var lab = $(f.id).parentNode.querySelector('span');
      snap.push((lab ? lab.textContent : f.id) + t('opt.colon') + ($(f.id).value === '' ? t('sheet.notGiven') : $(f.id).value));
    });
    el('p', snap.join(lang === 'zh' ? '；' : '; '), 'small muted');
    if (values.length) el('p', t('rep.values', { list: values.map(function (k) { return t('val.' + k); }).join(lang === 'zh' ? '、' : ', '), sc: t('sc.' + $('scenario').value) }));
    // 1. Situation
    el('h5', t('rep.s1'));
    var m1 = sim.timeline[0];
    table(null, [
      [t('cf.net'), money(m1.income)],
      [t('cf.ess'), money(m1.alloc.essentials)],
      [t('cf.debt'), money(profile.debtPayment)],
      [t('cf.family'), money((profile.commitments || []).reduce(function (x, c) { return x + (c.amount || 0); }, 0))],
      [t('cf.free'), money(m1.surplus)],
      [t('rep.savingsNow'), money(profile.savings)],
      [t('rep.netNow'), sim.balanceSheetStart.complete ? money(sim.balanceSheetStart.netWorth) : t('sheet.incomplete')]
    ]);
    // 2. Goals
    el('h5', t('rep.s2'));
    table([t('th.goal'), t('imp.label'), t('th.amount'), t('rep.target'), t('rep.funded'), t('rep.reached'), t('rep.afford'), t('rep.why')],
      sim.goals.filter(function (g) { return g.kind !== 'payoff'; }).map(function (g) {
        var sp = specById(g.id) || {};
        // Monthly support has no lump sum to fund: show when it starts.
        if (sp.template === 'support') {
          return [goalName(g.id), t('imp.' + (sp.importance || 'important')), t('rep.perMonth', { x: money(sp.amount || 0) }),
            t('rep.startsAt', { m: sp.month }), '—', '—', affordText((lastRun.afford || {})[g.id]), sp.why || '—'];
        }
        return [goalName(g.id), t('imp.' + (sp.importance || 'important')), money(sp.amount || 0), monthText(g.targetMonth),
          g.reachedMonth == null ? t('st.notReached') : monthText(g.reachedMonth),
          g.completedMonth == null ? t('st.notReached') : monthText(g.completedMonth) + (lang === 'zh' ? '，' : ', ') + statusText(g),
          affordText((lastRun.afford || {})[g.id]), sp.why || '—'];
      }));
    // 3. Analysis
    el('h5', t('rep.s3'));
    var cur = $('current-out').cloneNode(true);
    rep.appendChild(cur);
    // 4. Options tried
    el('h5', t('rep.s4'));
    el('p', applied.length ? applied.join(lang === 'zh' ? '；' : '; ') : t('rep.noneTried'));
    // 5. Balance sheets
    el('h5', t('rep.s5'));
    var s0 = sim.balanceSheetStart, s1 = sim.balanceSheet;
    var rowsBS = [
      [t('sheet.totalAssets'), money(s0.totalAssets), money(s1.totalAssets)],
      [s1.complete ? t('sheet.totalLiabilities') : t('sheet.knownLiabilities'), money(s0.totalLiabilities), money(s1.totalLiabilities)]
    ];
    if (!s1.complete) rowsBS.push([t('sheet.unknownDebt', { x: money(s1.unknownDebtPayment) }), t('sheet.notGiven'), t('sheet.notGiven')]);
    rowsBS.push([t('sheet.net'), s0.complete ? money(s0.netWorth) : t('sheet.incomplete'), s1.complete ? money(s1.netWorth) : t('sheet.incomplete')]);
    table([t('m.metric'), t('sheet.today'), monthText(HORIZON)], rowsBS);
    // 6. Actions
    el('h5', t('rep.s6'));
    actionItems(profile, sim, true).forEach(function (gr) {
      el('p', gr.head, 'small act-head');
      if (gr.check) el('p', gr.check, 'small muted');
      var ul = document.createElement('ul');
      gr.lines.forEach(function (it) { var li = document.createElement('li'); li.textContent = it.text; ul.appendChild(li); });
      rep.appendChild(ul);
    });
    // 7. Assumptions with sources
    el('h5', t('rep.s7'));
    table([t('rep.aItem'), t('rep.aValue'), t('rep.aSource')], A.items.map(function (a) {
      return [t('asm.' + a.id), asmValue(a), a.source + ', ' + a.asOf + (a.status === 'draft' ? (lang === 'zh' ? '（' + t('rep.draft') + '）' : ' (' + t('rep.draft') + ')') : '')];
    }));
    el('p', t('rep.basis'), 'small');
    // 8. Limits
    el('h5', t('rep.s8'));
    el('p', t('proto.disclaimer'), 'small');
    el('p', t('rep.limits'), 'small');
    // Appendix: the full month-by-month ledger the action list comes from.
    el('h5', t('rep.s9'));
    el('p', t('rep.ledgerNote'), 'small muted');
    var lr = ledgerRows(sim);
    var tw = table(lr.head, lr.rows.map(function (r) { return r.map(function (x, i) { return i === 0 ? String(x) : money(x); }); }));
    var wrap = document.createElement('div');
    wrap.className = 'table-scroll';
    rep.insertBefore(wrap, tw);
    wrap.appendChild(tw);
    tw.classList.add('ledger');
    rep.hidden = false;
    $('rep-print').hidden = false;
    $('rep-print').disabled = false;
  }

  // The month-by-month ledger (GPT round 3, P1-04): what comes in, what goes
  // out, the money to plan and where every dollar of it goes.
  function ledgerRows(sim) {
    var goalIds = [];
    sim.timeline.forEach(function (row) {
      for (var g in row.alloc.goals) if (g !== 'payoff' && goalIds.indexOf(g) < 0) goalIds.push(g);
    });
    var head = [t('lg.month'), t('lg.income'), t('lg.essentials'), t('lg.family'), t('lg.debt'), t('lg.surplus'),
      t('lg.floor'), t('lg.repay'), t('lg.extra')].concat(goalIds.map(goalName)).concat([t('lg.lt'), t('lg.short'), t('lg.emergency'), t('lg.longTerm')]);
    var rows = sim.timeline.map(function (row) {
      var a = row.alloc;
      return [row.month, row.income, a.essentials + a.shock + a.running, row.commitments, a.debt + (lastRun.profile.debtPayment || 0), row.surplus,
        a.floor, a.shortfallRepay || 0, a.extraDebt].concat(goalIds.map(function (g) { return a.goals[g] || 0; }))
        .concat([a.longTerm, row.surplus < 0 ? -row.surplus : 0, row.emergency, row.longTerm]);
    });
    return { head: head, rows: rows };
  }

  function ledgerCsv(sim) {
    var lr = ledgerRows(sim);
    // BUG-22: text that a spreadsheet would read as a formula is prefixed with
    // an apostrophe; numbers are written as numbers.
    var q = function (x) {
      var v = String(x);
      if (typeof x !== 'number' && /^[=+\-@\t\r]/.test(v)) v = "'" + v;
      return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
    };
    return '\ufeff' + [lr.head].concat(lr.rows.map(function (r) { return r.map(function (x, i) { return i === 0 ? x : Math.round(x * 100) / 100; }); }))
      .map(function (r) { return r.map(q).join(','); }).join('\r\n');
  }

  function exportCsv() {
    if (!freshAndValid()) return;
    var csv = ledgerCsv(lastRun.sim);
    var ok = download('wealth-before-wealth-ledger-' + new Date().toISOString().slice(0, 10) + '.csv', csv, 'text/csv');
    var box = $('act-csv-text');
    box.value = csv.replace(/^\ufeff/, '');
    box.hidden = false;
    $('act-csv-status').textContent = t(ok ? 'act.csvDone' : 'act.csvFallback');
  }

  // Inputs with errors: the report on screen is from the last valid inputs.
  function markReportStale(on) {
    $('rep-make').disabled = on;
    $('rep-make-note').hidden = !on;
    // BUG-12: nothing that writes out the plan runs while the inputs and the
    // results on screen disagree.
    ['rev-save', 'rev-copy', 'act-csv'].forEach(function (id) { $(id).disabled = on; });
    $('rev-invalid-note').hidden = !on;
    $('act-invalid-note').hidden = !on;
    var s0 = $('report-stale');
    if (s0) s0.hidden = !on;
    if (!$('report').hidden) $('rep-print').disabled = on;
  }

  function printReport() {
    document.body.classList.add('printing-report');
    try { window.print(); } catch (e) { /* printing unavailable in this frame */ }
    setTimeout(function () { document.body.classList.remove('printing-report'); }, 500);
  }

  /* ---------- Step 7: save, import and compare (nothing leaves the browser) ---------- */

  function planData() {
    return {
      app: 'wealth-before-wealth', format: 1, savedOn: new Date().toISOString().slice(0, 10), engine: E.VERSION,
      inputs: FIELDS.reduce(function (o, f) { o[f.id] = $(f.id).value; return o; }, {}),
      specs: specs, debts: debts, scenario: $('scenario').value, values: values,
      car: ['car-financing', 'car-down', 'car-apr', 'car-term', 'car-tax', 'car-own', 'car-transit', 'car-dep', 'car-stress'].reduce(function (o, id) { o[id] = $(id).value; return o; }, {}),
      debtSettings: { extra: $('debt-extra').value, method: $('debt-method').value, start: $('debt-start').value,
                      rollover: $('debt-rollover').checked, position: $('debt-position').value },
      // BUG-13: the stress test is part of the plan's risk analysis.
      stress: STRESS_IDS.reduce(function (o, id) { o[id] = $(id).value; return o; }, {}),
      // The planned debt leaves out a balance that was never given (C-22).
      unknownDebtPayment: lastRun && !lastRun.sim.balanceSheet.complete ? lastRun.sim.balanceSheet.unknownDebtPayment : 0,
      start: lastRun ? { m: 0, savings: Math.round(lastRun.sim.balanceSheetStart.totalAssets), debt: Math.round(lastRun.sim.balanceSheetStart.totalLiabilities) } : null,
      planned: lastRun ? lastRun.sim.timeline.map(function (r) {
        var payoffSet = {};
        lastRun.sim.goals.forEach(function (g) { if (g.kind === 'payoff') payoffSet[g.id] = true; });
        // BUG-16: money paid toward a debt is gone, not savings.
        var goalsSum = 0;
        for (var k in r.goals) if (!payoffSet[k]) goalsSum += r.goals[k];
        return { m: r.month, savings: Math.round(r.emergency + r.longTerm + goalsSum), debt: Math.round(r.debt), net: Math.round(r.netWorth) };
      }) : []
    };
  }

  function download(name, text, type) {
    try {
      var blob = new Blob([text], { type: type });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      return true;
    } catch (e) { return false; }
  }

  function revStatus(msg, warn) {
    var p = $('rev-status');
    p.textContent = msg;
    p.className = warn ? 'note note-warn' : 'note';
    p.hidden = false;
  }

  // Bring the results up to date with what is typed now; false if invalid.
  function freshAndValid() {
    clearTimeout(timer);
    render();
    return validateAll();
  }

  function savePlan() {
    if (!freshAndValid()) return;
    var text = JSON.stringify(planData());
    $('rev-text').value = text;
    revTextOurs = true;
    var ok = download('wealth-before-wealth-plan-' + new Date().toISOString().slice(0, 10) + '.json', text, 'application/json');
    revStatus(t(ok ? 'rev.saved' : 'rev.savedFallback'));
  }

  var STRESS_IDS = ['st-months', 'st-start', 'st-shock', 'st-shock-month'];

  // BUG-14: text this page wrote out (the CSV and the plan text) follows the
  // plan. It is rewritten after every valid change and cleared while inputs
  // are invalid. Text the user pasted in is left alone.
  var revTextOurs = false;
  function refreshWrittenText() {
    var box = $('act-csv-text');
    if (!box.hidden) {
      var csv = ledgerCsv(lastRun.sim).replace(/^\ufeff/, '');
      if (box.value !== csv) { box.value = csv; $('act-csv-status').textContent = t('act.csvUpdated'); }
    }
    if (revTextOurs) {
      var text = JSON.stringify(planData());
      if ($('rev-text').value !== text) { $('rev-text').value = text; revStatus(t('rev.textUpdated')); }
    }
  }
  function clearWrittenText() {
    var box = $('act-csv-text');
    if (!box.hidden) { box.value = ''; box.hidden = true; $('act-csv-status').textContent = t('act.csvCleared'); }
    if (revTextOurs && $('rev-text').value) { $('rev-text').value = ''; revStatus(t('rev.textCleared'), true); }
  }

  // BUG-12: a saved plan is checked against the same rules as typed inputs
  // before it can be compared or restored.
  // A raw value against an input rule, the same test inputError applies.
  // BUG-50: text in a file must be a number as a number box writes it (the
  // HTML "valid floating-point number": 4800, -0.5, .5, 1e3). Hex ("0x10"),
  // spaces, "+5" or "Infinity" are refused, so Number() and parseFloat()
  // always agree on what was read.
  var NUM_TEXT = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][-+]?\d+)?$/;
  function rawError(rule, value) {
    if (!rule) return null;
    if (value == null || value === '') return rule.optional ? null : 'empty';
    var v;
    if (typeof value === 'number') v = value;
    else if (typeof value === 'string' && NUM_TEXT.test(value)) v = Number(value);
    else return 'number';
    if (!isFinite(v)) return 'number';
    if (rule.int && Math.floor(v) !== v) return 'int';
    if (v < rule.min || v > rule.max) return 'range';
    return null;
  }

  var TEMPLATES = ['oneoff', 'reserve', 'pet', 'support', 'grad', 'house', 'custom', 'carSimple'];
  var PLAN_KEYS = ['app', 'format', 'savedOn', 'engine', 'inputs', 'specs', 'debts', 'scenario', 'values', 'car',
    'debtSettings', 'unknownDebtPayment', 'start', 'stress', 'planned'];
  var CAR_KEYS = ['car-financing', 'car-down', 'car-apr', 'car-term', 'car-tax', 'car-own', 'car-transit', 'car-dep', 'car-stress'];
  var DIMENSIONS = ['security', 'life', 'development', 'family', 'wealth'];

  // BUG-20, BUG-37, BUG-38: a plan from a file passes every check a typed
  // plan would, and has nothing the page did not write: known keys only,
  // numbers where numbers belong, every option from its list, and the same
  // cross-field limits as the inputs. Returns false at the first problem.
  function planInputsValid(d) {
    var isObj = function (x) { return x != null && typeof x === 'object' && !Array.isArray(x); };
    var fin = function (x) { return typeof x === 'number' && isFinite(x); };
    var scalar = function (x) { return x == null || typeof x === 'string' || typeof x === 'number'; };
    var only = function (obj, keys) { return Object.keys(obj).every(function (k) { return keys.indexOf(k) >= 0; }); };
    // BUG-47: every key present too, so nothing is filled from the page as it stands.
    var exactly = function (obj, keys) { return only(obj, keys) && keys.every(function (k) { return k in obj; }); };
    // BUG-52: a file from an earlier version may leave out a detail the page
    // lets you leave blank (added later, or not written then). It counts as
    // blank, and upgradePlan writes it as blank. A required detail must be there.
    var complete = function (obj, keys, rules) {
      return only(obj, keys) && keys.every(function (k) { return k in obj || !!(rules[k] && rules[k].optional); });
    };
    var inRange = function (x, lo, hi) { return fin(x) && x >= lo && x <= hi; };
    if (!isObj(d) || !only(d, PLAN_KEYS) || d.app !== 'wealth-before-wealth' || d.format !== 1) return false;
    // Inputs: exactly the page's fields, each a valid value.
    var fieldIds = FIELDS.map(function (f) { return f.id; });
    if (!isObj(d.inputs) || !complete(d.inputs, fieldIds, RULES)) return false;
    for (var f = 0; f < fieldIds.length; f++) {
      var v0 = d.inputs[fieldIds[f]];
      if (!scalar(v0) || rawError(RULES[fieldIds[f]], v0)) return false;
    }
    var n = function (id) { return Number(d.inputs[id]); };
    var has = function (id) { return d.inputs[id] != null && String(d.inputs[id]).trim() !== ''; };
    var ess = n('f-essentials');
    if (has('f-gross') && n('f-gross') < n('f-income')) return false;
    if (has('f-rent') && n('f-rent') > ess) return false;
    if (has('f-transport') && n('f-transport') > ess) return false;
    if (has('f-rent') && has('f-transport') && n('f-rent') + n('f-transport') > ess) return false;
    // C-17: a saving never removes more than the part of essentials it replaces.
    var transCap = has('f-transport') ? Math.min(n('f-transport'), ess) : ess;
    var rentCap = has('f-rent') ? Math.min(n('f-rent'), ess) : ess;
    // Settings groups.
    // The page always writes these; a file without them was not written by it.
    // (stress was added on 2026-12-06 and may be missing from earlier files.)
    if (d.car == null || d.debtSettings == null || d.values == null || d.scenario == null) return false;
    if (d.stress != null) {
      if (!isObj(d.stress) || !exactly(d.stress, STRESS_IDS)) return false;
      for (var sk in d.stress) if (!scalar(d.stress[sk]) || rawError(RULES[sk], d.stress[sk])) return false;
      if (Number(d.stress['st-months']) > 0 && Number(d.stress['st-start']) + Number(d.stress['st-months']) - 1 > HORIZON) return false;
    }
    if (d.car != null) {
      if (!isObj(d.car) || !complete(d.car, CAR_KEYS, RULES)) return false;
      for (var ck in d.car) {
        var cv = d.car[ck];
        if (!scalar(cv)) return false;
        if (ck === 'car-financing') { if (['cash', 'loan'].indexOf(cv) < 0) return false; }
        // BUG-51: exactly one of the list's own values, so "060" is refused.
        else if (ck === 'car-term') { if (['36', '48', '60', '72'].indexOf(cv) < 0) return false; }
        else if (rawError(RULES[ck], cv)) return false;
      }
      if (Number(d.car['car-transit'] || 0) > transCap + 0.005) return false;
    }
    if (d.debtSettings != null) {
      var ds = d.debtSettings;
      if (!isObj(ds) || !exactly(ds, ['extra', 'method', 'start', 'rollover', 'position'])) return false;
      if (!scalar(ds.extra) || !scalar(ds.start)) return false;
      if (rawError(RULES['debt-extra'], ds.extra) || rawError(RULES['debt-start'], ds.start)) return false;
      if (['avalanche', 'snowball'].indexOf(ds.method) < 0 || ['before', 'after'].indexOf(ds.position) < 0) return false;
      if (typeof ds.rollover !== 'boolean') return false;
    }
    if (d.scenario != null && ['balanced', 'life', 'family', 'development', 'wealth'].indexOf(d.scenario) < 0) return false;
    if (d.values != null) {
      var known = VALUES.map(function (v) { return v[0]; });
      if (!Array.isArray(d.values) || d.values.length > 3) return false;
      for (var vi = 0; vi < d.values.length; vi++) {
        if (known.indexOf(d.values[vi]) < 0 || d.values.indexOf(d.values[vi]) !== vi) return false;
      }
    }
    // Goals.
    // BUG-49: a plan may have no goals; the page lets you delete them all.
    if (!Array.isArray(d.specs) || d.specs.length > MAX_GOALS) return false;
    var ids = {};
    for (var s2 = 0; s2 < d.specs.length; s2++) {
      var sp = d.specs[s2];
      if (!isObj(sp) || !only(sp, ['id', 'template', 'dimension', 'amount', 'month', 'params', 'importance', 'why', 'name', 'renamable'])) return false;
      if (!('params' in sp) || !isObj(sp.params)) return false;   // BUG-48: never null
      // Ids are the benchmark's names or u1, u2 ... with a sensible number.
      // BUG-56: never an id the page uses itself ("payoff", the extra debt
      // payments) or a built-in object name such as "constructor".
      if (typeof sp.id !== 'string' || !/^(?:[A-Za-z]{1,20}|u\d{1,6})$/.test(sp.id) || ids[sp.id]) return false;
      if (RESERVED_IDS.indexOf(sp.id.toLowerCase()) >= 0 || sp.id in Object.prototype) return false;
      ids[sp.id] = true;
      if (TEMPLATES.indexOf(sp.template) < 0 || DIMENSIONS.indexOf(sp.dimension) < 0) return false;
      if (!fin(sp.amount) || !Number.isInteger(sp.month)) return false;
      if (rawError(sp.template === 'support' ? GOAL_RULES.supportMonthly : GOAL_RULES.amount, sp.amount) || rawError(GOAL_RULES.month, sp.month)) return false;
      if (sp.importance != null && ['must', 'important', 'wish'].indexOf(sp.importance) < 0) return false;
      if (sp.why != null && (typeof sp.why !== 'string' || sp.why.length > 120)) return false;
      if (sp.name != null && (typeof sp.name !== 'string' || sp.name.length > 40)) return false;
      if (sp.renamable != null && typeof sp.renamable !== 'boolean') return false;
      var q = sp.params;
      // BUG-48: every detail the template needs is present, none extra.
      var need = Object.keys(DEFAULT_PARAMS[sp.template] || {});
      // BUG-52: a detail that may be left blank may also be missing (earlier files).
      if (!complete(q, need, GOAL_RULES) && !(sp.template === 'carSimple' && only(q, ['applied']))) return false;
      for (var pk in q) {
        if (pk === 'applied') {
          var ap = q.applied;
          if (!isObj(ap) || !only(ap, ['financing', 'down', 'apr', 'term', 'fee', 'own', 'transit', 'dep'])) return false;
          if (['cash', 'loan'].indexOf(ap.financing) < 0 || !inRange(ap.down, 0, 1) || !inRange(ap.apr, 0, 0.4) ||
              !inRange(ap.fee, 0, 0.2) || !inRange(ap.own, 0, 10000) || !inRange(ap.transit, 0, 5000) || !inRange(ap.dep, 0, 0.6)) return false;
          if (ap.financing === 'loan' ? [36, 48, 60, 72].indexOf(ap.term) < 0 : ap.term !== 0) return false;
          if (ap.transit > transCap + 0.005) return false;
          continue;
        }
        if (pk === 'kind') { if (['spend', 'reserve'].indexOf(q.kind) < 0) return false; continue; }
        // The same rule as the input box, optional only where the box is.
        if (!scalar(q[pk]) || rawError(GOAL_RULES[pk], q[pk])) return false;
      }
      // The same limits as the inputs: a loan pays tuition only; a cut never exceeds essentials.
      if (sp.template === 'grad' && Number(q.loanAmount || 0) > sp.amount) return false;
      if (sp.template === 'house' && Number(q.rent || 0) > rentCap + 0.005) return false;
      if ((sp.template === 'custom' || sp.template === 'pet') && Number(q.monthly || 0) < 0 && -Number(q.monthly) > ess) return false;
    }
    // Debts.
    if (d.debts != null) {
      if (!Array.isArray(d.debts) || d.debts.length > MAX_DEBTS) return false;
      var dids = {};
      for (var di = 0; di < d.debts.length; di++) {
        var db = d.debts[di];
        if (!isObj(db) || !only(db, ['id', 'name', 'balance', 'apr', 'minPayment'])) return false;
        if (typeof db.id !== 'string' || !/^d\d{1,6}$/.test(db.id) || dids[db.id] || typeof db.name !== 'string' || db.name.length > 40) return false;
        dids[db.id] = true;
        if (!fin(db.balance) || !fin(db.apr) || !fin(db.minPayment)) return false;
        if (rawError(GOAL_RULES.balance, db.balance) || rawError(GOAL_RULES.apr, db.apr) || rawError(GOAL_RULES.minPayment, db.minPayment)) return false;
      }
    }
    // The recorded plan: months 1, 2, 3 ... with real, non-negative amounts.
    var rowOk = function (r, m) {
      return isObj(r) && r.m === m && fin(r.savings) && r.savings >= 0 && fin(r.debt) && r.debt >= 0 && (r.net == null || fin(r.net));
    };
    // BUG-44: a full record, one row for every month of the horizon.
    if (!Array.isArray(d.planned) || d.planned.length !== HORIZON) return false;
    for (var pi = 0; pi < d.planned.length; pi++) if (!rowOk(d.planned[pi], pi + 1)) return false;
    if (d.start != null && !rowOk(d.start, 0)) return false;
    if (d.unknownDebtPayment != null && !(fin(d.unknownDebtPayment) && d.unknownDebtPayment >= 0)) return false;
    if (d.engine != null && typeof d.engine !== 'string') return false;
    if (typeof d.savedOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d.savedOn)) return false;
    var day = new Date(d.savedOn + 'T00:00:00Z');
    // A real calendar day (2026-02-30 is not), not in the future.
    if (isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== d.savedOn || day.getTime() > Date.now() + 86400000) return false;
    return true;
  }

  // Defaults for a file saved before the stress settings were kept (BUG-47).
  var LEGACY_STRESS = { 'st-months': 3, 'st-start': 31, 'st-shock': 5000, 'st-shock-month': 20 };

  // BUG-52: a valid file brought up to the current format. Anything it may
  // leave out (an optional input, car detail or goal detail) is written as
  // blank, and missing stress settings get LEGACY_STRESS, so the page never
  // keeps a value from before the restore.
  function upgradePlan(d) {
    var c = JSON.parse(JSON.stringify(d));
    FIELDS.forEach(function (f) { if (!(f.id in c.inputs)) c.inputs[f.id] = ''; });
    CAR_KEYS.forEach(function (k) { if (!(k in c.car)) c.car[k] = ''; });
    if (c.stress == null) c.stress = JSON.parse(JSON.stringify(LEGACY_STRESS));
    c.specs.forEach(function (sp) {
      var def = DEFAULT_PARAMS[sp.template] || {};
      Object.keys(def).forEach(function (k) { if (!(k in sp.params)) sp.params[k] = def[k]; });
    });
    return c;
  }

  // Ids the page gives its own goals (the extra debt payments), never a saved goal's (BUG-56).
  var RESERVED_IDS = ['payoff'];

  // BUG-54: a file that is refused also drops the one loaded before it, so
  // Restore can never bring back an earlier file.
  function clearReview() {
    review = null;
    $('rev-compare').hidden = true;
    $('rev-table').textContent = '';
    $('rev-out').textContent = '';
  }

  function readPlan(text) {
    var d;
    clearReview();
    if (!String(text || '').trim()) { revStatus(t('rev.empty'), true); return; }
    try { d = JSON.parse(text); } catch (e) { revStatus(t('rev.bad'), true); return; }
    if (!d || d.app !== 'wealth-before-wealth' || !d.inputs || !d.specs) { revStatus(t('rev.bad'), true); return; }
    if (!planInputsValid(d)) { revStatus(t('rev.invalidPlan'), true); return; }
    review = upgradePlan(d);
    $('rev-compare').hidden = false;
    var months = monthsSince(d.savedOn);
    revStatus(months === 0 ? t('rev.loadedToday', { d: d.savedOn }) : t('rev.loaded', { d: d.savedOn, n: months }));
    renderReview();
  }

  // BUG-38: restoring is all or nothing. If anything fails part way, the
  // settings from before the restore come back.
  function restorePlan() {
    if (!review) return;
    if (!planInputsValid(review)) { revStatus(t('rev.invalidPlan'), true); return; }
    var before = JSON.parse(JSON.stringify(planData()));
    var appliedBefore = applied.slice();
    var saved = review;
    try {
      applyPlan(saved);
      revStatus(t('rev.restored', { d: saved.savedOn }));
    } catch (e) {
      try { applyPlan(before); applied = appliedBefore; } catch (e2) { /* the page keeps what it has */ }
      revStatus(t('rev.restoreFailed'), true);
    }
  }

  function applyPlan(d) {
    Object.keys(d.inputs).forEach(function (id) { if ($(id)) $(id).value = d.inputs[id]; });
    // BUG-55: the options tried belong to the plan they were tried on; a
    // restored plan starts with none, and an open report is out of date.
    applied = [];
    $('report').hidden = true;
    $('rep-print').hidden = true;
    specs = JSON.parse(JSON.stringify(d.specs));
    debts = JSON.parse(JSON.stringify(d.debts || []));
    // New goal and debt ids continue after the highest one restored.
    nextId = specs.concat(debts).reduce(function (n, x) { var m = /^[ud](\d+)$/.exec(x.id); return m ? Math.max(n, Number(m[1]) + 1) : n; }, 1);
    $('scenario').value = d.scenario || 'balanced';
    values = (d.values || []).slice();
    Object.keys(d.car || {}).forEach(function (id) { if ($(id)) $(id).value = d.car[id]; });
    var ds = d.debtSettings || {};
    if (ds.extra != null) $('debt-extra').value = ds.extra;
    if (ds.method) $('debt-method').value = ds.method;
    if (ds.start != null) $('debt-start').value = ds.start;
    $('debt-rollover').checked = ds.rollover !== false;
    if (ds.position) $('debt-position').value = ds.position;
    // A file saved before the stress settings were kept gets the defaults,
    // not whatever the page shows now (BUG-47).
    var st = d.stress || LEGACY_STRESS;
    STRESS_IDS.forEach(function (id) { $(id).value = st[id]; });
    buildGoalRows();
    buildDebtRows();
    fillGoalSelects();
    applyValues(false);
    render();
  }

  // Whole months since a plan was saved, 0 within the first half month.
  function monthsSince(day) {
    return Math.max(0, Math.round((Date.now() - new Date(day).getTime()) / (30.44 * 86400000)));
  }

  function renderReview() {
    if (!review) return;
    // A plan saved this month is compared with where it started, not month 1.
    var months = Math.min(HORIZON, monthsSince(review.savedOn));
    // BUG-44: compare with the row for this month, never a stand-in.
    var row = months === 0 ? (review.start || review.planned[0]) : review.planned[months - 1];
    if (months === 0 && !review.start) months = 1;   // files saved before the start was recorded
    var table = $('rev-table');
    table.textContent = '';
    var out = $('rev-out');
    if (!row) { out.textContent = ''; return; }
    var actualRaw = $('rev-actual').value.trim();
    var debtRaw = $('rev-actual-debt').value.trim();
    var actual = actualRaw === '' ? null : Number(actualRaw);
    var actualDebt = debtRaw === '' ? null : Number(debtRaw);
    // BUG-28: actual figures must be real amounts of $0 or more.
    var badAct = function (v, raw, el) {
      var bad = (raw !== '' && !(isFinite(v) && v >= 0)) || ($(el).validity && $(el).validity.badInput);
      if (bad) $(el).setAttribute('aria-invalid', 'true'); else $(el).removeAttribute('aria-invalid');
      return bad;
    };
    var badSave = badAct(actual, actualRaw, 'rev-actual');
    var badDebt = badAct(actualDebt, debtRaw, 'rev-actual-debt');
    if (badSave || badDebt) {
      table.textContent = '';
      $('rev-out').textContent = t('rev.badActual');
      return;
    }
    var thead = document.createElement('thead');
    var hr = document.createElement('tr');
    [t('m.metric'), months === 0 ? t('rev.colPlanToday') : t('rev.colPlan', { m: months }), t('rev.colActual'), t('rev.colGap')].forEach(function (h) { hr.appendChild(cell('th', h)); });
    thead.appendChild(hr);
    table.appendChild(thead);
    var tb = document.createElement('tbody');
    var add = function (label, plan, act, partial) {
      var tr = document.createElement('tr');
      tr.appendChild(cell('th', label));
      tr.appendChild(cell('td', partial ? t('rev.planPartial', { x: money(plan) }) : money(plan)));
      tr.appendChild(cell('td', act == null ? '—' : money(act)));
      tr.appendChild(cell('td', act == null || partial ? '—' : signedMoney(act - plan)));
      tb.appendChild(tr);
    };
    add(t('rev.rowSavings'), row.savings, actual);
    add(t('rev.rowDebt'), row.debt, actualDebt, review.unknownDebtPayment > 0);
    table.appendChild(tb);
    var past = monthsSince(review.savedOn) > HORIZON ? t('rev.pastHorizon', { h: HORIZON }) + ' ' : '';
    if (actual == null) { out.textContent = past + t('rev.enter'); return; }
    var gap = actual - row.savings;
    out.textContent = past + (Math.abs(gap) < Math.max(100, row.savings * 0.02) ? t('rev.onTrack')
      : gap > 0 ? t('rev.ahead', { x: money(gap) }) : t('rev.behind', { x: money(-gap) }));
  }

  // A one-year review reminder as a calendar file, built in the browser.
  function downloadIcs() {
    var d = new Date();
    d.setFullYear(d.getFullYear() + 1);
    var ymd = d.toISOString().slice(0, 10).replace(/-/g, '');
    var stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    var esc = function (x) { return x.replace(/[,;\\]/g, function (c) { return '\\' + c; }); };
    var ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Wealth Before Wealth//Review//EN', 'BEGIN:VEVENT',
      'UID:review-' + stamp + '@wealth-before-wealth', 'DTSTAMP:' + stamp, 'DTSTART;VALUE=DATE:' + ymd,
      'SUMMARY:' + esc(t('rev.icsTitle')), 'DESCRIPTION:' + esc(t('rev.icsBody')), 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    var ok = download('wealth-before-wealth-review.ics', ics, 'text/calendar');
    revStatus(t(ok ? 'rev.icsDone' : 'rev.icsFail'));
  }

  /* ---------- Wiring ---------- */

  function init() {
    loadBenchmark();

    // Typing waits 300 ms; a finished change (blur, a pick from a list) renders at once.
    var now = function () { clearTimeout(timer); render(); };
    FIELDS.forEach(function (f) { $(f.id).addEventListener('input', schedule); $(f.id).addEventListener('change', now); });
    // A scenario picked by hand is kept; the values note says how it differs.
    $('scenario').addEventListener('change', function () { if (values.length) applyValues(false); });
    ['scenario', 'plan-goal', 'impact-month', 'impact-amount', 'impact-first',
      'car-financing', 'car-down', 'car-apr', 'car-term', 'car-tax', 'car-own', 'car-transit', 'car-stress', 'car-dep',
      'debt-extra', 'debt-method', 'debt-start', 'debt-rollover', 'debt-position', 'st-months', 'st-start', 'st-shock', 'st-shock-month'].forEach(function (id) {
      $(id).addEventListener('input', $(id).tagName === 'SELECT' ? now : schedule);
      $(id).addEventListener('change', now);
    });
    $('impact-goal').addEventListener('change', function () {
      var g = specById($('impact-goal').value);
      if (g) {
        $('impact-month').value = g.month;
        $('impact-amount').value = g.amount;
      }
      render();
    });
    $('goal-add').addEventListener('click', addGoal);
    // Links to a folded panel open it first, so the jump lands on its contents.
    document.querySelectorAll('a[href="#sheet-panel"]').forEach(function (a) {
      a.addEventListener('click', function () { $('sheet-panel').open = true; });
    });
    $('car-apply').addEventListener('click', applyCar);
    $('act-csv').addEventListener('click', exportCsv);
    $('rep-make').addEventListener('click', function () { buildReport(); $('report').scrollIntoView({ block: 'start' }); });
    $('rep-print').addEventListener('click', printReport);
    $('rev-save').addEventListener('click', savePlan);
    $('rev-ics').addEventListener('click', downloadIcs);
    $('rev-copy').addEventListener('click', function () {
      if (!freshAndValid()) return;
      $('rev-text').value = JSON.stringify(planData());
      revTextOurs = true;
      $('rev-text').select();
      try { if (navigator.clipboard) navigator.clipboard.writeText($('rev-text').value); } catch (e) { /* clipboard unavailable */ }
      revStatus(t('rev.copied'));
    });
    $('rev-load').addEventListener('click', function () { readPlan($('rev-text').value); });
    $('rev-text').addEventListener('input', function () { revTextOurs = false; });
    $('rev-file').addEventListener('change', function () {
      var f = $('rev-file').files && $('rev-file').files[0];
      if (!f) return;
      var fr = new FileReader();
      fr.onload = function () { readPlan(String(fr.result)); };
      fr.readAsText(f);
    });
    $('rev-restore').addEventListener('click', restorePlan);
    ['rev-actual', 'rev-actual-debt'].forEach(function (id) { $(id).addEventListener('input', renderReview); });
    ['bg-income', 'bg-household'].forEach(function (id) { $(id).addEventListener('change', renderBackground); });
    $('debt-add').addEventListener('click', addDebt);
    $('reset').addEventListener('click', function () {
      checked = {};      // BUG-26: a reset starts the action list unticked
      saveChecks();
      loadBenchmark();
      fillGoalSelects();
      render();
    });
    $('lang-toggle').addEventListener('click', function () {
      lang = lang === 'zh' ? 'en' : 'zh';
      try { window.localStorage.setItem('lcfp-lang', lang); } catch (e) { /* storage unavailable */ }
      applyLanguage();
    });

    applyLanguage();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
