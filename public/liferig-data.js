/*
 * Liferig data contract.
 *
 * Pure logic only: no DOM, no network, no framework. This file defines the
 * storage keys, migrates data saved under the app's original "lifeos-*" keys,
 * and validates backup files (including older Arda Wallet backups).
 *
 * Compatibility lives here on purpose and can be removed in one later change
 * once old local data and old backup files no longer need to open.
 */
(function (root) {
  "use strict";

  // ---------- storage keys ----------
  const STORAGE = Object.freeze({
    settings: "liferig-settings-v1",
    debt: "liferig-debt-v1",
    spending: "liferig-spending-v1",
    journal: "liferig-journal-v1",
    calendar: "liferig-calendar-v1",
    nav: "liferig-nav-order-v1",
    backupMeta: "liferig-backup-meta-v1",
    last: "liferig-last-v1",
    welcome: "liferig-welcome-v1"
  });

  // Old key -> current key. Used only for one-time migration and cleanup.
  const LEGACY_STORAGE = Object.freeze({
    "lifeos-settings-v1": STORAGE.settings,
    "lifeos-debt-v1": STORAGE.debt,
    "lifeos-spending-v1": STORAGE.spending,
    "lifeos-journal-v1": STORAGE.journal,
    "lifeos-calendar-v1": STORAGE.calendar,
    "lifeos-nav-order-v1": STORAGE.nav,
    "lifeos-backup-meta-v1": STORAGE.backupMeta,
    "lifeos-last-v1": STORAGE.last,
    "lifeos-welcome-v1": STORAGE.welcome
  });

  // Sections stored in a backup file. The keys inside `data` are unchanged
  // from Arda Wallet so old backup files keep working.
  const SECTIONS = Object.freeze([
    Object.freeze({ key: "settings", storage: STORAGE.settings, label: "settings" }),
    Object.freeze({ key: "debt", storage: STORAGE.debt, label: "debt" }),
    Object.freeze({ key: "spending", storage: STORAGE.spending, label: "spending" }),
    Object.freeze({ key: "journal", storage: STORAGE.journal, label: "journal" }),
    Object.freeze({ key: "calendar", storage: STORAGE.calendar, label: "calendar" }),
    Object.freeze({ key: "nav", storage: STORAGE.nav, label: "menu order" })
  ]);

  // ---------- backup format ----------
  const BACKUP_APP_ID = "liferig";
  const LEGACY_BACKUP_APP_IDS = Object.freeze(["life-os"]);
  const BACKUP_FORMAT_VERSION = 1;

  function isObject(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }

  function isLegacyBackup(env) {
    return isObject(env) && LEGACY_BACKUP_APP_IDS.indexOf(env.app) >= 0;
  }

  // Returns "" when the envelope is valid, otherwise a user-facing problem.
  function validateBackup(obj) {
    if (!isObject(obj)) return "That file doesn't look like a Liferig backup.";
    const legacy = isLegacyBackup(obj);
    if (obj.app !== BACKUP_APP_ID && !legacy) return "That file isn't a Liferig backup.";
    if (typeof obj.formatVersion !== "number" || !isFinite(obj.formatVersion) || obj.formatVersion < 1) {
      return "The backup is missing its format version.";
    }
    const newest = legacy ? 1 : BACKUP_FORMAT_VERSION;
    if (obj.formatVersion > newest) {
      return "This backup was made by a newer version of Liferig than this page understands.";
    }
    if (!isObject(obj.data)) return "The backup doesn't contain any data.";
    for (const sec of SECTIONS) {
      if (Object.prototype.hasOwnProperty.call(obj.data, sec.key) && !isObject(obj.data[sec.key])) {
        return "The backup's " + sec.label + " section is damaged, so nothing was changed.";
      }
    }
    return "";
  }

  // ---------- one-time migration of local data ----------
  function isQuotaError(e) {
    return !!e && (
      e.name === "QuotaExceededError" ||
      e.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
      e.code === 22 || e.code === 1014
    );
  }

  // Copies old keys to new keys, then removes the old ones. If storage is full,
  // retries by replacing the old entry in place so no extra room is required.
  // Non-quota errors leave the old entry untouched.
  function migrateLegacyStorage(storage) {
    const result = { moved: 0, failed: [] };
    if (!storage) return result;
    Object.keys(LEGACY_STORAGE).forEach((oldKey) => {
      const newKey = LEGACY_STORAGE[oldKey];
      let oldValue;
      try {
        oldValue = storage.getItem(oldKey);
      } catch (e) {
        result.failed.push(oldKey);
        return;
      }
      if (oldValue === null) return;

      let existing = null;
      try { existing = storage.getItem(newKey); } catch (e) {}
      if (existing !== null) {
        // The current key already has data. It wins; only clean up the stale copy.
        try { storage.removeItem(oldKey); } catch (e) { result.failed.push(oldKey); }
        return;
      }

      try {
        storage.setItem(newKey, oldValue);
      } catch (e) {
        if (!isQuotaError(e)) {
          result.failed.push(oldKey);
          return;
        }
        // Not enough room to hold both copies: swap in place, restoring on failure.
        try {
          storage.removeItem(oldKey);
          storage.setItem(newKey, oldValue);
        } catch (e2) {
          try { storage.setItem(oldKey, oldValue); } catch (e3) {}
          result.failed.push(oldKey);
          return;
        }
        result.moved++;
        return;
      }

      try { storage.removeItem(oldKey); } catch (e) { /* new key exists; stale copy can be cleaned up later */ }
      result.moved++;
    });
    return result;
  }

  const api = Object.freeze({
    STORAGE,
    LEGACY_STORAGE,
    SECTIONS,
    BACKUP_APP_ID,
    LEGACY_BACKUP_APP_IDS,
    BACKUP_FORMAT_VERSION,
    isLegacyBackup,
    validateBackup,
    migrateLegacyStorage
  });

  root.LiferigData = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
