#!/usr/bin/env node
/*
 * Writes tests/liferig-sample-data.json: the test data from public/js/sample-data.js
 * as a backup file. The app can also load it directly, in Settings > Backup & restore.
 *
 * Dates count from the day this runs, so run it again when the sample feels old:
 *   npm run sample
 */
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const { makeSample } = createRequire(import.meta.url)("../public/js/sample-data.js");

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === self) {
  const out = path.resolve(path.dirname(self), "../tests/liferig-sample-data.json");
  writeFileSync(out, JSON.stringify(makeSample(), null, 1) + "\n");
  console.log("Wrote " + path.relative(process.cwd(), out));
}
