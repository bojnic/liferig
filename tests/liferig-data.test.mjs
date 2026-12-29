import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const data = require("../public/liferig-data.js");

class MemoryStorage {
  constructor(initial = {}) {
    this.map = new Map(Object.entries(initial));
    this.maxEntries = Infinity;
    this.failWritesWith = null;
  }
  get length() { return this.map.size; }
  key(i) { return Array.from(this.map.keys())[i] ?? null; }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  removeItem(k) { this.map.delete(k); }
  clear() { this.map.clear(); }
  setItem(k, v) {
    if (this.failWritesWith) {
      const err = new Error("write blocked");
      err.name = this.failWritesWith;
      throw err;
    }
    if (!this.map.has(k) && this.map.size >= this.maxEntries) {
      const err = new Error("storage is full");
      err.name = "QuotaExceededError";
      err.code = 22;
      throw err;
    }
    this.map.set(k, String(v));
  }
}

const legacySeed = () => {
  const seed = {};
  let n = 0;
  for (const oldKey of Object.keys(data.LEGACY_STORAGE)) seed[oldKey] = JSON.stringify({ seed: ++n });
  return seed;
};

test("storage keys are namespaced to liferig and unique", () => {
  const keys = Object.values(data.STORAGE);
  assert.ok(keys.length >= 9);
  for (const key of keys) assert.match(key, /^liferig-[a-z-]+-v1$/);
  assert.equal(new Set(keys).size, keys.length);
});

test("legacy map covers every old lifeos key exactly once and points at current keys", () => {
  const current = new Set(Object.values(data.STORAGE));
  const oldKeys = Object.keys(data.LEGACY_STORAGE);
  assert.equal(oldKeys.length, 9);
  for (const oldKey of oldKeys) {
    assert.match(oldKey, /^lifeos-/);
    assert.ok(current.has(data.LEGACY_STORAGE[oldKey]), `${oldKey} maps to a current key`);
  }
  assert.equal(new Set(Object.values(data.LEGACY_STORAGE)).size, oldKeys.length);
});

test("backup sections cover all durable modules with stable data keys", () => {
  assert.deepEqual(data.SECTIONS.map((s) => s.key), ["settings", "debt", "spending", "journal", "calendar", "nav"]);
  for (const sec of data.SECTIONS) {
    assert.ok(Object.values(data.STORAGE).includes(sec.storage));
  }
});

test("migration moves old keys to current keys, preserves values, and removes old keys", () => {
  const storage = new MemoryStorage({ ...legacySeed(), "unrelated-key": "keep me" });
  const before = { ...legacySeed() };
  const result = data.migrateLegacyStorage(storage);
  assert.equal(result.moved, 9);
  assert.deepEqual(result.failed, []);
  for (const [oldKey, newKey] of Object.entries(data.LEGACY_STORAGE)) {
    assert.equal(storage.getItem(oldKey), null);
    assert.equal(storage.getItem(newKey), before[oldKey]);
  }
  assert.equal(storage.getItem("unrelated-key"), "keep me");
});

test("migration is idempotent", () => {
  const storage = new MemoryStorage(legacySeed());
  assert.equal(data.migrateLegacyStorage(storage).moved, 9);
  const second = data.migrateLegacyStorage(storage);
  assert.equal(second.moved, 0);
  assert.deepEqual(second.failed, []);
});

test("if both keys exist, current data wins and the old copy is cleaned up", () => {
  const storage = new MemoryStorage({
    "lifeos-settings-v1": JSON.stringify({ name: "old" }),
    "liferig-settings-v1": JSON.stringify({ name: "new" })
  });
  const result = data.migrateLegacyStorage(storage);
  assert.equal(result.moved, 0);
  assert.equal(storage.getItem("liferig-settings-v1"), JSON.stringify({ name: "new" }));
  assert.equal(storage.getItem("lifeos-settings-v1"), null);
});

