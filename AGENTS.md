# LifeRig: project instructions

LifeRig is a local-first life dashboard for young adults: dump your life in and track **time, money, and mind**. Tagline: *Time, money, and mind. One rig.*

This is the single source of truth for how the project works and the rules for anyone, human or AI, changing it. Read it before making changes. `CLAUDE.md` only points here.

## Non-negotiables

1. **Privacy is a product promise and a tested invariant.** LifeRig does not collect, transmit, sell, or share user data. No accounts, analytics, ads, trackers, cookies, or third-party requests. User data stays in browser `localStorage`; backups are files the user downloads. See `PRIVACY.md`.
2. **The Worker is static assets only.** `wrangler.jsonc` must keep targeting the existing Worker `life-app-tester`, with no `main`, bindings, databases, routes, or server code. If a task seems to need a backend, stop and get explicit user approval first.
3. **Do not break existing user data or old backups.** Data saved under `lifeos-*` keys must keep migrating, and backups with `app: "life-os"` must keep restoring. This compatibility lives only in `public/liferig-data.js` and its tests.
4. **Keep the existing Worker and origin.** Renaming or recreating the Worker changes the origin and orphans local data. See "Origins and data" before touching the domain.
5. **No emojis in the UI.** Use plain text labels, inline SVG where an icon is truly needed, and the existing CSS variables.
6. **This repository is public.** Never commit backups, personal exports, credentials, `.env`, `.dev.vars`, API tokens, or Cloudflare account details.
7. **Do not weaken the privacy tests.** If a legitimate change alters what `scripts/verify-privacy.mjs` checks, update `PRIVACY.md`, explain why in the PR, and get user approval.
8. **No new runtime dependencies or build step** without explicit approval. Plain static files keep the privacy story auditable.

## Project facts

- Live app: <https://life-app-tester.andreibojoiu.workers.dev/>
- Repository: <https://github.com/bojnic/liferig>
- Domain: `liferig.app` is registered but not connected.
- The name is written **LifeRig** anywhere people see it. Code, storage keys, file names, and the backup app id keep `Liferig` / `liferig`; do not rename those.
- Formerly named Arda Wallet / Life OS, which is why old keys and backups use `lifeos` and `life-os`.
- Node 22 or newer is used only for tests, local preview, and deployment tooling.

## Repository layout

```text
public/                  Everything deployed to Cloudflare. Nothing else is uploaded.
  index.html             Markup for every screen; loads the files below
  css/app.css            All styles
  fonts/                 Atkinson Hyperlegible Next, self-hosted, with its license (OFL.txt)
  js/                    One script per module (see Architecture)
  liferig-data.js        Pure data contract: storage keys, migration, backup validation
  sw.js                  Service worker (offline cache, same-origin only)
  manifest.webmanifest   PWA manifest
  _headers               Security and cache headers applied by Cloudflare
  icon-*.png             App icons
scripts/verify-privacy.mjs   Executable privacy and assets-only checks
scripts/make-sample-data.mjs Writes the app's made-up test data to the file below
tests/                   Data contract, Markdown, sample data, and service worker tests
  liferig-sample-data.json   Made-up data to load on `test` (Settings > Backup & restore)
.github/                 CI workflow and pull request template
wrangler.jsonc           Cloudflare Worker config (assets-only)
demos/                   Local visual mockups and experiments (gitignored; not part of the app)
```

## Commands

Run from the repository root. If PowerShell blocks `npm`, use `npm.cmd`.

| Task | Command |
| --- | --- |
| Install tooling | `npm ci` |
| All tests and privacy checks | `npm test` |
| Data, Markdown, and offline-cache tests only | `node --test tests` |
| Privacy checks only | `node scripts/verify-privacy.mjs` |
| Refresh the sample data's dates | `npm run sample` |
| Local preview (Wrangler) | `npm run preview` |
| Local preview without Wrangler | `py -3 -m http.server 8080 --directory public` |
| Manual deploy (emergencies only) | `npm run deploy` |

Service workers register only on `https:` or `localhost`, so use a local server rather than opening the file directly.

## Architecture

LifeRig is one page with no build step. `public/index.html` loads `liferig-data.js`, then these plain scripts from `public/js/`. The order matters:

