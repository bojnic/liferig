# Liferig — project instructions

Liferig is a local-first life dashboard for young adults: dump your life in and track the three things that matter — **time, money, and mind**. Tagline: *Time, money, and mind. One rig.*

This file is the single source of truth for how the project works and the rules for anyone — human or AI — changing it. Read it before making changes. Local agent tooling and role briefs are kept on the maintainer's machine and are not part of this public repository; `CLAUDE.md` only points back here.

## Non-negotiables

1. **Privacy is a product promise and a tested invariant.** Liferig does not collect, transmit, sell, or share user data. There are no accounts, analytics, ads, trackers, cookies, or third-party requests. User data stays in browser `localStorage`; backups are files the user downloads. See `PRIVACY.md`.
2. **The Worker is static assets only.** `wrangler.jsonc` must stay assets-only, targeting the existing Worker `life-app-tester` with no `main`, bindings, databases, routes, or server code. `npm test` enforces this. If a task seems to need a backend, stop and get explicit user approval first.
3. **Do not break existing user data or old backups.** Local data saved as `lifeos-*` migrates automatically to `liferig-*`. Backup files with `app: "life-os"` (old Arda Wallet exports) must still validate and restore. Compatibility lives only in `public/liferig-data.js` and its tests.
4. **Keep the existing Cloudflare Worker and origin.** The live app is at <https://life-app-tester.andreibojoiu.workers.dev/>. Renaming or recreating the Worker changes the origin and orphans local data. The custom domain `liferig.app` is purchased; do not switch the app to it without planning export/import migration (see "Origins and data").
5. **No emojis in the UI.** Use plain text labels, inline SVG where an icon is truly needed, and the existing CSS variables/tokens.
6. **Public repository.** Everything committed here is public. Never commit backups, personal exports, credentials, `.env`, `.dev.vars`, API tokens, or Cloudflare account details. `.gitignore` and `scripts/verify-privacy.mjs` help enforce this.
7. **Do not silently weaken the privacy tests.** If a legitimate change requires changing what `scripts/verify-privacy.mjs` checks, update `PRIVACY.md`, explain why in the PR, and get user approval.

## Project status and links

- Product name: **Liferig** (formerly Arda Wallet / Life OS).
- Domain: `liferig.app` — registered; DNS/Worker connection not yet configured at initial setup.
- Current production URL: <https://life-app-tester.andreibojoiu.workers.dev/>
- Cloudflare Worker name: `life-app-tester` (assets-only), connected to this repository's `main` branch through Workers Builds. Pushing to `main` triggers a deploy; check the Worker's Deployments area for build history.
- Repository: public GitHub repository <https://github.com/bojnic/liferig>.
- License: not chosen yet. Public visibility is not a license; do not add one without the user's decision.
- No app build step and no runtime dependencies. Node is used only for tests, local preview, and deployment tooling.

## Repository layout

```text
public/                  Everything deployed to Cloudflare. Nothing else is uploaded.
  index.html             Single-page app: markup, inline CSS, and module scripts
  liferig-data.js        Pure data contract: storage keys, migration, backup validation
  sw.js                  Service worker (offline cache, same-origin only)
  manifest.webmanifest   PWA manifest
  _headers               Security/cache headers applied by Cloudflare
  icon-*.png             App icons (provisional art; logo is not final)
scripts/
  verify-privacy.mjs     Executable privacy / assets-only checks
tests/
  liferig-data.test.mjs  Storage migration and backup-compatibility tests
.github/workflows/ci.yml CI: npm ci + npm test
AGENTS.md                This file
CLAUDE.md                Pointer to this file
README.md                Human quick start
PRIVACY.md               Plain-language privacy promise and how to verify it
package.json             Scripts and pinned Wrangler dev dependency
package-lock.json        Locked dependency tree (commit this)
wrangler.jsonc           Cloudflare Worker config (assets-only)
.gitignore               Excludes dependencies, secrets, local state, backups
```

## Commands

Run from the repository root. On Windows PowerShell, if `npm` is blocked by the execution policy, use `npm.cmd` instead.

| Task | Command |
| --- | --- |
| Run all tests + privacy checks | `npm test` |
| Data/backup tests only | `node --test tests` |
| Privacy/static checks only | `node scripts/verify-privacy.mjs` |
| Local preview (Wrangler) | `npm run preview` |
| Simple static preview | `py -3 -m http.server 8080 --directory public` then open `http://localhost:8080/` |
| Deploy manually (emergencies only) | `npm run deploy` |