test("migration works when storage is full by swapping each key in place", () => {
  const storage = new MemoryStorage(legacySeed());
  storage.maxEntries = 9; // exactly enough for the old keys, no room for copies
  const before = { ...legacySeed() };
  const result = data.migrateLegacyStorage(storage);
  assert.equal(result.moved, 9);
  assert.deepEqual(result.failed, []);
  assert.equal(storage.length, 9);
  for (const [oldKey, newKey] of Object.entries(data.LEGACY_STORAGE)) {
    assert.equal(storage.getItem(newKey), before[oldKey]);
    assert.equal(storage.getItem(oldKey), null);
  }
});

test("non-quota write failures leave old data untouched", () => {
  const storage = new MemoryStorage(legacySeed());
  storage.failWritesWith = "SecurityError";
  const before = { ...legacySeed() };
  const result = data.migrateLegacyStorage(storage);
  assert.equal(result.moved, 0);
  assert.equal(result.failed.length, 9);
  for (const oldKey of Object.keys(data.LEGACY_STORAGE)) assert.equal(storage.getItem(oldKey), before[oldKey]);
});

test("missing storage does not throw", () => {
  assert.deepEqual(data.migrateLegacyStorage(null), { moved: 0, failed: [] });
});

const legacyEnvelope = () => ({
  app: "life-os",
  formatVersion: 1,
  exportedAt: "2026-12-27T20:00:00.000Z",
  data: {
    settings: { currency: "CAD", theme: "dark" },
    debt: { debts: [{ id: "d1", name: "Card", balance: 100, apr: 20, min: 10 }], extra: 0, strategy: "avalanche" },
    spending: { transactions: [], bills: [], accounts: [{ id: "a1", name: "Chequing" }], budget: { monthly: 500 } },
    journal: { entries: [{ id: "j1", title: "Hi", body: "<p>Hello</p>", createdAt: 1, updatedAt: 1 }], view: "weeks" },
    calendar: { version: 1, events: [{ id: "e1", title: "Payday", date: "2026-12-31", type: "event", time: "", notes: "" }], view: "month" },
    nav: { order: ["calendar", "journal", "spending"], off: [] }
  }
});

test("new-format backups validate", () => {
  const env = { app: data.BACKUP_APP_ID, formatVersion: data.BACKUP_FORMAT_VERSION, data: {} };
  assert.equal(data.validateBackup(env), "");
  assert.equal(data.isLegacyBackup(env), false);
});

test("older Arda Wallet backups still validate", () => {
  const env = legacyEnvelope();
  assert.equal(data.validateBackup(env), "");
  assert.equal(data.isLegacyBackup(env), true);
  assert.equal(data.BACKUP_APP_ID, "liferig");
});

test("backup validation rejects non-backups and wrong app ids", () => {
  for (const bad of [null, undefined, "text", 42, [], {}]) {
    assert.notEqual(data.validateBackup(bad), "");
  }
  assert.notEqual(data.validateBackup({ ...legacyEnvelope(), app: "other-app" }), "");
  assert.notEqual(data.validateBackup({ ...legacyEnvelope(), app: "arda-wallet" }), "");
});

test("backup validation rejects missing, malformed, or future format versions", () => {
  for (const version of [undefined, null, 0, -1, "1", NaN]) {
    assert.notEqual(data.validateBackup({ app: "liferig", formatVersion: version, data: {} }), "");
  }
  assert.match(data.validateBackup({ app: "liferig", formatVersion: 2, data: {} }), /newer version/);
  assert.notEqual(data.validateBackup({ ...legacyEnvelope(), formatVersion: 2 }), "");
});

test("backup validation requires a data object and intact known sections", () => {
  assert.notEqual(data.validateBackup({ app: "liferig", formatVersion: 1, data: null }), "");
  assert.notEqual(data.validateBackup({ app: "liferig", formatVersion: 1, data: [] }), "");
  for (const sec of data.SECTIONS) {
    const env = { app: "liferig", formatVersion: 1, data: { [sec.key]: [] } };
    assert.match(data.validateBackup(env), new RegExp(sec.label + " section is damaged"));
  }
  // Unknown extra keys are ignored; partial backups (some sections absent) are allowed.
  const partial = { app: "liferig", formatVersion: 1, data: { futureSection: { ok: true } } };
  assert.equal(data.validateBackup(partial), "");
});
