/* ============================================================
   Debt Calculator (MVP step 2)
   - Add / edit / delete debts
   - Avalanche, Snowball, and Cash Flow Index strategies
     (CFI = balance / minimum payment; lowest CFI is paid first)
   - Extra monthly payment, payoff date, interest, schedule
   - Payment cycles and must-be-paid-by dates (see debt-math.js)
   - "Minimum payments only" baseline: debt-free date and
     interest if each debt only ever gets its required minimum
   ============================================================ */
(function () {
  "use strict";
  const KEY = window.LiferigData.STORAGE.debt;
  // Shared helpers + app-wide currency from the Settings module
  const { esc, uid, plural, money, money0, moneyCompact } = window.Liferig;
  const STRATEGIES = [
    { key: "avalanche", label: "Avalanche" },
    { key: "snowball", label: "Snowball" },
    { key: "cfi", label: "Cash Flow Index" }
  ];
  const STRAT_LABELS = { avalanche: "Avalanche", snowball: "Snowball", cfi: "Cash Flow Index" };
  const state = { debts: [], extra: 0, strategy: "avalanche", folded: false };
  let openId = null; // the debt whose details are showing
  let editingId = null;
  let pendingDeleteId = null;
  let deleteTimer = null;
  let lastSim = null;
  let resizeTimer = null;

  const $ = (id) => document.getElementById(id);
  const els = {
    name: $("d-name"), balance: $("d-balance"), apr: $("d-apr"), min: $("d-min"),
    freq: $("d-freq"), next: $("d-next"), due: $("d-due"), track: $("d-track"), miss: $("d-miss"), after: $("d-after"), held: $("d-held"),
    addBtn: $("d-add-btn"), cancelBtn: $("d-cancel-btn"), error: $("d-error"),
    empty: $("debt-empty"), tableWrap: $("debt-table-wrap"), tbody: $("debt-tbody"), tableFoot: $("debt-total-row"),
    strategyBtns: Array.from(document.querySelectorAll(".strategy-card")),
    extra: $("d-extra"),
    summary: $("debt-summary"), planEmpty: $("plan-empty"), planResults: $("plan-results"),
    warning: $("plan-warning"), chart: $("debt-chart"), chartSub: $("chart-sub"),
    payoffList: $("payoff-list"), scheduleBody: $("schedule-tbody"),
    minEmpty: $("min-empty"), minResults: $("min-results"), minWarning: $("min-warning"),
    minDate: $("min-date"), minDateSub: $("min-date-sub"), minFirst: $("min-first"), minFirstSub: $("min-first-sub"),
    minInterest: $("min-interest"), minInterestSub: $("min-interest-sub"), minCompare: $("min-compare"), minTbody: $("min-tbody")
  };

  // ---------- helpers ----------
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const parseNum = (v) => {
    const s = String(v).trim().replace(/,/g, "");
    if (s === "") return NaN;
    const n = Number(s);
    return Number.isFinite(n) ? n : NaN;
  };
  const M = window.Liferig.debtMath;
  const MARGIN_DAYS = 3; // aim to clear deadline debts this many days early
  const FREQ_LABELS = { weekly: "weekly", biweekly: "every 2 weeks", semimonthly: "twice a month", monthly: "monthly" };
  function todayIso() {
    const n = new Date();
    return M.isoOf(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) / 86400000);
  }
  const validIso = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) && !isNaN(M.dayOf(v)) && M.isoOf(M.dayOf(v)) === v;
  const localDate = (iso) => { const p = iso.split("-").map(Number); return new Date(p[0], p[1] - 1, p[2]); };
  const monthYear = (iso) => localDate(iso).toLocaleDateString(undefined, { month: "short", year: "numeric" });
  const shortMonth = (iso) => localDate(iso).toLocaleDateString(undefined, { month: "short", year: "2-digit" });
  const shortDate = (iso) => localDate(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const fullDate = (iso) => localDate(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  const perMonth = (d) => M.monthlyEquivalent(d);
  // The saved date only sets the rhythm; this rolls it forward to the next real one
  function nextPayment(d) {
    if (!d.next) return "";
    const from = Math.max(M.dayOf(todayIso()), M.dayOf(d.next));
    for (let x = from; x < from + 40; x++) if (M.dueCount(d.freq, M.dayOf(d.next), x, x + 1)) return M.isoOf(x);
    return "";
  }
  function fmtMonths(m) {
    if (m <= 0) return "under 1 mo";
    const y = Math.floor(m / 12), r = m % 12;
    if (!y) return m + " mo";
    return r ? y + " yr " + r + " mo" : y + (y === 1 ? " yr" : " yrs");
  }
  // Cash Flow Index = balance / minimum payment (lower = pay first)
  const cfiValue = (balance, min) => (min > 0 ? balance / min : Infinity);
  function fmtCfi(v) {
    if (!isFinite(v)) return "—";
    return v >= 100 ? String(Math.round(v)) : v.toFixed(1);
  }

  // ---------- simulation ----------
  // Turns the saved debts into what debtMath needs, and its weekly result into
  // the months the screens show. Results are kept until something changes.
  const toMath = (d, today) => ({
    balance: d.balance, apr: d.apr / 100, min: d.min, freq: d.freq, next: M.dayOf(d.next || today),
    promo: d.due ? (d.miss === "deferred" ? "deferred" : "rate") : null,
    promoEnd: d.due ? M.dayOf(d.due) : null,
    promoRate: (d.miss === "goal" ? d.apr : d.after) / 100, held: d.held
  });
  let simCache = {};
  function simulate(debts, extra, strategy) {
    const today = todayIso(), start = M.dayOf(today);
    const cacheKey = JSON.stringify([debts, extra, strategy, today]);
    if (simCache[cacheKey]) return simCache[cacheKey];
    const math = debts.map((d) => toMath(d, today));
    const totalMin = math.reduce((t, d) => t + M.monthlyEquivalent(d), 0);
    const budget = totalMin + Math.max(0, extra);
    const sim = M.simulate(math, strategy, budget, start, { marginDays: MARGIN_DAYS });
    const monthIndex = (iso) => { const p = iso.split("-").map(Number); return p[0] * 12 + p[1]; };
    const monthsTo = (day) => (day == null ? null : monthIndex(M.isoOf(day)) - monthIndex(today));
    const total = (w) => w.bal.reduce((t, b) => t + b, 0);

    // Weeks grouped by the month they start in
    const timeline = [{ date: today, balance: total(sim.weeks[0]), interest: 0, payment: 0, principal: 0 }];
    let key = "";
    for (let i = 1; i < sim.weeks.length; i++) {
      const w = sim.weeks[i], iso = M.isoOf(w.day - 7);
      if (iso.slice(0, 7) !== key) { key = iso.slice(0, 7); timeline.push({ date: iso, balance: 0, interest: 0, payment: 0, principal: 0 }); }
      const row = timeline[timeline.length - 1];
      row.interest += w.interest; row.payment += w.paid; row.balance = total(w);
      row.principal = row.payment - row.interest;
    }
    const result = debts.map((d, i) => ({
      id: d.id, name: d.name, balance: d.balance, apr: d.apr, min: d.min, freq: d.freq, due: d.due, miss: d.miss,
      cfi: cfiValue(d.balance, perMonth(d)), interest: sim.interestBy[i],
      payoffDate: sim.payoff[i] == null ? null : M.isoOf(sim.payoff[i]), payoffMonth: monthsTo(sim.payoff[i]),
      deadline: M.deadlineCheck(math[i], i, sim, start, MARGIN_DAYS)
    }));
    const out = {
      finished: sim.finished, months: monthsTo(sim.end), endDate: sim.end == null ? null : M.isoOf(sim.end),
      totalInterest: sim.interest, deferred: sim.deferred, shortfall: sim.shortfall,
      totalMin: totalMin, budget: budget, result: result, timeline: timeline
    };
    if (Object.keys(simCache).length > 12) simCache = {};
    return (simCache[cacheKey] = out);
  }

  // ---------- regular-payments-only baseline ----------
  // No extra money, and no rolling a finished payment into another debt.
  function simulateMinimums(debts) {
    const sim = simulate(debts, 0, "min");
    const rows = sim.result.map((r) => {
      const rate = r.due && r.miss !== "goal" ? debts.find((d) => d.id === r.id).after : r.apr;
      return Object.assign({}, r, {
        months: r.payoffMonth,
        why: r.payoffMonth != null ? "" : (perMonth(r) <= r.balance * rate / 1200 + 1e-9 ? "never" : "slow")
      });
    });
    const stuck = rows.filter((r) => r.months == null);
    return { rows: rows, stuck: stuck, allFinish: !stuck.length, months: sim.months, endDate: sim.endDate, totalInterest: sim.totalInterest };
  }

  // ---------- persistence ----------
  function save() {
    return window.Liferig.store(KEY, state);
  }
  function sanitizeDebts(arr) {
    if (!Array.isArray(arr)) return [];
    return arr.map((d) => ({
      id: String(d && d.id ? d.id : uid()),
      name: String((d && d.name) || "Debt").slice(0, 60),
      balance: num(d && d.balance),
      apr: num(d && d.apr),
      min: num(d && d.min),
      freq: d && FREQ_LABELS[d.freq] ? d.freq : "monthly",
      next: d && validIso(d.next) ? d.next : "",
      due: d && validIso(d.due) ? d.due : "",
      miss: d && ["deferred", "rate", "goal"].indexOf(d.miss) >= 0 ? d.miss : "deferred",
      after: Math.max(0, num(d && d.after)),
      held: Math.max(0, num(d && d.held)),
      track: !!(d && d.track)
    })).filter((d) => d.balance > 0 && (d.min > 0 || d.track) && d.apr >= 0);
  }
  function load() {
    let raw = {};
    try { raw = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (e) {}
    state.debts = sanitizeDebts(raw.debts);
    state.extra = Math.max(0, num(raw.extra));
    state.folded = !!raw.folded;
    state.strategy = STRAT_LABELS[raw.strategy] ? raw.strategy : "avalanche";
    els.extra.value = state.extra ? state.extra : "";
    // Currency lives in Settings now; this control mirrors it
  }

  // Debts marked "track only" show their balance but stay out of every payment,
  // date and interest figure
  const planned = () => state.debts.filter((d) => !d.track);

  // ---------- debt list ----------
  function deadlineHtml(r) {
    const c = r.deadline;
    if (!c) return "";
    const by = "Must be paid off by " + fullDate(r.due);
    if (c.state === "passed") return '<div class="row-warn">Payoff date ' + esc(fullDate(r.due)) + ' has passed</div>';
    if (c.state === "miss") {
      return '<div class="row-warn"><strong>' + esc(by) + ". This plan misses it</strong> with " + esc(money(c.left, 2)) + " left" +
        (c.added > 0 ? " and adds about " + esc(money(c.added, 2)) + " in interest" : "") + ".</div>";
    }
    if (c.state === "close") return '<div class="row-warn">' + esc(by) + ". Cutting it close.</div>";
    return '<div class="payoff-meta">' + esc(by) + " \u00b7 clears by " + esc(fullDate(M.isoOf(c.day + 6))) + "</div>";
  }

  function renderDebtList() {
    editor.park();
    const has = state.debts.length > 0;
    els.empty.hidden = has;
    els.tableWrap.hidden = !has || state.folded;
    $("d-fold-head").hidden = !has;
    $("d-fold").setAttribute("aria-expanded", String(!state.folded));
    $("d-fold-sub").hidden = !has || !state.folded;
    $("d-fold-sub").textContent = plural(state.debts.length, "debt") + " \u00b7 " + money0(state.debts.reduce((t, d) => t + d.balance, 0));
    if (!has) { els.tbody.innerHTML = ""; return; }

    const sim = simulate(planned(), state.extra, state.strategy);
    const byId = {};
    sim.result.forEach((r) => { byId[r.id] = r; });
    els.tbody.innerHTML = planned().concat(state.debts.filter((d) => d.track)).map((d) => {
      const monthlyInterest = d.balance * d.apr / 1200;
      const next = nextPayment(d), r = byId[d.id], id = esc(d.id), open = openId === d.id;
      // Problems always show; everything else waits until the debt is opened
      let alerts = "", facts = "";
      if (d.track) {
        if (d.due) {
          const t = "Must be paid off by " + esc(fullDate(d.due));
          if (d.due < todayIso()) alerts = '<div class="row-warn">' + t + "</div>"; else facts = '<div class="payoff-meta">' + t + "</div>";
        }
      } else {
        if (!next) alerts = '<div class="row-warn">Edit this debt to set its payment cycle and next date</div>';
        if (r && r.deadline && ['miss', 'close', 'passed'].indexOf(r.deadline.state) < 0) facts = deadlineHtml(r); else alerts += deadlineHtml(r);
        if (perMonth(d) <= monthlyInterest + 1e-9) alerts += '<div class="row-warn">Payments don\u2019t cover ' + esc(money(monthlyInterest, 2)) + "/mo interest</div>";
      }
      const fact = (label, value) => "<div><span>" + label + "</span>" + value + "</div>";
      return '<div class="debt-item' + (open ? " open" : "") + '" data-debt-row="' + id + '">' +
        '<button type="button" class="debt-line" data-toggle="' + id + '" aria-expanded="' + open + '">' +
          '<span class="debt-line-main"><span class="debt-name">' + esc(d.name) + (d.track ? ' <span class="status mute">Track only</span>' : "") + "</span>" +
          (d.track ? "" : '<span class="payoff-meta">' + esc(money(d.min, 2)) + " " + FREQ_LABELS[d.freq] + (next ? " \u00b7 next " + esc(shortDate(next)) : "") + "</span>") + "</span>" +
          '<span class="debt-line-amt">' + esc(money(d.balance, 2)) + '</span><span class="chev"></span>' +
        "</button>" + alerts +
        '<div class="debt-more">' +
          '<div class="debt-facts">' + fact("APR", d.apr.toFixed(2) + "%") +
            (d.track ? "" : fact("Interest", esc(money(monthlyInterest, 2)) + "/mo") + fact("Cash Flow Index", esc(fmtCfi(cfiValue(d.balance, perMonth(d)))))) + "</div>" + facts +
          '<div class="row-actions">' +
          (pendingDeleteId === d.id
            ? '<button type="button" class="btn small danger" data-del="' + id + '">Delete?</button>' +
              '<button type="button" class="btn secondary small" data-nodel="' + id + '">Cancel</button>'
            : '<button type="button" class="btn secondary small" data-edit="' + id + '" aria-label="Edit ' + esc(d.name) + '">Edit</button>' +
              '<button type="button" class="btn secondary small" data-del="' + id + '" aria-label="Delete ' + esc(d.name) + '">Delete</button>') +
        "</div></div></div>";
    }).join("");

    const totalBalance = state.debts.reduce((s, d) => s + d.balance, 0);
    const totalMin = planned().reduce((s, d) => s + perMonth(d), 0);
    els.tableFoot.textContent = "Total balance " + money(totalBalance, 2) + " · Regular payments " + money(totalMin, 2) + "/mo";
    if (editor.isInline()) placeUnderRow($("debt-form"));
  }

  // ---------- plan: stats, comparison, chart, order, schedule ----------
  function renderPlan() {
    const has = planned().length > 0;
    els.summary.hidden = !state.debts.length;
    const outside = state.debts.filter((d) => d.track).reduce((t, d) => t + d.balance, 0);
    $("stat-total").textContent = money0(state.debts.reduce((t, d) => t + d.balance, 0));
    $("stat-total-sub").textContent = outside ? "incl. " + money0(outside) + " track only" : "across " + plural(state.debts.length, "debt");
    els.planEmpty.hidden = has;
    els.planResults.hidden = !has;

    els.strategyBtns.forEach((b) => {
      const active = b.dataset.strategy === state.strategy;
      b.classList.toggle("active", active);
      b.setAttribute("aria-checked", active ? "true" : "false");
    });

    function setTag(key, text) {
      const tag = $("tag-" + key);
      tag.textContent = text || ""; tag.hidden = !text;
    }

    if (!has) {
      STRATEGIES.forEach((s) => { setTag(s.key, ""); $("cmp-" + s.key + "-time").textContent = ""; $("cmp-" + s.key + "-interest").textContent = ""; });
      $("compare-note").textContent = "";
      ["stat-budget", "stat-time", "stat-interest"].forEach((id) => { $(id).textContent = "\u2014"; });
      ["stat-budget-sub", "stat-date", "stat-interest-sub"].forEach((id) => { $(id).textContent = "no debts in the plan"; });
      lastSim = null;
      renderMinimums(null);
      return;
    }

    const sims = {};
    STRATEGIES.forEach((s) => { sims[s.key] = simulate(planned(), state.extra, s.key); });
    const chosen = sims[state.strategy];
    const stratLabel = STRAT_LABELS[state.strategy] || state.strategy;

    // ---- summary stats ----
    $("stat-budget").textContent = money0(chosen.budget);
    $("stat-budget-sub").textContent = state.extra > 0
      ? money0(chosen.totalMin) + " regular + " + money0(state.extra) + " extra"
      : "regular payments only";
    $("stat-interest").textContent = chosen.finished ? money0(chosen.totalInterest) : "—";
    $("stat-interest-sub").textContent = chosen.finished
      ? (chosen.deferred > 0.5 ? "incl. " + money0(chosen.deferred) + " charged back" : "with " + stratLabel)
      : "payments too low";

    if (chosen.finished) {
      $("stat-time").textContent = fmtMonths(chosen.months);
      $("stat-date").textContent = "debt-free by " + monthYear(chosen.endDate);
    } else {
      $("stat-time").textContent = "No payoff";
      $("stat-date").textContent = "payments too low to finish";
    }

    // ---- warning ----
    if (!chosen.finished) {
      els.warning.hidden = false;
      els.warning.innerHTML = "<strong>These payments don\u2019t make progress.</strong> At least one debt grows faster than it is paid. Raise its payment or add an extra monthly amount.";
    } else {
      els.warning.hidden = true;
      els.warning.innerHTML = "";
    }

    // ---- deadlines ----
    const missed = chosen.result.filter((r) => r.deadline && r.deadline.state === "miss");
    const close = chosen.result.filter((r) => r.deadline && r.deadline.state === "close");
    const names = (l) => l.map((r) => r.name).join(", ");
    const dl = $("plan-deadlines");
    dl.hidden = true;
    dl.className = "callout warning";
    if (missed.length) {
      dl.hidden = false;
      dl.innerHTML = "<strong>Misses a payoff date:</strong> " + esc(names(missed)) + ". Add more to the extra monthly payment until this message goes away.";
    } else if (close.length) {
      dl.hidden = false;
      dl.innerHTML = "<strong>Cutting it close:</strong> " + esc(names(close)) + ".";
    } else if (chosen.shortfall > 0.5) {
      dl.hidden = false;
      dl.className = "callout info";
      dl.textContent = "Every payoff date is met, but some paydays will be tight.";
    }

    // ---- comparison ----
    STRATEGIES.forEach((s) => {
      const sim = sims[s.key];
      $("cmp-" + s.key + "-time").textContent = sim.finished ? fmtMonths(sim.months) : "Not on track";
      $("cmp-" + s.key + "-interest").textContent = sim.finished ? money0(sim.totalInterest) + " interest" : "";
      setTag(s.key, "");
    });

    const finishedList = STRATEGIES.filter((s) => sims[s.key].finished);
    const stuckList = STRATEGIES.filter((s) => !sims[s.key].finished);
    let note;

    if (!finishedList.length) {
      note = "None of the strategies reaches payoff within 50 years at the current payments.";
    } else if (stuckList.length) {
      const best = finishedList.slice().sort((a, b) => sims[a.key].totalInterest - sims[b.key].totalInterest)[0];
      finishedList.forEach((s) => setTag(s.key, "Pays off"));
      note = best.label + " pays off within 50 years (" + fmtMonths(sims[best.key].months) + "), but " +
        stuckList.map((s) => s.label).join(" and ") + (stuckList.length === 1 ? " doesn\u2019t" : " don\u2019t") + " at these payments.";
    } else {
      const ranked = STRATEGIES.slice().sort((a, b) =>
        (sims[a.key].totalInterest - sims[b.key].totalInterest) || (sims[a.key].months - sims[b.key].months));
      const best = ranked[0], second = ranked[1];
      const saving = sims[second.key].totalInterest - sims[best.key].totalInterest;
      const fastest = STRATEGIES.slice().sort((a, b) => sims[a.key].months - sims[b.key].months)[0];
      const fewestMonths = sims[fastest.key].months;

      if (saving < 1) {
        if (sims[best.key].months === fewestMonths && finishedList.every((s) => sims[s.key].months === fewestMonths)) {
          note = "All strategies cost about the same with these debts.";
        } else {
          setTag(fastest.key, "Fastest");
          const slowest = STRATEGIES.slice().sort((a, b) => sims[b.key].months - sims[a.key].months)[0];
          note = "All strategies cost about the same in interest, but " + fastest.label + " finishes " +
            plural(sims[slowest.key].months - fewestMonths, "month") + " sooner than " + slowest.label + ".";
        }
      } else {
        setTag(best.key, "Saves " + money0(saving));
        let s = best.label + " saves " + money0(saving) + " in interest vs " + second.label + " (next best)";
        if (fastest.key === best.key) {
          if (sims[best.key].months < sims[second.key].months) {
            s += " and finishes soonest (" + fmtMonths(sims[best.key].months) + ")";
          }
        } else {
          s += ". " + fastest.label + " finishes soonest (" + fmtMonths(sims[fastest.key].months) + ")";
        }
        note = s + ".";
      }
    }
    $("compare-note").textContent = note;

    // ---- chart ----
    els.chartSub.textContent = chosen.finished
      ? stratLabel.toLowerCase() + " · " + fmtMonths(chosen.months)
      : "first 50 years · not on track";
    lastSim = chosen;
    renderChart(chosen);

    // ---- payoff order ----
    const order = chosen.result.slice().sort((a, b) => (a.payoffDate || "9999") < (b.payoffDate || "9999") ? -1 : (a.payoffDate === b.payoffDate ? 0 : 1));
    els.payoffList.innerHTML = order.map((d, idx) => {
      const done = d.payoffMonth != null;
      return '<li class="payoff-item">' +
        '<span class="rank">' + (idx + 1) + '</span>' +
        '<div class="payoff-main">' +
          '<div class="payoff-name">' + esc(d.name) + ' <span class="badge">' + d.apr.toFixed(2) + '% APR</span>' +
            ' <span class="badge" title="Cash Flow Index: balance ÷ monthly payment">CFI ' + esc(fmtCfi(d.cfi)) + '</span></div>' +
          '<div class="payoff-meta">' +
            (done
              ? 'Interest ' + esc(money0(d.interest)) + ' on ' + esc(money0(d.balance)) + ' starting balance'
              : 'Not paid off within 50 years') +
          '</div>' +
        '</div>' +
        '<div class="payoff-amt">' + (done ? fmtMonths(d.payoffMonth) : "—") +
          '<small>' + (done ? monthYear(d.payoffDate) : "not paid off") + '</small></div>' +
      '</li>';
    }).join("");

    // ---- schedule ----
    els.scheduleBody.innerHTML = chosen.timeline.slice(1).map((row) =>
      '<tr>' +
        '<td>' + monthYear(row.date) + '</td>' +
        '<td class="num">' + esc(money0(row.payment)) + '</td>' +
        '<td class="num">' + esc(money0(row.interest)) + '</td>' +
        '<td class="num">' + esc(money0(row.principal)) + '</td>' +
        '<td class="num">' + esc(money0(row.balance)) + '</td>' +
      '</tr>'
    ).join("");

    // ---- minimum payments only ----
    renderMinimums(chosen);
  }

  // ---------- minimum-payments-only section ----------
  function renderMinimums(chosen) {
    const has = planned().length > 0;
    els.minEmpty.hidden = has;
    els.minResults.hidden = !has;
    if (!has) {
      els.minWarning.hidden = true;
      els.minCompare.hidden = true;
      return;
    }

    const base = simulateMinimums(planned());
    const stratLabel = STRAT_LABELS[state.strategy] || state.strategy;

    const firstDone = base.rows.filter((r) => r.months != null).sort((a, b) => (a.payoffDate < b.payoffDate ? -1 : 1))[0];

    if (base.allFinish) {
      els.minDate.textContent = monthYear(base.endDate);
      els.minDateSub.textContent = "in " + fmtMonths(base.months);
      els.minInterest.textContent = money0(base.totalInterest);
      els.minInterestSub.textContent = "total interest at minimums";
    } else {
      els.minDate.textContent = "Never";
      els.minDateSub.textContent = "at minimum payments alone";
      els.minInterest.textContent = "—";
      els.minInterestSub.textContent = "balance never clears";
    }

    if (firstDone) {
      els.minFirst.textContent = monthYear(firstDone.payoffDate);
      els.minFirstSub.textContent = fmtMonths(firstDone.months) + " · " + firstDone.name;
    } else {
      els.minFirst.textContent = "—";
      els.minFirstSub.textContent = "nothing clears at minimums";
    }

    // ---- warning for debts the minimums can't clear ----
    if (base.stuck.length) {
      const items = base.stuck.map((r) => {
        if (r.why === "slow") return esc(r.name) + " (takes over 50 years)";
        const int = r.balance * r.apr / 1200;
        return esc(r.name) + " (" + esc(money(perMonth(r), 2)) + "/mo doesn\u2019t cover " + esc(money(int, 2)) + "/mo interest)";
      });
      els.minWarning.hidden = false;
      els.minWarning.innerHTML = "<strong>Minimums alone won\u2019t clear " + (base.stuck.length === 1 ? "everything" : "all debts") + ".</strong> " +
        items.join("; ") + ".";
    } else {
      els.minWarning.hidden = true;
      els.minWarning.innerHTML = "";
    }

    // ---- how the current plan compares ----
    let cmpText = "";
    if (!base.allFinish) {
      if (chosen.finished) {
        cmpText = "Your current plan (" + stratLabel + ", " + money0(chosen.budget) + "/mo) clears everything by " +
          monthYear(chosen.endDate) + " — minimums alone never would.";
      } else {
        cmpText = "Paying only the minimums never clears your debt, and neither does the current plan. Increase your minimums or add an extra monthly amount.";
      }
    } else if (chosen.finished) {
      const dm = base.months - chosen.months;
      const di = base.totalInterest - chosen.totalInterest;
      if (dm <= 0 && di < 1) {
        cmpText = "Your current plan matches paying minimums only. Adding an extra monthly amount would beat this date.";
      } else if (dm > 0 && di >= 1) {
        cmpText = "Your current plan (" + stratLabel + ", " + money0(chosen.budget) + "/mo) clears everything " +
          fmtMonths(dm) + " sooner and saves " + money0(di) + " in interest compared with minimums only.";
      } else if (dm > 0) {
        cmpText = "Your current plan (" + stratLabel + ", " + money0(chosen.budget) + "/mo) clears everything " +
          fmtMonths(dm) + " sooner than minimums only.";
      } else {
        cmpText = "Your current plan saves " + money0(di) + " in interest compared with minimums only.";
      }
    } else {
      cmpText = "Minimums only would clear everything by " + monthYear(base.endDate) + ", but the current plan doesn\u2019t finish within 50 years. Check the extra payment and strategy above.";
    }
    els.minCompare.textContent = cmpText;
    els.minCompare.hidden = !cmpText;

    // ---- per-debt breakdown ----
    els.minTbody.innerHTML = base.rows.map((r) => {
      const done = r.months != null;
      const payoff = done
        ? monthYear(r.payoffDate) + '<div class="payoff-meta">' + fmtMonths(r.months) + '</div>' + (r.deadline && r.deadline.state === "miss" ? '<div class="row-warn">Misses payoff date</div>' : "")
        : (r.why === "slow" ? '<span class="row-warn">50+ yrs</span>' : '<span class="row-warn">Never</span>');
      return '<tr>' +
        '<td><div class="debt-name">' + esc(r.name) + '</div><div class="payoff-meta">' + r.apr.toFixed(2) + '% APR</div></td>' +
        '<td class="num">' + esc(money(r.min, 2)) + '<div class="payoff-meta">' + FREQ_LABELS[r.freq] + '</div></td>' +
        '<td class="num">' + payoff + '</td>' +
        '<td class="num">' + (done ? esc(money(r.interest, 2)) : "—") + '</td>' +
      '</tr>';
    }).join("");
  }

  function renderChart(sim) {
    const pts = sim.timeline;
    const n = pts.length;
    if (n < 2) { els.chart.innerHTML = ""; return; }

    // Draw at the real pixel width so axis text stays readable on phones
    const w = Math.max(200, Math.round(els.chart.clientWidth || 700));
    const h = w < 460 ? 190 : 230;
    const padL = 50, padR = 12, padT = 14, padB = 26;
    const plotW = w - padL - padR, plotH = h - padT - padB;
    let maxY = 1;
    for (const p of pts) if (p.balance > maxY) maxY = p.balance;
    const x = (i) => padL + (i / (n - 1)) * plotW;
    const y = (v) => padT + (1 - v / maxY) * plotH;

    let svg = "";
    const steps = w < 460 ? [0, 0.5, 1] : [0, 0.25, 0.5, 0.75, 1];
    steps.forEach((t) => {
      const yy = y(maxY * t);
      svg += '<line class="grid" x1="' + padL + '" y1="' + yy.toFixed(1) + '" x2="' + (w - padR) + '" y2="' + yy.toFixed(1) + '"></line>';
      svg += '<text x="' + (padL - 8) + '" y="' + (yy + 4).toFixed(1) + '" text-anchor="end">' + esc(moneyCompact(maxY * t)) + '</text>';
    });

    const tickCount = Math.min(w < 460 ? 3 : 5, n);
    const idxs = [];
    for (let k = 0; k < tickCount; k++) idxs.push(Math.round(k * (n - 1) / (tickCount - 1)));
    Array.from(new Set(idxs)).forEach((i) => {
      const anchor = i === 0 ? "start" : (i === n - 1 ? "end" : "middle");
      const label = i === 0 ? "Now" : shortMonth(pts[i].date);
      svg += '<text x="' + x(i).toFixed(1) + '" y="' + (h - 8) + '" text-anchor="' + anchor + '">' + esc(label) + '</text>';
    });

    const coords = pts.map((p, i) => [x(i), y(p.balance)]);
    const line = coords.map((c, i) => (i ? "L" : "M") + c[0].toFixed(1) + "," + c[1].toFixed(1)).join("");
    const area = line + "L" + coords[n - 1][0].toFixed(1) + "," + y(0).toFixed(1) + "L" + coords[0][0].toFixed(1) + "," + y(0).toFixed(1) + "Z";
    const last = coords[n - 1];
    svg += '<path class="area" d="' + area + '"></path>';
    svg += '<path class="line" d="' + line + '"></path>';
    svg += '<circle class="dot" cx="' + last[0].toFixed(1) + '" cy="' + last[1].toFixed(1) + '" r="4"></circle>';

    els.chart.innerHTML = '<svg viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Total debt balance over ' + sim.months + ' months">' + svg + '</svg>';
  }

  function renderAll() {
    renderDebtList();
    renderPlan();
  }

  // ---------- form actions ----------
  function showError(msg, field) {
    els.error.textContent = msg;
    els.error.hidden = false;
    if (field) field.focus();
  }
  const editor = window.Liferig.makeEditor($("debt-form"), () => {
    if (editingId) { editingId = null; renderDebtList(); }
  });
  function placeUnderRow(panel) {
    const row = Array.from(els.tbody.children).find((r) => r.dataset.debtRow === editingId);
    if (!row) { editor.close(); return; }
    const box = document.createElement("div");
    box.className = "editor-row";
    box.appendChild(panel); row.after(box);
  }
  function showDueFields() {
    const track = els.track.checked;
    document.querySelectorAll(".d-plan-only").forEach((f) => { f.hidden = track; });
    $("d-due-fields").hidden = track || !els.due.value;
    document.querySelector(".due-rate").hidden = els.miss.value === "goal";
    document.querySelector(".due-held").hidden = els.miss.value !== "deferred";
  }
  els.due.addEventListener("change", showDueFields);
  els.due.addEventListener("input", showDueFields);
  els.miss.addEventListener("change", showDueFields);
  els.track.addEventListener("change", showDueFields);
  function fillForm(d) {
    els.name.value = d ? d.name : "";
    els.balance.value = d ? d.balance : "";
    els.apr.value = d ? d.apr : "";
    els.min.value = d && d.min ? d.min : "";
    els.track.checked = !!(d && d.track);
    els.freq.value = d ? d.freq : "monthly";
    els.next.value = d ? nextPayment(d) : "";
    els.due.value = d ? d.due : "";
    els.miss.value = d ? d.miss : "deferred";
    els.after.value = d && d.after ? d.after : "";
    els.held.value = d && d.held ? d.held : "";
    $("debt-form-title").textContent = d ? "Edit debt" : "Add debt";
    els.addBtn.textContent = d ? "Save changes" : "Add debt";
    els.error.hidden = true;
    els.error.textContent = "";
    showDueFields();
  }
  $("d-fold").addEventListener("click", () => {
    if (!state.debts.length) return;
    editor.close();
    state.folded = !state.folded;
    save(); renderDebtList();
  });
  $("d-open-form").addEventListener("click", () => {
    editor.close();
    fillForm(null);
    editor.openWindow(els.name);
  });
  function startEdit(id) {
    const d = state.debts.find((x) => x.id === id);
    if (!d) return;
    editor.close();
    clearPendingDelete();
    editingId = id;
    fillForm(d);
    renderDebtList();
    editor.openInline(placeUnderRow);
  }

  function handleSubmit() {
    const name = els.name.value.trim();
    const balance = parseNum(els.balance.value);
    const track = els.track.checked;
    const apr = track && !els.apr.value.trim() ? 0 : parseNum(els.apr.value);
    let min = parseNum(els.min.value);
    if (track && !(min > 0)) min = 0;

    const freq = FREQ_LABELS[els.freq.value] ? els.freq.value : "monthly";
    const due = els.due.value;
    const miss = els.miss.value;
    const old = editingId ? state.debts.find((x) => x.id === editingId) : null;
    if (!name) return showError("Give the debt a name.", els.name);
    if (!(balance > 0)) return showError("Enter a balance greater than 0.", els.balance);
    if (!(apr >= 0 && apr <= 100)) return showError("The interest rate must be between 0 and 100.", els.apr);
    if (!track && !(min > 0)) return showError("Enter a payment greater than 0.", els.min);
    if (!track && !validIso(els.next.value)) return showError("Pick the next payment date.", els.next);
    if (due && !validIso(due)) return showError("Pick a valid payoff date.", els.due);
    if (due && due < todayIso() && !(old && old.due === due)) return showError("The payoff date has to be in the future.", els.due);
    const after = parseNum(els.after.value), held = parseNum(els.held.value);
    if (!track && due && miss !== "goal" && !(after > 0 && after <= 100)) return showError("Enter the interest rate that applies if it isn\u2019t paid off in time.", els.after);
    // Keep the original date when it wasn't changed, so a 31st stays a 31st
    const keep = old && old.freq === freq && els.next.value === nextPayment(old);
    const data = {
      name: name, balance: balance, apr: apr, min: min, freq: freq, next: keep ? old.next : (validIso(els.next.value) ? els.next.value : ""),
      due: due, miss: miss, track: track, after: due && miss !== "goal" && after > 0 ? after : 0, held: due && miss === "deferred" && held > 0 ? held : 0
    };
    if (old) Object.assign(old, data);
    else state.debts.push(Object.assign({ id: uid() }, data));
    editingId = null;
    save();
    editor.close();
    renderAll();
    toast(old ? "Debt updated" : "Debt added");
  }

  // The button is type="button" and Enter is handled on keydown so adding a
  // debt works even where native form submission is blocked (sandboxed preview).
  els.addBtn.addEventListener("click", handleSubmit);
  [els.name, els.balance, els.apr, els.min, els.after, els.held].forEach((input) => {
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); handleSubmit(); }
    });
  });

  els.cancelBtn.addEventListener("click", () => editor.close());

  // Two-step delete (no blocking browser confirm dialog needed)
  function clearPendingDelete() {
    clearTimeout(deleteTimer);
    pendingDeleteId = null;
  }
  els.tbody.addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn || btn.closest("#debt-form")) return;
    if (btn.dataset.toggle) {
      openId = openId === btn.dataset.toggle ? null : btn.dataset.toggle;
      els.tbody.querySelectorAll(".debt-item").forEach((r) => {
        const open = r.dataset.debtRow === openId;
        r.classList.toggle("open", open);
        r.querySelector(".debt-line").setAttribute("aria-expanded", String(open));
      });
    } else if (btn.dataset.edit) {
      clearPendingDelete();
      startEdit(btn.dataset.edit);
    } else if (btn.dataset.nodel) {
      clearPendingDelete();
      renderDebtList();
    } else if (btn.dataset.del) {
      const d = state.debts.find((x) => x.id === btn.dataset.del);
      if (!d) return;
      if (pendingDeleteId !== d.id) {
        // first click: arm the delete
        clearPendingDelete();
        pendingDeleteId = d.id;
        renderDebtList();
        deleteTimer = setTimeout(() => {
          if (pendingDeleteId === d.id) { pendingDeleteId = null; renderDebtList(); }
        }, 4000);
        return;
      }
      // second click: actually delete
      clearPendingDelete();
      state.debts = state.debts.filter((x) => x.id !== d.id);
      if (editingId === d.id) editor.close();
      save(); renderAll();
      toast("Debt removed");
    }
  });

  // ---------- plan controls ----------
  els.strategyBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      if (state.strategy === btn.dataset.strategy) return;
      state.strategy = btn.dataset.strategy;
      save();
      renderAll();
    });
  });

  els.extra.addEventListener("input", () => {
    const v = parseNum(els.extra.value);
    state.extra = Number.isFinite(v) && v > 0 ? v : 0;
    save();
    renderAll();
  });
  els.extra.addEventListener("blur", () => {
    els.extra.value = state.extra ? state.extra : "";
  });

  document.addEventListener("liferig:currencychange", () => {
    renderAll();
  });

  const toast = window.Liferig.toast;

  // Redraw the chart at the right size whenever the Debt page becomes visible
  // (the navigation module dispatches this event for every page change)
  document.addEventListener("liferig:pagechange", (e) => {
    if (e.detail && e.detail.page === "spending" && !els.planResults.hidden && $("debt-chart").offsetWidth && lastSim) renderChart(lastSim);
  });
  document.addEventListener("liferig:tabchange", (e) => {
    if (e.detail.tab === "debt") { if (lastSim) renderChart(lastSim); }
    else if (editor.isInline()) editor.close();
  });

  // Redraw the chart when the window width changes (e.g. phone rotation)
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (lastSim && !els.planResults.hidden) renderChart(lastSim);
    }, 180);
  });

  // Snapshot for the Home screen (keeps the debt math in one place)
  window.Liferig.getDebtSummary = () => {
    if (!state.debts.length) return { count: 0 };
    const strategy = state.strategy;
    const sim = simulate(planned(), state.extra, strategy);
    return {
      count: state.debts.length,
      planCount: planned().length,
      strategy: STRAT_LABELS[strategy] || strategy,
      finished: sim.finished,
      months: sim.months,
      timeLabel: sim.finished ? fmtMonths(sim.months) : "",
      dateLabel: sim.finished ? monthYear(sim.endDate) : "",
      missed: sim.result.filter((r) => r.deadline && r.deadline.state === "miss").map((r) => r.name),
      totalDebt: state.debts.reduce((s, d) => s + d.balance, 0),
      budget: sim.budget,
      totalInterest: sim.finished ? sim.totalInterest : null
    };
  };

  // Projected payoff weeks and fixed deadlines for the Calendar
  window.Liferig.getDebtMilestones = () => {
    if (!state.debts.length) return [];
    const sim = simulate(planned(), state.extra, state.strategy);
    const label = STRAT_LABELS[state.strategy] || state.strategy;
    const items = [];
    sim.result.forEach((d) => {
      if (d.payoffDate) items.push({ id: "debt_" + d.id, date: d.payoffDate, title: d.name + " paid off", sub: "Projected this week \u00b7 " + label + " plan" });
      if (d.due) items.push({ id: "due_" + d.id, date: d.due, title: d.name + ": last day to pay it off", sub: d.miss === "goal" ? "Your goal" : "Interest applies after this date" });
    });
    state.debts.forEach((d) => { if (d.track && d.due) items.push({ id: "due_" + d.id, date: d.due, title: d.name + ": last day to pay it off", sub: "Track only" }); });
    if (sim.finished && planned().length) items.push({ id: "free", date: sim.endDate, title: "Debt-free", sub: "Projected this week \u00b7 " + label + " plan" });
    return items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.id < b.id ? -1 : 1)));
  };
  // Regular payment dates between two dates (inclusive), until each debt is projected to clear
  window.Liferig.getPlanExtra = () => (planned().length ? state.extra : 0);
  window.Liferig.getDebtPayments = (from, to) => {
    if (!state.debts.length) return [];
    const sim = simulate(planned(), state.extra, state.strategy);
    const items = [];
    planned().forEach((d, i) => {
      if (!d.next) return;
      const anchor = M.dayOf(d.next), r = sim.result[i];
      const end = Math.min(M.dayOf(to), r.payoffDate ? M.dayOf(r.payoffDate) + 6 : Infinity);
      for (let x = Math.max(M.dayOf(from), anchor); x <= end; x++) {
        if (M.dueCount(d.freq, anchor, x, x + 1)) items.push({ date: M.isoOf(x), title: d.name + " payment", amount: d.min });
      }
    });
    return items;
  };

  // Re-read saved data after a backup import / full reset
  window.Liferig.onReload(() => {
    clearPendingDelete();
    editor.close();
    load();
    renderAll();
  });

  // ---------- init ----------
  load();
  renderAll();
})();