Service workers only register on `https:` or `localhost`, not `file://`. Use a local server for PWA behavior.

CI (`.github/workflows/ci.yml`) runs `npm ci` and `npm test` on every push and pull request. Cloudflare is expected to build with `npm ci` and deploy with `npx wrangler deploy`; repository setup/Cloudflare Git integration is a one-time user-assisted step.

## Runtime architecture

`public/index.html` is deliberately a single-page, dependency-free app. It contains one `<style>` block and ten inline scripts, in this order:

1. **Head boot:** loads `liferig-data.js`, runs `LiferigData.migrateLegacyStorage(localStorage)`, sets `window.liferigTheme` / `window.liferigText` before first paint.
2. **Settings + shared utilities + navigation:** defines `window.Liferig` (esc, uid, plural, num, money helpers, currency, `store`, `toast`, `navigate`, `onReload`, `reloadAllData`, sub-editor helpers, mobile menu, menu ordering).
3. **Debt payoff math:** pure simulation helpers exposed on `Liferig.debtMath`. Keep free of DOM code.
4. **Debt Calculator UI:** debts, strategies, payoff plan, minimum-payment baseline.
5. **Spending / Finances:** overview, transactions, accounts, bills, debts, budget, CSV import/export mapping, summary getters.
6. **Daybook (Journal + reminders):** entries/notes, rich-text editor with sanitization, list/reading views, categories, reminders. Data: `liferig-journal-v1`.
7. **Calendar:** month grid, day/week views, event editor, upcoming list, read-only overlays from Daybook and Finances. Data: `liferig-calendar-v1`.
8. **Home dashboard:** read-only cards driven by the modules' `get*Summary()` getters; must not duplicate module math.
9. **Backup & restore:** JSON export/import, legacy backup compatibility, transactions CSV export, reset all data / clear one module. Uses `LiferigData` sections and validation.
10. **Service worker registration** (guarded; not on `file:`).

### Shared API and events

- `window.Liferig` replaces the old `window.LifeOS`. There is no `LifeOS` alias.
- `window.LiferigData` (from `public/liferig-data.js`) is the pure data contract.
- Events are renamed from `lifeos:*` to `liferig:*`: `currencychange`, `pagechange`, `tabchange`, `datachange`, `orderchange`, `resume`.
- Journal rich-text clipboard marker is now `application/x-liferig`; paste still accepts the old `application/x-lifeos` marker.
- All user text must be escaped with `Liferig.esc` (or built via DOM APIs). Journal HTML must go through `sanitizeJournalHtml` before storing/rendering. Pasted content is inserted as plain text.

### Storage keys (`liferig-*`)

Defined in `public/liferig-data.js` → `STORAGE`:

- `liferig-settings-v1`
- `liferig-debt-v1`
- `liferig-spending-v1`
- `liferig-journal-v1`
- `liferig-calendar-v1`
- `liferig-nav-order-v1`
- `liferig-backup-meta-v1` (device-local `lastBackupAt`; not in backup files)
- `liferig-last-v1` (last page/tab/time)
- `liferig-welcome-v1` (legacy cleanup; cleared on reset)

Modules must read keys through `LiferigData.STORAGE` rather than hard-coded strings. When adding a durable module, add it to `STORAGE`, `SECTIONS`, `LEGACY_STORAGE` only if it existed under the old prefix, tests, and this file.

### Migration from `lifeos-*` (temporary compatibility)

`LiferigData.migrateLegacyStorage(storage)` runs before first read on every load. For each old/new key pair:

- If the new key exists, it wins and the stale old key is removed.
- If only the old key exists, its value is copied to the new key, then the old key is removed.
- If storage is full on copy, the old entry is swapped in place; non-quota write errors leave old data untouched and report the key in `failed`.
- Reset all data also clears every old key, metadata key, and any leftover legacy keys.

This compatibility can be removed later in one change: delete `LEGACY_STORAGE` and the head migration call, then update tests/docs. Old backups (`app: "life-os"`) remain a separate compatibility decision.

### Backup format (currently `app: "liferig"`, `formatVersion: 1`)

```json
{
  "app": "liferig",
  "formatVersion": 1,
  "exportedAt": "ISO timestamp",
  "data": {
    "settings": {}, "debt": {}, "spending": {}, "journal": {}, "calendar": {}, "nav": {}
  }
}
```

