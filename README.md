# Liferig

**Time, money, and mind. One rig.**

Liferig is a calm, local-first life dashboard: dump your life in and track the three things that matter — time, money, and mind. It is a dependency-free progressive web app (plain HTML, CSS, and JavaScript) served as static assets from a Cloudflare Worker.

- **Source:** <https://github.com/bojnic/liferig>
- **Live now:** <https://life-app-tester.andreibojoiu.workers.dev/>
- **Canonical domain:** `liferig.app` (registered; DNS/Worker connection not yet configured)

## Privacy by design

Liferig does not collect, transmit, sell, or share your data. No accounts, analytics, ads, trackers, cookies, or third-party requests. Everything you enter stays in your browser's `localStorage` on your device. The Worker is assets-only: there is no server code, database, or binding that could receive your data.

That promise is executable: `npm test` runs a privacy verifier that fails if the app adds network calls, remote resources, cookies, server-side bindings, or extra deployed files. Read [PRIVACY.md](PRIVACY.md) for the full promise and how to check it yourself.

## Quick start

Requirements: Node.js 22 or newer (Node 26 LTS is installed on the main development PC). There is no app build step.

```sh
npm ci
npm test          # data/backup tests + privacy/static checks
npm run preview   # local Wrangler preview (localhost)
```

Alternative static preview:

```sh
py -3 -m http.server 8080 --directory public
# open http://localhost:8080/
```

On Windows PowerShell, if script execution policy blocks `npm.ps1`, use `npm.cmd` in place of `npm`. Service workers only register on `https://` or `localhost`, not when opening files from `file://`.

## How it is organized

```text
public/                  Only this folder is deployed
  index.html             The app: markup, inline CSS, 10 inline scripts
  liferig-data.js        Pure storage/backup/migration contract
  sw.js                  Offline cache (same-origin, GET only)
  manifest.webmanifest   PWA metadata
  _headers               Security and cache headers
  icon-*.png             App icons
tests/                   Node tests for migration and backup compatibility
scripts/verify-privacy.mjs  Executable privacy checks
.github/workflows/ci.yml CI (npm ci + npm test)
AGENTS.md                Project rules, architecture, and data/deploy contracts
PRIVACY.md               Privacy promise + verification steps
```

`public/index.html` is split into ten inline script sections: boot/theme, settings + navigation + shared utilities (`window.Liferig`), debt math, debt calculator, spending/finances, daybook (journal + reminder UI), calendar, home, backup/restore, and service-worker registration. `public/liferig-data.js` owns storage keys, migration, and backup validation.

## Data, migration, and backups

- Current local storage keys are `liferig-*-v1`; backups use `"app": "liferig"`, `"formatVersion": 1`, and the existing section keys (`settings`, `debt`, `spending`, `journal`, `calendar`, `nav`).
- Data saved by older Arda Wallet builds under `lifeos-*` keys is migrated automatically on first load (copy, then remove the old key; current key wins if both exist; non-quota write errors leave old data in place).
- Backups exported by older Arda Wallet builds (`"app": "life-os"`, format 1) still validate and restore; they show an "Older Arda Wallet backup" preview.
- Export filenames are now `liferig-backup-YYYY-MM-DD.json` and `liferig-transactions-YYYY-MM-DD.csv`.
- Moving from the current `workers.dev` origin to `liferig.app` is a data migration: browser storage is per origin. Export from the old origin, then import on the new one. The compatibility code lives in `public/liferig-data.js` and can be retired later in one change.

## Deployment

Cloudflare serves the existing Worker **`life-app-tester`** from `public/`. `wrangler.jsonc` is assets-only and must keep that Worker name and `workers_dev` routing so the live origin and its local data are preserved.

Cloudflare Workers Builds is connected to this repository. Pushing to `main` triggers a build and deploys to the existing Worker using:

- Production branch: `main`
- Root directory: repository root
- Build command: `npm ci`
- Deploy command: `npx wrangler deploy`

There is no separate deploy button: the build starts from the push (watch it under the Worker's Deployments area). CI runs `npm ci` and `npm test` on pushes and pull requests. Do not create a replacement Worker or connect a new origin without planning the data move. See [AGENTS.md](AGENTS.md) for the full rules and release workflow.

Local agent tooling and subagent briefs are kept on the maintainer's machine and are intentionally not part of this public repository.

## License

No license has been chosen yet. This repository is public for transparency and verification; public visibility alone does not grant reuse rights. A license decision is tracked in [AGENTS.md](AGENTS.md).
