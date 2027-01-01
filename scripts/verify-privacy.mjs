#!/usr/bin/env node
/*
 * Verifies LifeRig's public privacy promises against the actual shipped files:
 *   - the browser app cannot talk to third parties and contains no network code,
 *   - the Cloudflare Worker is static-assets-only (no server, KV, D1, R2, ...),
 *   - the deployed folder contains only the known public app files,
 *   - backups, credentials, and local state are ignored and not present.
 *
 * Run with: node scripts/verify-privacy.mjs   (also runs as part of `npm test`)
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = path.join(ROOT, "public");

let passed = 0;
const failures = [];
function check(condition, label, detail = "") {
  if (condition) {
    passed++;
  } else {
    failures.push(label + (detail ? ": " + detail : ""));
  }
}
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");
const publicText = (name) => readFileSync(path.join(PUBLIC, name), "utf8");

const index = publicText("index.html");
const swJs = publicText("sw.js");
const manifest = JSON.parse(publicText("manifest.webmanifest"));
const headers = publicText("_headers");

// ---------- 1. Deployed folder contains only known public files ----------
const EXPECTED_PUBLIC = [
  "_headers",
  "css/app.css",
  "fonts/OFL.txt",
  "fonts/atkinson-next-latin-ext.woff2",
  "fonts/atkinson-next-latin.woff2",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-512.png",
  "icon-mono-512.png",
  "index.html",
  "js/boot.js",
  "js/calendar.js",
  "js/core.js",
  "js/daybook.js",
  "js/debt-math.js",
  "js/debts.js",
  "js/export-import.js",
  "js/home.js",
  "js/ledger.js",
  "js/markdown.js",
  "js/sample-data.js",
  "js/sw-register.js",
  "liferig-data.js",
  "manifest.webmanifest",
  "sw.js"
];
// Cloudflare deploys subfolders too, so list every file at any depth.
const listFiles = (dir) => readdirSync(dir).flatMap((entry) => {
  const full = path.join(dir, entry);
  return statSync(full).isDirectory() ? listFiles(full) : [path.relative(PUBLIC, full).split(path.sep).join("/")];
});
const actualPublic = listFiles(PUBLIC).sort();
check(
  JSON.stringify(actualPublic) === JSON.stringify(EXPECTED_PUBLIC),
  "public/ contains exactly the expected public app files",
  "found " + actualPublic.join(", ")
);
check(path.basename(PUBLIC) === "public", "deployed assets live in public/");
for (const name of actualPublic) {
  check(!/(backup|secret|\.env|\.dev\.vars|\.map$|\.bak$)/i.test(name), `public/${name} is not a backup/secret/debug file`);
}

// ---------- 2. Content Security Policy ----------
const cspMatch = index.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
check(!!cspMatch, "index.html declares a Content-Security-Policy meta tag");
const csp = cspMatch ? cspMatch[1] : "";
const directives = {};
for (const part of csp.split(";")) {
  const bits = part.trim().split(/\s+/).filter(Boolean);
  if (bits.length) directives[bits[0].toLowerCase()] = bits.slice(1);
}
check(directives["default-src"]?.join(" ") === "'none'", "CSP default-src is 'none'");
check(directives["script-src"]?.join(" ") === "'self'", "CSP script-src is 'self' only (no inline scripts)");
check(directives["connect-src"]?.join(" ") === "'self'", "CSP connect-src is limited to 'self'");
check(directives["font-src"]?.join(" ") === "'self'", "CSP font-src is 'self' only (no third-party fonts)");
check(directives["base-uri"]?.join(" ") === "'none'", "CSP base-uri is 'none' (no injected remote bases)");
check(directives["form-action"]?.join(" ") === "'none'", "CSP form-action is 'none' (no form posts)");
check((directives["worker-src"] || []).every((v) => v === "'self'"), "CSP worker-src only allows same-origin workers");
check(!(directives["object-src"] || []).some((v) => v !== "'none'"), "CSP does not allow plugins (<object>/<embed>)");
check(!(directives["frame-src"] || []).some((v) => v !== "'none'"), "CSP does not allow external frames");
check(!/unsafe-eval/i.test(csp), "CSP does not enable unsafe-eval");
for (const [name, values] of Object.entries(directives)) {
  for (const value of values) {
    if (value === "'self'" || value === "'none'") continue;
    if (value === "'unsafe-inline'") {
      check(name === "style-src", "CSP only allows inline code for styles", `found in ${name}`);
      continue;
    }
    if (/^(data:|blob:)$/.test(value)) {
      check(name === "img-src", `CSP ${name} only uses ${value} for images`, `found in ${name}`);
      continue;
    }
    check(false, `CSP directive ${name} contains an unexpected source`, value);
  }
}
check(!directives["connect-src"]?.some((v) => v !== "'self'"), "CSP connect-src does not allow third-party origins");

// ---------- 3. App code has no network features or absolute URLs ----------
// Page code: everything the app runs or renders, except the service worker (section 4).
const PAGE_FILES = actualPublic.filter((f) => /\.(html|js|css)$/.test(f) && f !== "sw.js");
const PAGE_SOURCE = PAGE_FILES.map((f) => [f, publicText(f)]);
const ABSOLUTE_URL = /(?:https?|wss?):\/\/[^\s"'<>)]+/g;
for (const [label, source] of [...PAGE_SOURCE, ["sw.js", swJs], ["manifest.webmanifest", JSON.stringify(manifest)], ["_headers", headers]]) {
  const urls = source.match(ABSOLUTE_URL) || [];
  check(urls.length === 0, `${label} contains no absolute URLs`, urls.slice(0, 3).join(", "));
}
const FORBIDDEN_IN_PAGE = [
  [/\bfetch\s*\(/, "fetch()"],
  [/\bXMLHttpRequest\b/, "XMLHttpRequest"],
  [/\bWebSocket\b/, "WebSocket"],
  [/\bEventSource\b/, "EventSource"],
  [/\bsendBeacon\b/, "navigator.sendBeacon"],
  [/\bRTCPeerConnection\b/, "WebRTC"],
  [/\bimportScripts\b/, "importScripts"],
  [/\bdocument\.cookie\b/, "cookies"],
  [/\bsessionStorage\b/, "sessionStorage"],
  [/\bindexedDB\b/, "IndexedDB"],
  [/\bnavigator\.share\b/, "navigator.share"],
  [/\bnavigator\.clipboard\.write(Text)?\b/, "navigator.clipboard.write"]
];
for (const [file, source] of PAGE_SOURCE) {
  for (const [pattern, label] of FORBIDDEN_IN_PAGE) check(!pattern.test(source), `${file} does not use ${label}`);
  check(!/<iframe\b/i.test(source), `${file} contains no iframes`);
  check(!/<object\b|<embed\b/i.test(source), `${file} contains no plugin embeds`);
  check(!/url\(\s*["']?(?:https?:)?\/\//i.test(source), `${file} does not load remote url() resources`);
  check(!/@import\b/i.test(source), `${file} does not @import stylesheets`);
}
check(!/<script\b(?![^>]*\bsrc=)/i.test(index), "index.html contains no inline scripts");
check(!/<[^>]*\son[a-z]+\s*=/i.test(index), "index.html contains no inline event handlers");

// Every script/stylesheet/manifest/icon reference in index.html is local and exists.
const refs = [...index.matchAll(/<(?:script|link|img)\b[^>]*?\b(?:src|href)="([^"]+)"/gi)].map((m) => m[1]);
for (const ref of refs) {
  const local = !/^(?:[a-z]+:)?\/\//i.test(ref) && !/^data:/i.test(ref);
  check(local, `index.html resource reference is local: ${ref}`);
  if (local) {
    const file = ref.split(/[?#]/)[0];
    check(existsSync(path.join(PUBLIC, file)), `index.html resource exists in public/: ${file}`);
  }
}
for (const file of PAGE_FILES.filter((f) => f !== "index.html")) {
  check(refs.includes(file), `${file} is loaded by index.html`);
}

// ---------- 4. Service worker scope ----------
check(/const CACHE = "liferig-[a-z0-9-]+";/.test(swJs), "service worker cache is namespaced to LifeRig");
check(/new URL\(e\.request\.url\)\.origin !== location\.origin/.test(swJs), "service worker ignores cross-origin requests");
check(/e\.request\.method !== "GET"/.test(swJs), "service worker only handles GET requests");
check(!/\b(localStorage|sessionStorage|indexedDB|document\.cookie)\b/.test(swJs), "service worker does not read browser storage or cookies");
check(!/\b(POST|PUT|DELETE|PATCH|sendBeacon)\b/.test(swJs), "service worker contains no upload/telemetry calls");
const filesMatch = swJs.match(/const FILES = \[([^\]]+)\];/);
check(!!filesMatch, "service worker declares its precache file list");
if (filesMatch) {
  const listed = [...filesMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  // Every deployed file must be saved, or the app would break offline.
  for (const file of actualPublic.filter((f) => f !== "_headers" && f !== "sw.js")) {
    check(listed.includes(file === "index.html" ? "./" : file), `service worker precaches ${file}`);
  }
  for (const item of listed) {
    const rel = item === "./" ? "index.html" : item;
    check(!/^(?:[a-z]+:)?\/\//i.test(item), `service worker precache entry is local: ${item}`);
    check(existsSync(path.join(PUBLIC, rel)), `service worker precache entry exists: ${rel}`);
  }
}

// ---------- 5. Manifest ----------
check(manifest.name === "LifeRig" && manifest.short_name === "LifeRig", "manifest names the app LifeRig");
check(manifest.start_url === "./" && manifest.scope === "./", "manifest stays within its own origin");
for (const icon of manifest.icons || []) {
  check(!/^(?:[a-z]+:)?\/\//i.test(icon.src), `manifest icon is local: ${icon.src}`);
  check(existsSync(path.join(PUBLIC, icon.src)), `manifest icon exists: ${icon.src}`);
}

// ---------- 6. Headers ----------
check(/X-Content-Type-Options:\s*nosniff/i.test(headers), "_headers sets X-Content-Type-Options: nosniff");
check(/X-Frame-Options:\s*DENY/i.test(headers), "_headers sets X-Frame-Options: DENY");
check(/Referrer-Policy:\s*no-referrer/i.test(headers), "_headers sets Referrer-Policy: no-referrer");
check(
  /Permissions-Policy:\s*camera=\(\)[^\n]*microphone=\(\)[^\n]*geolocation=\(\)/i.test(headers),
  "_headers disables camera, microphone, and geolocation via Permissions-Policy"
);
check(!/Access-Control-Allow-Origin/i.test(headers), "_headers does not enable permissive CORS");

// ---------- 7. Cloudflare Worker is assets-only ----------
const wrangler = JSON.parse(read("wrangler.jsonc"));
check(wrangler.name === "life-app-tester", "wrangler.jsonc targets the existing Worker (life-app-tester)", String(wrangler.name));
check(wrangler.assets && wrangler.assets.directory === "./public", "wrangler.jsonc serves ./public as static assets");
check(!("main" in wrangler), "wrangler.jsonc has no Worker script (assets-only, no server code)");
check(wrangler.workers_dev === true, "wrangler.jsonc keeps workers.dev routing enabled");
check(JSON.stringify(wrangler.previews) === "{}", "wrangler.jsonc previews block is empty (test builds are static too)");
const FORBIDDEN_WRANGLER = [
  "kv_namespaces", "d1_databases", "r2_buckets", "durable_objects", "queues", "workflows",
  "analytics_engine_datasets", "services", "ai", "hyperdrive", "vectorize", "browser",
  "mtls_certificates", "pipelines", "secrets_store_secrets", "vars", "unsafe", "routes", "triggers"
];
for (const key of FORBIDDEN_WRANGLER) {
  check(!(key in wrangler), `wrangler.jsonc has no ${key} (no data store, bindings, or server routes)`);
}

// ---------- 8. Local data / credential hygiene ----------
const gitignore = read(".gitignore");
for (const pattern of ["node_modules/", ".wrangler/", ".env", ".dev.vars", "Backups/", "backups/"]) {
  check(gitignore.split(/\r?\n/).some((line) => line.trim() === pattern), `.gitignore excludes ${pattern}`);
}
const SKIP_DIRS = new Set([".git", "node_modules", ".wrangler", "Backups", "backups"]);
const suspicious = [];
(function walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) { walk(full); continue; }
    if (
      /(^|[._-])(backup|backups)([._-]|$)/i.test(entry) && /\.(json|csv)$/i.test(entry) ||
      /^\.env(\..+)?$/i.test(entry) ||
      /^\.dev\.vars/i.test(entry) ||
      /life-os-backup|arda-wallet-backup|liferig-backup/i.test(entry)
    ) {
      suspicious.push(path.relative(ROOT, full));
    }
  }
})(ROOT);
check(suspicious.length === 0, "no backup or credential-looking files are present in the repo", suspicious.join(", "));

// ---------- Result ----------
if (failures.length) {
  console.error(`\nLiferig privacy check FAILED (${passed} passed, ${failures.length} failed):`);
  for (const f of failures) console.error("  - " + f);
  process.exit(1);
}
console.log(`LifeRig privacy check passed: ${passed} checks.`);
console.log("  - Static assets only: no Worker script, no server-side storage, no third-party origins.");
console.log("  - App code: no network APIs, no cookies, no sessionStorage, no IndexedDB, no analytics hooks.");
console.log("  - public/ contains only the expected files listed in scripts/verify-privacy.mjs.");