- Section keys are unchanged from Arda Wallet (`settings`, `debt`, `spending`, `journal`, `calendar`, `nav`).
- Import accepts the current envelope and legacy envelopes with `app: "life-os"` and `formatVersion: 1`. `LiferigData.validateBackup` checks app id, format version, `data` object, and that every present known section is an object.
- Legacy backups show "Older Arda Wallet backup from …" in the preview and restore into the new `liferig-*` keys.
- Export filenames are `liferig-backup-YYYY-MM-DD.json` and `liferig-transactions-YYYY-MM-DD.csv`.
- Reminders live in the calendar data with `type: "reminder"` and are managed through Daybook's UI/API. They are part of the `calendar` section of backups.
- Do not change section keys or value shapes without bumping `BACKUP_FORMAT_VERSION` and adding migration/compatibility tests.

### Origins and data

Browser `localStorage` is scoped to the exact origin. The current origin is the `workers.dev` address. `liferig.app` will be a new, empty origin when first connected. Do not point it at the live app until the user has exported backups from the old origin and is ready to import them on the new one (and old-origin data is dealt with). This is a release/data migration, not a casual config tweak.

## Privacy guarantees and how they are verified

- `index.html` has a strict CSP (`default-src 'none'`, `connect-src 'self'`, `form-action 'none'`, `base-uri 'none'`, no external sources). App code contains no absolute URLs, `fetch`, XHR, WebSocket, EventSource, sendBeacon, WebRTC, cookies, `sessionStorage`, or IndexedDB.
- `sw.js` caches only the app's own static files; it ignores cross-origin requests and non-GET requests and stores no user data.
- `wrangler.jsonc` is assets-only (no `main`, KV, D1, R2, Durable Objects, queues, analytics engine, services, vars, or routes).
- `public/` may contain only the files on the allowlist in `scripts/verify-privacy.mjs`. Do not deploy docs/tests or put arbitrary files there.
- `_headers` sets `noindex`, `nosniff`, frame denial, `no-referrer`, no-cache, and a `Permissions-Policy` that disables camera, microphone, geolocation, payment, and USB.
- `.gitignore` excludes backups, exports, env files, local Wrangler state, and dependencies; the verifier also scans for suspicious backup/credential filenames in the repo.
- Explain the hosting caveat accurately: Cloudflare, like any web host, processes standard request data to serve and protect the site; Liferig has no server code, database, or logging configuration to receive or store it.

## Working agreements

- `main` is always deployable and is the Cloudflare production branch. Work on short-lived branches; open a pull request; merge when CI passes and the change is reviewed/tested.
- One writer per checkout at a time. Use separate worktrees only when genuinely parallel.
- Expose data between modules through `Liferig` getters/events. Do not reach into another module's private state or duplicate its math.
- Keep each module's markup, script IIFE, and related CSS together. A small UI-only pass may follow a feature change, but don't let two writers edit the same checkout concurrently.
- Update `AGENTS.md` only when facts about architecture, commands, storage/deploy, or rules change. Keep task notes in issues/PRs.
- Prefer small, focused PRs. Include a "Verified" section (tests run, manual checks, screenshots for UI) and complete `.github/pull_request_template.md`.
- Before finishing: run `npm test`; when UI changed, check the affected screens at desktop and mobile widths and report what you verified.
- No new runtime dependencies or build step without explicit approval. A single static HTML app is a feature: it keeps the privacy story auditable.
- Do not weaken `sanitizeJournalHtml`, clipboard safeguards, CSP, or headers to make a feature easier.
- Git commit messages: short imperative summary; explain the "why" in the PR.
- Never force-push `main`, never commit on a detached head, and never rewrite shared history without explicit maintainer approval.
- Local agent prompts/tooling are intentionally untracked. Do not add them, or references to them, to this repository.

## Open decisions

- Choose a license before inviting reuse/contributions (public ≠ open source).
- When and how to connect `liferig.app` and migrate users/data from the existing `workers.dev` origin.
- When to retire `lifeos-*` local migration and legacy `life-os` backup support.
- Final logo/icon artwork (current wordmark is a typographic placeholder with the existing mark; icons use the old mark).
- Whether to enable Cloudflare PR preview builds (production Workers Builds is connected and working).
