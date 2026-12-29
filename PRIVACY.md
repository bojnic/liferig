# LifeRig privacy promise

**LifeRig does not collect, transmit, sell, or share your data. Your life stays in your browser.**

This is meant to be checkable, not just believed. The source is public and the repository includes automated checks that fail if the shipped app starts talking to the network, adds tracking, or gains a server/database.

## What the app does with your data

- Everything you enter — settings, transactions, accounts, bills, debts, journal entries, notes, reminders, calendar events, menu order — is stored only in your browser's `localStorage` on your device.
- There are no accounts, sign-ups, analytics, ads, trackers, cookies, fingerprinting, or session recording.
- The app makes no third-party requests. Its Content Security Policy denies everything by default and allows network connections only to its own origin; the app code contains no `fetch`, XHR, WebSocket, `sendBeacon`, or other network calls.
- Backups and CSV exports are files your browser generates and saves to your device. They are never uploaded anywhere by LifeRig.
- The service worker only caches the app's own static files so it can open offline. It does not read, store, or send your personal data.

## Hosting

LifeRig is served as static files by Cloudflare Workers. There is no application server, database, or server-side code in this repository — `wrangler.jsonc` is assets-only and the privacy check enforces that.

Like any web host, Cloudflare processes standard request information (such as IP address, browser headers, and requested URL) to deliver and protect the service. LifeRig has no backend, bindings, or logging configuration that receives or stores that information. No LifeRig-specific analytics or tracking is configured.

Cloudflare also adds its own network error reporting headers (`NEL` and `Report-To`) to the site. Because of them, some browsers may tell Cloudflare when a connection to the site fails. These reports come from the browser, not from LifeRig's code. They describe the failed connection, such as the address requested and the type of error, and never include anything you enter in the app.

When you install LifeRig as an app, your browser/OS may make requests to the host to check for app updates. Those are ordinary requests for the static app files.

## Tracking and third parties

- No third-party scripts, fonts, images, styles, or APIs are loaded. All code and assets ship from the same origin; the font files are included with the app.
- Browser features the app does not use (camera, microphone, geolocation, payment, USB) are disabled through the `Permissions-Policy` response header.
- No cookies are set or read.
- No `sessionStorage`, `IndexedDB`, or browser fingerprinting is used.
- No data is sold, shared, or used to train anything.

## How to verify this yourself

1. **Run the checks:**

   ```sh
   npm test
   ```

   This runs the storage/backup tests and `scripts/verify-privacy.mjs`, which verifies among other things:
   - the CSP allows no external sources and no inline scripts;
   - the page, its styles, and its scripts contain no absolute URLs and no network/storage APIs beyond local `localStorage`;
   - `sw.js` ignores cross-origin and non-GET requests and does not touch cookies/storage;
   - `wrangler.jsonc` is assets-only: no Worker script, KV, D1, R2, Durable Objects, queues, analytics engine, services, vars, or routes;
   - `public/` contains only the expected static files on an explicit allowlist;
   - `.gitignore` excludes backups, exports, and credentials, and no backup/credential-looking files are present in the repo.

2. **Read the shipped files.** The entire app is in `public/`: `index.html` has the markup, `css/app.css` the styles, `js/` the app code, and `liferig-data.js` the storage/backup logic. Search them for `fetch`, `XMLHttpRequest`, `sendBeacon`, `https://`, `cookie`, or `analytics` — there are none. The one other script, `sw.js`, uses `fetch` only to load the app's own files for offline use.

3. **Watch the Network tab.** Open DevTools → Network, hard-reload the app, and use every feature. Requests should stay on the app's own origin and only fetch static files (the page, styles, scripts, service worker, manifest, icons). Exports create local downloads.

4. **Watch the Storage tab.** Application → Local Storage shows only `liferig-*` keys on the app's origin (plus temporary `lifeos-*` keys from older versions, which are migrated on load). No cookies are created.

5. **Check the network at the edge.** Because the Worker has no script and no bindings, Cloudflare has nothing server-side to receive or store app data. The repository history shows any change to that setup, and CI runs the privacy checks on every push and pull request.

## Limits of this promise

- Your data is only as private as the device and browser you use it on. Anyone with access to your unlocked browser profile may be able to open the app. Use your device's screen lock and browser protections.
- Clearing browser site data or uninstalling the browser removes the app's local data. Export backups if you want to keep it. LifeRig cannot recover data for you because it never has it.
- Hosting providers and network operators still see standard connection metadata as described above. LifeRig's promise is that the app itself collects and transmits no personal data and has no server-side store of it.

## Changes to this promise

This promise is part of the product, not a marketing page. Any change that would make the app transmit or collect data requires an explicit product decision, changes to `PRIVACY.md`, changes to the tests in `scripts/verify-privacy.mjs`, and review through a public pull request. The test suite is designed to make the opposite change fail loudly.

_Last updated: 2026-12-29._