1. **`boot.js`** (in `<head>`): runs the storage migration and sets theme and text size before first paint.
2. **`core.js`:** settings, shared utilities, and navigation. Defines `window.Liferig` (escaping, money and currency helpers, `store`, `toast`, `navigate`, `onReload`, `reloadAllData`, sub-editor helpers, menu ordering).
3. **`debt-math.js`:** pure simulation helpers on `Liferig.debtMath`. Keep free of DOM code.
4. **`debts.js`:** debts, strategies, payoff plan, minimum-payment baseline.
5. **`ledger.js`:** overview, transactions, accounts, bills, budget, CSV import, summary getters.
6. **`markdown.js`:** Markdown to HTML and back, "Format text", and reading and writing entry files (`.md`, `.txt`), on `LiferigMarkdown`. Pure; keep free of DOM code.
7. **`daybook.js`:** journal entries, notes, rich-text editor, sanitizer, copy and paste, importing `.md` and `.txt` files, categories, reminders UI.
8. **`calendar.js`:** month, week, and day views, event editor, upcoming list, read-only overlays from Daybook and Ledger.
9. **`home.js`:** read-only cards driven by the modules' `get*Summary()` getters.
10. **`sample-data.js`:** the made-up test data, dated from today. Pure; also used by `scripts/make-sample-data.mjs`.
11. **`export-import.js`:** backup and restore, JSON export/import, loading the test data, transactions CSV export, reset.
12. **`sw-register.js`:** registers the service worker and asks the browser to keep the app's data.

### Adding or renaming a file in `public/`

Update all three, or `npm test` fails: the reference in `index.html`, `FILES` in `sw.js`, and `EXPECTED_PUBLIC` in `scripts/verify-privacy.mjs`. File names there cannot contain "backup", because the check treats those as leaked personal data.

### Offline cache

`sw.js` loads all files as one set, so a page never mixes old and new versions. Online, each load uses the newest set. Offline, or after 3 seconds, it uses the saved one. Ordinary releases do not need a cache version bump.

### Module rules

- Each script is a self-contained function. No inline scripts or inline event handlers: the CSP blocks them.
- `window.LiferigData` is the pure data contract; `window.Liferig` is the shared API.
- Settings has one card per module, marked `data-set-card="<page>"`. `core.js` keeps them in side menu order; cards of modules that are off stay visible.
- Share data between modules through `Liferig` getters and events. Do not reach into another module's private state or duplicate its math.
- Events: `liferig:currencychange`, `pagechange`, `tabchange`, `datachange`, `orderchange`, and `resume` (all with the `liferig:` prefix).
- Escape all user text with `Liferig.esc` or build it through DOM APIs. Journal HTML must go through `sanitizeJournalHtml` before storing or rendering. Pasted content may keep its formatting: LifeRig's own clipboard format (`application/x-liferig`, or the older `application/x-lifeos`), then HTML with real structure, then Markdown, then plain text. All of it must go through `sanitizeJournalHtml`, which strips every attribute, and pasting inside a code block stays plain text.
- Entries are stored as HTML. Markdown is only a way in and out, and saved entries are never converted unless the user asks. Imported `.txt` files stay as written. Imports only ever add entries.
- A tag the sanitizer allows also needs a style in `.jr-text`, support in `markdown.js` both ways, and a round-trip test. Note text keeps a computed font-weight of 400; tags that look bold also need a `.bold-notes` rule.
- Do not weaken the sanitizer, clipboard safeguards, CSP, or headers to make a feature easier.

## Data contract

### Storage keys

Defined in `public/liferig-data.js` as `STORAGE`. Read them from there; never hard-code them.

- Durable, included in backups: `liferig-settings-v1`, `liferig-debt-v1`, `liferig-spending-v1`, `liferig-journal-v1`, `liferig-calendar-v1`, `liferig-nav-order-v1`
- Device-local, not in backups: `liferig-backup-meta-v1` (last backup time), `liferig-last-v1` (last page), `liferig-welcome-v1` (legacy cleanup)

A new durable module needs entries in `STORAGE` and `SECTIONS`, tests, and a line here. `LEGACY_STORAGE` is only for keys that existed under the old prefix.

### Migration from `lifeos-*`

`LiferigData.migrateLegacyStorage(storage)` runs on every load before anything reads storage:

- If the new key exists, it wins and the old key is removed.
- If only the old key exists, its value is copied to the new key, then the old key is removed.
- If storage is full, each entry is swapped in place. Any other write error leaves the old data untouched and reports the key in `failed`.
- "Reset all data" also clears any leftover old keys.

To retire this later, delete `LEGACY_STORAGE` and the boot migration call, then update tests and docs. Support for old backup files is a separate decision.

