/* ============================================================
   Backup & restore (Settings -> Backup & restore)
   - Export backup: one JSON file (app "liferig", formatVersion 1) containing
     settings, debt, spending, journal, calendar and menu order
   - Import backup: validate, preview, then replace all data and
     reload every module via Liferig.reloadAllData()
   - Older Arda Wallet backups (app "life-os") still import; see liferig-data.js
   - Load test data: the made-up test data from sample-data.js, through the same
     preview and replace steps as a backup
   - Export transactions as CSV (spreadsheet friendly; the button is on the Ledger card)
   - Reset all data (two-step inline confirm)
   ============================================================ */
(function () {
  "use strict";
  const {
    STORAGE, SECTIONS, BACKUP_APP_ID, BACKUP_FORMAT_VERSION,
    LEGACY_STORAGE, isLegacyBackup, validateBackup
  } = window.LiferigData;
  const META_KEY = STORAGE.backupMeta;
  const { toast } = window.Liferig;
  const $ = (id) => document.getElementById(id);
  let pendingBackup = null, pendingDone = ""; // pendingDone = what to say once it's in
  let resetArmed = false;

  // ---------- small helpers ----------
  const pad2 = (n) => (n < 10 ? "0" : "") + n;
  function dateStamp(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
  function readStore(key) {
    if (window.Liferig.unsaved[key]) return window.Liferig.unsaved[key];
    try {
      const raw = localStorage.getItem(key);
      if (raw == null) return undefined;
      return JSON.parse(raw);
    } catch (e) { return undefined; }
  }
  function isObject(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
  function plural(n, word) { return n + " " + word + (n === 1 ? "" : "s"); }
  function csvCell(v) {
    const s = String(v == null ? "" : v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function downloadFile(filename, text, mime) {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e) {} }, 1500);
  }

  // ---------- backup meta (last export time, device-local) ----------
  function getMeta() { const m = readStore(META_KEY); return isObject(m) ? m : {}; }
  function setLastBackup(ts) {
    window.Liferig.store(META_KEY, { lastBackupAt: ts });
  }
  function renderStatus() {
    const el = $("backup-status");
    const meta = getMeta();
    el.classList.remove("stale");
    const ts = Number(meta.lastBackupAt);
    if (!ts) {
      el.textContent = "Last backup: never \u2014 export one now so your data is safe.";
      el.classList.add("stale");
      return;
    }
    const d = new Date(ts), now = new Date();
    const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const dayDiff = Math.round((startOf(now) - startOf(d)) / 86400000);
    const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    let text;
    if (dayDiff <= 0) text = "Last backup: today at " + time + ".";
    else if (dayDiff === 1) text = "Last backup: yesterday at " + time + ".";
    else text = "Last backup: " + d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) + " (" + dayDiff + " days ago).";
    if (dayDiff > 7) { text += " Time for a new one."; el.classList.add("stale"); }
    el.textContent = text;
  }

  // ---------- export ----------
  function buildBackup() {
    const data = {};
    SECTIONS.forEach((sec) => {
      const val = readStore(sec.storage);
      if (isObject(val)) data[sec.key] = val;
    });
    return { app: BACKUP_APP_ID, formatVersion: BACKUP_FORMAT_VERSION, exportedAt: new Date().toISOString(), data: data };
  }

  function exportBackup() {
    const envelope = buildBackup();
    downloadFile("liferig-backup-" + dateStamp(new Date()) + ".json", JSON.stringify(envelope, null, 2), "application/json");
    setLastBackup(Date.now());
    renderStatus();
    // Ask the browser to keep this origin's storage (helps when installed as an app)
    try {
      if (navigator.storage && navigator.storage.persist) {
        const p = navigator.storage.persist();
        if (p && typeof p.catch === "function") p.catch(() => {});
      }
    } catch (e) {}
    toast("Backup exported", true);
  }

  // ---------- import ----------
  function showImportError(msg) {
    pendingBackup = null;
    $("backup-preview").hidden = true;
    const err = $("backup-error");
    err.textContent = msg;
    err.hidden = false;
  }
  function summarizeBackup(data) {
    const parts = [];
    if (isObject(data.settings)) {
      const c = data.settings.currency;
      parts.push("currency " + (window.Liferig.CURRENCIES.indexOf(c) >= 0 ? c : window.Liferig.DEFAULT_CURRENCY));
    }
    const tx = isObject(data.spending) && Array.isArray(data.spending.transactions) ? data.spending.transactions.length : 0;
    parts.push(plural(tx, "transaction"));
    const bills = isObject(data.spending) && Array.isArray(data.spending.bills) ? data.spending.bills.length : 0;
    if (bills) parts.push(plural(bills, "bill"));
    const debts = isObject(data.debt) && Array.isArray(data.debt.debts) ? data.debt.debts.length : 0;
    parts.push(plural(debts, "debt"));
    const entries = isObject(data.journal) && Array.isArray(data.journal.entries) ? data.journal.entries.length : 0;
    parts.push(entries + (entries === 1 ? " journal entry" : " journal entries"));
    const events = isObject(data.calendar) && Array.isArray(data.calendar.events) ? data.calendar.events.length : 0;
    parts.push(events + (events === 1 ? " calendar event" : " calendar events"));
    return parts.join(" \u00b7 ");
  }

  function handleImportText(text) {
    $("backup-error").hidden = true;
    let env;
    try { env = JSON.parse(text); }
    catch (e) { showImportError("That file isn't valid JSON, so it can't be read as a backup."); return; }
    const problem = validateBackup(env);
    if (problem) { showImportError(problem); return; }
    const when = env.exportedAt ? new Date(env.exportedAt) : null;
    const whenLabel = when && !isNaN(when.getTime())
      ? when.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) + ", " + when.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
      : "unknown date";
    showPreview(env, (isLegacyBackup(env) ? "Older Arda Wallet backup from " : "Backup from ") + whenLabel, "Backup restored");
  }
  function showPreview(env, title, done) {
    pendingBackup = env; pendingDone = done;
    $("backup-error").hidden = true;
    $("backup-preview-title").textContent = title;
    $("backup-preview-summary").textContent = summarizeBackup(env.data);
    $("backup-preview").hidden = false;
  }

  // Looks and module choices stay as they are; everything else is replaced
  function loadSample() {
    const env = window.LiferigSample.makeSample(), nav = readStore(STORAGE.nav);
    env.data.settings = Object.assign({}, readStore(STORAGE.settings), env.data.settings);
    if (isObject(nav)) env.data.nav = nav;
    showPreview(env, "Test data (all made up)", "Test data loaded");
    $("backup-apply").focus();
  }

  function cancelImport() {
    pendingBackup = null;
    $("backup-preview").hidden = true;
    $("backup-error").hidden = true;
    $("backup-file").value = "";
  }

  function applyPendingBackup() {
    if (!pendingBackup) return;
    const data = pendingBackup.data;
    // All or nothing: if any part can't be written, put everything back
    const before = SECTIONS.map((sec) => [sec.storage, localStorage.getItem(sec.storage)]);
    try {
      SECTIONS.forEach((sec) => localStorage.removeItem(sec.storage));
      SECTIONS.forEach((sec) => {
        if (Object.prototype.hasOwnProperty.call(data, sec.key)) localStorage.setItem(sec.storage, JSON.stringify(data[sec.key]));
      });
    } catch (e) {
      SECTIONS.forEach((sec) => localStorage.removeItem(sec.storage));
      before.forEach((b) => { if (b[1] != null) localStorage.setItem(b[0], b[1]); });
      showImportError("There isn't enough storage for that backup. Nothing was changed.");
      return;
    }
    Object.keys(window.Liferig.unsaved).forEach((k) => delete window.Liferig.unsaved[k]);
    $("save-warning").hidden = true;
    pendingBackup = null;
    $("backup-preview").hidden = true;
    $("backup-error").hidden = true;
    $("backup-file").value = "";
    window.Liferig.reloadAllData();
    renderStatus();
    toast(pendingDone);
  }

  // ---------- transactions CSV export ----------
  function exportTransactionsCsv() {
    const sp = readStore(STORAGE.spending);
    const txs = isObject(sp) && Array.isArray(sp.transactions) ? sp.transactions.slice() : [];
    if (!txs.length) { toast("No transactions to export yet"); return; }
    txs.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.createdAt || 0) - (b.createdAt || 0)));
    const names = {};
    (Array.isArray(sp.accounts) ? sp.accounts : []).forEach((a) => { if (a) names[a.id] = a.name; });
    const lines = ["Date,Description,Amount,Type,Category,Account,To account,Notes"];
    txs.forEach((t) => {
      const amount = (((t.dir ? t.dir === "in" : t.type === "income") ? 1 : -1) * Math.abs(Number(t.amount) || 0)).toFixed(2);
      lines.push([t.date || "", t.description || "", amount, t.type || "expense", t.category || "uncategorized", names[t.account] || "", names[t.toAccount] || "", t.notes || ""].map(csvCell).join(","));
    });
    downloadFile("liferig-transactions-" + dateStamp(new Date()) + ".csv", lines.join("\r\n") + "\r\n", "text/csv");
    toast("Transactions exported");
  }

  // ---------- reset all data ----------
  function setResetArmed(armed) {
    resetArmed = !!armed;
    $("backup-reset").hidden = resetArmed;
    $("backup-reset-confirm").hidden = !resetArmed;
    $("backup-reset-cancel").hidden = !resetArmed;
  }
  function resetAllData() {
    // Every backed-up section + local metadata, plus any old-name keys left over
    // from a failed migration. Derived from the data contract so new sections
    // are cleared automatically.
    const keys = new Set(
      SECTIONS.map((s) => s.storage)
        .concat([META_KEY, STORAGE.last, STORAGE.welcome], Object.keys(LEGACY_STORAGE))
    );
    keys.forEach((k) => { try { localStorage.removeItem(k); } catch (e) {} });
    Object.keys(window.Liferig.unsaved).forEach((k) => delete window.Liferig.unsaved[k]);
    $("save-warning").hidden = true;
    pendingBackup = null;
    setResetArmed(false);
    $("backup-preview").hidden = true;
    $("backup-error").hidden = true;
    $("backup-file").value = "";
    window.Liferig.reloadAllData();
    renderStatus();
    toast("All data reset");
  }

  // Clears one module's data. Reminders belong to Daybook, though the calendar shows them.
  const CLEAR = { calendar: "Calendar", journal: "Daybook", spending: "Ledger" };
  let clearing = "", clearTimer = null;
  function showClear() {
    document.querySelectorAll("[data-clear]").forEach((b) => {
      const on = b.dataset.clear === clearing;
      b.textContent = on ? "Delete all " + CLEAR[b.dataset.clear] + " data?" : CLEAR[b.dataset.clear];
      b.classList.toggle("danger", on); b.classList.toggle("secondary", !on);
    });
  }
  document.querySelectorAll("[data-clear]").forEach((b) => b.addEventListener("click", () => {
    const m = b.dataset.clear;
    clearTimeout(clearTimer);
    if (clearing !== m) { clearing = m; showClear(); clearTimer = setTimeout(() => { clearing = ""; showClear(); }, 5000); return; }
    clearing = ""; showClear();
    if (m === "spending") [STORAGE.spending, STORAGE.debt].forEach((k) => localStorage.removeItem(k));
    if (m === "journal") localStorage.removeItem(STORAGE.journal);
    if (m !== "spending") {
      let c = {};
      try { c = JSON.parse(localStorage.getItem(STORAGE.calendar) || "{}") || {}; } catch (e) {}
      if (m === "calendar") ["calendars", "colors", "names", "removed"].forEach((k) => delete c[k]);
      c.events = (Array.isArray(c.events) ? c.events : []).filter((x) => x && (x.type === "reminder") === (m === "calendar"));
      window.Liferig.store(STORAGE.calendar, c);
    }
    window.Liferig.reloadAllData();
    toast(CLEAR[m] + " cleared");
  }));

  // ---------- events + init ----------
  $("backup-export").addEventListener("click", exportBackup);
  $("save-warning-export").addEventListener("click", exportBackup);
  $("backup-import-btn").addEventListener("click", () => {
    $("backup-error").hidden = true;
    $("backup-file").value = "";
    $("backup-file").click();
  });
  $("backup-file").addEventListener("change", () => {
    const f = $("backup-file").files && $("backup-file").files[0];
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) { showImportError("That file is too large to be a LifeRig backup (limit 5 MB)."); $("backup-file").value = ""; return; }
    const reader = new FileReader();
    reader.onload = () => handleImportText(String(reader.result || ""));
    reader.onerror = () => showImportError("Could not read that file.");
    reader.readAsText(f);
  });
  $("backup-apply").addEventListener("click", applyPendingBackup);
  $("backup-cancel").addEventListener("click", cancelImport);
  $("backup-sample").addEventListener("click", loadSample);
  $("backup-csv").addEventListener("click", exportTransactionsCsv);
  $("backup-reset").addEventListener("click", () => setResetArmed(true));
  $("backup-reset-cancel").addEventListener("click", () => setResetArmed(false));
  $("backup-reset-confirm").addEventListener("click", resetAllData);

  renderStatus();
})();
