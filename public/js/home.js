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

  function settings() {
    try { return JSON.parse(localStorage.getItem(window.LiferigData.STORAGE.settings) || "{}") || {}; } catch (e) { return {}; }
  }
  function renderGreeting() {
    const name = String(settings().name || "").trim();
    $("home-sub").textContent = name;
    $("home-sub").hidden = !name;
  }

  // The eye hides every amount on the card. It resets to your Settings choice
  // each time the app is opened.
  const HIDDEN = "\u2022\u2022\u2022\u2022";
  const hideByDefault = () => settings().hideMoney === true;
  let hide = hideByDefault();
  // Only this card changes, so the page stays where it is
  function setHide(on) { hide = !!on; renderSpendingCard(); renderDebtCard(); renderEye(); layoutCards(); }
  window.Liferig.hideMoney = setHide;
  const m0 = (v) => (hide ? HIDDEN : money0(v));

  // A word on how it's going, in the corner of a section
  function setFlag(id, tone, text) {
    $(id).hidden = !text || hide;
    $(id).textContent = text;
    $(id).className = "home-flag " + tone;
  }

  function renderSpendingCard() {
    const sp = window.Liferig.getSpendingSummary(), plan = sp.plan;
    $("home-sp-month").textContent = sp.monthLabel;
    setFlag("home-sp-flag", "", "");
    $("home-sp-empty").hidden = sp.hasAny;
    $("home-sp-body").hidden = !sp.hasAny;
    if (!sp.hasAny) return;
    const budget = plan.extra > 0, over = plan.left < 0, main = $("home-sp-left"), bar = $("home-sp-bar");
    $("home-sp-label").textContent = !budget ? "Spent this month" : over && !hide ? "Over by" : "Left to spend";
    main.textContent = m0(budget ? Math.abs(plan.left) : sp.spent);
    main.classList.toggle("val-neg", budget && over && !hide);
    $("home-sp-barwrap").hidden = !budget;
    bar.classList.remove("warn", "over");
    if (budget && !hide) {
      const pct = plan.other / plan.extra * 100;
      bar.style.width = Math.max(0, Math.min(100, pct)).toFixed(1) + "%";
      if (over) bar.classList.add("over");
      else if (pct >= 75) bar.classList.add("warn");
      if (over) setFlag("home-sp-flag", "bad", "Over budget");
      else if (pct >= 75) setFlag("home-sp-flag", "warn", "Almost spent");
      else setFlag("home-sp-flag", "good", "On track");
    } else bar.style.width = "0%";
    $("home-sp-budget").textContent = !budget ? "Set a budget in Ledger to see what\u2019s left." : "Your budget is " + m0(plan.extra) + " after bills and debt.";
    $("home-sp-spent").textContent = m0(sp.spent);
    $("home-sp-income").textContent = m0(sp.income);
    setSigned($("home-sp-net"), hide ? 0 : sp.net, hide ? HIDDEN : signed0(sp.net));
    const lines = [];
    if (plan.toCome >= 0.5) lines.push(["Bills and debt to come", m0(plan.toCome)]);
    if (sp.balance != null) lines.push(["In your accounts", hide ? HIDDEN : (sp.balance < 0 ? "-" : "") + money0(Math.abs(sp.balance))]);
    if (sp.hasSavings && Math.abs(sp.saved) >= 0.5) lines.push(["Saved this month", hide ? HIDDEN : (sp.saved < 0 ? "-" : "") + money0(Math.abs(sp.saved))]);
    $("home-sp-count").innerHTML = lines.map((l) => "<div><span>" + l[0] + "</span><strong>" + esc(l[1]) + "</strong></div>").join("");
  }

  // Shown only if it's switched on in Settings
  function renderDebtCard() {
    const on = settings().homeDebt === true;
    $("home-debt").hidden = !on;
    if (!on) return;
    const d = window.Liferig.getDebtSummary(), main = $("home-debt-main");
    const say = (label, value, date) => {
      $("home-debt-headline-label").textContent = label;
      main.textContent = value;
      $("home-debt-date").textContent = hide ? "" : date;
    };
    setFlag("home-debt-flag", "", "");
    $("home-debt-empty").hidden = d.count > 0;
    $("home-debt-body").hidden = !d.count;
    if (!d.count) return;
    main.classList.remove("val-neg", "val-warn");
    $("home-debt-total").textContent = m0(d.totalDebt);
    $("home-debt-payment").textContent = !d.planCount ? "\u2014" : hide ? HIDDEN : money0(d.budget) + "/mo";
    $("home-debt-interest").textContent = !d.planCount || !d.finished ? "\u2014" : m0(d.totalInterest);
    if (!d.planCount) say("Total debt", m0(d.totalDebt), "No debts in the payoff plan.");
    else if (d.finished) {
      say("Debt-free in", hide ? HIDDEN : d.timeLabel, d.missed.length ? "Misses the payoff date for " + d.missed.join(", ") + "." : "Debt-free by " + d.dateLabel + " with the " + d.strategy + " plan.");
      if (d.missed.length && !hide) main.classList.add("val-warn");
      setFlag("home-debt-flag", d.missed.length ? "warn" : "good", d.missed.length ? "Behind" : "On track");
    } else {
      say("Payoff plan", hide ? HIDDEN : "Not on track", "These payments are too low to clear the debt within 50 years. Raise the minimums or add an extra monthly payment.");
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

  function fillList(list, rows) {
    list.hidden = !rows.length;
    list.innerHTML = rows.join("");
  }

  // Cards keep the height their own content needs, and sit in two columns. Each card
  // spans its height in 1px grid rows so the next card can rise under the shorter column.
  const grid = document.querySelector(".home-grid");
  // Buttons share a row if they fit. If not, the ones on the left stack beside the one
  // that opens the page, and if that is too wide as well, they all stack on the right.
  function fitButtons() {
    grid.querySelectorAll(".home-card-foot").forEach((foot) => {
      if (!foot.offsetParent) return;
      foot.classList.remove("pair", "stack");
      const wide = (b) => Math.ceil(b.getBoundingClientRect().width), gap = parseFloat(getComputedStyle(foot).columnGap) || 0;
      const acts = Array.from(foot.querySelectorAll(".home-acts .btn"), wide), open = wide(foot.querySelector(".home-open")) + gap;
      if (acts.reduce((sum, w) => sum + w + gap, 0) - gap + open <= foot.clientWidth) return;
      foot.classList.add(acts.length > 1 && Math.max(...acts) + open <= foot.clientWidth ? "pair" : "stack");
    });
  }
  function layoutCards() {
    if (!grid) return;
    fitButtons();
    const gap = parseFloat(getComputedStyle(grid).getPropertyValue("--home-row-gap")) || 30;
    Array.from(grid.querySelectorAll(".home-card")).forEach((card) => {
      if (!card.offsetParent) return; // its module is turned off
      const span = Math.max(1, Math.ceil(card.getBoundingClientRect().height + gap));
      if (card.dataset.rows === String(span)) return;
      card.dataset.rows = String(span);
      card.style.gridRowEnd = "span " + span;
    });
  }
  if (window.ResizeObserver && grid) {
    const watch = new ResizeObserver(layoutCards);
    Array.from(grid.querySelectorAll(".home-card")).forEach((c) => watch.observe(c));
  }
  window.addEventListener("resize", layoutCards);
  if (document.fonts) document.fonts.ready.then(layoutCards);
  const rowHtml = (attrs, dot, title, sub) => '<button type="button" ' + attrs + '><span class="cal-dot ' + dot + '"></span><div class="cal-row-main">' +
    '<div class="cal-row-title">' + esc(title) + '</div><div class="cal-row-sub">' + esc(sub) + "</div></div></button>";

  let journalDue = [], journalNotes = [];
  function paintJournalList(noteCount) {
    const reminders = journalDue.map((r) => rowHtml('class="cal-row cal-row-btn home-rem' + (r.late ? " late" : "") + '" data-home-rem', "t-reminder", r.title, (r.late ? "Overdue" : "Reminder") + " \u00b7 " + r.when));
    const notes = journalNotes.slice(0, noteCount).map((x) => rowHtml('class="cal-row cal-row-btn" data-home-note="' + esc(x.id) + '"', "t-note", x.title, "Note \u00b7 " + x.snippet));
    fillList($("home-jr-list"), reminders.concat(notes));
  }
  function renderJournalCard() {
    const j = window.Liferig.getJournalSummary();
    $("home-jr-tag").textContent = j.count ? (j.count === 1 ? "1 entry" : j.count + " entries") : "New";
    let note;
    if (!j.hasAny) note = "No entries yet.";
    else if (j.wroteToday) note = "Last entry today.";
    else note = "Last entry " + relativeDay(j.lastEntryAt) + ".";
    const due = window.Liferig.reminders.list().filter((r) => !r.done && r.date && r.date <= new Date().toLocaleDateString("en-CA"))
      .sort((a, b) => b.late - a.late); // overdue first
    journalDue = due;
    journalNotes = j.notes;
    $("home-jr-note").textContent = note;
    $("home-jr-new").textContent = j.wroteToday ? "Today\u2019s entry" : "New entry";
    $("home-jr-due").hidden = due.length < 2; // a single one is in the list below
    $("home-jr-due").textContent = due.length + " reminders due";
    $("home-jr-due").classList.toggle("late", due.some((r) => r.late));
    paintJournalList(Math.min(5, j.notes.length));
  }

  // With no reminders due, show 3 to 5 notes, picking the count that ends the Daybook
  // card closest to the card beside it in its row.
  function fitJournalNotes() {
    const card = document.querySelector('.home-card[data-home-card="journal"]');
    if (!card || !grid || !card.offsetParent || journalDue.length) return;
    const max = Math.min(5, journalNotes.length);
    if (max <= 3) { paintJournalList(max); return; }
    const top = card.getBoundingClientRect().top;
    const partner = Array.from(grid.querySelectorAll(".home-card")).find((c) => {
      if (c === card || !c.offsetParent) return false;
      return Math.abs(c.getBoundingClientRect().top - top) < 4;
    });
    if (!partner) { paintJournalList(max); return; }
    const target = partner.getBoundingClientRect().height;
    let best = max, bestDiff = Infinity;
    for (let n = 3; n <= max; n++) {
      paintJournalList(n);
      const diff = Math.abs(card.getBoundingClientRect().height - target);
      if (diff < bestDiff) { bestDiff = diff; best = n; }
    }
    paintJournalList(best);
  }

  // Reorder the Home cards to match the sidebar / hamburger menu order
  // (top-to-bottom order of the buttons in #nav). Pages without a matching
  // [data-home-card] element (Home itself, Settings) are simply skipped.
  function orderHomeCards() {
    const grid = document.querySelector(".home-grid");
    if (!grid) return;
    const cards = Array.from(grid.querySelectorAll("[data-home-card]"));
    const wanted = Array.from(document.querySelectorAll("#nav button[data-page]")).map((btn) => cards.find((c) => c.dataset.homeCard === btn.dataset.page)).filter(Boolean);
    // Moving a card takes it off the page for a moment, which loses the scroll position and focus
    if (cards.filter((c) => wanted.includes(c)).every((c, i) => c === wanted[i])) return;
    wanted.forEach((card) => grid.appendChild(card)); // appendChild moves the existing node
  }

  function renderCalendarCard() {
    const c = window.Liferig.getCalendarSummary();
    $("home-cal-date").textContent = c.today.text;
    $("home-cal-date").setAttribute("aria-label", "Open Calendar for " + c.today.label);
    $("home-cal-date").dataset.calDay = c.today.date;
    $("home-cal-empty").hidden = !!c.day && c.day.today;
    $("home-cal-empty").textContent = c.day ? "Nothing today. Next up: " + c.day.label : c.count ? "No upcoming events." : "Nothing scheduled.";
    const items = c.day ? c.day.items : [];
    $("home-cal-count").hidden = !items.length;
    $("home-cal-count").textContent = items.length + (items.length === 1 ? " event" : " events") + (c.day && c.day.today ? " today" : "");
    fillList($("home-cal-list"), items);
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
      layoutCards();
      fitJournalNotes();
      layoutCards();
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
  ["home-cal-date", "home-cal-list"].forEach((id) => $(id).addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b) window.Liferig.openCalendarPart(b.dataset);
  }));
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
  document.addEventListener("liferig:datachange", renderHome);
  $("home-sp-open").addEventListener("click", () => window.Liferig.navigate("spending"));
  $("home-tx-add").addEventListener("click", () => window.Liferig.addTransaction());
  document.addEventListener("liferig:resume", (e) => { if (e.detail.home) hide = hideByDefault(); renderHome(); });

  document.addEventListener("liferig:pagechange", (e) => {
    if (e.detail && e.detail.page === "home") renderHome();
  });
  document.addEventListener("liferig:currencychange", renderHome);
  document.addEventListener("liferig:orderchange", renderHome);
  window.Liferig.onReload(() => { hide = hideByDefault(); renderHome(); });

  renderHome();
})();
