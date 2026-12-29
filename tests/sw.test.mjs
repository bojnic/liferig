import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SOURCE = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
const ORIGIN = "https://app.example";
const abs = (r) => new URL(typeof r === "string" ? r : r.url, ORIGIN + "/").href;

// A service worker with fake network, cache storage, and timer.
function makeWorker() {
  const stores = new Map(), handlers = {}, timers = [];
  const net = { version: "v1", offline: false, broken: null, gate: null, putFails: false };
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name);
    return {
      put: async (k, r) => { if (net.putFails) throw new Error("quota"); store.set(abs(k), r.clone()); },
      match: async (k) => store.get(abs(k))?.clone()
    };
  };
  const context = {
    URL, Promise, Error,
    location: new URL(ORIGIN + "/sw.js"),
    setTimeout: (fn) => { timers.push(fn); },
    caches: { open, has: async (n) => stores.has(n), delete: async (n) => stores.delete(n), keys: async () => [...stores.keys()] },
    fetch: async (r) => {
      const url = abs(r), version = net.version;
      if (net.gate) await net.gate;
      if (net.offline) throw new TypeError("offline");
      if (net.broken && url.endsWith(net.broken)) return new Response("no", { status: 500 });
      return new Response(version);
    }
  };
  context.self = { addEventListener: (t, fn) => { handlers[t] = fn; }, skipWaiting: async () => {}, clients: { claim: async () => {} } };
  vm.runInNewContext(SOURCE, context);

  const fire = async (type, request) => {
    const waits = [];
    let response;
    handlers[type]({ request, waitUntil: (p) => waits.push(p), respondWith: (p) => { response = p; } });
    if (response) return { response: await response, waits };
    await Promise.all(waits);
    return { response: null, waits };
  };
  const get = (path, mode = "no-cors", method = "GET") => fire("fetch", { url: abs(path), mode, method });
  const text = async (path, mode) => (await get(path, mode)).response.text();
  return { net, stores, timers, fire, get, text, openPage: () => text("/", "navigate") };
}
const settle = () => new Promise((r) => setImmediate(r));

test("online, a page and its scripts are the newest version", async () => {
  const w = makeWorker();
  await w.fire("install");
  w.net.version = "v2";
  assert.equal(await w.openPage(), "v2");
  assert.equal(await w.text("/js/core.js"), "v2");
  assert.equal(await w.text("/css/app.css"), "v2");
});

test("offline, the saved set opens", async () => {
  const w = makeWorker();
  await w.fire("install");
  w.net.offline = true;
  assert.equal(await w.openPage(), "v1");
  assert.equal(await w.text("/js/finances.js"), "v1");
});

test("if one file fails, the page keeps the complete saved set", async () => {
  const w = makeWorker();
  await w.fire("install");
  w.net.version = "v2";
  w.net.broken = "js/calendar.js";
  assert.equal(await w.openPage(), "v1");
  assert.equal(await w.text("/js/core.js"), "v1");
  assert.equal(await w.text("/js/calendar.js"), "v1");
});

test("a slow update never mixes with the open page and is used next time", async () => {
  const w = makeWorker();
  await w.fire("install");
  w.net.version = "v2";
  let release;
  w.net.gate = new Promise((r) => { release = r; });
  const opening = w.get("/", "navigate");
  await settle();
  w.timers.at(-1)(); // 3 seconds pass
  const { response, waits } = await opening;
  assert.equal(await response.text(), "v1");
  release();
  await Promise.all(waits);
  assert.equal(await w.text("/js/core.js"), "v1", "scripts still match the open page");
  w.net.gate = null;
  w.net.offline = true;
  assert.equal(await w.openPage(), "v2", "the late set is used on the next load");
  assert.equal(await w.text("/js/core.js"), "v2");
});

test("if storage is full, the page still loads from the network", async () => {
  const w = makeWorker();
  await w.fire("install");
  w.net.version = "v2";
  w.net.putFails = true;
  assert.equal(await w.openPage(), "v2");
  assert.equal(await w.text("/js/core.js"), "v2");
});

test("old app caches are removed and unrelated ones are kept", async () => {
  const w = makeWorker();
  for (const name of ["liferig-v1", "arda-wallet-v3", "life-os-v1", "something-else"]) w.stores.set(name, new Map());
  await w.fire("install");
  await w.fire("activate");
  assert.deepEqual([...w.stores.keys()].sort(), ["liferig-v2", "something-else"]);
});

test("cross-origin and non-GET requests are left alone", async () => {
  const w = makeWorker();
  assert.equal((await w.get("https://other.example/x.js")).response, null);
  assert.equal((await w.get("/", "navigate", "POST")).response, null);
});
