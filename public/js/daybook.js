/* ============================================================
   Journal
   - Entries with an optional title and a rich-text body: headings,
     bold/italic/underline/strikethrough, lists, quotes, code, dividers
   - Markdown (see markdown.js) can be pasted, typed at the start of a
     line, converted in an old entry, and exported. Entries stay HTML
   - .md and .txt files can be imported as new entries or notes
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
  const markdown = window.LiferigMarkdown;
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

  const BLOCKS = /^(P|DIV|H[1-6]|UL|OL|LI|BLOCKQUOTE|PRE|HR)$/;

  // ---------- sanitizer: allow only formatting tags, strip all attributes ----------
  const ALLOWED_TAGS = { P: 1, BR: 1, DIV: 1, H2: 1, H3: 1, H4: 1, STRONG: 1, B: 1, EM: 1, I: 1, U: 1, UL: 1, OL: 1, LI: 1, BLOCKQUOTE: 1, PRE: 1, CODE: 1, S: 1, HR: 1 };
  const SAME_TAGS = { H1: "h2", H5: "h4", H6: "h4", DEL: "s", STRIKE: "s" };
  const DROP_TAGS = {
    SCRIPT: 1, STYLE: 1, TITLE: 1, IFRAME: 1, OBJECT: 1, EMBED: 1, LINK: 1, META: 1, SVG: 1, MATH: 1, TEMPLATE: 1, NOSCRIPT: 1,
    FORM: 1, INPUT: 1, BUTTON: 1, TEXTAREA: 1, SELECT: 1, IMG: 1, VIDEO: 1, AUDIO: 1, SOURCE: 1, CANVAS: 1
  };
  // The lines of a code block, whatever a page or the editor built them from
  function codeText(node) {
    let s = "";
    (function read(n) {
      n.childNodes.forEach((c) => {
        if (c.nodeType === 3) s += c.nodeValue;
        else if (c.nodeType !== 1 || DROP_TAGS[c.tagName.toUpperCase()]) return;
        else if (c.tagName === "BR") s += "\n";
        else {
          const line = /^(P|DIV|LI|TR|PRE)$/.test(c.tagName);
          if (line && s && !s.endsWith("\n")) s += "\n";
          read(c);
          if (line && !s.endsWith("\n")) s += "\n";
        }
      });
    })(node);
    return s.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  }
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
        if (ALLOWED_TAGS[tag] || SAME_TAGS[tag]) {
          const el = document.createElement(SAME_TAGS[tag] || tag.toLowerCase());
          if (tag === "PRE") {
            // Reading HTML skips a new line right after <pre>, so a first empty line is a <br>
            const text = codeText(node), gap = text[0] === "\n";
            if (gap) el.appendChild(document.createElement("br"));
            el.appendChild(document.createTextNode(gap ? text.slice(1) : text));
          } else if (tag !== "HR" && tag !== "BR") copy(node, el);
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
      .replace(/<\/?(p|div|h2|h3|h4|li|ul|ol|blockquote|pre|hr|br)>/gi, " ");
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
    renderImported();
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
    closeRemForm(); closeImport();
    window.Liferig.closeSub(leaveEditor);
    window.Liferig.closeSub(showListView);
    flushEditor();
    reading = null; beforeFormat = null;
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
    const undo = beforeFormat && beforeFormat.id === e.id && beforeFormat.after === e.body;
    if (!undo) beforeFormat = null;
    $("jr-formatted").hidden = !undo;
    setDeleteArmed(false);
  }
  // Turns typed Markdown and lists into formatting and tidies the spacing, for this note only
  // and only when asked. It can be undone until the note changes or you leave it.
  let beforeFormat = null;
  function formatEntry() {
    const raw = sanitizeJournalHtml(els.body.innerHTML);
    const made = markdown.formatText(raw), body = sanitizeJournalHtml(made.html);
    if (!made.changed || body === raw) { toast("Nothing to format"); return; }
    if (editor.dirty) persistEditor();
    if (!editor.id) persistEditor();
    const e = state.entries.find((x) => x.id === editor.id);
    if (!e) return;
    const wasBody = e.body, wasUpdatedAt = e.updatedAt;
    els.body.innerHTML = body;
    normalizeBody();
    editor.dirty = true;
    persistEditor();
    updateWordCount();
    beforeFormat = { id: e.id, body: wasBody, updatedAt: wasUpdatedAt, after: body };
    els.body.focus();
    toast("Formatted");
  }
  function undoFormat() {
    const e = state.entries.find((x) => x.id === reading), was = beforeFormat;
    beforeFormat = null;
    if (!e || !was || was.id !== e.id || was.after !== e.body) return;
    e.body = was.body; e.updatedAt = was.updatedAt;
    const ok = save(); fillReading(e);
    $("jr-edit").focus();
    toast(ok ? "Back to how it was" : "Not saved");
  }
  function exportEntry() {
    const e = state.entries.find((x) => x.id === reading);
    if (!e) return;
    const file = markdown.exportFile(e, (state.cats.find((c) => c.id === e.cat) || {}).name);
    window.Liferig.downloadFile(file.name, file.text, "text/markdown");
    toast("Exported", true);
  }
  $("jr-format").addEventListener("click", formatEntry);
  $("jr-format-undo").addEventListener("click", undoFormat);
  $("jr-export").addEventListener("click", exportEntry);
  // ---------- import .md and .txt files ----------
  // Files are read on the device, shown first, and always added as new entries
  const importWord = (n, kind) => (kind === "note" ? window.Liferig.plural(n, "note") : pluralEntries(n));
  let importing = null, imported = null, importRun = 0;
  async function readImport(f) {
    if (!/\.(md|markdown|txt)$/i.test(f.name)) return { name: f.name, problem: "Not a .md or .txt file" };
    if (f.size > 1024 * 1024) return { name: f.name, problem: "Too big (over 1 MB)" };
    let text = "";
    try {
      const bytes = new Uint8Array(await f.arrayBuffer()), wide = bytes[0] === 255 && bytes[1] === 254 ? "utf-16le" : bytes[0] === 254 && bytes[1] === 255 ? "utf-16be" : "";
      try { text = new TextDecoder(wide || "utf-8", { fatal: true }).decode(bytes); }
      catch (e) { text = new TextDecoder("windows-1252").decode(bytes); } // older Windows files
    } catch (e) { return { name: f.name, problem: "Could not be read" }; }
    if (/[\u0000-\u0008\u000e-\u001a\u001c-\u001f]/.test(text)) return { name: f.name, problem: "Not a text file" };
    if (!text.trim()) return { name: f.name, problem: "Empty" };
    const part = markdown.importFile(f.name, text), when = f.lastModified > 0 ? f.lastModified : Date.now();
    part.createdAt = part.createdAt || when;
    part.updatedAt = Math.max(part.createdAt, part.updatedAt || part.createdAt);
    part.title = part.title.replace(/\s+/g, " ").trim().slice(0, 120);
    part.category = part.category.replace(/\s+/g, " ").trim().slice(0, 30);
    return { name: f.name, part: part };
  }
  async function previewImport(files) {
    const kind = state.kind, run = ++importRun, list = await Promise.all(files.map(readImport));
    if (run !== importRun || state.kind !== kind || els.listView.hidden) return; // you went somewhere else
    const good = list.filter((x) => x.part), n = good.length;
    importing = { kind: kind, parts: good.map((x) => x.part) };
    $("jr-import-title").textContent = n ? "Import " + importWord(n, kind) + "?" : "Nothing to import";
    $("jr-import-files").innerHTML = list.map((x) => "<li><strong>" + esc(x.name) + "</strong><span>" + esc(x.problem ? "Skipped: " + x.problem
      : [x.part.title && x.part.title !== x.name.replace(/\.[^.]+$/, "") ? x.part.title : "", formatEntryDate(x.part.createdAt), x.part.category].filter(Boolean).join(" \u00b7 ")) + "</span></li>").join("");
    $("jr-import-go").hidden = !n;
    $("jr-import-cancel").textContent = n ? "Cancel" : "Close";
    if ($("jr-import-box").hidden) window.Liferig.openSub(closeImport);
    $("jr-import-box").hidden = false;
    $("jr-import-box").scrollIntoView({ block: "nearest" });
    $(n ? "jr-import-go" : "jr-import-cancel").focus();
  }
  function closeImport() {
    importRun++; importing = null;
    if ($("jr-import-box").hidden) return;
    window.Liferig.closeSub(closeImport);
    $("jr-import-box").hidden = true;
  }
  function runImport() {
    if (!importing) return;
    const kind = importing.kind, note = kind === "note", entries = state.entries, cats = state.cats, added = [];
    state.cats = cats.slice();
    const made = importing.parts.map((p) => {
      let cat = p.category && state.cats.find((c) => c.name.toLowerCase() === p.category.toLowerCase());
      if (p.category && !cat && state.cats.length < 50) { cat = { id: "cat_" + uid(), name: p.category }; state.cats.push(cat); added.push(cat.id); }
      const sub = cleanSub(p.sub);
      return {
        id: "jr_" + uid(), kind: kind, archived: false, cat: cat ? cat.id : "", pin: note && (p.pin === "all" || (p.pin === "cat" && cat)) ? p.pin : "",
        title: p.title, sub: note ? sub : "",
        body: sanitizeJournalHtml((sub && !note ? "<p><em>" + esc(sub) + "</em></p>" : "") + p.html), // journal entries have no subtitle
        createdAt: p.createdAt, updatedAt: p.updatedAt
      };
    });
    state.entries = entries.concat(made);
    closeImport();
    if (!save()) {
      state.entries = entries; state.cats = cats;
      save(); renderJournalList();
      toast("Not enough storage. Nothing was imported.", true);
      return;
    }
    imported = { kind: kind, ids: made.map((e) => e.id), cats: added, after: JSON.stringify(made) };
    catFilter = "all";
    renderJournalList();
    $("jr-import-undo").focus();
  }
  // Undo is there until you change one of the imported entries or leave Daybook
  const importedNow = () => state.entries.filter((e) => imported.ids.indexOf(e.id) >= 0);
  function renderImported() {
    if (imported && JSON.stringify(importedNow()) !== imported.after) imported = null;
    $("jr-import").hidden = state.kind === "reminder";
    $("jr-imported").hidden = !imported || imported.kind !== state.kind;
    if (imported) $("jr-imported-text").textContent = "Imported " + importWord(imported.ids.length, imported.kind) + ".";
  }
  function undoImport() {
    if (!imported) return;
    const was = imported;
    imported = null;
    state.entries = state.entries.filter((e) => was.ids.indexOf(e.id) < 0);
    state.cats = state.cats.filter((c) => was.cats.indexOf(c.id) < 0 || state.entries.some((e) => e.cat === c.id));
    save(); renderJournalList();
    $("jr-import").focus();
    toast("Import undone");
  }
  $("jr-import").addEventListener("click", () => { $("jr-import-file").value = ""; $("jr-import-file").click(); });
  $("jr-import-file").addEventListener("change", () => { const files = Array.from($("jr-import-file").files || []); if (files.length) previewImport(files); });
  $("jr-import-go").addEventListener("click", runImport);
  $("jr-import-cancel").addEventListener("click", () => { closeImport(); $("jr-import").focus(); });
  $("jr-import-undo").addEventListener("click", undoImport);

  // Saved entries open to read. Edit switches to writing.
  function openEntry(id) {
    const e = state.entries.find((x) => x.id === id);
    if (!e) return;
    closeImport();
    if (state.kind !== e.kind) state.kind = e.kind;
    if (els.readView.hidden) window.Liferig.openSub(showListView);
    reading = e.id;
    fillReading(e);
    show("readView");
  }
  function startWriting(e) {
    closeImport();
    clearTimeout(editor.timer);
    editor.id = e ? e.id : null; editor.createdAt = e ? e.createdAt : Date.now(); editor.dirty = false;
    els.title.value = e ? e.title : "";
    els.sub.value = (e && e.sub) || "";
    const note = (e ? e.kind : state.kind) === "note";
    $("jr-sub-row").hidden = !note;
    $("jr-format").hidden = !note;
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

  // When a heading joins another line, browsers copy its size and weight onto the text itself,
  // where the size and bold buttons can't change it. Saving drops those styles, so drop them
  // here too. Only the attribute goes: moving elements around would break undo.
  function dropStyles() {
    els.body.querySelectorAll("[style]:not(blockquote)").forEach((el) => el.removeAttribute("style"));
  }
  function onEditorInput() {
    normalizeBody();
    dropStyles();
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
  // The nearest matching element around the cursor, inside the text
  function caretIn(tags) {
    const n = window.getSelection().anchorNode, el = n && (n.nodeType === 1 ? n : n.parentElement).closest(tags);
    return el && el !== els.body && els.body.contains(el) ? el : null;
  }
  // Is there nothing but the start of its line in front of this text?
  function startsLine(node) {
    for (; node !== els.body; node = node.parentElement) {
      if (BLOCKS.test(node.nodeName)) return true;
      const prev = node.previousSibling;
      if (prev) return prev.nodeName === "BR" || BLOCKS.test(prev.nodeName);
    }
    return true;
  }
  // Markdown typed at the start of a line. Each takes a few steps in the browser's undo list
  // (format the line, remove the marks), so undoing takes them all back and the marks return.
  const SHORTCUTS = { "# ": "h2", "## ": "h3", "- ": "ul", "1. ": "ol", "> ": "quote" };
  let shortcutSteps = 0, inShortcut = false;
  function typeShortcut(e) {
    const more = e.inputType === "historyUndo" ? shortcutSteps - 1 : 0;
    shortcutSteps = 0;
    if (more > 0) { inShortcut = true; for (let i = 0; i < more; i++) document.execCommand("undo"); inShortcut = false; return; }
    if (!/^insert(Composition)?Text$/.test(e.inputType) || !/[ \u00a0]$/.test(e.data || "")) return;
    const sel = window.getSelection(), node = sel.anchorNode;
    if (!sel.isCollapsed || !node || node.nodeType !== 3) return;
    const marks = node.nodeValue.slice(0, sel.anchorOffset).replace(/\u00a0/g, " ");
    const cmd = Object.prototype.hasOwnProperty.call(SHORTCUTS, marks) && SHORTCUTS[marks];
    if (!cmd || !startsLine(node) || caretIn("li, pre, code" + (/^h/.test(cmd) ? "" : ", h2, h3, h4") + (cmd === "quote" ? ", blockquote" : ""))) return;
    inShortcut = true;
    let steps = 2;
    // A quote around a loose line would split in two at the next Enter
    if (cmd === "quote" && !caretIn("p, div")) { document.execCommand("formatBlock", false, "p"); steps++; }
    if (cmd === "ul" || cmd === "ol") document.execCommand(cmd === "ul" ? "insertUnorderedList" : "insertOrderedList");
    else if (cmd === "quote") document.execCommand("indent");
    else if (caretIn(cmd)) steps = 1; // already that size, so only the marks go
    else document.execCommand("formatBlock", false, cmd);
    // The line may have been rebuilt, and the cursor moved
    const now = window.getSelection(), line = caretIn("li, p, div, h2, h3, h4") || els.body;
    const text = node.isConnected ? node : document.createTreeWalker(line, 4).nextNode();
    if (text && text.nodeValue.slice(0, marks.length).replace(/\u00a0/g, " ") === marks) {
      const r = document.createRange();
      r.setStart(text, 0); r.setEnd(text, marks.length);
      now.removeAllRanges(); now.addRange(r);
      document.execCommand("delete");
      shortcutSteps = steps;
    }
    inShortcut = false;
  }
  // Enter on an empty last line leaves a quote or a code block, as it does in a list
  function leaveBlock(e) {
    if (e.inputType !== "insertParagraph" || !window.getSelection().isCollapsed) return;
    const pre = caretIn("pre"), quote = !pre && !caretIn("li") && caretIn("blockquote");
    if (quote) {
      const line = caretIn("p, div, h2, h3, h4") || quote;
      if (!quote.contains(line) || line.textContent.trim()) return;
      e.preventDefault(); document.execCommand("outdent");
    } else if (pre) {
      const sel = window.getSelection(), rest = document.createRange(), text = codeEndsEmpty(pre);
      rest.selectNodeContents(pre); rest.setStart(sel.anchorNode, sel.anchorOffset);
      if (!text || rest.toString().trim()) return;
      e.preventDefault(); document.execCommand("delete"); lineAfter(pre);
    } else return;
    onEditorInput();
  }
  function pick(el, end) {
    const r = document.createRange(), sel = window.getSelection();
    r.selectNodeContents(el);
    if (end) r.collapse(false);
    sel.removeAllRanges(); sel.addRange(r);
  }
  // Browsers keep new text inside a code block. Only an empty line put in at its very end gets out.
  function lineAfter(pre) { pick(pre, true); document.execCommand("insertHTML", false, "<p><br></p>"); }
  // Every editing command leaves the text inside the block, so this one can't be undone
  function codeToText(pre) {
    const p = document.createElement("p");
    p.textContent = codeText(pre); // .jr-text shows its new lines as they are
    if (!p.textContent) p.appendChild(document.createElement("br"));
    pre.replaceWith(p);
    pick(p, true);
  }
  function codeEndsEmpty(pre) {
    const last = pre.lastChild;
    return !!last && ((last.nodeName === "BR" && (!last.previousSibling || last.previousSibling.nodeName === "BR" || /\n$/.test(last.previousSibling.nodeValue || ""))) || /\n\n?$/.test(last.nodeValue || ""));
  }
  function applyFormat(cmd) {
    els.body.focus();
    if (cmd === "h2") document.execCommand("formatBlock", false, currentBlock() === "h2" ? "p" : "h2");
    else if (cmd === "h3") document.execCommand("formatBlock", false, currentBlock() === "h3" ? "p" : "h3");
    else if (cmd === "p" && caretIn("pre")) codeToText(caretIn("pre"));
    else if (cmd === "p") { if (caretIn("blockquote")) document.execCommand("outdent"); document.execCommand("formatBlock", false, "p"); }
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
  els.body.addEventListener("beforeinput", leaveBlock);
  els.body.addEventListener("input", (e) => { if (inShortcut) return; typeShortcut(e); onEditorInput(); keepCaretVisible(); });
  // ---------- paste ----------
  // Other apps' HTML, reduced to the tags we keep. It reads styles, because that is where
  // Google Docs and Word put bold and lists, but writes none. The result still goes through
  // the sanitizer. Returns { html, blocks, marks }: blocks and marks say whether there was
  // real structure in it, or only styling.
  const WEB_BLOCK = /^(P|DIV|H[1-6]|SECTION|ARTICLE|HEADER|FOOTER|MAIN|ASIDE|NAV|ADDRESS|FIGURE|FIGCAPTION|DETAILS|SUMMARY|DL|DT|DD|TR|TD|TH|CAPTION|FIELDSET|CENTER|LI|UL|OL|BLOCKQUOTE|PRE|HR|TABLE)$/;
  const styleOf = (el) => el.getAttribute("style") || "";
  function wordLists(root) {
    let box = null, open = [];
    root.querySelectorAll("p").forEach((p) => {
      const at = /mso-list:\s*(l\d+)\s+level(\d+)/i.exec(styleOf(p));
      if (!at) return;
      const mark = Array.from(p.querySelectorAll("span")).find((s) => /mso-list:\s*ignore/i.test(styleOf(s)));
      const text = mark ? mark.textContent.trim() : "", tag = /^\(?[a-z0-9]{1,6}[.)]/i.test(text) ? "ol" : "ul", level = Number(at[2]);
      if (mark) mark.remove();
      if (!box || p.previousElementSibling !== box) { box = document.createElement("div"); p.before(box); open = []; }
      while (open.length && (open[open.length - 1].level > level || (open[open.length - 1].level === level && (open[open.length - 1].tag !== tag || open[open.length - 1].id !== at[1])))) open.pop();
      let top = open[open.length - 1];
      if (!top || top.level < level) {
        const list = document.createElement(tag);
        if (tag === "ol" && Number.parseInt(text, 10) > 1) list.setAttribute("start", Number.parseInt(text, 10));
        (top ? top.list.lastElementChild : box).appendChild(list);
        top = { level: level, tag: tag, id: at[1], list: list };
        open.push(top);
      }
      const li = document.createElement("li");
      li.append(...p.childNodes);
      top.list.appendChild(li);
      p.remove();
    });
  }
  // Entries can't store a list that starts at 3. When one carries on after other text, keep
  // its numbers as text. When it comes first, it is just part of a list, and starts again.
  function lateLists(root) {
    root.querySelectorAll("ol[start]").forEach((ol) => {
      let n = Number.parseInt(ol.getAttribute("start"), 10), later = false;
      for (let x = ol; x && x !== root; x = x.parentNode) for (let p = x.previousSibling; p; p = p.previousSibling) if (p.nodeType !== 8 && !(p.nodeType === 1 && DROP_TAGS[p.tagName]) && p.textContent.trim()) later = true;
      if (!(n > 1) || !later || ol.parentNode.nodeName === "LI") return;
      const box = document.createElement("div");
      Array.from(ol.children).forEach((li) => {
        const line = document.createElement("div");
        line.append(...li.childNodes);
        const first = document.createTreeWalker(line, 4);
        let t = first.nextNode();
        while (t && !t.nodeValue.trim()) t = first.nextNode();
        if (t) t.nodeValue = n + ". " + t.nodeValue.trimStart(); else line.prepend(n + ". ");
        n++;
        box.appendChild(line);
      });
      ol.replaceWith(box);
    });
  }
  function pastedHtml(html) {
    const tpl = document.createElement("template");
    tpl.innerHTML = String(html || "");
    wordLists(tpl.content); lateLists(tpl.content);
    let extra = false; // a link or a table, which end up as text
    const isBlock = (n) => !!n && n.nodeType === 1 && WEB_BLOCK.test(n.tagName);
    const marked = (text, on) => (on.b && !on.head ? "<strong>" : "") + (on.i ? "<em>" : "") + (on.u && !on.link ? "<u>" : "") + (on.s ? "<s>" : "") + text +
      (on.s ? "</s>" : "") + (on.u && !on.link ? "</u>" : "") + (on.i ? "</em>" : "") + (on.b && !on.head ? "</strong>" : "");
    const walk = (node, on) => Array.from(node.childNodes).map((n) => one(n, on)).join("");
    function one(n, on) {
      if (n.nodeType === 3) {
        const t = n.nodeValue;
        // Spaces between tags are how the page was typed, not part of the text
        if (!/[^ \t\r\n\f]/.test(t) && (isBlock(n.previousSibling) || isBlock(n.nextSibling) || /^(UL|OL)$/.test(n.parentNode.nodeName))) return " ";
        if (on.keep) return t.split(/\r?\n/).map((x) => (x ? marked(esc(x), on) : "")).join("<br>");
        return marked(esc(t.replace(/[ \t\r\n\f]+/g, " ")), on);
      }
      const tag = n.nodeType === 1 ? n.tagName.toUpperCase() : "";
      if (!tag || DROP_TAGS[tag] || n.hidden || /mso-list:\s*ignore|mso-hide:\s*all|(^|[;\s])display:\s*none/i.test(styleOf(n))) return "";
      if (tag === "BR") return n.className === "Apple-interchange-newline" ? "" : "<br>";
      if (tag === "HR") return on.flat ? " " : "<hr>";
      const now = Object.assign({}, on), css = n.style, weight = css.fontWeight, line = css.textDecorationLine || css.textDecoration || "", space = css.whiteSpace + " " + (css.whiteSpaceCollapse || "");
      // A style beats the tag: Google Docs wraps everything in <b style="font-weight:normal">
      now.b = weight && !/inherit|initial|unset/.test(weight) ? /^bold/.test(weight) || Number(weight) >= 600 : on.b || tag === "B" || tag === "STRONG";
      now.i = /italic|oblique|normal/.test(css.fontStyle) ? css.fontStyle !== "normal" : on.i || tag === "I" || tag === "EM";
      now.u = /underline/.test(line) || (!line && (tag === "U" || tag === "INS")) || on.u;
      now.s = /line-through/.test(line) || (!line && /^(S|DEL|STRIKE)$/.test(tag)) || on.s;
      now.keep = /pre|break-spaces/.test(space) ? true : /normal|nowrap|collapse/.test(space) ? false : on.keep;
      if (/^H[1-6]$/.test(tag)) now.head = true;
      if (tag === "PRE" || tag === "CODE" || tag === "KBD" || tag === "SAMP" || tag === "TT") {
        // Some pages put a title and a Copy button inside the block
        const code = tag === "PRE" && n.querySelector("code"), text = codeText(code || n);
        if (on.flat || (tag !== "PRE" && (!/\n/.test(text) || !now.keep))) { const t = text.replace(/\s+/g, " "); return t.trim() ? "<code>" + esc(t) + "</code>" : t; }
        return text ? "<pre>" + (text[0] === "\n" ? "<br>" + esc(text.slice(1)) : esc(text)) + "</pre>" : "";
      }
      if (tag === "A") {
        const text = n.textContent.trim(), to = markdown.showAddress(n.getAttribute("href"));
        if (!text || /^[#\u00b6\u00a7]$/.test(text)) return ""; // the little link beside a heading
        now.link = true;
        if (to) extra = true;
        return walk(n, now) + (to && !markdown.sameAddress(text, to) ? " (" + esc(to) + ")" : "");
      }
      if (tag === "TABLE" && !on.flat) {
        const rows = Array.from(n.rows), wide = Math.max(0, ...rows.map((r) => r.cells.length));
        // Pages and emails also use tables only to place things
        if (wide > 1 && !n.querySelector("table, h1, h2, h3, ul, ol, pre")) {
          extra = true;
          now.flat = true; now.keep = false;
          return "<p>" + rows.map((r) => Array.from(r.cells).map((c) => walk(c, now).replace(/<br>/g, " ").trim()).join(" | ")).filter((r) => /[^ |]/.test(r)).join("<br>") + "</p>";
        }
      }
      const inner = walk(n, now);
      if (!WEB_BLOCK.test(tag)) return inner;
      if (on.flat) return " " + inner + " ";
      if (/^H[1-6]$/.test(tag)) return "<h" + Math.min(4, Math.max(2, tag[1])) + ">" + inner + "</h" + Math.min(4, Math.max(2, tag[1])) + ">";
      if (/\bMsoTitle\b/.test(n.className)) return "<h2>" + inner.replace(/<\/?strong>/g, "") + "</h2>";
      if (/^(UL|OL|LI)$/.test(tag)) return "<" + tag.toLowerCase() + ">" + inner + "</" + tag.toLowerCase() + ">";
      // Browsers and mail apps also use a borderless quote just to indent
      if (tag === "BLOCKQUOTE" && !/border(-style)?:\s*(none|0)/i.test(styleOf(n))) return "<blockquote>" + inner + "</blockquote>";
      return tag === "P" ? "<p>" + inner + "</p>" : "<div>" + inner + "</div>";
    }
    const out = markdown.tidy(walk(tpl.content, {}), { paste: true });
    return { html: out, blocks: /<(h[2-4]|ul|ol|blockquote|pre|hr)>/.test(out), marks: extra || /<(strong|em|u|s|code)>/.test(out) };
  }
  // Code editors copy text with colors, which says nothing about its structure
  function fromCodeEditor(html, isMarkdown) {
    const tpl = document.createElement("template");
    tpl.innerHTML = html;
    const top = Array.from(tpl.content.children).filter((x) => !DROP_TAGS[x.tagName]), el = top[0];
    if (top.length !== 1 || el.querySelector("pre, code, ul, ol, table, h1, h2, h3, h4, blockquote")) return false;
    if (el.tagName === "PRE") return isMarkdown && !el.className && !!styleOf(el);
    return /font-family:[^;]*(mono|consolas|courier|menlo)/i.test(styleOf(el)) && /white-space(-collapse)?:\s*pre/i.test(styleOf(el));
  }
  // What to put in for a paste: { html } or { text }
  function readPaste(cb) {
    const get = (type) => { try { return cb.getData(type) || ""; } catch (e) { return ""; } };
    const text = get("text/plain"), html = get("text/html");
    if (caretIn("pre, code")) return { text: text || pastedHtml(html).html.replace(/<br>/g, "\n").replace(/<[^>]+>/g, "") };
    // Copied from inside this app: keep the formatting. The second type is the
    // old clipboard marker, still read so a copy made before the rename pastes.
    const own = get("application/x-liferig") || get("application/x-lifeos");
    if (own) return { html: own };
    let mode = "";
    try { mode = JSON.parse(get("vscode-editor-data") || "{}").mode || ""; } catch (e) {}
    if (mode && mode !== "markdown" && mode !== "plaintext") return { text: text }; // a # in code is not a heading
    const md = markdown.parse(text), web = html && !(text && fromCodeEditor(html, md.hits > 0)) ? pastedHtml(html) : null;
    if (web && web.blocks) return { html: web.html };
    // Bold words around typed "- " lines: keep the one and convert the other
    if (web && web.marks) return { html: markdown.format(web.html).html };
    if (md.hits) return { html: md.html.replace(/^<p>((?:(?!<\/?p>)[\s\S])*)<\/p>$/, "$1") };
    return text ? { text: text } : { html: web ? web.html : "" };
  }
  els.body.addEventListener("paste", (e) => {
    if (!e.clipboardData) return;
    e.preventDefault();
    const got = readPaste(e.clipboardData);
    let html = got.html ? sanitizeJournalHtml(got.html) : "";
    if (html) {
      // A word copied with the space beside it keeps the space
      const text = e.clipboardData.getData("text/plain") || "";
      if (!/<(p|div|h[2-4]|ul|ol|blockquote|pre|hr)>/.test(html)) html = (/^[ \t]/.test(text) && !/^\s/.test(html) ? " " : "") + html + (/[ \t]$/.test(text) && !/\s$/.test(html) ? " " : "");
      // Leave a line to write on after a block that would otherwise end the text
      const rest = document.createRange();
      rest.selectNodeContents(els.body);
      const at = window.getSelection().getRangeAt(0);
      rest.setStart(at.endContainer, at.endOffset);
      if (/(<hr>|<\/pre>|<\/blockquote>)$/.test(html) && !rest.toString().trim()) html += "<p><br></p>";
      document.execCommand("insertHTML", false, html);
    } else if (got.text) document.execCommand("insertText", false, got.text.replace(/\r\n?/g, "\n"));
    else return;
    onEditorInput();
  });

  // ---------- copy ----------
  // Copy as clean text with real bullets and numbers, plus simple formatting
  // for apps that take it
  function copyParts(range) {
    const near = range.commonAncestorContainer, same = (s) => s.replace(/\s+/g, " ").trim();
    let box = document.createElement("div"), el = near.nodeType === 1 ? near : near.parentElement;
    box.appendChild(range.cloneContents());
    // A selection that ends at the start of the next line leaves an empty shell of that line
    for (let last = box; (last = last.lastElementChild) && !last.nextSibling;) {
      if (last.textContent || last.querySelector("br, hr") || /^(BR|HR)$/.test(last.tagName)) continue;
      const up = last.parentElement;
      last.remove();
      last = up === box ? box : up.parentElement;
    }
    // cloneContents leaves out the tags around the selection. Put them back: always for
    // bold and such, but for a heading, list item or quote only when all of it is selected,
    // so one word out of a heading is still just a word.
    const picked = same(range.toString());
    for (; !el.classList.contains("jr-text"); el = el.parentElement) {
      const tag = el.tagName, top = Array.from(box.children);
      let wrap = !BLOCKS.test(tag);
      if (tag === "UL" || tag === "OL") wrap = top.some((c) => c.tagName === "LI");
      else if (tag === "P" || tag === "DIV") wrap = el.parentElement.tagName === "BLOCKQUOTE" && picked === same(el.textContent);
      else if (tag === "LI") {
        const own = el.cloneNode(true);
        own.querySelectorAll("ul, ol").forEach((l) => l.remove());
        wrap = !!picked && ((el === near && !!box.querySelector("li")) || picked === same(own.textContent) || picked === same(el.textContent));
      } else if (BLOCKS.test(tag)) wrap = (!!picked && picked === same(el.textContent)) || (tag === "BLOCKQUOTE" && top.filter((c) => BLOCKS.test(c.tagName)).length > 1) || (tag === "PRE" && /\n/.test(codeText(box)));
      if (!wrap) continue;
      const shell = document.createElement(tag), out = document.createElement("div");
      if (tag === "OL") {
        // The right first number, for part of a list
        const s = range.startContainer, from = s === el ? el.children[range.startOffset] : Array.prototype.find.call(el.children, (c) => c.contains(s));
        const n = Array.prototype.indexOf.call(el.children, from);
        if (n > 0) shell.setAttribute("start", n + 1);
      }
      shell.append(...box.childNodes);
      out.appendChild(shell);
      box = out;
    }
    const lines = [""];
    let mark = false; // the line has only its bullet so far
    const fresh = () => { if (lines[lines.length - 1] !== "" && !mark) lines.push(""); mark = false; };
    (function walk(node, depth) {
      node.childNodes.forEach((c) => {
        if (c.nodeType === 3) { c.nodeValue.split("\n").forEach((t, i) => { if (i) lines.push(""); lines[lines.length - 1] += t; }); if (c.nodeValue) mark = false; return; }
        if (c.nodeType !== 1) return;
        const tag = c.tagName;
        if (tag === "BR") { if (c.nextSibling || !c.parentElement || !BLOCKS.test(c.parentElement.tagName) || !c.previousSibling) lines.push(""); return; }
        if (tag === "HR") { fresh(); lines[lines.length - 1] = "\u2014\u2014\u2014"; lines.push(""); return; }
        if (tag === "UL" || tag === "OL") {
          let n = Number(c.getAttribute("start")) || 1;
          Array.prototype.forEach.call(c.children, (li) => {
            fresh();
            lines[lines.length - 1] = "  ".repeat(depth) + (tag === "OL" ? n++ + ". " : "\u2022 ");
            mark = true;
            walk(li, depth + 1);
            mark = false;
          });
          fresh();
        } else if (BLOCKS.test(tag)) { fresh(); walk(c, depth); fresh(); } else walk(c, depth);
      });
    })(box, 0);
    const start = box.querySelector("ol[start]"), first = start && start.getAttribute("start");
    const html = sanitizeJournalHtml(box.innerHTML), web = document.createElement("div");
    // Other apps, and phones that drop our own type, read new lines and double spaces as one space
    web.innerHTML = html;
    const words = document.createTreeWalker(web, 4), found = [];
    while (words.nextNode()) if (!words.currentNode.parentElement.closest("pre")) found.push(words.currentNode);
    found.forEach((t) => {
      const parts = t.nodeValue.replace(/ {2}/g, " \u00a0").split("\n");
      if (parts.length > 1 || parts[0] !== t.nodeValue) t.replaceWith(...parts.flatMap((p, i) => (i ? [document.createElement("br"), p] : [p])));
    });
    const numbered = (h) => (first ? h.replace("<ol>", '<ol start="' + first + '">') : h);
    return { text: lines.join("\n").replace(/\n+$/, "").replace(/\u00a0/g, " "), html: numbered(html), webHtml: numbered(web.innerHTML) };
  }
  ["copy", "cut"].forEach((kind) => $("page-journal").addEventListener(kind, (e) => {
    const sel = window.getSelection();
    if (!sel.rangeCount || sel.isCollapsed) return;
    const at = sel.getRangeAt(0).commonAncestorContainer, inside = (at.nodeType === 1 ? at : at.parentElement).closest(".jr-text");
    if (!inside || (kind === "cut" && inside !== els.body)) return;
    const part = copyParts(sel.getRangeAt(0));
    e.clipboardData.setData("text/plain", part.text);
    e.clipboardData.setData("text/html", part.webHtml);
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
    closeRemForm(); closeImport();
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
    if (page !== "journal") { folds.clear(); closeImport(); imported = null; }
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
    closeImport(); imported = null;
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
