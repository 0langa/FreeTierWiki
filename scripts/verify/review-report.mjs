// @ts-check
// Merges one review run into the records file and the write-up sections.
// Usage: node scripts/verify/review-report.mjs --run <folder> [--queue <file>] [--overrides <file>] --json <out.json> --md <out.md>
// The folder holds reader-*.json, audit-*.json and verify-*.json, one JSON array each; for an entry that appears in
// two files of one kind, the later file in name order wins. The final outcome is the verifier's finalOutcome, else the
// reader's outcome; --overrides ({ "services/a": "corrected" }) wins over both. --queue ([{ id, reason }]) sets the
// order and the queue reason. --json writes [{ id, reason, outcome, sourceUrl, quote }], the records file that
// acknowledge-review.yml reads after the review PR merges. --md writes the counts, reader quality, corrections and
// disposition table.
import fs from "node:fs";
import path from "node:path";

import { mergeRun, parseOverrides, parseQueue, readRun, recordsJson, renderReviewMarkdown } from "./lib/review-run.mjs";

const USAGE = "Usage: review-report.mjs --run <folder> [--queue <file>] [--overrides <file>] --json <out.json> --md <out.md>";
const argv = process.argv.slice(2);
/** @type {Map<string, string>} */
const options = new Map();
for (let i = 0; i < argv.length; i += 2) {
  const value = argv[i + 1];
  if (!["--run", "--queue", "--overrides", "--json", "--md"].includes(argv[i]) || options.has(argv[i]) || !value || value.startsWith("--")) {
    console.error(USAGE);
    process.exit(2);
  }
  options.set(argv[i], value);
}
const [dir, jsonFile, mdFile] = [options.get("--run"), options.get("--json"), options.get("--md")];
if (!dir || !jsonFile || !mdFile) {
  console.error(USAGE);
  process.exit(2);
}
/** @param {string} name */
const readJson = (name) => {
  const file = options.get(name);
  return file === undefined ? undefined : JSON.parse(fs.readFileSync(file, "utf8"));
};
const queue = options.has("--queue") ? parseQueue(readJson("--queue")) : [];
const overrides = options.has("--overrides") ? parseOverrides(readJson("--overrides")) : {};
const records = mergeRun(readRun(dir), { queue, overrides });
const seen = new Set(records.map((record) => record.id));
const unqueued = new Set(queue.map(({ id }) => id).filter((id) => !seen.has(id))).size;

for (const file of [jsonFile, mdFile]) fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
fs.writeFileSync(jsonFile, recordsJson(records));
fs.writeFileSync(mdFile, renderReviewMarkdown(records, { unqueued }));
console.log(`${records.length} entries: records in ${jsonFile}, write-up sections in ${mdFile}`);
