// @ts-check
// Records a review date on explicit entries: sets lastVerified, and lastUpdated with --updated, and nothing else.
// Usage: node scripts/verify/mark-verified.mjs (--ids services/a,tools/b | --ids-file reviewed.json) --date YYYY-MM-DD [--updated]
// --ids-file accepts a JSON array of IDs or of objects with an id field, such as a review records file.
// A missing lastVerified line is added after lastUpdated. Unknown IDs fail the batch before any file is written.
import fs from "node:fs";
import path from "node:path";

import { setEntryDates } from "./lib/entry-dates.mjs";

const USAGE = "Usage: mark-verified.mjs (--ids <IDs> | --ids-file <JSON file>) --date YYYY-MM-DD [--updated]";
const args = process.argv.slice(2);
const updated = args.includes("--updated");
const argv = args.filter((value) => value !== "--updated");
/** @type {Map<string, string>} */
const options = new Map();
for (let i = 0; i < argv.length; i += 2) {
  const value = argv[i + 1];
  if (!["--ids", "--ids-file", "--date"].includes(argv[i]) || options.has(argv[i]) || value === undefined || value.startsWith("--")) {
    console.error(USAGE);
    process.exit(2);
  }
  options.set(argv[i], value);
}
const date = options.get("--date") ?? "";
const real = /^\d{4}-\d{2}-\d{2}$/.test(date) && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;
if (!real || options.has("--ids") === options.has("--ids-file")) {
  console.error(USAGE);
  process.exit(2);
}

/** @type {unknown[]} */
let values;
const idsFile = options.get("--ids-file");
if (idsFile) {
  const parsed = JSON.parse(fs.readFileSync(idsFile, "utf8"));
  if (!Array.isArray(parsed)) throw new Error("--ids-file must contain a JSON array of IDs or of objects with an id field");
  values = parsed.map((value) => (typeof value === "string" ? value : value?.id));
} else values = String(options.get("--ids")).split(",").map((id) => id.trim()).filter(Boolean);
const invalid = values.filter((id) => typeof id !== "string" || !/^(services|tools)\/[a-z0-9][a-z0-9-]*$/.test(id));
if (invalid.length) throw new Error(`Not content IDs: ${invalid.map((id) => JSON.stringify(id) ?? "(missing id)").join(", ")}`);
const ids = [...new Set(/** @type {string[]} */ (values))];
if (!ids.length) {
  console.log("No IDs given; nothing changed.");
  process.exit(0);
}
const files = ids.map((id) => ({ id, file: path.resolve("content", `${id}.mdx`) }));
const unknown = files.filter(({ file }) => !fs.existsSync(file)).map(({ id }) => id);
if (unknown.length) throw new Error(`Unknown content IDs: ${unknown.join(", ")}`);

// Every file is checked before the first one is written.
const edits = files.map(({ id, file }) => {
  const original = fs.readFileSync(file, "utf8");
  try {
    const { text, before } = setEntryDates(original, date, { updated });
    return { id, file, original, text, before };
  } catch (error) {
    throw new Error(`${id}: ${error instanceof Error ? error.message : String(error)}`);
  }
});
const changed = edits.filter((edit) => edit.text !== edit.original);
for (const edit of changed) fs.writeFileSync(edit.file, edit.text);
const fields = updated ? "lastVerified and lastUpdated" : "lastVerified";
/** @param {number} count @param {string} one @param {string} many */
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
console.log(`Set ${fields} to ${date} on ${plural(ids.length, "entry", "entries")} (${plural(changed.length, "file", "files")} changed).`);
for (const { id, before } of edits) {
  if (before.lastVerified && before.lastVerified > date) console.log(`Note: ${id} moved lastVerified back from ${before.lastVerified}.`);
}
