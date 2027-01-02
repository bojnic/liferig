/* ============================================================
   Calendar
   - Month grid (starts on the day set in Settings, always 6 weeks), selected-day
     panel and "Coming up" list with Prev / Next / Today
   - Local events: title, date, optional time, type and notes
     (types: Event, Reminder, Bill, Birthday, Other)
   - Read-only overlays: journal entries (click to open in the
     Journal) and projected debt payoff milestones from the
     Debt Calculator (payoff month = 1st of that month)
   - Data: localStorage "liferig-calendar-v1" (see liferig-data.js)
   ============================================================ */
(function () {
  "use strict";
  const KEY = window.LiferigData.STORAGE.calendar;
  const { esc, uid, plural, toast, money } = window.Liferig;
  const TYPES = [
    { key: "event", label: "Event" },
    { key: "reminder", label: "Reminder" },
    { key: "bill", label: "Bill" },
    { key: "birthday", label: "Birthday" },
    { key: "other", label: "Other" }
  ];
  const TYPE_LABELS = {};
  TYPES.forEach((t) => { TYPE_LABELS[t.key] = t.label; });
  // Everything that shows up on the calendar has a color. These come with the app. The
  // ones marked "yours" can be renamed and removed, like calendars people add; the rest
  // belong to other modules, so only their color can change. The module-owned ones come
  // first, so the editable calendars sit below them in the list.
  const BUILT_IN = [
    { key: "reminder", label: "Reminder", color: "teal" },
    { key: "bill", label: "Bill", color: "red", off: "leg-money" },
    { key: "debt", label: "Debt", color: "gold", off: "leg-money" },
    { key: "journal", label: "Journal", color: "green", off: "leg-journal" },
    { key: "event", label: "Event", color: "blue", yours: true },
    { key: "birthday", label: "Birthday", color: "purple", yours: true },
    { key: "other", label: "Other", color: "gray", yours: true }
  ];
  // Each color has a light and a dark version (--pal-* in app.css)
  const COLORS = { blue: "Blue", cyan: "Cyan", teal: "Teal", green: "Green", gold: "Gold", orange: "Orange", brown: "Brown", red: "Red", pink: "Pink", purple: "Purple", indigo: "Indigo", gray: "Gray" };
  const hasColor = (c) => Object.prototype.hasOwnProperty.call(COLORS, c);
  const MAX_CALENDARS = 20;

  const state = { events: [], view: "month", calendars: [], colors: {}, names: {}, removed: [] };
  const nameOf = (type) => state.names[type] || TYPE_LABELS[type] || "Event";
  const isRemoved = (type) => state.removed.indexOf(type) >= 0;
  // Calendars that can hold any event. The first one is where events go by default.
  const homes = () => BUILT_IN.filter((k) => k.yours && !isRemoved(k.key)).map((k) => k.key).concat(state.calendars.map((c) => c.id));
  // An event in someone's own calendar keeps type "event" and adds cal, so a version of
  // the app without custom calendars still reads it as a normal event.
  const ownOf = (e) => (e.cal ? state.calendars.find((c) => c.id === e.cal) : null);
  const toneOf = (e) => { const c = ownOf(e); return c ? "pal-" + c.color : e.type; }; // class is "t-" + this
  const labelOf = (e) => { const c = ownOf(e); return c ? c.name : nameOf(e.type); };
  function putIn(e, key) {
    const own = state.calendars.some((c) => c.id === key);
    e.type = own ? "event" : key; e.cal = own ? key : undefined;
    return e;
  }
  let calMonth = "";       // "YYYY-MM" shown in the grid
  let selectedDate = "";   // "YYYY-MM-DD" shown in the day panel
  let editingId = null;
  let pendingDeleteId = null;
  let deleteTimer = null;

  const $ = (id) => document.getElementById(id);
  const els = {
    grid: $("cal-grid"), month: $("cal-month"), selectedLabel: $("cal-selected-label"),
    dayItems: $("cal-day-items"), dayEmpty: $("cal-day-empty"),
    upcoming: $("cal-upcoming"), upcomingEmpty: $("cal-upcoming-empty"),
    title: $("cal-title"), type: $("cal-type"), date: $("cal-date"), time: $("cal-time"), end: $("cal-end"), notes: $("cal-notes"),
    save: $("cal-save"), error: $("cal-error"), main: $("cal-main-view"), editor: $("cal-editor-view"),
    del: $("cal-delete"), delConfirm: $("cal-delete-confirm"), delCancel: $("cal-delete-cancel")
  };

  // ---------- date helpers ----------
  const pad2 = (n) => (n < 10 ? "0" : "") + n;
  function isoOf(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
  function todayIso() { return isoOf(new Date()); }
  function isoToDate(iso) { const p = String(iso).split("-").map(Number); return new Date(p[0], p[1] - 1, p[2]); }
  function validIso(iso) {
    const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return false;
    const dt = new Date(+m[1], +m[2] - 1, +m[3]);
    return dt.getFullYear() === +m[1] && dt.getMonth() === +m[2] - 1 && dt.getDate() === +m[3];
  }
  function monthLabel(key) {
    const p = String(key).split("-").map(Number);
    if (p.length < 2) return key;
    return new Date(p[0], p[1] - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  }
  function shiftMonthKey(key, delta) {
    const p = String(key).split("-").map(Number);
    return isoOf(new Date(p[0], p[1] - 1 + delta, 1)).slice(0, 7);
  }
  function formatFullDate(iso) {
    return isoToDate(iso).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  }
  function formatShortDate(iso) {
    return isoToDate(iso).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  }
  function formatTime(hhmm) {
    const p = String(hhmm).split(":").map(Number);
    const d = new Date(2000, 0, 1, p[0] || 0, p[1] || 0);
    return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }
  const mins = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
  // An end earlier than the start means it runs past midnight
  const lengthOf = (e) => (e.time && e.end ? (mins(e.end) - mins(e.time) + 1440) % 1440 : 0);
  const formatRange = (e) => (!e.time ? "All day" : formatTime(e.time) + (e.end ? " \u2013 " + formatTime(e.end) + (mins(e.end) < mins(e.time) ? " (next day)" : "") : ""));
  const formatWhen = (e) => formatShortDate(e.date) + " \u00b7 " + formatRange(e);
  function formatLength(m) { const h = Math.floor(m / 60), r = m % 60; return [h ? h + " hr" : "", r ? r + " min" : ""].filter(Boolean).join(" "); }

  // ---------- persistence ----------
  function load() {
    let raw = {};
    try { raw = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (e) {}
    const list = Array.isArray(raw.events) ? raw.events : [];
    const ids = new Set();
    state.calendars = (Array.isArray(raw.calendars) ? raw.calendars : [])
      .filter((c) => c && typeof c.id === "string" && c.id && !ids.has(c.id) && String(c.name || "").trim() && ids.add(c.id)).slice(0, MAX_CALENDARS)
      .map((c) => ({ id: c.id, name: String(c.name).trim().slice(0, 30), color: hasColor(c.color) ? c.color : "blue" }));
    state.colors = {};
    BUILT_IN.forEach((k) => { const c = raw.colors && raw.colors[k.key]; if (hasColor(c) && c !== k.color) state.colors[k.key] = c; });
    state.names = {};
    const mine = BUILT_IN.filter((k) => k.yours);
    mine.forEach((k) => { const n = raw.names && typeof raw.names[k.key] === "string" ? cleanName(raw.names[k.key]) : ""; if (n && n !== k.label) state.names[k.key] = n; });
    state.removed = mine.map((k) => k.key).filter((key) => Array.isArray(raw.removed) && raw.removed.indexOf(key) >= 0);
    if (!homes().length) state.removed = []; // events always need somewhere to go
    state.view = ["day", "week", "month"].indexOf(raw.view) >= 0 ? raw.view : "month";
    const clock = (t) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(t)) ? t : "");
    state.events = list.map((e) => {
      const created = Number(e && e.createdAt);
      const updated = Number(e && e.updatedAt);
      const c = isFinite(created) && created > 0 ? created : Date.now();
      const title = String((e && e.title) || "").trim().slice(0, 100) || "Untitled";
      const item = {
        id: String((e && e.id) || ("cal_" + uid())),
        title: title,
        date: validIso(e && e.date) ? e.date : e && e.type === "reminder" ? "" : todayIso(), // reminders can be for anytime
        done: !!(e && e.type === "reminder" && e.done),
        time: clock(e && e.time),
        end: clock(e && e.time) && clock(e.end) !== e.time ? clock(e.end) : "",
        type: TYPE_LABELS[e && e.type] ? e.type : "event",
        cal: e && e.type === "event" && state.calendars.some((c) => c.id === e.cal) ? e.cal : undefined,
        notes: String((e && e.notes) || "").slice(0, 500),
        createdAt: c,
        updatedAt: isFinite(updated) && updated > 0 ? updated : c
      };
      return !item.cal && isRemoved(item.type) ? putIn(item, homes()[0]) : item;
    });
  }
  function save() {
    window.Liferig.store(KEY, { version: 1, events: state.events, view: state.view, calendars: state.calendars, colors: state.colors, names: state.names, removed: state.removed });
  }
  function applyColors() {
    BUILT_IN.forEach((k) => {
      const c = state.colors[k.key], css = document.documentElement.style;
      if (c) css.setProperty("--cal-" + k.key, "var(--pal-" + c + ")"); else css.removeProperty("--cal-" + k.key);
    });
  }

  const evTitle = (e) => (e.done && e.type === "reminder" ? "\u2713 " : "") + e.title;
  function compareEvents(a, b) {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    const ta = a.time || "", tb = b.time || ""; // all-day first
    if (ta !== tb) return ta < tb ? -1 : 1;
    return (a.createdAt || 0) - (b.createdAt || 0);
  }
  function byDate(items, field) {
    const map = {};
    items.forEach((it) => {
      const k = it[field];
      (map[k] = map[k] || []).push(it);
    });
    return map;
  }
  function journalMarksFor(fromIso, toIso) {
    if (!window.Liferig.moduleOn("journal")) return [];
    try {
      return window.Liferig.getJournalEntriesForRange
        ? window.Liferig.getJournalEntriesForRange(fromIso, toIso)
        : [];
    } catch (e) { return []; }
  }
  function debtMilestones() {
    if (!window.Liferig.moduleOn("spending")) return [];
    try {
      return window.Liferig.getDebtMilestones ? window.Liferig.getDebtMilestones() : [];
    } catch (e) { return []; }
  }

  // Bills and debt payments are worked out from their own pages, not stored here
  function moneyMarks(from, to) {
    if (!window.Liferig.moduleOn("spending")) return [];
    return window.Liferig.getBillDates(from, to).map((x) => Object.assign({ kind: "bill" }, x))
      .concat(window.Liferig.getDebtPayments(from, to).map((x) => Object.assign({ kind: "debt" }, x)));
  }
  function moneyRowHtml(m, showDate) {
    return '<button type="button" class="cal-row cal-row-btn" data-cal-money="' + m.kind + '">' +
      '<span class="cal-dot t-' + m.kind + '"></span>' +
      '<div class="cal-row-main">' +
        '<div class="cal-row-title">' + esc(m.title) + '</div>' +
        '<div class="cal-row-sub">' + esc((showDate ? formatShortDate(m.date) + " \u00b7 " : "") + money(m.amount, 2) + " \u00b7 " + (m.kind === "bill" ? "Bill" : "Debt payment")) + '</div>' +
      '</div>' +
    '</button>';
  }
  const openMoney = (kind) => (kind === "bill" ? window.Liferig.openBills() : window.Liferig.openLedger("debt"));

  // ---------- month grid ----------
  function monthCells(monthKey) {
    const p = monthKey.split("-").map(Number);
    const first = new Date(p[0], p[1] - 1, 1);
    const offset = window.Liferig.daysIntoWeek(first);
    const cells = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(p[0], p[1] - 1, 1 - offset + i);
      cells.push({ date: isoOf(d), inMonth: d.getMonth() === p[1] - 1 && d.getFullYear() === p[0] });
    }
    return cells;
  }

  // ---------- rows ----------
  function eventRowHtml(e, withActions) {
    const meta = formatRange(e) + " \u00b7 " + labelOf(e);
    const sub = meta + (e.notes ? " \u00b7 " + e.notes : "");
    const actions = withActions
      ? '<div class="cal-row-actions">' +
          (pendingDeleteId === e.id
            ? '<button type="button" class="btn small danger" data-cal-del="' + esc(e.id) + '">Delete?</button>' +
              '<button type="button" class="btn secondary small" data-cal-nodel="' + esc(e.id) + '">Cancel</button>'
            : '<button type="button" class="btn secondary small" data-cal-edit="' + esc(e.id) + '">Edit</button>' +
              '<button type="button" class="btn danger small" data-cal-del="' + esc(e.id) + '">Delete</button>') +
        '</div>'
      : "";
    return '<div class="cal-row">' +
      '<span class="cal-dot t-' + esc(toneOf(e)) + '"></span>' +
      '<div class="cal-row-main">' +
        '<div class="cal-row-title">' + esc(evTitle(e)) + '</div>' +
        '<div class="cal-row-sub">' + esc(sub) + '</div>' +
      '</div>' +
      actions +
    '</div>';
  }
  function upcomingEventHtml(e) {
    return '<button type="button" class="cal-row cal-row-btn" data-cal-edit="' + esc(e.id) + '">' +
      '<span class="cal-dot t-' + esc(toneOf(e)) + '"></span>' +
      '<div class="cal-row-main">' +
        '<div class="cal-row-title">' + esc(e.title) + '</div>' +
        '<div class="cal-row-sub">' + esc(formatWhen(e) + " \u00b7 " + labelOf(e)) + '</div>' +
      '</div>' +
    '</button>';
  }
  function journalRowHtml(j) {
    return '<button type="button" class="cal-row cal-row-btn" data-cal-journal="' + esc(j.id) + '">' +
      '<span class="cal-dot t-journal"></span>' +
      '<div class="cal-row-main">' +
        '<div class="cal-row-title">Journal entry</div>' +
      '</div>' +
    '</button>';
  }
  function debtRowHtml(m, asButton) {
    const inner = '<span class="cal-dot t-debt"></span>' +
      '<div class="cal-row-main">' +
        '<div class="cal-row-title">' + esc(m.title) + '</div>' +
        '<div class="cal-row-sub">' + esc(m.sub) + '</div>' +
      '</div>';
    return asButton
      ? '<button type="button" class="cal-row cal-row-btn" data-cal-goto="' + esc(m.date) + '">' + inner + '</button>'
      : '<div class="cal-row">' + inner + '</div>';
  }

  // ---------- main render ----------
  const addDays = (d, n) => { const x = isoToDate(d); x.setDate(x.getDate() + n); return isoOf(x); };
  const weekOf = (d) => { const m = addDays(d, -window.Liferig.daysIntoWeek(isoToDate(d))); return Array.from({ length: 7 }, (_, i) => addDays(m, i)); };
  // Seven columns need roughly 110px each to stay readable; below that, week view is a day list
  const wide = () => $("cal-card").clientWidth >= 800;

  // Everything on the given days: timed events, and the things that last all day
  function dayParts(days) {
    const from = days[0], to = days[days.length - 1], parts = {};
    days.forEach((d) => { parts[d] = { timed: [], all: [] }; });
    const put = (d, type, title, attr, sub) => { if (parts[d]) parts[d].all.push({ type, title, attr, sub }); };
    state.events.slice().sort(compareEvents).forEach((e) => {
      const attr = 'data-cal-edit="' + esc(e.id) + '"';
      if (!e.time) { put(e.date, toneOf(e), evTitle(e), attr, ""); return; }
      const a = mins(e.time), len = lengthOf(e), item = { type: toneOf(e), title: evTitle(e), attr: attr, when: formatRange(e) };
      if (parts[e.date]) parts[e.date].timed.push(Object.assign({ a: a, b: Math.min(1440, a + (len || 45)) }, item));
      const next = addDays(e.date, 1);
      if (a + len > 1440 && parts[next]) parts[next].timed.push(Object.assign({ a: 0, b: a + len - 1440, carried: true }, item));
    });
    moneyMarks(from, to).forEach((m) => put(m.date, m.kind, m.title, 'data-cal-money="' + m.kind + '"', money(m.amount, 2)));
    debtMilestones().forEach((m) => put(m.date, "debt", m.title, 'data-cal-money="debt"', ""));
    journalMarksFor(from, to).forEach((j) => put(j.date, "journal", "Journal entry", 'data-cal-journal="' + esc(j.id) + '"', ""));
    return parts;
  }
  // Events at the same time share the width
  function sideBySide(list) {
    list.sort((x, y) => x.a - y.a || y.b - x.b);
    let group = [], end = -1;
    const close = () => { const n = Math.max(0, ...group.map((e) => e.lane)) + 1; group.forEach((e) => { e.lanes = n; }); group = []; };
    list.forEach((e) => {
      const stop = Math.max(e.b, e.a + 30); // short ones still need room to tap
      if (e.a >= end) { close(); end = -1; }
      let lane = 0;
      while (group.some((g) => g.lane === lane && g.stop > e.a)) lane++;
      e.lane = lane; e.stop = stop; group.push(e); end = Math.max(end, stop);
    });
    close();
    return list;
  }
  const pillHtml = (p) => '<button type="button" class="tg-pill t-' + p.type + '" ' + p.attr + ">" + esc(p.title) + (p.sub ? " <span>" + esc(p.sub) + "</span>" : "") + "</button>";
  const dayName = (d, len) => isoToDate(d).toLocaleDateString(undefined, { weekday: len || "short" });

  function timeGridHtml(days) {
    const parts = dayParts(days), today = todayIso(), now = new Date(), nowMin = now.getHours() * 60 + now.getMinutes();
    let first = 7, last = 21;
    days.forEach((d) => parts[d].timed.forEach((e) => { first = Math.min(first, Math.floor(e.a / 60)); last = Math.max(last, Math.ceil(e.b / 60)); }));
    if (days.indexOf(today) >= 0) { first = Math.min(first, now.getHours()); last = Math.max(last, now.getHours() + 1); }
    const at = (m) => "calc(var(--hour) * " + ((m - first * 60) / 60).toFixed(4) + ")";
    let html = '<div style="--days:' + days.length + '">';
    if (days.length > 1) html += '<div class="tg-head"><span></span>' + days.map((d) => '<button type="button" class="' + (d === today ? "today" : "") + '" data-cal-day="' + d + '" aria-label="' + esc(formatFullDate(d)) + '">' + dayName(d) + "<strong>" + Number(d.slice(8)) + "</strong></button>").join("") + "</div>";
    if (days.some((d) => parts[d].all.length)) html += '<div class="tg-all"><div class="tg-label">All day</div>' + days.map((d) => "<div>" + parts[d].all.map(pillHtml).join("") + "</div>").join("") + "</div>";
    html += '<div class="tg-body"><div class="tg-hours" style="height:calc(var(--hour) * ' + (last - first) + ')">';
    for (let h = first; h < last; h++) html += '<span style="top:' + at(h * 60) + '">' + new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: "numeric" }) + "</span>";
    html += "</div>" + days.map((d) => '<div class="tg-col" data-cal-slot="' + d + '" data-first="' + first + '">' +
      sideBySide(parts[d].timed).map((e) => {
        const w = 100 / e.lanes, long = e.b - e.a;
        return '<button type="button" class="tg-ev t-' + e.type + (long < 45 ? " short" : "") + '" ' + e.attr + ' style="top:' + at(e.a) + ";height:calc(var(--hour) * " + (Math.max(long, 30) / 60).toFixed(4) + ");left:" + (e.lane * w).toFixed(2) + "%;width:" + w.toFixed(2) + '%"><strong>' + esc(e.title) + "</strong><span>" + esc((e.carried ? "From the day before, " : "") + e.when) + "</span></button>";
      }).join("") + (d === today ? '<div class="tg-now" style="top:' + at(nowMin) + '"></div>' : "") + "</div>").join("") + "</div></div>";
    return html;
  }
  const dayHead = (d) => dayName(d) + "<strong>" + Number(d.slice(8)) + "</strong>";
  // Given the time now, marks what is over. Home hides those first when it runs out of room.
  const dayPills = (part, now) => part.all.map(pillHtml).concat(part.timed.map((e) => '<button type="button" class="tg-pill t-' + e.type + (e.b <= now && e.type !== "reminder" ? " over" : "") + '" ' + e.attr + ">" + esc(e.title) + " <span>" + esc((e.carried ? "until " : "") + (e.carried ? e.when.split("\u2013 ")[1].replace(" (next day)", "") : e.when)) + "</span></button>"));
  function weekListHtml(days) {
    const parts = dayParts(days), today = todayIso();
    return days.map((d) => '<div class="wk-row' + (d === today ? " today" : "") + '"><button type="button" class="wk-day" data-cal-day="' + d + '" aria-label="' + esc(formatFullDate(d)) + '">' + dayHead(d) + '</button><div class="wk-items">' +
      dayPills(parts[d]).join("") + "</div></div>").join("");
  }
  function weekLabel(days) {
    const a = isoToDate(days[0]), b = isoToDate(days[6]), f = (d) => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    return f(a) + " \u2013 " + (a.getMonth() === b.getMonth() ? b.getDate() : f(b)) + (b.getFullYear() === new Date().getFullYear() || a.getFullYear() === new Date().getFullYear() ? "" : ", " + b.getFullYear());
  }

  function renderCalendar() {
    const today = todayIso(), view = state.view;
    if (!calMonth) calMonth = today.slice(0, 7);
    if (!selectedDate) selectedDate = today;
    if (view !== "month") calMonth = selectedDate.slice(0, 7);
    const week = weekOf(selectedDate);
    $("cal-legend").innerHTML = kinds().map((k) => '<span class="cal-legend-item ' + (k.off || "") + '"><span class="cal-dot t-' + k.tone + '"></span>' + esc(k.label) + "</span>").join("") +
      '<button type="button" class="link-btn" data-cal-kinds aria-label="Edit calendars">Edit</button>';
    els.month.textContent = view === "month" ? monthLabel(calMonth) : view === "week" ? weekLabel(week) : selectedDate.slice(0, 4) === today.slice(0, 4) ? formatShortDate(selectedDate) : formatFullDate(selectedDate);
    document.querySelectorAll("[data-calview]").forEach((b) => {
      b.classList.toggle("active", b.dataset.calview === view);
      b.setAttribute("aria-pressed", String(b.dataset.calview === view));
    });
    const early = view === "week" ? week[6] < today : selectedDate < today, late = view === "week" ? week[0] > today : selectedDate > today;
    $("cal-today").hidden = !early && !late && (view !== "month" || calMonth === today.slice(0, 7));
    $("cal-prev").classList.toggle("dir-on", early);
    $("cal-next").classList.toggle("dir-on", late);
    $("cal-prev").setAttribute("aria-label", "Previous " + view);
    $("cal-next").setAttribute("aria-label", "Next " + view);
    $("cal-month-view").hidden = view !== "month";
    $("cal-time-view").hidden = view === "month";
    $("cal-day-card").hidden = view !== "month";
    $("cal-time-view").innerHTML = view === "day" ? timeGridHtml([selectedDate]) : view === "week" ? (wide() ? timeGridHtml(week) : weekListHtml(week)) : "";

    const cells = monthCells(calMonth);
    const rangeStart = cells[0].date, rangeEnd = cells[41].date;
    const jMarks = journalMarksFor(rangeStart, rangeEnd);
    const allMilestones = debtMilestones();
    const dMarks = allMilestones.filter((m) => m.date >= rangeStart && m.date <= rangeEnd);
    const evByDate = byDate(state.events, "date");
    const jByDate = byDate(jMarks, "date");
    const dByDate = byDate(dMarks, "date");
    const mByDate = byDate(moneyMarks(rangeStart, rangeEnd), "date");

    // grid
    $("cal-weekdays").innerHTML = cells.slice(0, 7).map((c) => "<span>" + esc(dayName(c.date)) + "</span>").join("");
    els.grid.innerHTML = cells.map((c) => {
      const classes = [];
      (evByDate[c.date] || []).forEach((e) => classes.push("t-" + toneOf(e)));
      if (jByDate[c.date]) classes.push("t-journal");
      const mm = mByDate[c.date] || [];
      mm.forEach((m) => { if (m.kind === "bill") classes.push("t-bill"); });
      if (dByDate[c.date] || mm.some((m) => m.kind === "debt")) classes.push("t-debt");
      const names = (evByDate[c.date] || []).slice().sort(compareEvents).map((e) => [toneOf(e), evTitle(e)]).concat(mm.map((m) => [m.kind, m.title]), (dByDate[c.date] || []).map((m) => ["debt", m.title]));
      const chips = names.slice(0, names.length > 3 ? 2 : 3).map((n) => '<span class="cal-chip t-' + n[0] + '">' + esc(n[1]) + "</span>").join("") + (names.length > 3 ? '<span class="cal-more">+' + (names.length - 2) + " more</span>" : "");
      const dots = classes.slice(0, 4).map((cl) => '<span class="cal-dot ' + cl + '"></span>').join("") +
        (classes.length > 4 ? '<span class="cal-more">+' + (classes.length - 4) + "</span>" : "");
      const cls = "cal-cell" +
        (c.inMonth ? "" : " other-month") +
        (c.date === today ? " today" : "") +
        (c.date === selectedDate ? " selected" : "");
      return '<button type="button" class="' + cls + '" data-cal-date="' + c.date + '" aria-label="' + esc(formatFullDate(c.date)) + '" aria-pressed="' + (c.date === selectedDate ? "true" : "false") + '">' +
        '<span class="cal-daynum">' + Number(c.date.slice(8, 10)) + '</span>' +
        (jByDate[c.date] ? '<span class="cal-dot t-journal cal-jdot"></span>' : "") +
        '<span class="cal-dots">' + dots + '</span><span class="cal-chips">' + chips + '</span>' +
      '</button>';
    }).join("");

    // selected day panel
    els.selectedLabel.textContent = formatFullDate(selectedDate);
    const dayEvents = (evByDate[selectedDate] || []).slice().sort(compareEvents);
    const dayJournal = jByDate[selectedDate] || [];
    const dayDebt = dByDate[selectedDate] || [];
    const rows = []
      .concat(dayEvents.map((e) => eventRowHtml(e, true)))
      .concat((mByDate[selectedDate] || []).map((m) => moneyRowHtml(m, false)))
      .concat(dayJournal.map(journalRowHtml))
      .concat(dayDebt.map((m) => debtRowHtml(m, false)));
    els.dayEmpty.hidden = rows.length > 0;
    els.dayItems.innerHTML = rows.join("");

    const coming = upcomingRows().map((c) => c.html);
    els.upcomingEmpty.hidden = coming.length > 0;
    els.upcoming.innerHTML = coming.join("");
  }

  // Coming up: events, bills and debt payments, and projected debt milestones (max 8)
  function upcomingRows() {
    const today = todayIso();
    const upcomingEvents = state.events.filter((e) => e.date >= today && !e.done).sort(compareEvents);
    const upcomingMarks = debtMilestones().filter((m) => m.date >= today);
    const soon = isoOf(new Date(Date.now() + 14 * 86400000));
    return []
      .concat(moneyMarks(today, soon).map((m) => ({ date: m.date, time: "", html: moneyRowHtml(m, true), order: 0 })))
      .concat(upcomingEvents.map((e) => ({ date: e.date, time: e.time || "", html: upcomingEventHtml(e), order: 1 })))
      .concat(upcomingMarks.map((m) => ({ date: m.date, time: "", html: debtRowHtml(m, true), order: 0 })))
      .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : (a.time !== b.time ? (a.time < b.time ? -1 : 1) : a.order - b.order)))
      .slice(0, 8);
  }

  // ---------- calendars: colors for all, names for the ones no module owns ----------
  let openColors = "", pendingKind = "", kindTimer = null;
  const kinds = () => BUILT_IN.filter((k) => !isRemoved(k.key)).map((k) => ({ key: k.key, label: state.names[k.key] || k.label, color: state.colors[k.key] || k.color, tone: k.key, off: k.off, own: !!k.yours }))
    .concat(state.calendars.map((c) => ({ key: c.id, label: c.name, color: c.color, tone: "pal-" + c.color, own: true })));
  // The editor only offers calendars the person can edit, in the order they appear in
  // BUILT_IN, then their own. Reminders and bills belong to Daybook and Ledger; a
  // reminder or bill opened here keeps its type as a choice so saving doesn't change it.
  function fillTypes(editType) {
    const opt = (v, label) => '<option value="' + esc(v) + '">' + esc(label) + "</option>";
    const yours = BUILT_IN.filter((k) => k.yours && !isRemoved(k.key));
    const opts = yours.map((k) => opt(k.key, nameOf(k.key)));
    if (editType && yours.every((k) => k.key !== editType) && !state.calendars.some((c) => c.id === editType) && TYPE_LABELS[editType]) {
      opts.unshift(opt(editType, TYPE_LABELS[editType]));
    }
    els.type.innerHTML = opts.concat(state.calendars.map((c) => opt(c.id, c.name))).join("");
  }
  function kindError(msg) { $("cal-kind-error").textContent = msg; $("cal-kind-error").hidden = !msg; }
  function renderKinds() {
    $("cal-kinds").innerHTML = kinds().map((k) => {
      const open = openColors === k.key, id = esc(k.key), sure = pendingKind === k.key;
      return '<div class="kind-row ' + (k.off || "") + '">' +
        '<button type="button" class="kind-swatch t-' + k.tone + '" data-kind-open="' + id + '" aria-expanded="' + open + '" aria-label="' + esc(k.label) + " color, " + COLORS[k.color] + '"><span></span></button>' +
        (k.own ? '<input type="text" maxlength="30" autocomplete="off" aria-label="Calendar name" value="' + esc(k.label) + '" data-kind-name="' + id + '">' +
            '<button type="button" class="btn small ' + (sure ? "danger" : "secondary") + '" data-kind-del="' + id + '" aria-label="' + (sure ? "Confirm removing " : "Remove ") + esc(k.label) + '">' + (sure ? "Remove?" : "Remove") + "</button>"
          : '<div class="kind-name"><strong>' + esc(k.label) + "</strong><span>" + COLORS[k.color] + "</span></div>") +
        (open ? '<div class="kind-colors" role="group" aria-label="Color for ' + esc(k.label) + '">' + Object.keys(COLORS).map((c) =>
          '<button type="button" class="t-pal-' + c + '" data-kind-color="' + c + '" aria-pressed="' + (c === k.color) + '"><span></span>' + COLORS[c] + "</button>").join("") + "</div>" : "") +
        "</div>";
    }).join("");
    fillTypes();
  }
  const focusIn = (attr, key) => { const el = Array.from($("cal-kinds").querySelectorAll("[" + attr + "]")).find((x) => x.getAttribute(attr) === key); if (el) el.focus(); };
  function openKinds() {
    clearPendingDelete();
    openColors = pendingKind = "";
    kindError("");
    renderKinds();
    if ($("cal-kinds-view").hidden) window.Liferig.openSub(showMainView);
    els.main.hidden = true;
    $("cal-kinds-view").hidden = false;
    window.scrollTo(0, 0);
    $("cal-kinds-title").focus();
  }
  // Names have to be different, or the list and the event form get confusing
  function nameProblem(name, id) {
    if (!name) return "Give the calendar a name.";
    return kinds().some((k) => k.key !== id && k.label.toLowerCase() === name.toLowerCase()) ? "There\u2019s already a calendar called " + name + "." : "";
  }
  const cleanName = (v) => v.trim().replace(/\s+/g, " ").slice(0, 30);
  function addKind() {
    const name = cleanName($("cal-kind-name").value);
    const problem = nameProblem(name) || (state.calendars.length >= MAX_CALENDARS ? "You can have up to " + MAX_CALENDARS + " calendars of your own." : "");
    kindError(problem);
    $("cal-kind-name").focus();
    if (problem) return;
    // Start with a color nothing else is using, if there is one
    const used = kinds().map((k) => k.color), color = Object.keys(COLORS).find((c) => used.indexOf(c) < 0) || "blue";
    state.calendars.push({ id: "own_" + uid(), name: name, color: color });
    $("cal-kind-name").value = "";
    save(); renderKinds();
    toast("Calendar added");
  }
  $("cal-kind-add").addEventListener("click", addKind);
  $("cal-kind-name").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addKind(); } });
  $("cal-kinds").addEventListener("change", (e) => {
    const id = e.target.dataset.kindName, c = state.calendars.find((x) => x.id === id);
    if (!id) return;
    const name = cleanName(e.target.value), problem = nameProblem(name, id);
    kindError(problem);
    if (!problem) {
      if (c) c.name = name;
      else if (name === TYPE_LABELS[id]) delete state.names[id];
      else state.names[id] = name;
      save(); fillTypes();
    }
    e.target.value = c ? c.name : nameOf(id);
  });
  $("cal-kinds").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const d = b.dataset;
    if (d.kindOpen) {
      openColors = openColors === d.kindOpen ? "" : d.kindOpen;
      renderKinds(); focusIn("data-kind-open", d.kindOpen);
    } else if (d.kindColor) {
      const key = openColors, own = state.calendars.find((c) => c.id === key), base = BUILT_IN.find((k) => k.key === key);
      if (own) own.color = d.kindColor;
      else if (base && d.kindColor !== base.color) state.colors[key] = d.kindColor;
      else delete state.colors[key];
      openColors = "";
      save(); applyColors(); renderKinds(); focusIn("data-kind-open", key);
    } else if (d.kindDel) {
      const id = d.kindDel, to = homes().find((k) => k !== id);
      clearTimeout(kindTimer);
      kindError(to ? "" : "Keep at least one calendar for your events. Add another before removing this one.");
      if (!to) return;
      if (pendingKind !== id) {
        pendingKind = id; renderKinds(); focusIn("data-kind-del", id);
        kindTimer = setTimeout(() => { if (pendingKind === id) { pendingKind = ""; if (!$("cal-kinds-view").hidden) renderKinds(); } }, 4000);
        return;
      }
      pendingKind = "";
      let moved = 0;
      state.events.forEach((x) => { if ((x.cal || x.type) === id) { putIn(x, to); moved++; } });
      if (BUILT_IN.some((k) => k.key === id)) { state.removed.push(id); delete state.names[id]; delete state.colors[id]; }
      else state.calendars = state.calendars.filter((c) => c.id !== id);
      save(); applyColors(); renderKinds();
      $("cal-kind-name").focus();
      toast("Calendar removed" + (moved ? ". " + plural(moved, "event") + " moved to " + kinds().find((k) => k.key === to).label : ""));
    }
  });
  $("cal-legend").addEventListener("click", (e) => { if (e.target.closest("[data-cal-kinds]")) openKinds(); });

  // ---------- editor ----------
  function setEditorDeleteArmed(armed) {
    els.del.hidden = armed;
    els.delConfirm.hidden = !armed;
    els.delCancel.hidden = !armed;
  }
  function calError(msg, field) {
    els.error.textContent = msg;
    els.error.hidden = false;
    if (field) field.focus();
  }
  let endLength = 0; // keeps an event the same length when its start moves
  function showSpan() {
    const t = els.time.value, e = els.end.value;
    els.end.disabled = !t;
    if (!t) els.end.value = "";
    const m = lengthOf({ time: t, end: els.end.value });
    endLength = m;
    $("cal-span").textContent = m ? formatLength(m) + (mins(e) < mins(t) ? ", ends the next day" : "") : "";
  }
  els.time.addEventListener("change", () => {
    if (els.time.value && endLength) {
      const m = (mins(els.time.value) + endLength) % 1440;
      els.end.value = pad2(Math.floor(m / 60)) + ":" + pad2(m % 60);
    }
    showSpan();
  });
  els.end.addEventListener("change", showSpan);
  function openNewEvent(dateIso, hour) {
    clearPendingDelete();
    editingId = null;
    $("cal-editor-title").textContent = "New event";
    els.save.textContent = "Add event";
    els.title.value = "";
    els.type.value = homes()[0];
    els.date.value = validIso(dateIso) ? dateIso : (validIso(selectedDate) ? selectedDate : todayIso());
    els.time.value = typeof hour === "number" ? pad2(hour) + ":00" : "";
    els.end.value = typeof hour === "number" && hour < 23 ? pad2(hour + 1) + ":00" : "";
    showSpan();
    els.notes.value = "";
    els.error.hidden = true;
    els.error.textContent = "";
    setEditorDeleteArmed(false);
    els.del.hidden = true; // nothing to delete until the event is saved
    if (els.editor.hidden) window.Liferig.openSub(showMainView);
    els.main.hidden = true;
    els.editor.hidden = false;
    window.scrollTo(0, 0);
    els.title.focus();
  }
  function openEditEvent(id) {
    const e = state.events.find((x) => x.id === id);
    if (!e) return;
    clearPendingDelete();
    editingId = id;
    $("cal-editor-title").textContent = "Edit event";
    els.save.textContent = "Save changes";
    els.title.value = e.title;
    const typeValue = ownOf(e) ? e.cal : e.type;
    fillTypes(typeValue);
    els.type.value = typeValue;
    els.date.value = e.date;
    els.time.value = e.time || "";
    els.end.value = e.end || "";
    showSpan();
    els.notes.value = e.notes || "";
    els.error.hidden = true;
    els.error.textContent = "";
    setEditorDeleteArmed(false);
    els.del.hidden = false;
    if (els.editor.hidden) window.Liferig.openSub(showMainView);
    els.main.hidden = true;
    els.editor.hidden = false;
    window.scrollTo(0, 0);
    els.title.focus();
  }
  function showMainView() {
    window.Liferig.closeSub(showMainView);
    editingId = null;
    clearPendingDelete();
    els.editor.hidden = true;
    $("cal-kinds-view").hidden = true;
    els.main.hidden = false;
    renderCalendar();
  }
  function saveEvent() {
    const title = els.title.value.trim().replace(/\s+/g, " ").slice(0, 100);
    const date = els.date.value;
    const time = els.time.value || "";
    const end = time ? els.end.value || "" : "";
    const type = TYPE_LABELS[els.type.value] ? els.type.value : "event";
    const cal = state.calendars.some((c) => c.id === els.type.value) ? els.type.value : undefined;
    const notes = els.notes.value.trim().slice(0, 500);
    if (!title) return calError("Give the event a title.", els.title);
    if (!validIso(date)) return calError("Pick a valid date.", els.date);
    if (time && !/^\d{2}:\d{2}$/.test(time)) return calError("Pick a valid time or leave it blank.", els.time);
    if (end && end === time) return calError("The end has to be different from the start.", els.end);
    if (editingId) {
      const e = state.events.find((x) => x.id === editingId);
      if (e) { e.title = title; e.date = date; e.time = time; e.end = end; e.type = type; e.cal = cal; if (type !== "reminder") e.done = false; e.notes = notes; e.updatedAt = Date.now(); }
      editingId = null;
      save();
      selectedDate = date; calMonth = date.slice(0, 7);
      showMainView();
      toast("Event updated");
    } else {
      const now = Date.now();
      state.events.push({ id: "cal_" + uid(), title, date, time, end, type, cal, notes, createdAt: now, updatedAt: now });
      save();
      selectedDate = date; calMonth = date.slice(0, 7);
      showMainView();
      toast("Event added");
    }
  }

  // ---------- pending delete (day panel) ----------
  function clearPendingDelete() {
    clearTimeout(deleteTimer);
    pendingDeleteId = null;
  }

  // ---------- events ----------
  els.grid.addEventListener("click", (e) => {
    const cell = e.target.closest("button[data-cal-date]");
    if (!cell) return;
    selectedDate = cell.dataset.calDate;
    calMonth = selectedDate.slice(0, 7);
    renderCalendar();
  });
  els.dayItems.addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    if (btn.dataset.calMoney) {
      openMoney(btn.dataset.calMoney);
    } else if (btn.dataset.calEdit) {
      openEditEvent(btn.dataset.calEdit);
    } else if (btn.dataset.calJournal) {
      window.Liferig.openJournalEntry(btn.dataset.calJournal);
    } else if (btn.dataset.calNodel) {
      clearPendingDelete();
      renderCalendar();
    } else if (btn.dataset.calDel) {
      const ev = state.events.find((x) => x.id === btn.dataset.calDel);
      if (!ev) return;
      if (pendingDeleteId !== ev.id) {
        clearPendingDelete();
        pendingDeleteId = ev.id;
        renderCalendar();
        deleteTimer = setTimeout(() => {
          if (pendingDeleteId === ev.id) { pendingDeleteId = null; renderCalendar(); }
        }, 4000);
        return;
      }
      clearPendingDelete();
      state.events = state.events.filter((x) => x.id !== ev.id);
      save();
      renderCalendar();
      toast("Event removed");
    }
  });
  els.upcoming.addEventListener("click", (e) => {
    const mon = e.target.closest("button[data-cal-money]"), ev = e.target.closest("button[data-cal-edit]");
    if (mon) { openMoney(mon.dataset.calMoney); return; }
    if (ev) { openEditEvent(ev.dataset.calEdit); return; }
    const btn = e.target.closest("button[data-cal-goto]");
    if (!btn) return;
    selectedDate = btn.dataset.calGoto;
    calMonth = selectedDate.slice(0, 7);
    renderCalendar();
    const card = state.view === "month" ? $("cal-day-card") : $("cal-card");
    if (card && card.scrollIntoView) card.scrollIntoView({ block: "nearest" });
  });
  function step(n) {
    if (state.view === "month") {
      const today = todayIso();
      calMonth = shiftMonthKey(calMonth, n);
      selectedDate = calMonth === today.slice(0, 7) ? today : calMonth + "-01";
    } else selectedDate = addDays(selectedDate, state.view === "week" ? n * 7 : n);
    renderCalendar();
  }
  $("cal-prev").addEventListener("click", () => step(-1));
  $("cal-next").addEventListener("click", () => step(1));
  function setView(view) { state.view = view; save(); calMonth = selectedDate.slice(0, 7); renderCalendar(); }
  document.querySelector(".cal-views").addEventListener("click", (e) => {
    const b = e.target.closest("[data-calview]");
    if (b) setView(b.dataset.calview);
  });
  function openPart(d) {
    if (d.calDay) { selectedDate = d.calDay; setView("day"); }
    else if (d.calEdit) openEditEvent(d.calEdit);
    else if (d.calMoney) openMoney(d.calMoney);
    else if (d.calJournal) window.Liferig.openJournalEntry(d.calJournal);
  }
  // Home shows one day the way the week does
  window.Liferig.openCalendarPart = (d) => {
    if (d.calDay || d.calEdit) window.Liferig.navigate("calendar");
    openPart(d);
  };
  $("cal-time-view").addEventListener("click", (e) => {
    const b = e.target.closest("button"), slot = e.target.closest("[data-cal-slot]");
    if (b) openPart(b.dataset);
    else if (slot) {
      // Tap an empty hour to add something there
      const box = slot.getBoundingClientRect(), hour = parseFloat(getComputedStyle(slot).backgroundSize.split(" ")[1]) || 48;
      openNewEvent(slot.dataset.calSlot, Math.min(23, Number(slot.dataset.first) + Math.floor((e.clientY - box.top) / hour)));
    }
  });
  let wasWide = null;
  window.addEventListener("resize", () => {
    if ($("page-calendar").hidden || els.main.hidden || state.view !== "week") return;
    if (wide() !== wasWide) { wasWide = wide(); renderCalendar(); }
  });
  $("cal-today").addEventListener("click", () => {
    const today = todayIso();
    calMonth = today.slice(0, 7);
    selectedDate = today;
    renderCalendar();
  });
  $("cal-new-btn").addEventListener("click", () => openNewEvent(selectedDate));

  els.save.addEventListener("click", saveEvent);
  $("cal-cancel").addEventListener("click", () => { editingId = null; showMainView(); });
  $("cal-back").addEventListener("click", () => { editingId = null; showMainView(); });
  els.title.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); saveEvent(); } });
  els.del.addEventListener("click", () => setEditorDeleteArmed(true));
  els.delCancel.addEventListener("click", () => setEditorDeleteArmed(false));
  els.delConfirm.addEventListener("click", () => {
    if (editingId) state.events = state.events.filter((x) => x.id !== editingId);
    editingId = null;
    save();
    setEditorDeleteArmed(false);
    showMainView();
    toast("Event removed");
  });

  // Entering the Calendar page (nav, logo, Home card) shows the month view refreshed
  document.addEventListener("liferig:pagechange", (e) => {
    if (e.detail && e.detail.page === "calendar") showMainView();
  });

  // Re-read saved data after a backup import / full reset
  window.Liferig.onReload(() => {
    clearPendingDelete();
    editingId = null;
    load();
    applyColors();
    fillTypes();
    const today = todayIso();
    calMonth = today.slice(0, 7);
    selectedDate = today;
    els.editor.hidden = true;
    $("cal-kinds-view").hidden = true;
    els.main.hidden = false;
    renderCalendar();
  });

  // ---------- API + init ----------
  window.Liferig.calendarNewEvent = openNewEvent;
  // Daybook's Reminders are the calendar's reminders
  const keep = () => { save(); if (!els.main.hidden) renderCalendar(); };
  window.Liferig.reminders = {
    list: () => state.events.filter((e) => e.type === "reminder").sort(compareEvents).map((e) => ({ id: e.id, title: e.title, date: e.date, time: e.time, done: !!e.done,
      late: !e.done && !!e.date && (e.date < todayIso() || (e.date === todayIso() && !!e.time && mins(e.time) < new Date().getHours() * 60 + new Date().getMinutes())),
      when: e.date ? formatShortDate(e.date) + (e.time ? " \u00b7 " + formatRange(e) : "") : "" })),
    save: (r) => {
      const now = Date.now(), old = state.events.find((e) => e.id === r.id), date = validIso(r.date) ? r.date : "", time = date && r.time ? r.time : "";
      if (old) Object.assign(old, { title: r.title.slice(0, 100), date: date, time: time, end: time && old.end !== time ? old.end : "", updatedAt: now });
      else state.events.push({ id: "cal_" + uid(), title: r.title.slice(0, 100), date: date, time: time, end: "", type: "reminder", notes: "", done: false, createdAt: now, updatedAt: now });
      keep();
    },
    toggle: (id) => { const e = state.events.find((x) => x.id === id); if (e) { e.done = !e.done; e.updatedAt = Date.now(); keep(); } },
    remove: (id) => { state.events = state.events.filter((x) => x.id !== id); keep(); }
  };
  window.Liferig.calendarEditing = () => !els.editor.hidden;
  window.Liferig.getCalendarSummary = () => {
    const today = todayIso();
    // Today, or the next day with something on it
    const now = new Date();
    let date = today, items = dayPills(dayParts([today])[today], now.getHours() * 60 + now.getMinutes());
    const next = items.length ? null : upcomingRows()[0];
    if (next) { date = next.date; items = dayPills(dayParts([date])[date]); }
    return {
      count: state.events.length,
      today: { date: today, text: formatShortDate(today), label: formatFullDate(today) },
      day: items.length ? { today: date === today, label: formatFullDate(date), items: items } : null
    };
  };

  load();
  applyColors();
  fillTypes();
  const startToday = todayIso();
  calMonth = startToday.slice(0, 7);
  selectedDate = startToday;
  renderCalendar();
  window.Liferig.refreshDaybook();
})();
