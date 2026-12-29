/* ============================================================
   Settings, shared utilities, and navigation
   - Defines window.Liferig, the shared API every module uses
   - Must load before the other feature modules
   ============================================================ */
(function () {
  "use strict";
  const KEY = window.LiferigData.STORAGE.settings;
  const DEBT_KEY = window.LiferigData.STORAGE.debt; // legacy home of the currency setting
  const CURRENCIES = ["CAD", "USD", "EUR", "GBP", "RON"];
  const DEFAULT_CURRENCY = "CAD";

  const $ = (id) => document.getElementById(id);

  // ---------- shared utilities exposed to the other feature modules ----------
  const Liferig = window.Liferig = {};
  Liferig.CURRENCIES = CURRENCIES;
  Liferig.DEFAULT_CURRENCY = DEFAULT_CURRENCY;
  Liferig.esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  Liferig.uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  Liferig.plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");
  Liferig.num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

  // Every save goes through here. If the phone refuses it, the user is told, and
  // the unsaved copy stays in memory so an exported backup still includes it.
  const unsaved = Liferig.unsaved = {};
  Liferig.store = (key, value) => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      delete unsaved[key];
      // Space may be free again, so retry anything that failed earlier
      Object.keys(unsaved).forEach((k) => {
        try { localStorage.setItem(k, JSON.stringify(unsaved[k])); delete unsaved[k]; } catch (e) {}
      });
    } catch (e) {
      unsaved[key] = JSON.parse(JSON.stringify(value));
    }
    const failed = Object.keys(unsaved).length > 0;
    $("save-warning").hidden = !failed;
    return !failed;
  };

  let activeCurrency = DEFAULT_CURRENCY;
  Liferig.getCurrency = () => activeCurrency;
  Liferig.money = (n, decimals) => {
    const d = decimals == null ? 2 : decimals;
    try {
      return new Intl.NumberFormat(undefined, {
        style: "currency", currency: activeCurrency,
        minimumFractionDigits: d, maximumFractionDigits: d
      }).format(n);
    } catch (e) {
      return activeCurrency + " " + n.toFixed(d);
    }
  };
  Liferig.money0 = (n) => Liferig.money(n, 0);
  Liferig.moneyCompact = (n) => {
    try {
      return new Intl.NumberFormat(undefined, {
        style: "currency", currency: activeCurrency,
        notation: "compact", maximumFractionDigits: 1
      }).format(n);
    } catch (e) { return activeCurrency + " " + Math.round(n); }
  };

  function syncCurrencyControls(code) {
    const sc = $("set-currency"); if (sc) sc.value = code;
  }
  function setActiveCurrency(code) {
    if (CURRENCIES.indexOf(code) < 0) code = DEFAULT_CURRENCY;
    const changed = code !== activeCurrency;
    activeCurrency = code;
    syncCurrencyControls(code);
    if (changed) document.dispatchEvent(new CustomEvent("liferig:currencychange", { detail: { currency: code } }));
  }
  // Used by controls outside the Settings form (e.g. the Debt Calculator selector)
  Liferig.setCurrency = (code) => {
    if (CURRENCIES.indexOf(code) < 0) code = DEFAULT_CURRENCY;
    let s = {};
    try { s = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (e) {}
    s.currency = code;
    Liferig.store(KEY, s);
    setActiveCurrency(code);
  };

  const defaults = {
    name: "",
    theme: "system", fontsize: "auto", motion: false, cardArt: true,
    currency: DEFAULT_CURRENCY, homeAfter: 12, hideMoney: false
  };
  const homeHours = (s) => { const h = Math.round(Number(s.homeAfter)); return h >= 1 && h <= 12 ? h : 12; };

  const els = {
    name: $("set-name"),
    theme: $("set-theme"), fontsize: $("set-fontsize"), motion: $("set-motion"), bold: $("set-bold"), art: $("set-art"),
    currency: $("set-currency"),
    home: $("set-home"), hide: $("set-hide")
  };

  // ---------- load ----------
  function load() {
    let raw = {};
    try { raw = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (e) {}
    const s = { ...defaults, ...raw };
    s.theme = window.liferigTheme.read(s);
    s.fontsize = window.liferigTheme.textSize(s);
    let migrated = false;
    if (CURRENCIES.indexOf(s.currency) < 0) {
      // Currency moved into Settings: carry over a currency explicitly picked in
      // the old Debt Calculator save (its old default USD maps to the new CAD).
      s.currency = DEFAULT_CURRENCY;
      try {
        const legacy = JSON.parse(localStorage.getItem(DEBT_KEY) || "{}") || {};
        const lc = CURRENCIES.indexOf(legacy.currency) >= 0 ? legacy.currency : null;
        if (legacy.currencyChosen === true && lc) s.currency = lc;
        else if (legacy.currencyChosen === undefined && lc && lc !== "USD") s.currency = lc;
      } catch (e) {}
      migrated = true;
    }
    els.name.value = s.name;
    els.theme.value = s.theme;
    els.fontsize.value = s.fontsize;
    els.motion.checked = s.motion;
    els.bold.checked = s.bold === true;
    els.art.checked = s.cardArt !== false;
    els.currency.value = s.currency;
    els.home.value = String(homeHours(s));
    els.hide.checked = s.hideMoney === true;
    apply(s);
    if (migrated) {
      Liferig.store(KEY, s);
    }
  }

  // ---------- apply live (before save, so the user sees the effect) ----------
  function apply(s) {
    window.liferigTheme.set(s.theme);
    window.liferigText(s);
    document.body.style.setProperty("transition", s.motion ? "none" : "");
    const style = document.getElementById("motion-style") || (() => {
      const el = document.createElement("style");
      el.id = "motion-style";
      document.head.appendChild(el);
      return el;
    })();
    style.textContent = s.motion ? "*,*::before,*::after{transition:none!important;animation:none!important}" : "";
    setActiveCurrency(s.currency);
  }

  function readForm() {
    return {
      name: els.name.value.trim(),
      theme: els.theme.value, themeSet: true,
      fontsize: els.fontsize.value, fontsizeSet: els.fontsize.value !== "auto",
      motion: els.motion.checked, bold: els.bold.checked, cardArt: els.art.checked,
      currency: els.currency.value,
      homeAfter: Number(els.home.value), hideMoney: els.hide.checked
    };
  }

  els.hide.addEventListener("change", () => { if (Liferig.hideMoney) Liferig.hideMoney(els.hide.checked); });
  // Live preview on change (persist immediately — small app, instant save is friendlier)
  Object.values(els).forEach(el => {
    el.addEventListener("change", () => {
      const s = readForm();
      apply(s);
      Liferig.store(KEY, s);
      toast("Settings saved");
    });
  });

  // ---------- buttons ----------
  $("reset-btn").addEventListener("click", () => {
    localStorage.removeItem(KEY);
    // Also drop any legacy currency info so the default (CAD) really applies
    try {
      const legacy = JSON.parse(localStorage.getItem(DEBT_KEY) || "{}") || {};
      if (legacy.currency !== undefined || legacy.currencyChosen !== undefined) {
        delete legacy.currency;
        delete legacy.currencyChosen;
        Liferig.store(DEBT_KEY, legacy);
      }
    } catch (e) {}
    load();
    toast("Reset to defaults");
  });

  // ---------- navigation (data-driven) ----------
  // Any <button data-page="x"> inside #nav maps to <div id="page-x"> in <main>.
  // Adding a section = adding that button + page div; nothing else to edit here.
  const navEl = $("nav");
  const navToggle = $("menu-toggle");
  const navBackdrop = $("nav-backdrop");
  const navClose = $("nav-close");
  // Always read the nav buttons from the DOM (via delegation) so sections
  // added later to the markup — or even injected at runtime — just work.
  const getNavButtons = () => Array.from(navEl.querySelectorAll("button[data-page]"));
  const getPageNames = () => getNavButtons().map((b) => b.dataset.page).filter((name) => $("page-" + name));

  // Android Back: closes an open editor or the menu first, then goes to the
  // previous page, and only leaves the app from the first page.
  // Closing an editor leaves its history entry behind as a spare, which the next
  // editor or page reuses. (Going back in code is delayed and can misfire.)
  const subs = [];
  let spare = 0;
  Liferig.openSub = (close) => {
    subs.push(close);
    if (spare) { spare--; return; }
    try { history.pushState({ page: currentPage }, ""); } catch (e) {}
  };
  Liferig.closeSub = (close) => {
    const i = subs.lastIndexOf(close);
    if (i >= 0) { subs.splice(i, 1); spare++; }
  };
  window.addEventListener("popstate", (e) => {
    const close = subs.pop();
    if (close) { close(); return; }
    if (spare) { spare--; history.back(); return; }
    showPage((e.state && e.state.page) || "home", true);
  });
  let currentPage = "";

  function showPage(name, fromBack) {
    if (name === "debt") name = "spending"; // Debts is a tab in Finances
    const names = getPageNames();
    if (names.indexOf(name) === -1 || (Liferig.moduleOn && !Liferig.moduleOn(name))) name = "home";
    getNavButtons().forEach((b) => {
      const on = b.dataset.page === name;
      b.classList.toggle("active", on);
      if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    names.forEach((p) => { $("page-" + p).hidden = (p !== name); });
    try {
      if (!currentPage || fromBack || subs.length + spare || name === currentPage) history.replaceState({ page: name }, "", "#" + name);
      else history.pushState({ page: name }, "", "#" + name);
    } catch (e) {}
    spare = Math.max(0, subs.length + spare - 1);
    subs.length = 0;
    if (name !== currentPage) window.scrollTo(0, 0);
    currentPage = name;
    // Let feature modules react (e.g. resize a chart when their page appears)
    document.dispatchEvent(new CustomEvent("liferig:pagechange", { detail: { page: name, back: !!fromBack } }));
    remember();
  }
  Liferig.navigate = (name) => { if (name === "debt" && Liferig.openFinances) Liferig.openFinances("debt"); else showPage(name); };

  // ---------- back to Home after a while ----------
  // Remembers where you were and when you left. Within the time set in Settings
  // the app opens where you left it; after that it opens on Home.
  const LAST_KEY = window.LiferigData.STORAGE.last;
  let lastTab = "overview", hiddenDay = "";
  const dayKey = () => new Date().toDateString();
  function remember() {
    try { localStorage.setItem(LAST_KEY, JSON.stringify({ page: currentPage, tab: lastTab, at: Date.now() })); } catch (e) {}
  }
  function lastSeen() {
    let r = null, hours = 12;
    try { r = JSON.parse(localStorage.getItem(LAST_KEY) || "null"); } catch (e) {}
    try { hours = homeHours(JSON.parse(localStorage.getItem(KEY) || "{}") || {}); } catch (e) {}
    if (!r || typeof r !== "object") return { page: "", tab: "", late: false };
    return { page: String(r.page || ""), tab: String(r.tab || ""), late: Date.now() - Number(r.at || 0) >= hours * 3600000 };
  }
  // Don't take away something half finished
  const busy = () => !!openEditor || (Liferig.importing && Liferig.importing()) || (Liferig.calendarEditing && Liferig.calendarEditing()) || (currentPage === "journal" && Liferig.journalEditing && Liferig.journalEditing());
  document.addEventListener("liferig:tabchange", (e) => { lastTab = e.detail.tab === "import" ? "overview" : e.detail.tab; if (currentPage === "spending") remember(); });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { hiddenDay = dayKey(); remember(); return; }
    const home = lastSeen().late && !busy(), newDay = !!hiddenDay && hiddenDay !== dayKey();
    if (home) { closeMenu(); showPage("home", true); }
    if (home || newDay) document.dispatchEvent(new CustomEvent("liferig:resume", { detail: { home: home } }));
    remember();
  });
  window.addEventListener("pagehide", () => { if (!document.hidden) remember(); });

  // ---------- editor window ----------
  // One form, two places: adding opens it as a window over the page, editing
  // opens it directly under the row being edited. Only one is open at a time.
  let openEditor = null;
  Liferig.makeEditor = (panel, onClose) => {
    let mode = "", backTo = null;
    const overlay = $("modal"), box = $("modal-box");
    const ed = {
      isInline: () => mode === "inline",
      isOpen: () => !!mode,
      openWindow(focusEl) {
        if (openEditor) openEditor.close();
        backTo = document.activeElement;
        mode = "window"; openEditor = ed;
        box.appendChild(panel);
        panel.hidden = false;
        overlay.hidden = false;
        document.querySelector(".layout").inert = true;
        document.body.classList.add("modal-open");
        Liferig.openSub(ed.close);
        box.scrollTop = 0;
        if (focusEl) focusEl.focus();
      },
      // place() puts the panel into the page, right after its row
      openInline(place, focusEl) {
        if (openEditor) openEditor.close();
        mode = "inline"; openEditor = ed;
        panel.hidden = false;
        place(panel);
        Liferig.openSub(ed.close);
        if (focusEl) focusEl.focus({ preventScroll: true });
        panel.scrollIntoView({ block: "nearest" });
      },
      // Lift the form out before its list is redrawn, so it isn't lost
      park() { if (mode === "inline") box.appendChild(panel); },
      close() {
        if (!mode) return;
        const wasWindow = mode === "window";
        mode = ""; openEditor = null;
        Liferig.closeSub(ed.close);
        panel.hidden = true;
        box.appendChild(panel);
        if (wasWindow) {
          overlay.hidden = true;
          document.querySelector(".layout").inert = false;
          document.body.classList.remove("modal-open");
          if (backTo && backTo.isConnected) backTo.focus({ preventScroll: true });
        }
        if (onClose) onClose();
      }
    };
    return ed;
  };
  document.addEventListener("liferig:pagechange", () => { if (openEditor) openEditor.close(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && openEditor) openEditor.close(); });

  // ---------- menu ordering ("Edit order" mode) ----------
  // Reorderable items are the section buttons sitting directly inside #nav,
  // excluding Home (always first) and Settings (pinned in .nav-bottom).
  // The saved order drives both this menu and the order of the Home cards.
  const NAV_ORDER_KEY = window.LiferigData.STORAGE.nav;
  let editMode = false;
  let editSnapshot = null;
  let dragState = null;
  const editBtn = $("nav-edit-btn"), editLabel = $("nav-edit-label"), saveBtn = $("nav-save-btn"), editHint = $("nav-edit-hint");
  const getReorderableButtons = () => Array.from(navEl.children).filter(
    (el) => el.tagName === "BUTTON" && el.dataset.page && el.dataset.page !== "home"
  );

  // Add a drag handle (grip dots) to every reorderable section button;
  // the handle only shows while edit mode is on.
  const DRAG_SVG = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">' +
    '<circle cx="5" cy="3" r="1.5" fill="currentColor"/><circle cx="11" cy="3" r="1.5" fill="currentColor"/>' +
    '<circle cx="5" cy="8" r="1.5" fill="currentColor"/><circle cx="11" cy="8" r="1.5" fill="currentColor"/>' +
    '<circle cx="5" cy="13" r="1.5" fill="currentColor"/><circle cx="11" cy="13" r="1.5" fill="currentColor"/></svg>';
  getReorderableButtons().forEach((btn) => {
    btn.classList.add("nav-reorderable");
    const sw = document.createElement("span");
    sw.className = "nav-switch";
    sw.setAttribute("aria-hidden", "true");
    btn.appendChild(sw);
    const handle = document.createElement("span");
    handle.className = "nav-drag";
    handle.setAttribute("aria-hidden", "true");
    handle.innerHTML = DRAG_SVG;
    btn.appendChild(handle);
  });
  // Remember the order from the HTML so "Reset all data" can restore it
  const DEFAULT_NAV_ORDER = getReorderableButtons().map((b) => b.dataset.page);

  function loadNavOrder() {
    try {
      const raw = JSON.parse(localStorage.getItem(NAV_ORDER_KEY) || "null");
      return raw && Array.isArray(raw.order) ? raw.order : null;
    } catch (e) { return null; }
  }

  // Reorder the section buttons to match `order`; any button not named in
  // `order` (e.g. a newly added section) keeps its relative place at the end.
  function applyNavOrder(order) {
    const buttons = getReorderableButtons();
    const anchor = navEl.querySelector(".nav-bottom");
    const byPage = {}, used = {};
    buttons.forEach((b) => { byPage[b.dataset.page] = b; });
    const seq = [];
    (order || []).forEach((name) => {
      if (byPage[name] && !used[name]) { seq.push(byPage[name]); used[name] = true; }
    });
    buttons.forEach((b) => { if (!used[b.dataset.page]) { seq.push(b); used[b.dataset.page] = true; } });
    seq.forEach((btn) => navEl.insertBefore(btn, anchor));
  }

  // Modules that are switched off: hidden everywhere, data untouched
  function loadOff() {
    try {
      const raw = JSON.parse(localStorage.getItem(NAV_ORDER_KEY) || "null");
      return raw && Array.isArray(raw.off) ? raw.off.filter((p) => DEFAULT_NAV_ORDER.indexOf(p) >= 0) : [];
    } catch (e) { return []; }
  }
  const offNow = () => getReorderableButtons().filter((b) => b.classList.contains("nav-off")).map((b) => b.dataset.page);
  function applyOff(off) {
    getReorderableButtons().forEach((b) => b.classList.toggle("nav-off", off.indexOf(b.dataset.page) >= 0));
    document.documentElement.dataset.off = off.join(" ");
  }
  Liferig.moduleOn = (page) => loadOff().indexOf(page) < 0;

  function setEditMode(on) {
    editMode = !!on;
    getReorderableButtons().forEach((b) => { if (editMode) b.setAttribute("aria-pressed", String(!b.classList.contains("nav-off"))); else b.removeAttribute("aria-pressed"); });
    navEl.classList.toggle("edit-mode", editMode);
    editLabel.textContent = editMode ? "Cancel" : "Edit modules";
    editBtn.classList.toggle("active", editMode);
    editBtn.setAttribute("aria-pressed", editMode ? "true" : "false");
    saveBtn.hidden = !editMode;
    editHint.hidden = !editMode;
  }

  function startEditOrder() {
    editSnapshot = getReorderableButtons().map((b) => b.dataset.page);
    setEditMode(true);
    const first = getReorderableButtons()[0];
    if (first) first.focus();
  }

  // Cancel (or closing the drawer) restores the order from before editing
  function cancelEditOrder() {
    if (!editMode) return;
    applyNavOrder(editSnapshot || loadNavOrder() || []);
    applyOff(loadOff());
    setEditMode(false);
    document.dispatchEvent(new CustomEvent("liferig:orderchange"));
  }

  function saveEditOrder() {
    if (!editMode) return;
    const order = getReorderableButtons().map((b) => b.dataset.page);
    const off = offNow();
    Liferig.store(NAV_ORDER_KEY, { order: order, off: off });
    applyOff(off);
    setEditMode(false);
    closeMenu();
    if (off.indexOf(currentPage) >= 0) showPage("home", true); else if (currentPage !== "home") showPage(currentPage, true);
    document.dispatchEvent(new CustomEvent("liferig:orderchange"));
    toast("Modules saved");
  }

  editBtn.addEventListener("click", () => { if (editMode) cancelEditOrder(); else startEditOrder(); });
  saveBtn.addEventListener("click", saveEditOrder);

  // Drag with Pointer Events (works for touch, pen and mouse)
  navEl.addEventListener("pointerdown", (e) => {
    if (!editMode) return;
    const handle = e.target.closest ? e.target.closest(".nav-drag") : null;
    const item = handle ? handle.closest("button.nav-reorderable") : null;
    if (!item) return;
    e.preventDefault();
    dragState = { el: item, pointerId: e.pointerId };
    item.classList.add("dragging");
  });
  document.addEventListener("pointermove", (e) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    e.preventDefault();
    const el = dragState.el;
    const others = getReorderableButtons().filter((b) => b !== el);
    if (!others.length) return;
    const y = e.clientY;
    let target = null;
    for (const sib of others) {
      const r = sib.getBoundingClientRect();
      if (y < r.top + r.height / 2) { target = sib; break; }
    }
    if (target) {
      if (el.nextElementSibling !== target) navEl.insertBefore(el, target);
    } else {
      const last = others[others.length - 1];
      if (el.previousElementSibling !== last) navEl.insertBefore(el, last.nextSibling);
    }
  });
  function endDragIfMine(e) {
    if (dragState && e.pointerId === dragState.pointerId) {
      dragState.el.classList.remove("dragging");
      dragState = null;
    }
  }
  document.addEventListener("pointerup", endDragIfMine);
  document.addEventListener("pointercancel", endDragIfMine);

  // Keyboard alternative: ArrowUp / ArrowDown on a focused section in edit mode
  navEl.addEventListener("keydown", (e) => {
    if (!editMode || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    const btn = e.target.closest ? e.target.closest("button.nav-reorderable") : null;
    if (!btn) return;
    e.preventDefault();
    const list = getReorderableButtons();
    const i = list.indexOf(btn);
    if (i < 0) return;
    if (e.key === "ArrowUp" && i > 0) navEl.insertBefore(btn, list[i - 1]);
    else if (e.key === "ArrowDown" && i < list.length - 1) navEl.insertBefore(btn, list[i + 1].nextSibling);
    btn.focus();
  });

  // Apply the saved order before the first page renders
  applyNavOrder(loadNavOrder() || DEFAULT_NAV_ORDER);
  applyOff(loadOff());

  // ---------- live data reload (after importing a backup or resetting data) ----------
  // Feature modules register Liferig.onReload(fn) to re-read their localStorage
  // and re-render. reloadAllData() reloads settings + menu order, runs every
  // hook, then re-shows the current page so everything stays in sync without
  // needing a browser reload.
  const reloadHooks = [];
  Liferig.onReload = (fn) => { if (typeof fn === "function") reloadHooks.push(fn); };
  Liferig.reloadAllData = () => {
    load(); // settings: theme, text size, motion, currency and form fields
    if (editMode) { editSnapshot = null; setEditMode(false); }
    applyNavOrder(loadNavOrder() || DEFAULT_NAV_ORDER);
    applyOff(loadOff());
    reloadHooks.forEach((fn) => {
      try { fn(); } catch (e) { console.error("Reload hook failed", e); }
    });
    const activeBtn = navEl.querySelector("button[data-page].active");
    showPage(activeBtn ? activeBtn.dataset.page : "home");
  };

  // The Liferig logo always takes the user Home (and closes the mobile drawer)
  function goHome() {
    if (editMode) cancelEditOrder();
    showPage("home");
    closeMenu();
  }
  $("nav-logo").addEventListener("click", goHome);
  $("top-logo").addEventListener("click", goHome);

  // ---------- mobile menu drawer ----------
  function openMenu() {
    Liferig.openSub(closeMenu);
    navEl.classList.add("open");
    navBackdrop.classList.add("show");
    document.body.classList.add("nav-open");
    navToggle.setAttribute("aria-expanded", "true");
    navToggle.setAttribute("aria-label", "Close menu");
    const current = navEl.querySelector("button[data-page].active") || navEl.querySelector("button[data-page]");
    if (current) current.focus();
  }
  function closeMenu() {
    if (!navEl.classList.contains("open")) return;
    if (editMode) cancelEditOrder(); // leaving the drawer discards unsaved order changes
    const hadFocus = navEl.contains(document.activeElement);
    Liferig.closeSub(closeMenu);
    navEl.classList.remove("open");
    navBackdrop.classList.remove("show");
    document.body.classList.remove("nav-open");
    navToggle.setAttribute("aria-expanded", "false");
    navToggle.setAttribute("aria-label", "Open menu");
    if (hadFocus) navToggle.focus();
  }

  navEl.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-page]");
    if (!btn || !navEl.contains(btn)) return;
    if (swiped) return;
    if (editMode) { // tapping a module switches it instead of opening it
      if (btn.classList.contains("nav-reorderable")) { btn.classList.toggle("nav-off"); btn.setAttribute("aria-pressed", String(!btn.classList.contains("nav-off"))); }
      return;
    }
    showPage(btn.dataset.page);
    closeMenu();
  });
  navToggle.addEventListener("click", () => {
    if (navEl.classList.contains("open")) closeMenu(); else openMenu();
  });
  // Drag the menu in from the left edge, or push it back out
  let slide = null, swiped = false;
  // Text in a note starts 37px in (20 margin + 1 border + 16 padding), so stop just before it.
  // Nothing is laid over the cards: taps and up-down scrolling there work as usual.
  const EDGE = 34, SIDEWAYS = ".tab-bar, .jr-chips, .table-scroll, .jr-format-bar";
  const fromEdge = (e) => {
    if (e.clientX > (e.pointerType === "mouse" ? 18 : EDGE) || !e.target.closest("main") || e.target.closest("input, select, textarea")) return false;
    const row = e.target.closest(SIDEWAYS);
    return !row || row.scrollLeft <= 0; // a row that is scrolled sideways scrolls back first
  };
  document.querySelectorAll(SIDEWAYS).forEach((el) => el.addEventListener("touchmove", (e) => {
    if (slide && !slide.open && e.cancelable && e.touches[0].clientX - slide.x > Math.abs(e.touches[0].clientY - slide.y)) e.preventDefault();
  }, { passive: false }));
  function slideStart(e) {
    if (window.innerWidth > 700 || editMode || (e.pointerType === "mouse" && e.button)) return;
    const open = navEl.classList.contains("open");
    if (open ? e.currentTarget === document : !fromEdge(e)) return;
    swiped = false;
    slide = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, open: open, on: false, w: navEl.offsetWidth, el: open ? e.currentTarget : document.documentElement };
  }
  function slideMove(e) {
    if (!slide || e.pointerId !== slide.id) return;
    const dx = e.clientX - slide.x, dy = e.clientY - slide.y;
    if (!slide.on) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dy) > Math.abs(dx) || (dx > 0) === slide.open) { slide = null; return; }
      slide.on = true;
      try { slide.el.setPointerCapture(slide.id); } catch (err) {}
      navEl.classList.add("sliding");
      navBackdrop.style.transition = "none";
    }
    slide.at = Math.max(-slide.w, Math.min(0, slide.open ? dx : e.clientX - slide.w));
    navEl.style.transform = "translateX(" + slide.at + "px)";
    navBackdrop.style.opacity = String(1 + slide.at / slide.w);
  }
  function slideEnd(e) {
    if (!slide || e.pointerId !== slide.id) return;
    const s = slide, speed = (e.clientX - s.x) / Math.max(1, e.timeStamp - s.t); // px per ms
    slide = null;
    if (!s.on) return;
    swiped = true; setTimeout(() => { swiped = false; }, 60);
    const show = e.type === "pointercancel" ? s.open : speed > .35 ? true : speed < -.35 ? false : s.at > -s.w / 2;
    navEl.classList.remove("sliding");
    navEl.style.transform = ""; navBackdrop.style.opacity = ""; navBackdrop.style.transition = "";
    if (show && !s.open) openMenu(); else if (!show && s.open) closeMenu();
  }
  [document, navEl, navBackdrop].forEach((el) => el.addEventListener("pointerdown", slideStart));
  document.addEventListener("pointermove", slideMove);
  document.addEventListener("pointerup", slideEnd);
  document.addEventListener("pointercancel", slideEnd);
  if (navClose) navClose.addEventListener("click", closeMenu);
  navBackdrop.addEventListener("click", () => { if (!swiped) closeMenu(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && navEl.classList.contains("open")) closeMenu();
  });
  window.addEventListener("resize", () => {
    if (window.innerWidth > 700) closeMenu();
  });

  // ---------- tab names ----------
  // The card's title sits under the current tab, as far as the card's edges allow.
  // A button in the same strip moves to the left when it would be in the way.
  const tabTitles = Array.from(document.querySelectorAll(".tab-title"));
  function placeTabTitles() {
    tabTitles.forEach((title) => {
      const tab = title.closest("[id^='page-']").querySelector(".tab-btn.active");
      if (!tab || !tab.offsetWidth || !title.offsetWidth) return; // not on screen
      const head = title.parentNode, btn = title.nextElementSibling, at = tab.getBoundingClientRect(), width = title.getBoundingClientRect().width;
      const want = at.left + at.width / 2 - width / 2;
      const room = () => {
        const box = head.getBoundingClientRect(), css = getComputedStyle(head);
        return { left: box.left + parseFloat(css.paddingLeft), right: box.right - parseFloat(css.paddingRight) - width, btn: btn && btn.offsetWidth ? btn.offsetWidth + parseFloat(css.columnGap) : 0 };
      };
      head.classList.remove("btn-left");
      let r = room();
      const flip = r.btn > 0 && want > r.right - r.btn;
      if (flip) { head.classList.add("btn-left"); r = room(); }
      const x = Math.max(r.left + (flip ? r.btn : 0), Math.min(want, r.right - (flip ? 0 : r.btn)));
      title.style.transform = "translateX(" + (x - (flip ? r.right : r.left)).toFixed(1) + "px)";
    });
  }
  // Runs when any of these appears or changes size: a new tab, page, text size or screen width
  const tabWatch = new ResizeObserver(placeTabTitles);
  tabTitles.forEach((title) => { tabWatch.observe(title); tabWatch.observe(title.parentNode); });
  document.querySelectorAll(".tab-btn").forEach((b) => tabWatch.observe(b, { box: "border-box" }));
  document.querySelectorAll(".tab-bar").forEach((b) => b.addEventListener("scroll", placeTabTitles, { passive: true }));

  // ---------- toast (shared with the other modules) ----------
  let toastTimer = null;
  function toast(msg, always) {
    const t = $("toast");
    t.textContent = !always && Object.keys(unsaved).length ? "Not saved" : msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 1800);
  }
  Liferig.toast = toast;

  load();
  // Open where you left off, or on Home if it has been a while
  const start = lastSeen(), startAt = (location.hash || "").replace(/^#/, "") || start.page;
  Liferig.startTab = start.late ? "" : startAt === "debt" ? "debt" : startAt === "spending" ? start.tab : "";
  showPage(start.late ? "home" : startAt);
})();
