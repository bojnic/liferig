import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { makeSample } from "../scripts/make-sample-data.mjs";

const { validateBackup, SECTIONS } = createRequire(import.meta.url)("../public/liferig-data.js");
const saved = JSON.parse(readFileSync(new URL("./liferig-sample-data.json", import.meta.url), "utf8"));

// Month ends and leap days are where date sums usually go wrong
const days = [[2027, 0, 1], [2027, 2, 31], [2028, 1, 29], [2027, 11, 31]].map(([y, m, d]) => makeSample(new Date(y, m, d, 12)));

test("sample data is a backup the app accepts", () => {
  for (const s of [saved, ...days]) assert.ok(!validateBackup(s), validateBackup(s));
  for (const key of Object.keys(saved.data)) assert.ok(SECTIONS.some((s) => s.key === key), key);
});

test("sample data has real dates, unique ids, and accounts that exist", () => {
  for (const { data } of [saved, ...days]) {
    const { transactions, bills, accounts } = data.spending;
    const lists = [transactions, bills, accounts, data.debt.debts, data.calendar.events, data.journal.entries];
    for (const list of lists) assert.equal(new Set(list.map((x) => x.id)).size, list.length);
    const dates = [...transactions.map((t) => t.date), ...bills.map((b) => b.next), ...data.debt.debts.flatMap((d) => [d.next, d.due]), ...data.calendar.events.map((e) => e.date)];
    for (const d of dates.filter(Boolean)) assert.equal(new Date(d + "T00:00:00Z").toISOString().slice(0, 10), d);
    const own = new Set(data.calendar.calendars.map((c) => c.id));
    for (const e of data.calendar.events) assert.ok(!e.cal || (own.has(e.cal) && e.type === "event"), e.title);
    // Only calendars no module owns can be renamed or removed, and one has to stay
    const yours = ["event", "birthday", "other"], { names, removed } = data.calendar;
    for (const key of [...Object.keys(names), ...removed]) assert.ok(yours.includes(key), key);
    for (const e of data.calendar.events) assert.ok(!removed.includes(e.type), e.title);
    const known = new Set(["", ...accounts.map((a) => a.id)]);
    for (const t of transactions) assert.ok(known.has(t.account) && known.has(t.toAccount) && t.amount > 0, t.description);
  }
});
