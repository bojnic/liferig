/* ============================================================
   Home (overview dashboard)
   - Summary cards fed by Liferig.getSpendingSummary() and
     Liferig.getDebtSummary() so section math stays in one place
   - Re-renders when Home becomes visible, on currency change,
     and at startup. Add new section cards to .home-grid.
   ============================================================ */
(function () {
  "use strict";
  const { esc, money0 } = window.Liferig;
  const $ = (id) => document.getElementById(id);

  function signed0(n) {
    if (n < 0) return "-" + money0(Math.abs(n));
    if (n > 0) return "+" + money0(n);
    return money0(0);
  }
  function setSigned(el, value, text) {
    el.textContent = text;
    el.classList.remove("val-pos", "val-neg");
    if (value > 0) el.classList.add("val-pos");
    else if (value < 0) el.classList.add("val-neg");
  }

  function renderGreeting() {
    let s = {};
    try { s = JSON.parse(localStorage.getItem(window.LiferigData.STORAGE.settings) || "{}") || {}; } catch (e) {}
    const name = String(s.name || "").trim();
    const today = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
    $("home-sub").textContent = (name ? name + " \u00b7 " : "") + today;
  }

  // The eye hides every amount on the card. It resets to your Settings choice
  // each time the app is opened.
  const HIDDEN = "\u2022\u2022\u2022\u2022";
  function hideByDefault() {
    try { return (JSON.parse(localStorage.getItem(window.LiferigData.STORAGE.settings) || "{}") || {}).hideMoney === true; } catch (e) { return false; }
  }
  let hide = hideByDefault();
  function setHide(on) { hide = !!on; renderHome(); }
  window.Liferig.hideMoney = setHide;
  const m0 = (v) => (hide ? HIDDEN : money0(v));

  function renderSpendingCard() {
    const sp = window.Liferig.getSpendingSummary(), plan = sp.plan;
    $("home-sp-month").textContent = sp.monthLabel;
    $("home-sp-empty").hidden = sp.hasAny;
    $("home-sp-body").hidden = !sp.hasAny;
    if (!sp.hasAny) return;
    const budget = plan.extra > 0, over = plan.left < 0, main = $("home-sp-left"), bar = $("home-sp-bar");
    $("home-sp-label").textContent = !budget ? "Spent this month" : over && !hide ? "Over budget by" : "Left to spend";
    main.textContent = m0(budget ? Math.abs(plan.left) : sp.spent);
    main.classList.toggle("val-neg", budget && over && !hide);
    $("home-sp-barwrap").hidden = !budget;
    bar.classList.remove("warn", "over");
    if (budget && !hide) {
      const pct = plan.other / plan.extra * 100;
      bar.style.width = Math.max(0, Math.min(100, pct)).toFixed(1) + "%";
      if (over) bar.classList.add("over");
      else if (pct >= 75) bar.classList.add("warn");
    } else bar.style.width = "0%";
    $("home-sp-budget").textContent = !budget ? "Set a budget in Finances to see what\u2019s left." : "of " + m0(plan.extra) + ", after bills and debt";
    $("home-sp-spent").textContent = m0(sp.spent);
    $("home-sp-income").textContent = m0(sp.income);
    setSigned($("home-sp-net"), hide ? 0 : sp.net, hide ? HIDDEN : signed0(sp.net));
    const lines = [];
    if (plan.toCome >= 0.5) lines.push(["Bills and debt to come", m0(plan.toCome)]);
    if (sp.balance != null) lines.push(["In your accounts", hide ? HIDDEN : (sp.balance < 0 ? "-" : "") + money0(Math.abs(sp.balance))]);
    if (sp.hasSavings && Math.abs(sp.saved) >= 0.5) lines.push(["Saved this month", hide ? HIDDEN : (sp.saved < 0 ? "-" : "") + money0(Math.abs(sp.saved))]);
    $("home-sp-count").innerHTML = lines.map((l) => "<div><span>" + l[0] + "</span><strong>" + esc(l[1]) + "</strong></div>").join("");
  }

  function renderDebtCard() {
    const d = window.Liferig.getDebtSummary(), main = $("home-debt-main");
    const say = (label, value, date, interest) => {
      $("home-debt-headline-label").textContent = label;
      main.textContent = value;
      $("home-debt-date").textContent = hide ? "" : date;
      $("home-debt-interest").textContent = hide ? "" : interest;
    };
    $("home-debt-empty").hidden = d.count > 0;
    $("home-debt-body").hidden = !d.count;
    if (!d.count) return;
    main.classList.remove("val-neg", "val-warn");
    $("home-debt-total").textContent = m0(d.totalDebt);
    $("home-debt-payment").textContent = !d.planCount ? "\u2014" : hide ? HIDDEN : money0(d.budget) + "/mo";
    if (!d.planCount) say("Total debt", m0(d.totalDebt), "No debts in the payoff plan.", "");
    else if (d.finished) {
      say("Debt-free in", hide ? HIDDEN : d.timeLabel, d.missed.length ? "Misses the payoff date for " + d.missed.join(", ") + "." : "Debt-free by " + d.dateLabel + ".", "Total interest " + money0(d.totalInterest) + " with the " + d.strategy + " plan.");
      if (d.missed.length && !hide) main.classList.add("val-warn");
    } else {
      say("Payoff plan", hide ? HIDDEN : "Not on track", "These payments are too low to clear the debt within 50 years.", "Raise the minimums or add an extra monthly payment.");
      if (!hide) main.classList.add("val-warn");
    }
  }

  function renderEye() {
    $("home-eye").setAttribute("aria-pressed", String(hide));
    $("home-eye").setAttribute("aria-label", hide ? "Show amounts" : "Hide amounts");
  }
  $("home-eye").addEventListener("click", () => setHide(!hide));

  function relativeDay(ts) {
    const d = new Date(ts), now = new Date();
    const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((startOf(now) - startOf(d)) / 86400000);
    if (diff === 0) return "today";
    if (diff === 1) return "yesterday";
    return "on " + d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  }

  // A list shows as many whole rows as its card has room for. The rest wrap into a
  // column that is out of sight, so keep the keyboard and screen readers out of it.
  function fitRows(list) {
    const all = Array.from(list.children);
    all.forEach((r) => { r.hidden = false; });
    const left = Math.min(...all.map((r) => r.offsetLeft || Infinity)), out = (r) => r.offsetLeft > left;
    all.filter((r) => r.classList.contains("over")).forEach((r) => { if (all.some(out)) r.hidden = true; });
    all.forEach((r) => { r.inert = out(r); });
  }
  function fillList(list, rows) {
    list.hidden = !rows.length;
    list.innerHTML = rows.join("");
    fitRows(list);
  }
  const lists = [$("home-cal-list"), $("home-jr-list")];
  if (window.ResizeObserver) {
    const watch = new ResizeObserver((seen) => seen.forEach((x) => fitRows(x.target)));
    lists.forEach((l) => watch.observe(l));
  }
  const rowHtml = (attrs, dot, title, sub) => '<button type="button" ' + attrs + '><span class="cal-dot ' + dot + '"></span><div class="cal-row-main">' +
    '<div class="cal-row-title">' + esc(title) + '</div><div class="cal-row-sub">' + esc(sub) + "</div></div></button>";

  function renderJournalCard() {
    const j = window.Liferig.getJournalSummary();
    $("home-jr-tag").textContent = j.count ? (j.count === 1 ? "1 entry" : j.count + " entries") : "New";
    let note;
    if (!j.hasAny) note = "No entries yet.";
    else if (j.wroteToday) note = "Last entry today.";
    else note = "Last entry " + relativeDay(j.lastEntryAt) + ".";
    const due = window.Liferig.reminders.list().filter((r) => !r.done && r.date && r.date <= new Date().toLocaleDateString("en-CA"))
      .sort((a, b) => b.late - a.late); // overdue first
    $("home-jr-note").textContent = note;
    $("home-jr-new").textContent = j.wroteToday ? "Today\u2019s entry" : "New entry";
    $("home-jr-due").hidden = due.length < 2; // a single one is in the list below
    $("home-jr-due").textContent = due.length + " reminders due";
    $("home-jr-due").classList.toggle("late", due.some((r) => r.late));
    fillList($("home-jr-list"), due.slice(0, 3)
      .map((r) => rowHtml('class="cal-row cal-row-btn home-rem' + (r.late ? " late" : "") + '" data-home-rem', "t-reminder", r.title, (r.late ? "Overdue" : "Reminder") + " \u00b7 " + r.when))
      .concat(j.notes.map((x) => rowHtml('class="cal-row cal-row-btn" data-home-note="' + esc(x.id) + '"', "t-note", x.title, "Note \u00b7 " + x.snippet))));
  }

  // Reorder the Home cards to match the sidebar / hamburger menu order
  // (top-to-bottom order of the buttons in #nav). Pages without a matching
  // [data-home-card] element (Home itself, Settings) are simply skipped.
  function orderHomeCards() {
    const grid = document.querySelector(".home-grid");
    if (!grid) return;
    const cards = Array.from(grid.querySelectorAll("[data-home-card]"));
    Array.from(document.querySelectorAll("#nav button[data-page]")).forEach((btn) => {
      const card = cards.find((c) => c.dataset.homeCard === btn.dataset.page);
      if (card) grid.appendChild(card); // appendChild moves the existing node
    });
  }

  function renderCalendarCard() {
    const c = window.Liferig.getCalendarSummary();
    $("home-cal-tag").textContent = c.todayCount ? c.todayCount + " today" : c.upcomingCount ? c.upcomingCount + " upcoming" : c.count && !c.day ? "No upcoming" : "No events";
    $("home-cal-empty").hidden = !!c.day && c.day.today;
    $("home-cal-empty").textContent = c.day ? "Nothing today. Next up:" : c.count ? "No upcoming events." : "Nothing scheduled.";
    $("home-cal-day").hidden = !c.day;
    if (!c.day) return;
    $("home-cal-day").classList.toggle("today", c.day.today);
    $("home-cal-date").innerHTML = c.day.head;
    $("home-cal-date").setAttribute("aria-label", c.day.label);
    $("home-cal-date").dataset.calDay = c.day.date;
    fillList($("home-cal-list"), c.day.items);
  }

  function renderHome() {
    try {
      orderHomeCards();
      renderGreeting();
      renderCalendarCard();
      renderJournalCard();
      renderSpendingCard();
      renderDebtCard();
      renderEye();
    } catch (e) {
      console.error("Home render failed", e);
    }
  }

  $("home-cal-open").addEventListener("click", () => window.Liferig.navigate("calendar"));
  $("home-cal-new").addEventListener("click", () => {
    window.Liferig.navigate("calendar");
    window.Liferig.calendarNewEvent();
  });
  $("home-jr-open").addEventListener("click", () => window.Liferig.navigate("journal"));
  $("home-cal-day").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b) window.Liferig.openCalendarPart(b.dataset);
  });
  $("home-jr-list").addEventListener("click", (e) => {
    const row = e.target.closest("button");
    if (!row) return;
    if (row.dataset.homeNote) window.Liferig.openNote(row.dataset.homeNote);
    else window.Liferig.openReminders();
  });
  $("home-jr-due").addEventListener("click", () => window.Liferig.openReminders());
  $("home-jr-note-new").addEventListener("click", () => {
    window.Liferig.navigate("journal");
    window.Liferig.journalNewNote();
  });
  $("home-jr-new").addEventListener("click", () => {
    window.Liferig.navigate("journal");
    window.Liferig.journalNewEntry();
  });
  $("home-add-tx").addEventListener("click", () => window.Liferig.addTransaction());
  document.addEventListener("liferig:datachange", renderHome);
  $("home-sp-open").addEventListener("click", () => window.Liferig.navigate("spending"));
  $("home-debt-open").addEventListener("click", () => window.Liferig.openFinances("debt"));
  document.addEventListener("liferig:resume", (e) => { if (e.detail.home) hide = hideByDefault(); renderHome(); });

  document.addEventListener("liferig:pagechange", (e) => {
    if (e.detail && e.detail.page === "home") renderHome();
  });
  document.addEventListener("liferig:currencychange", renderHome);
  document.addEventListener("liferig:orderchange", renderHome);
  window.Liferig.onReload(() => { hide = hideByDefault(); renderHome(); });

  renderHome();
})();
