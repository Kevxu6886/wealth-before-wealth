/* The paycheck ledger: where one month's pay goes in the benchmark case, read
   straight from the engine's monthly allocation. Nothing moves but state:
   the month control changes the rows. Uses LCFPEngine, LCFPBaseCase, LCFPi18n. */
(function () {
  'use strict';

  var E = window.LCFPEngine;
  var BASE = window.LCFPBaseCase;
  var I18N = window.LCFPi18n;
  var lang = document.documentElement.lang === 'en' ? 'en' : 'zh';
  var sim = null;

  function t(key, vars) {
    var table = I18N.STRINGS[lang] || I18N.STRINGS.zh;
    if (vars && vars.n === 1 && table[key + '.one'] != null) key = key + '.one';
    var text = table[key] != null ? table[key] : I18N.STRINGS.zh[key];
    if (text == null) return key;   // BUG-40: a missing string shows its key, never throws
    return I18N.format(text, vars);
  }
  var moneyFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function money(x) { return moneyFmt.format(Math.round(x)); }
  function $(id) { return document.getElementById(id); }

  function row(name, amount, income, tagText, tagKind) {
    var tr = document.createElement('tr');
    var th = document.createElement('th');
    th.scope = 'row';
    th.textContent = name;
    var td = document.createElement('td');
    td.className = 'num';
    var fig = document.createElement('span');
    fig.className = 'ledger-fig';
    fig.textContent = money(amount);
    var bar = document.createElement('span');
    bar.className = 'ledger-bar';
    bar.setAttribute('aria-hidden', 'true');
    var fill = document.createElement('span');
    fill.style.transform = 'scaleX(' + Math.max(0, Math.min(1, income > 0 ? amount / income : 0)).toFixed(4) + ')';
    bar.appendChild(fill);
    td.appendChild(fig);
    td.appendChild(bar);
    var st = document.createElement('td');
    if (tagText) {
      var tag = document.createElement('span');
      tag.className = 'tag tag--' + tagKind;
      tag.textContent = tagText;
      st.appendChild(tag);
    }
    tr.appendChild(th);
    tr.appendChild(td);
    tr.appendChild(st);
    return tr;
  }

  function render() {
    var input = $('ledger-month');
    var body1 = $('ledger-floor');
    var body2 = $('ledger-value');
    if (!input || !body1 || !body2) return;
    if (!sim) sim = E.simulate(BASE.profile, BASE.goals, { horizon: BASE.horizon });
    var m = Math.min(BASE.horizon, Math.max(1, parseInt(input.value, 10) || 1));
    $('ledger-month-out').textContent = t('month', { m: m });

    var p = BASE.profile;
    var a = sim.timeline[m - 1].alloc;
    var income = E.incomeAt(p, m);
    var commitments = E.commitmentsAt(p, m);
    var floorItems = [
      { name: t('layer.essentials'), amount: p.essentialExpenses },
      { name: t('layer.debt'), amount: p.debtPayment },
      { name: t('layer.parents'), amount: commitments },
      { name: t('goal.emergency'), amount: a.floor }
    ];
    var floorTotal = 0;
    body1.textContent = '';
    floorItems.forEach(function (f) {
      if (f.amount <= 0.5) return;
      floorTotal += f.amount;
      body1.appendChild(row(f.name, f.amount, income, t('ledger.paidFirst'), 'on'));
    });

    body2.textContent = '';
    var paidGoals = 0;
    var zero = [];
    sim.order.forEach(function (id) {
      var r = E.findGoal(sim, id);
      var amt = a.goals[id] || 0;
      var done = r.reachedMonth != null && r.reachedMonth < m;
      var tagText, kind;
      if (amt > 0.5) { tagText = t('ledger.saving'); kind = 'in'; paidGoals += 1; }
      else if (done) { tagText = t('ledger.saved'); kind = 'out'; }
      else { tagText = t('stack.zero'); kind = 'out'; zero.push(t('goal.' + id)); }
      body2.appendChild(row(t('goal.' + id), amt, income, tagText, kind));
    });
    if (a.longTerm > 0.5) body2.appendChild(row(t('ledger.longterm'), a.longTerm, income, '', ''));

    var rest = income - floorTotal;
    $('ledger-title').innerHTML = t('ledger.title', { income: money(income), floor: money(floorTotal) });
    // BUG-29: say where the rest actually went this month.
    var toGoals = 0;
    sim.order.forEach(function (id) { toGoals += a.goals[id] || 0; });
    var lt = a.longTerm > 0.5 ? a.longTerm : 0;
    var lead;
    if (rest <= 0.5) lead = t('ledger.leadNone');
    else if (paidGoals === 0) lead = t('ledger.leadAllLt', { rest: money(rest) });
    else if (lt > 0) lead = t('ledger.leadSplit', { rest: money(rest), g: money(toGoals), n: paidGoals, lt: money(lt) });
    else lead = t('ledger.lead', { rest: money(rest), n: paidGoals });
    $('ledger-lead').textContent = lead;
    $('ledger-zero').textContent = zero.length && rest > 0.5
      ? t('ledger.zero', { goals: zero.join(lang === 'zh' ? '、' : ', ') })
      : '';
    $('ledger-caption').textContent = t('ledger.caption', { m: m, income: money(income) });
  }

  document.addEventListener('lcfp:lang', function (ev) {
    lang = ev.detail && ev.detail.lang === 'en' ? 'en' : 'zh';
    render();
  });

  function init() {
    var input = $('ledger-month');
    if (input) input.addEventListener('input', render);
    render();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
