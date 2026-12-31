/* ============================================================
   Journal
   - Entries with an optional title and a rich-text body
     (headings, bold/italic/underline, bullet/numbered lists)
   - List views: one scrollable list, or grouped by week,
     month or year (weeks start on the day set in Settings).
     Groups fold; only the current one starts open
   - Autosaves as you type; HTML is sanitized (allowlist, no
     attributes) before storing or showing
   - Data: localStorage "liferig-journal-v1" (see liferig-data.js)
   ============================================================ */
(function () {
  "use strict";
  const KEY = window.LiferigData.STORAGE.journal;
  const { esc, uid, toast } = window.Liferig;
  const VIEWS = ["all", "weeks", "months", "years"];
  const state = { entries: [], view: "weeks", kind: "journal", cats: [], useCats: true };
  let catFilter = "all", reading = null; // reading = id open in the reading view
  const editor = { id: null, createdAt: 0, dirty: false, timer: null, deleteArmed: false };

  const $ = (id) => document.getElementById(id);
  const els = {
    listView: $("jr-list-view"), editorView: $("jr-editor-view"), readView: $("jr-read-view"), cat: $("jr-cat"),
    groups: $("jr-groups"), empty: $("jr-empty"), summary: $("jr-summary"),
    viewBtns: Array.from(document.querySelectorAll(".seg-btn[data-jrview]")),
    title: $("jr-title"), sub: $("jr-sub"), body: $("jr-body"),
    words: $("jr-words"), saveState: $("jr-save-state"), meta: $("jr-editor-date"),
    done: $("jr-done"), back: $("jr-back"), del: $("jr-delete"), delConfirm: $("jr-delete-confirm"), delCancel: $("jr-delete-cancel"),
    formatBtns: Array.from(document.querySelectorAll(".ed-btn[data-cmd]"))
  };

  // ---------- date helpers ----------
  const pad2 = (n) => (n < 10 ? "0" : "") + n;
  function dayKey(ts) { const d = new Date(ts); return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
  function weekStartTs(ts) {
    const d = new Date(ts);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - window.Liferig.daysIntoWeek(d));
    return d.getTime();
  }
  function prevWeekStart(ws) { const d = new Date(ws); d.setDate(d.getDate() - 7); return d.getTime(); }
  function formatEntryDate(ts) {
    return new Date(ts).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  }
  function formatEntryShort(ts) {
    const d = new Date(ts);
    return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) + " \u00b7 " +
      d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }
  function formatDateTime(ts) {
    const d = new Date(ts);
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + " \u00b7 " +
      d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }
  function weekRangeLabel(ws) {
    const start = new Date(ws), end = new Date(ws);
    end.setDate(end.getDate() + 6);
    const thisWs = weekStartTs(Date.now());
    const prefix = ws === thisWs ? "This week \u00b7 " : (ws === prevWeekStart(thisWs) ? "Last week \u00b7 " : "");
    let range;
    if (start.getFullYear() === end.getFullYear() && start.getMonth() === end.getMonth()) {
      range = start.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + " \u2013 " + end.getDate() + ", " + end.getFullYear();
    } else if (start.getFullYear() === end.getFullYear()) {
      range = start.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + " \u2013 " +
        end.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + ", " + end.getFullYear();
    } else {
      range = start.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) + " \u2013 " +
        end.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
    }
    return prefix + range;
  }
  const isEdited = (e) => e.updatedAt && e.createdAt && (e.updatedAt - e.createdAt > 60000);
  const pluralEntries = (n) => n + (n === 1 ? " entry" : " entries");

  // ---------- sanitizer: allow only formatting tags, strip all attributes ----------
  const ALLOWED_TAGS = { P: 1, BR: 1, DIV: 1, H2: 1, H3: 1, H4: 1, STRONG: 1, B: 1, EM: 1, I: 1, U: 1, UL: 1, OL: 1, LI: 1 };
  const DROP_TAGS = {
    SCRIPT: 1, STYLE: 1, IFRAME: 1, OBJECT: 1, EMBED: 1, LINK: 1, META: 1, SVG: 1, MATH: 1, TEMPLATE: 1, NOSCRIPT: 1,
    FORM: 1, INPUT: 1, BUTTON: 1, TEXTAREA: 1, SELECT: 1, IMG: 1, VIDEO: 1, AUDIO: 1, SOURCE: 1, CANVAS: 1
  };
  function sanitizeJournalHtml(html) {
    const tpl = document.createElement("template");
    tpl.innerHTML = String(html || "");
    const out = document.createElement("div");
    (function copy(src, dest) {
      Array.prototype.forEach.call(src.childNodes, (node) => {
        if (node.nodeType === 3) { dest.appendChild(document.createTextNode(node.nodeValue)); return; }
        if (node.nodeType !== 1) return;
        const tag = node.tagName.toUpperCase();
        if (DROP_TAGS[tag]) return;
        if (ALLOWED_TAGS[tag]) {
          const el = document.createElement(tag.toLowerCase());
          copy(node, el);
          dest.appendChild(el);
        } else {
          copy(node, dest); // unwrap unknown tags, keep their text
        }
      });
    })(tpl.content, out);
    return out.innerHTML;
  }
  function plainTextOf(html) {
    // Put a space at block boundaries so snippets don't glue words together
    const spaced = sanitizeJournalHtml(html)
      .replace(/<\/(p|div|h2|h3|h4|li|ul|ol)>/gi, " ")
      .replace(/<br\s*\/?>/gi, " ");
    const tmp = document.createElement("div");
    tmp.innerHTML = spaced;
    return (tmp.textContent || "").replace(/\s+/g, " ").trim();
  }
  const cleanSub = (text) => String(text || "").replace(/\s+/g, " ").trim().slice(0, 180);
  // A note's subtitle describes it in lists. Without one, its first lines do.
  function snippetOf(entry) {
    if (entry.sub) return entry.sub;
    const text = plainTextOf(entry.body);
    if (!text) return "";
    return text.length > 180 ? text.slice(0, 180).trimEnd() + "\u2026" : text;
  }
  function wordCountOf(title, bodyHtml) {
    const text = ((title || "") + " " + plainTextOf(bodyHtml)).trim();
    if (!text) return 0;
    return text.split(/\s+/).filter(Boolean).length;
  }

  // ---------- persistence ----------
  function save() {
    return window.Liferig.store(KEY, state);
  }
  function load() {
    let raw = {};
    try { raw = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (e) {}
    state.view = VIEWS.indexOf(raw.view) >= 0 ? raw.view : "weeks";
    state.kind = ["note", "reminder"].indexOf(raw.kind) >= 0 ? raw.kind : "journal";
    state.useCats = raw.useCats !== false;
    state.cats = (Array.isArray(raw.cats) ? raw.cats : []).filter((c) => c && c.id && c.name).slice(0, 50).map((c) => ({ id: String(c.id), name: String(c.name).slice(0, 30) }));
    state.entries = (Array.isArray(raw.entries) ? raw.entries : []).map((e) => {
      const created = Number(e && e.createdAt);
      const updated = Number(e && e.updatedAt);
      const c = isFinite(created) && created > 0 ? created : Date.now();
      return {
        id: String((e && e.id) || ("jr_" + uid())),
        kind: e && e.kind === "note" ? "note" : "journal",
        archived: !!(e && e.archived),
        cat: e && state.cats.some((x) => x.id === e.cat) ? e.cat : "",
        pin: e && e.kind === "note" && (e.pin === "all" || (e.pin === "cat" && state.cats.some((x) => x.id === e.cat))) ? e.pin : "",
        title: String((e && e.title) || "").slice(0, 120),
        sub: e && e.kind === "note" ? cleanSub(e.sub) : "",
        body: sanitizeJournalHtml(e && e.body),
        createdAt: c,
        updatedAt: isFinite(updated) && updated > 0 ? updated : c
      };
    });
  }

  // ---------- categories ----------
  const catName = (id) => { const c = state.cats.find((x) => x.id === id); return state.useCats && c ? c.name : ""; };
  const ofKind = () => state.entries.filter((e) => e.kind === state.kind);
  const shownEntries = () => ofKind().filter((e) => !state.useCats || catFilter === "all" || e.cat === (catFilter === "none" ? "" : catFilter));
  const active = (list) => list.filter((e) => !e.archived);
  const pinnedHere = (e) => e.pin === "all" || (e.pin === "cat" && state.useCats && !!e.cat && catFilter === e.cat);
  function addCat(name) {
    const clean = String(name || "").trim().replace(/\s+/g, " ").slice(0, 30);
    if (!clean) { toast("Give the category a name"); return ""; }
    const same = state.cats.find((c) => c.name.toLowerCase() === clean.toLowerCase());
    if (same) return same.id;
    const c = { id: "cat_" + uid(), name: clean };
    state.cats.push(c);
    save(); renderCats();
    return c.id;
  }
  let pendingCat = "";
  function renderCats() {
    if (catFilter !== "all" && catFilter !== "none" && !state.cats.some((c) => c.id === catFilter)) catFilter = "all";
    $("set-cats").checked = state.useCats;
    $("cats-manage").hidden = !state.useCats;
    $("cats-list").innerHTML = state.cats.map((c) => '<div class="acc-row"><input type="text" maxlength="30" autocomplete="off" aria-label="Category name" value="' + esc(c.name) + '" data-cat-name="' + esc(c.id) + '">' +
      '<button type="button" class="btn small ' + (pendingCat === c.id ? "danger" : "secondary") + '" data-cat-del="' + esc(c.id) + '">' + (pendingCat === c.id ? "Remove?" : "Remove") + "</button></div>").join("");
    const v = els.cat.value;
    els.cat.hidden = !state.useCats;
    els.cat.innerHTML = '<option value="">No category</option>' + state.cats.map((c) => '<option value="' + esc(c.id) + '">' + esc(c.name) + "</option>").join("") + '<option value="__new">New category\u2026</option>';
    els.cat.value = state.cats.some((c) => c.id === v) ? v : "";
    const list = ofKind(), used = state.cats.filter((c) => list.some((e) => e.cat === c.id));
    const chip = (id, text) => '<button type="button" class="chip" data-chip="' + esc(id) + '" aria-pressed="' + (catFilter === id) + '">' + esc(text) + "</button>";
    $("jr-chips").hidden = !state.useCats || !used.length;
    $("jr-chips").innerHTML = chip("all", "All") + used.map((c) => chip(c.id, c.name)).join("") + (list.some((e) => !e.cat) ? chip("none", "No category") : "");
    if ($("jr-chips").hidden) catFilter = "all";
  }

  // ---------- grouping + list ----------
  function groupKey(ts) {
    const d = new Date(ts);
    return state.view === "weeks" ? "w" + weekStartTs(ts) : state.view === "months" ? "m" + d.getFullYear() + "-" + pad2(d.getMonth() + 1) : "y" + d.getFullYear();
  }
  // Groups you opened or closed yourself, until you change the view or leave Daybook
  const folds = new Map();
  const isOpen = (key) => (folds.has(key) ? folds.get(key) : key === groupKey(Date.now()));
  function groupedEntries() {
    const note = state.kind === "note", list = active(shownEntries());
    // Notes: the one you touched last is on top
    if (note) {
      list.sort((a, b) => b.updatedAt - a.updatedAt);
      const top = list.filter(pinnedHere), rest = list.filter((e) => !pinnedHere(e));
      return top.length ? [{ key: "pin", label: "Pinned", items: top }, { key: "all", label: "Other notes", items: rest }] : [{ key: "all", label: "", items: rest }];
    }
    const sorted = list.sort((a, b) => (b.createdAt - a.createdAt) || (b.updatedAt - a.updatedAt));
    if (state.view === "all") return [{ key: "all", label: "", items: sorted }];
    const map = new Map();
    sorted.forEach((e) => {
      const d = new Date(e.createdAt);
      const key = groupKey(e.createdAt);
      const label = state.view === "weeks" ? weekRangeLabel(weekStartTs(e.createdAt)) : state.view === "months" ? d.toLocaleDateString(undefined, { month: "long", year: "numeric" }) : String(d.getFullYear());
      if (!map.has(key)) map.set(key, { key: key, label: label, items: [], fold: true });
      map.get(key).items.push(e);
    });
    return Array.from(map.values());
  }

  function renderJournalList() {
    els.viewBtns.forEach((b) => {
      const on = b.dataset.jrview === state.view;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    const note = state.kind === "note";
    document.querySelectorAll("[data-jrkind]").forEach((b) => {
      const on = b.dataset.jrkind === state.kind;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", String(on));
      if (on) $("jr-head").textContent = b.textContent;
    });
    renderCats();
    const rem = state.kind === "reminder";
    ["jr-view-seg", "jr-chips", "jr-summary", "jr-combine", "jr-groups", "jr-empty"].forEach((id) => { if (rem) $(id).hidden = true; });
    $("rem-view").hidden = !rem;
    if (rem) { $("jr-new-btn").textContent = "New reminder"; renderReminders(); return; }
    els.groups.hidden = false;
    els.summary.hidden = note; // notes are counted under the list instead
    $("jr-new-btn").textContent = note ? "New note" : todaysEntry() ? "Today\u2019s entry" : "New entry";
    $("jr-view-seg").hidden = note;
    $("jr-empty-title").textContent = note ? "No notes yet" : "No entries yet";
    $("jr-empty-new").textContent = note ? "Write a note" : "Write an entry";
    const mine = active(shownEntries()), total = ofKind().length;
    const ws = weekStartTs(Date.now());
    const thisWeek = mine.filter((e) => e.createdAt >= ws).length;
    els.summary.textContent = !total ? "" : pluralEntries(mine.length) + (thisWeek ? " \u00b7 " + thisWeek + " this week" : "");
    els.empty.hidden = total > 0;
    renderCombine();
    if (!total) { els.groups.innerHTML = ""; return; }

    const itemHtml = (e) => {
        const title = e.title || "Untitled";
        const snippet = snippetOf(e) || "No text yet \u2014 open to write.";
        return '<button type="button" class="jr-item" data-jr-open="' + esc(e.id) + '">' +
          '<div class="jr-item-top">' +
            '<span class="jr-item-title' + (e.title ? "" : " untitled") + '">' + esc(title) + '</span>' +
            '<span class="jr-item-date">' + esc(note ? formatDateTime(e.updatedAt) : formatEntryShort(e.createdAt) + (isEdited(e) ? " \u00b7 Edited" : "")) + '</span>' +
          '</div>' + (catName(e.cat) ? '<span class="badge">' + esc(catName(e.cat)) + '</span>' : "") +
          '<div class="jr-item-snippet">' + esc(snippet) + '</div>' +
        '</button>';
    };
    const old = shownEntries().filter((e) => e.archived).sort((a, b) => b.updatedAt - a.updatedAt);
    const open = !!(els.groups.querySelector(".jr-archive[open]"));
    els.groups.innerHTML = groupedEntries().map((g) => {
      const items = g.items.map(itemHtml).join("");
      if (!items) return "";
      if (g.fold) return '<details class="jr-fold" data-fold="' + g.key + '"' + (isOpen(g.key) ? " open" : "") + '><summary><h3 class="jr-group-title">' + esc(g.label) + '</h3> <span class="jr-group-count">' + esc(pluralEntries(g.items.length)) + '</span></summary>' +
        '<div class="jr-items">' + items + '</div></details>';
      return '<section class="jr-group">' +
        (g.label ? '<div class="jr-group-head"><h3 class="jr-group-title">' + esc(g.label) + '</h3></div>' : "") +
        '<div class="jr-items">' + items + '</div>' +
      '</section>';
    }).join("") + (note ? '<div class="jr-summary">' + mine.length + (mine.length === 1 ? " note" : " notes") + "</div>" : "") + (old.length ? '<details class="jr-archive"' + (open ? " open" : "") + '><summary>Archive (' + old.length + ')</summary><div class="jr-items">' + old.map(itemHtml).join("") + '</div></details>' : "");
  }

  // ---------- one journal entry a day ----------
  function todaysEntry() {
    const t = dayKey(Date.now()), list = state.entries.filter((e) => e.kind === "journal" && dayKey(e.createdAt) === t);
    return active(list).concat(list).sort((a, b) => a.archived - b.archived || b.updatedAt - a.updatedAt)[0] || null;
  }
  // Days from before this rule can hold several entries. They're only joined if you ask.
  let beforeCombine = null;
  function crowdedDays() {
    const days = {};
    active(state.entries).forEach((e) => { if (e.kind === "journal") { const d = dayKey(e.createdAt); (days[d] = days[d] || []).push(e); } });
    return Object.keys(days).map((d) => days[d]).filter((l) => l.length > 1);
  }
  function renderCombine() {
    const n = crowdedDays().length, undo = beforeCombine && beforeCombine.after === JSON.stringify(state.entries);
    $("jr-combine").hidden = state.kind !== "journal" || (!n && !undo);
    $("jr-combine-text").textContent = undo ? "Combined." : n === 1 ? "One day has more than one entry." : n + " days have more than one entry.";
    $("jr-combine-btn").textContent = undo ? "Undo" : "Combine";
  }
  function combineDays() {
    if (beforeCombine && beforeCombine.after === JSON.stringify(state.entries)) {
      state.entries = JSON.parse(beforeCombine.before); beforeCombine = null;
      save(); renderJournalList(); return;
    }
    const before = JSON.stringify(state.entries);
    crowdedDays().forEach((list) => {
      list.sort((a, b) => a.createdAt - b.createdAt);
      const keep = list[0];
      keep.body = list.map((e, i) => (i ? "<h3>" + esc(e.title || new Date(e.createdAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })) + "</h3>" : "") + (/^\s*</.test(e.body) || !e.body ? e.body : "<p>" + e.body + "</p>")).join("");
      keep.cat = (list.find((e) => e.cat) || keep).cat;
      keep.updatedAt = Math.max(...list.map((e) => e.updatedAt));
      state.entries = state.entries.filter((e) => e === keep || list.indexOf(e) < 0);
    });
    save();
    beforeCombine = { before: before, after: JSON.stringify(state.entries) };
    renderJournalList();
  }
  $("jr-combine-btn").addEventListener("click", combineDays);

  // ---------- reminders (the calendar keeps and shows the same ones) ----------
  let remId = null;
  const remApi = () => window.Liferig.reminders;
  function renderReminders() {
    if (!remApi()) return; // the calendar is still starting up
    const today = dayKey(Date.now()), all = remApi().list(), left = all.filter((r) => !r.done), done = all.filter((r) => r.done);
    const row = (r) => '<div class="rem-row' + (r.done ? " rem-done" : r.late ? " rem-late" : "") + '"><button type="button" class="rem-check" role="checkbox" aria-checked="' + r.done + '" aria-label="' + esc(r.title) + '" data-rem-tick="' + esc(r.id) + '"><span>' + (r.done ? "\u2713" : "") + '</span></button>' +
      '<button type="button" class="rem-main" data-rem-edit="' + esc(r.id) + '"><strong>' + esc(r.title) + "</strong>" + (r.when ? "<span>" + esc(r.when) + "</span>" : "") + "</button></div>";
    const group = (name, list) => (list.length ? '<section class="rem-group"><div class="jr-group-head"><h3 class="jr-group-title">' + name + "</h3></div>" + list.map(row).join("") + "</section>" : "");
    const open = !!$("rem-list").querySelector("details[open]");
    $("rem-list").innerHTML = (left.length ? "" : '<div class="mini-empty">' + (all.length ? "All done." : "No reminders yet.") + "</div>") +
      group("Overdue", left.filter((r) => r.date && r.date < today)) + group("Today", left.filter((r) => r.date === today)) +
      group("Coming up", left.filter((r) => r.date > today)) + group("Anytime", left.filter((r) => !r.date)) +
      (done.length ? '<details class="jr-archive"' + (open ? " open" : "") + "><summary>Done (" + done.length + ")</summary>" + done.map(row).join("") + "</details>" : "");
  }
  function closeRemForm() {
    window.Liferig.closeSub(closeRemForm);
    $("rem-form").hidden = true;
    remId = null;
  }
  function openRemForm(id) {
    const r = id && remApi().list().find((x) => x.id === id);
    remId = r ? r.id : null;
    $("rem-form-title").textContent = r ? "Edit reminder" : "New reminder";
    $("rem-title").value = r ? r.title : ""; $("rem-date").value = r ? r.date : ""; $("rem-time").value = r ? r.time : "";
    $("rem-delete").hidden = !r;
    $("rem-error").hidden = true;
    if ($("rem-form").hidden) window.Liferig.openSub(closeRemForm);
    $("rem-form").hidden = false;
    $("rem-form").scrollIntoView({ block: "nearest" });
    $("rem-title").focus();
  }
  function saveRem() {
    const title = $("rem-title").value.trim(), time = $("rem-time").value;
    if (!title) { $("rem-error").textContent = "Say what to remind you about."; $("rem-error").hidden = false; $("rem-title").focus(); return; }
    // A time on its own means today
    remApi().save({ id: remId, title: title, date: $("rem-date").value || (time ? dayKey(Date.now()) : ""), time: time });
    closeRemForm(); renderReminders();
    toast("Reminder saved");
  }
  $("rem-save").addEventListener("click", saveRem);
  $("rem-title").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); saveRem(); } });
  $("rem-cancel").addEventListener("click", closeRemForm);
  $("rem-delete").addEventListener("click", () => { remApi().remove(remId); closeRemForm(); renderReminders(); toast("Deleted"); });
  $("rem-list").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.remTick) { remApi().toggle(b.dataset.remTick); renderReminders(); }
    else if (b.dataset.remEdit) openRemForm(b.dataset.remEdit);
  });
  window.Liferig.refreshDaybook = () => { if (state.kind === "reminder" && !els.listView.hidden) renderJournalList(); };

  // ---------- editor ----------
  function setSaveState(text) { els.saveState.textContent = text || ""; }
  function setDeleteArmed(armed) {
    editor.deleteArmed = !!armed;
    els.del.hidden = editor.deleteArmed;
    els.delConfirm.hidden = !editor.deleteArmed;
    els.delCancel.hidden = !editor.deleteArmed;
  }
  function updateWordCount() {
    const n = wordCountOf(els.title.value + " " + els.sub.value, els.body.innerHTML);
    els.words.textContent = n ? (n === 1 ? "1 word" : n + " words") : "";
  }
  // The subtitle box grows with its text
  function fitSub() { els.sub.style.height = "auto"; els.sub.style.height = els.sub.scrollHeight + "px"; }
  const writingNote = () => !$("jr-sub-row").hidden;
  function normalizeBody() {
    if (els.body.innerHTML === "<br>" || els.body.innerHTML === "<br/>" || els.body.innerHTML === "<br />") els.body.innerHTML = "";
  }
  function updateMetaForEntry(entry) {
    els.meta.textContent = formatEntryDate(entry.createdAt) + (isEdited(entry) ? " \u00b7 edited " + formatDateTime(entry.updatedAt) : "");
  }

  const views = ["listView", "readView", "editorView"];
  function show(view) {
    views.forEach((v) => { els[v].hidden = v !== view; });
    window.scrollTo(0, 0);
  }
  function showListView() {
    closeRemForm();
    window.Liferig.closeSub(leaveEditor);
    window.Liferig.closeSub(showListView);
    flushEditor();
    reading = null;
    show("listView");
    renderJournalList();
  }
  // Back or Done: to the reading view if you came from there, otherwise the list
  function leaveEditor() {
    window.Liferig.closeSub(leaveEditor);
    flushEditor();
    const e = reading && state.entries.find((x) => x.id === reading);
    if (e) { fillReading(e); show("readView"); } else showListView();
  }

  function fillReading(e) {
    $("jr-read-title").textContent = e.title || "Untitled";
    $("jr-read-meta").textContent = formatEntryDate(e.createdAt) + (isEdited(e) ? " \u00b7 edited " + formatDateTime(e.updatedAt) : "") + (catName(e.cat) ? " \u00b7 " + catName(e.cat) : "");
    $("jr-read-body").innerHTML = sanitizeJournalHtml(e.body) || '<p class="payoff-meta">Nothing written yet.</p>';
    $("jr-read-sub").textContent = e.sub || ""; $("jr-read-sub").hidden = !e.sub;
    const n = wordCountOf(e.title + " " + (e.sub || ""), e.body);
    $("jr-read-words").textContent = n ? (n === 1 ? "1 word" : n + " words") : "";
    const canPin = e.kind === "note" && !e.archived, cat = catName(e.cat);
    $("jr-pin-all").hidden = !canPin;
    $("jr-pin-all").textContent = e.pin === "all" ? "Pinned to top" : "Pin to top";
    $("jr-pin-all").setAttribute("aria-pressed", String(e.pin === "all"));
    $("jr-pin-cat").hidden = !canPin || !cat;
    $("jr-pin-cat").textContent = (e.pin === "cat" ? "Pinned in " : "Pin in ") + cat;
    $("jr-pin-cat").setAttribute("aria-pressed", String(e.pin === "cat"));
    $("jr-archive").textContent = e.archived ? "Move out of archive" : "Archive";
    setDeleteArmed(false);
  }
  // Saved entries open to read. Edit switches to writing.
  function openEntry(id) {
    const e = state.entries.find((x) => x.id === id);
    if (!e) return;
    if (state.kind !== e.kind) state.kind = e.kind;
    if (els.readView.hidden) window.Liferig.openSub(showListView);
    reading = e.id;
    fillReading(e);
    show("readView");
  }
  function startWriting(e) {
    clearTimeout(editor.timer);
    editor.id = e ? e.id : null; editor.createdAt = e ? e.createdAt : Date.now(); editor.dirty = false;
    els.title.value = e ? e.title : "";
    els.sub.value = (e && e.sub) || "";
    $("jr-sub-row").hidden = (e ? e.kind : state.kind) !== "note";
    els.body.innerHTML = e ? e.body : "";
    normalizeBody();
    renderCats();
    els.cat.value = e ? e.cat : (state.cats.some((c) => c.id === catFilter) ? catFilter : "");
    $("jr-cat-new").hidden = true;
    if (e) updateMetaForEntry(e); else els.meta.textContent = formatEntryDate(editor.createdAt);
    updateWordCount();
    setSaveState(e ? "Saved" : "");
    if (els.editorView.hidden) window.Liferig.openSub(leaveEditor);
    show("editorView");
    fitSub();
    els.body.focus();
    // Carry on from the end
    const r = document.createRange(), sel = window.getSelection();
    r.selectNodeContents(els.body); r.collapse(false);
    sel.removeAllRanges(); sel.addRange(r);
    showActiveFormats();
  }
  function editCurrent() {
    const e = state.entries.find((x) => x.id === reading);
    if (e) startWriting(e);
  }
  function openNewEntry() {
    if (state.kind === "reminder") { openRemForm(); return; }
    const today = state.kind === "journal" && todaysEntry();
    if (today && today.archived) { today.archived = false; save(); }
    if (today) { openEntry(today.id); startWriting(today); return; }
    reading = null;
    startWriting(null);
  }

  function persistEditor() {
    clearTimeout(editor.timer);
    editor.timer = null;
    if (els.editorView.hidden) { editor.dirty = false; return; }
    const title = els.title.value.trim().slice(0, 120);
    const bodyHtml = sanitizeJournalHtml(els.body.innerHTML);
    const plain = plainTextOf(bodyHtml), sub = writingNote() ? cleanSub(els.sub.value) : "";
    const cat = state.cats.some((c) => c.id === els.cat.value) ? els.cat.value : "";

    if (!editor.id) {
      if (!title && !sub && !plain) { editor.dirty = false; setSaveState(""); return; } // nothing worth saving yet
      const now = Date.now();
      const entry = { id: "jr_" + uid(), kind: state.kind, cat: cat, title: title, sub: sub, body: bodyHtml, createdAt: editor.createdAt, updatedAt: now };
      state.entries.push(entry);
      editor.id = entry.id;
      updateMetaForEntry(entry);
    } else {
      const e = state.entries.find((x) => x.id === editor.id);
      if (!e) return;
      if (state.useCats && e.cat !== cat && e.pin === "cat") e.pin = ""; // it was pinned in the old category
      e.cat = state.useCats ? cat : e.cat;
      if (e.title !== title || (e.sub || "") !== sub || e.body !== bodyHtml) {
        e.title = title;
        e.sub = sub;
        e.body = bodyHtml;
        e.updatedAt = Date.now();
        updateMetaForEntry(e);
      }
    }
    const ok = save();
    editor.dirty = false;
    setSaveState(ok ? "Saved" : "Not saved");
  }

  function flushEditor() {
    clearTimeout(editor.timer);
    editor.timer = null;
    if (!els.editorView.hidden && editor.dirty) persistEditor();
  }

  function onEditorInput() {
    normalizeBody();
    updateWordCount();
    editor.dirty = true;
    setSaveState("Saving\u2026");
    clearTimeout(editor.timer);
    editor.timer = setTimeout(persistEditor, 500);
  }

  // Formatting (contenteditable + execCommand: basic and portable across browsers)
  function currentBlock() {
    try { return String(document.queryCommandValue("formatBlock") || "").toLowerCase().replace(/[<>]/g, ""); }
    catch (e) { return ""; }
  }
  // Light up the buttons that apply where the cursor is
  function showActiveFormats() {
    if (els.editorView.hidden) return;
    const block = currentBlock(), on = (c) => { try { return document.queryCommandState(c); } catch (e) { return false; } };
    const now = { bold: on("bold"), italic: on("italic"), underline: on("underline"), ul: on("insertUnorderedList"), ol: on("insertOrderedList"), h2: block === "h2", h3: block === "h3" };
    els.formatBtns.forEach((b) => b.setAttribute("aria-pressed", String(!!now[b.dataset.cmd])));
  }
  // Keep the line being typed above the formatting bar
  function keepCaretVisible() {
    const sel = window.getSelection();
    if (els.editorView.hidden || !sel.rangeCount || !els.body.contains(sel.anchorNode)) return;
    let box = sel.getRangeAt(0).getBoundingClientRect();
    if (!box.height) { const n = sel.anchorNode.nodeType === 1 ? sel.anchorNode.childNodes[sel.anchorOffset - 1] || sel.anchorNode : sel.anchorNode.parentElement; if (n && n.getBoundingClientRect) box = n.getBoundingClientRect(); }
    const over = box.bottom + 14 - $("jr-format-bar").getBoundingClientRect().top;
    if (over > 0 && box.height && box.height < 200) window.scrollBy(0, over);
  }
  // Some phones slide the keyboard over the page instead of shrinking it
  if (window.visualViewport) {
    const lift = () => {
      const v = window.visualViewport, hiddenBy = Math.round(window.innerHeight - v.height - v.offsetTop);
      $("jr-format-bar").style.setProperty("--kb", (v.scale < 1.05 && hiddenBy > 60 ? hiddenBy : 0) + "px");
      keepCaretVisible();
    };
    window.visualViewport.addEventListener("resize", lift);
    window.visualViewport.addEventListener("scroll", lift);
  }
  document.addEventListener("selectionchange", () => { if (!els.editorView.hidden) { showActiveFormats(); keepCaretVisible(); } });
  function applyFormat(cmd) {
    els.body.focus();
    if (cmd === "h2") document.execCommand("formatBlock", false, currentBlock() === "h2" ? "p" : "h2");
    else if (cmd === "h3") document.execCommand("formatBlock", false, currentBlock() === "h3" ? "p" : "h3");
    else if (cmd === "p") document.execCommand("formatBlock", false, "p");
    else if (cmd === "bold") document.execCommand("bold", false, null);
    else if (cmd === "italic") document.execCommand("italic", false, null);
    else if (cmd === "underline") document.execCommand("underline", false, null);
    else if (cmd === "ul") document.execCommand("insertUnorderedList", false, null);
    else if (cmd === "ol") document.execCommand("insertOrderedList", false, null);
    onEditorInput();
    showActiveFormats();
  }

  // ---------- events ----------
  els.viewBtns.forEach((b) => b.addEventListener("click", () => {
    if (state.view === b.dataset.jrview) return;
    state.view = b.dataset.jrview; folds.clear();
    save();
    renderJournalList();
  }));
  $("jr-new-btn").addEventListener("click", openNewEntry);
  $("jr-empty-new").addEventListener("click", openNewEntry);
  els.groups.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-jr-open]");
    if (btn) openEntry(btn.dataset.jrOpen);
    const fold = e.target.closest(".jr-fold > summary");
    if (fold) folds.set(fold.parentElement.dataset.fold, !fold.parentElement.open); // the browser flips it after this
  });

  els.title.addEventListener("input", onEditorInput);
  els.title.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); (writingNote() ? els.sub : els.body).focus(); }
  });
  els.sub.addEventListener("input", () => { fitSub(); onEditorInput(); });
  els.sub.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); els.body.focus(); } });
  window.addEventListener("resize", () => { if (!els.editorView.hidden && writingNote()) fitSub(); });
  els.body.addEventListener("input", () => { onEditorInput(); keepCaretVisible(); });
  els.body.addEventListener("paste", (e) => {
    // Paste as plain text so entries stay clean and predictable
    e.preventDefault();
    // Copied from inside this app: keep the formatting. The second type is the
    // old clipboard marker, still read so a copy made before the rename pastes.
    const cb = e.clipboardData;
    const own = cb && (cb.getData("application/x-liferig") || cb.getData("application/x-lifeos"));
    if (own) { document.execCommand("insertHTML", false, sanitizeJournalHtml(own)); onEditorInput(); return; }
    const text = (e.clipboardData || window.clipboardData).getData("text/plain") || "";
    if (text) { document.execCommand("insertText", false, text); onEditorInput(); }
  });
  // Copy as clean text with real bullets and numbers, plus simple formatting
  // for apps that take it
  function copyParts(range) {
    const root = document.createElement("div"), box = range.cloneContents();
    const near = range.commonAncestorContainer, host = (near.nodeType === 1 ? near : near.parentElement).closest("ul,ol,.jr-text");
    if (host && host.tagName !== "DIV" && box.querySelector("li")) {
      // Part of a list: put the list back around the items, with the right first number
      const list = document.createElement(host.tagName), start = range.startContainer;
      const item = (start.nodeType === 1 && start === host ? host.children[range.startOffset] : (start.nodeType === 1 ? start : start.parentElement).closest("li"));
      list.appendChild(box);
      const n = Array.prototype.indexOf.call(host.children, item);
      if (host.tagName === "OL" && n > 0) list.setAttribute("start", n + 1);
      root.appendChild(list);
    } else root.appendChild(box);
    const lines = [""], BLOCK = /^(P|DIV|H2|H3|H4|UL|OL|LI)$/;
    const fresh = () => { if (lines[lines.length - 1] !== "") lines.push(""); };
    (function walk(node, depth) {
      node.childNodes.forEach((c) => {
        if (c.nodeType === 3) { c.nodeValue.split("\n").forEach((t, i) => { if (i) lines.push(""); lines[lines.length - 1] += t; }); return; }
        if (c.nodeType !== 1) return;
        const tag = c.tagName;
        if (tag === "BR") { if (c.nextSibling || !c.parentElement || !BLOCK.test(c.parentElement.tagName) || !c.previousSibling) lines.push(""); return; }
        if (tag === "UL" || tag === "OL") {
          let n = Number(c.getAttribute("start")) || 1;
          Array.prototype.forEach.call(c.children, (li) => {
            fresh();
            lines[lines.length - 1] = "  ".repeat(depth) + (tag === "OL" ? n++ + ". " : "\u2022 ");
            walk(li, depth + 1);
          });
          fresh();
        } else if (BLOCK.test(tag)) { fresh(); walk(c, depth); fresh(); } else walk(c, depth);
      });
    })(root, 0);
    const start = root.querySelector("ol[start]"), first = start && start.getAttribute("start");
    let html = sanitizeJournalHtml(root.innerHTML);
    if (first) html = html.replace("<ol>", '<ol start="' + first + '">');
    return { text: lines.join("\n").replace(/\n+$/, "").replace(/\u00a0/g, " "), html: html };
  }
  ["copy", "cut"].forEach((kind) => $("page-journal").addEventListener(kind, (e) => {
    const sel = window.getSelection();
    if (!sel.rangeCount || sel.isCollapsed) return;
    const at = sel.getRangeAt(0).commonAncestorContainer, inside = (at.nodeType === 1 ? at : at.parentElement).closest(".jr-text");
    if (!inside || (kind === "cut" && inside !== els.body)) return;
    const part = copyParts(sel.getRangeAt(0));
    e.clipboardData.setData("text/plain", part.text);
    e.clipboardData.setData("text/html", part.html);
    try { e.clipboardData.setData("application/x-liferig", part.html); } catch (err) {}
    e.preventDefault();
    if (kind === "cut") { document.execCommand("delete"); onEditorInput(); }
  }));

  els.formatBtns.forEach((b) => {
    b.addEventListener("mousedown", (e) => e.preventDefault()); // keep the body selection
    b.addEventListener("click", () => applyFormat(b.dataset.cmd));
  });
  els.done.addEventListener("click", leaveEditor);
  els.back.addEventListener("click", leaveEditor);
  $("jr-read-back").addEventListener("click", showListView);
  $("jr-edit").addEventListener("click", editCurrent);
  const setPin = (where) => {
    const e = state.entries.find((x) => x.id === reading);
    if (!e) return;
    e.pin = e.pin === where ? "" : where;
    save(); fillReading(e);
    toast(!e.pin ? "Unpinned" : where === "all" ? "Pinned to the top of Notes" : "Pinned in " + catName(e.cat));
  };
  $("jr-pin-all").addEventListener("click", () => setPin("all"));
  $("jr-pin-cat").addEventListener("click", () => setPin("cat"));
  $("jr-archive").addEventListener("click", () => {
    const e = state.entries.find((x) => x.id === reading);
    if (!e) return;
    e.archived = !e.archived;
    e.pin = "";
    save(); showListView();
    toast(e.archived ? "Moved to the archive" : "Back in the list");
  });
  document.querySelector(".jr-kinds").addEventListener("click", (e) => {
    const b = e.target.closest("[data-jrkind]");
    if (!b || b.dataset.jrkind === state.kind) return;
    closeRemForm();
    state.kind = b.dataset.jrkind; catFilter = "all";
    save(); renderJournalList();
  });
  $("jr-chips").addEventListener("click", (e) => {
    const b = e.target.closest("[data-chip]");
    if (b) { catFilter = b.dataset.chip; renderJournalList(); }
  });
  els.cat.addEventListener("change", () => {
    const isNew = els.cat.value === "__new";
    $("jr-cat-new").hidden = !isNew;
    if (isNew) { $("jr-cat-name").value = ""; $("jr-cat-name").focus(); } else onEditorInput();
  });
  const addFromEditor = () => {
    const id = addCat($("jr-cat-name").value);
    if (!id) return;
    els.cat.value = id;
    $("jr-cat-new").hidden = true;
    onEditorInput();
    els.body.focus();
  };
  $("jr-cat-add").addEventListener("click", addFromEditor);
  $("jr-cat-name").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addFromEditor(); } });
  // Settings
  $("set-cats").addEventListener("change", () => { state.useCats = $("set-cats").checked; save(); renderJournalList(); });
  const addFromSettings = () => { if (addCat($("cats-name").value)) $("cats-name").value = ""; };
  $("cats-add").addEventListener("click", addFromSettings);
  $("cats-name").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addFromSettings(); } });
  $("cats-list").addEventListener("change", (e) => {
    const c = state.cats.find((x) => x.id === e.target.dataset.catName);
    if (!c) return;
    c.name = e.target.value.trim().replace(/\s+/g, " ").slice(0, 30) || c.name;
    save(); renderJournalList();
  });
  $("cats-list").addEventListener("click", (e) => {
    const b = e.target.closest("[data-cat-del]");
    if (!b) return;
    const id = b.dataset.catDel;
    if (pendingCat !== id) {
      pendingCat = id; renderCats();
      setTimeout(() => { if (pendingCat === id) { pendingCat = ""; renderCats(); } }, 4000);
      return;
    }
    // Its entries stay, just without a category
    pendingCat = "";
    state.cats = state.cats.filter((c) => c.id !== id);
    state.entries.forEach((x) => { if (x.cat === id) { x.cat = ""; if (x.pin === "cat") x.pin = ""; } });
    save(); renderJournalList();
    toast("Category removed");
  });
  els.del.addEventListener("click", () => setDeleteArmed(true));
  els.delCancel.addEventListener("click", () => setDeleteArmed(false));
  els.delConfirm.addEventListener("click", () => {
    state.entries = state.entries.filter((x) => x.id !== reading);
    editor.id = null; editor.dirty = false;
    save();
    setDeleteArmed(false);
    showListView();
    toast("Deleted");
  });

  // Leaving the Journal page flushes any pending autosave; entering shows the list
  document.addEventListener("liferig:pagechange", (e) => {
    const page = e.detail && e.detail.page;
    if (page !== "journal") folds.clear();
    if (page === "journal") showListView();
    else flushEditor();
  });
  window.addEventListener("beforeunload", flushEditor);
  document.addEventListener("visibilitychange", () => { if (document.hidden) flushEditor(); });

  // Re-read saved data after a backup import / full reset
  window.Liferig.onReload(() => {
    clearTimeout(editor.timer);
    editor.timer = null;
    editor.id = null;
    editor.dirty = false;
    setDeleteArmed(false);
    load();
    reading = null; catFilter = "all";
    els.editorView.hidden = true;
    els.readView.hidden = true;
    els.listView.hidden = false;
    renderJournalList();
  });

  // ---------- API for Home, Calendar + init ----------
  window.Liferig.journalNewEntry = () => { state.kind = "journal"; catFilter = "all"; openNewEntry(); };
  window.Liferig.journalNewNote = () => { state.kind = "note"; catFilter = "all"; renderJournalList(); openNewEntry(); };
  window.Liferig.openReminders = () => { state.kind = "reminder"; save(); window.Liferig.navigate("journal"); };
  window.Liferig.journalEditing = () => !els.editorView.hidden;
  // Read-only journal marks for the Calendar (entries whose created day is in range)
  window.Liferig.getJournalEntriesForRange = (fromIso, toIso) => state.entries
    .filter((e) => { const d = dayKey(e.createdAt); return e.kind === "journal" && d >= fromIso && d <= toIso; })
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((e) => ({ id: e.id, date: dayKey(e.createdAt) }))
    .filter((e, i, all) => all.findIndex((x) => x.date === e.date) === i); // one mark a day
  window.Liferig.openJournalEntry = (id) => {
    window.Liferig.navigate("journal"); // entering Journal shows the list first
    openEntry(id);
  };
  window.Liferig.openNote = (id) => {
    state.kind = "note"; catFilter = "all"; save();
    window.Liferig.openJournalEntry(id);
  };
  window.Liferig.getJournalSummary = () => {
    let lastEntryAt = 0, wroteToday = false, thisWeek = 0;
    const todayKey = dayKey(Date.now());
    const ws = weekStartTs(Date.now());
    const mine = active(state.entries).filter((e) => e.kind === "journal");
    mine.forEach((e) => {
      if (e.createdAt > lastEntryAt) lastEntryAt = e.createdAt;
      if (dayKey(e.createdAt) === todayKey) wroteToday = true;
      if (e.createdAt >= ws) thisWeek++;
    });
    const notes = active(state.entries).filter((e) => e.kind === "note").sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 8)
      .map((e) => ({ id: e.id, title: e.title || "Untitled", snippet: snippetOf(e) || "No text yet" }));
    return { count: mine.length, hasAny: mine.length > 0, wroteToday: wroteToday, thisWeek: thisWeek, lastEntryAt: lastEntryAt, notes: notes };
  };

  load();
  renderJournalList();
})();