### Backup format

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

- Import also accepts `app: "life-os"` with `formatVersion: 1`, labelled "Older Arda Wallet backup" in the preview.
- `LiferigData.validateBackup` checks the app id, format version, `data` object, and that every known section present is an object.
- Files are named `liferig-backup-YYYY-MM-DD.json` and `liferig-transactions-YYYY-MM-DD.csv`.
- Reminders are stored in the `calendar` section with `type: "reminder"` and managed through Daybook.
- `calendar.calendars` holds people's own calendars (`id`, `name`, `color`) and `calendar.colors` holds changed colors for the built-in ones. `calendar.names` holds new names for `event`, `birthday`, and `other`, and `calendar.removed` lists which of those three were removed; the other built-in calendars belong to modules and keep their names. All four are optional. An event in someone's own calendar keeps `type: "event"` and adds `cal`, so older versions still read it. Colors are names from the list in `calendar.js`, never raw values.
- A note in `journal.entries` can have `sub`, a plain-text subtitle of up to 180 characters. It is optional; lists show it in place of the note's first lines.
- Do not change section keys or value shapes without bumping `BACKUP_FORMAT_VERSION` and adding migration and compatibility tests.

### Origins and data

Browser storage belongs to one exact origin, so `liferig.app` will start empty. Do not point it at the live app until there is an agreed plan for users to export from the old origin and import on the new one. This is a data migration, not a config tweak.

## Privacy enforcement

`npm test` runs `scripts/verify-privacy.mjs`, which checks that:

- the CSP allows no external sources or inline scripts, and app code has no absolute URLs, network APIs, cookies, `sessionStorage`, or IndexedDB;
- `sw.js` ignores cross-origin and non-GET requests and never touches user data;
- `wrangler.jsonc` stays assets-only, for the live app and previews;
- `public/` contains only allowlisted files;
- `_headers` keeps its security headers, and no backup or credential files are in the repository.

When describing hosting, be accurate: Cloudflare, like any web host, processes standard request data to serve and protect the site. LifeRig has no server code, database, or logging configuration that receives or stores it.

## Workflow

- `main` is the production branch. Merging to it deploys automatically through Cloudflare Workers Builds (`npm ci`, then `npx wrangler deploy`). Build history is in the Worker's Deployments area.
- `test` is the working branch. Send changes there first, never straight to `main`. It is long-lived, so do not delete it.
- To release, open a pull request from `test` to `main`, complete the template, and merge it with a merge commit (not squash) once CI passes and the change has been tried out. Only release when the maintainer asks.
- Neither branch is protected, so nothing enforces this. Check which branch you are on before committing, and never force-push either one.
- For large or risky work, use a short-lived branch and merge it into `test`. Do not stack pull requests on each other.
- When Cloudflare preview builds are on, `test` has its own address and its own empty browser storage. It never shares data with the live app. Use Settings > Backup & restore > Load test data there instead of real data; preview addresses are public. When a feature stores something new, add an example to `public/js/sample-data.js` and run `npm run sample`.
- Before finishing, run `npm test`. If the UI changed, check the affected screens at desktop and mobile widths.
- One writer per checkout at a time. Use separate worktrees only for genuinely parallel work.
- Commit messages are short imperative summaries; explain the "why" in the PR.
- Never commit on a detached head or rewrite shared history without explicit maintainer approval.
- Update this file only when architecture, commands, storage, deployment, or rules change. Keep task notes in issues and PRs.
- Personal AI agent configuration stays untracked. Do not commit it.
- Files in `demos/` are local visual mockups, ignored by git and not part of LifeRig. Ignore them unless the maintainer asks to build a demo of a feature being implemented.

## Goals

Planned, not started. Do not begin these until the maintainer asks.

- **Full keyboard check.** Use every screen without a mouse: Tab, Enter, Space, arrow keys, and Escape. Everything must be reachable, in a sensible order, with a clear outline showing where you are.
- **Full screen reader check.** Go through every screen with a screen reader on desktop and on a phone. Every control needs a clear name, and changes on the page must be announced.

Accessibility is a main goal of LifeRig, so keep both in mind when adding anything new.

## Open decisions

- License. Public is not the same as open source; do not add one without the user's decision.
- When and how to connect `liferig.app` and move existing users' data.
- When to retire `lifeos-*` migration and `life-os` backup support.
- Final logo and icon artwork. The current art is provisional.
- When to protect `main` (require a pull request and passing CI).
