// Deliberately acknowledge sources only after comparing entries with the stored source revision.
// node scripts/verify/acknowledge-freshness.mjs --hashes data/source-hashes.json --ids services/a,tools/b [--skip-refused]
// --ids-file accepts a JSON array of ID strings or review-result objects with an id field.
// Without --skip-refused, one refused ID fails the whole batch and nothing is written.
// With --skip-refused, every ID that passes is acknowledged and each refused ID is listed with the reason.
// The command then fails only when it refused every ID; an empty list acknowledges nothing and succeeds.
// No fetches, content date edits, or implicit acknowledgement of the entire catalog.
import fs from "node:fs";
import path from "node:path";
import { readEntries } from "./lib/entries.mjs";
import { acknowledgeSources } from "./lib/freshness.mjs";

const args = process.argv.slice(2);
const skipRefused = args.includes("--skip-refused");
const argv = args.filter(value => value !== "--skip-refused");
const options = new Map();
for (let i = 0; i < argv.length; i += 2) {
  if (!["--hashes", "--ids", "--ids-file"].includes(argv[i]) || options.has(argv[i]) || !argv[i + 1] || argv[i + 1].startsWith("--")) {
    throw new Error("Use --hashes <file>, exactly one of --ids <IDs> or --ids-file <JSON file>, and optionally --skip-refused");
  }
  options.set(argv[i], argv[i + 1]);
}
if (options.has("--ids") === options.has("--ids-file")) throw new Error("Acknowledgement requires exactly one explicit --ids or --ids-file");
let ids;
if (options.has("--ids-file")) {
  const values = JSON.parse(fs.readFileSync(options.get("--ids-file"), "utf8"));
  if (!Array.isArray(values)) throw new Error("--ids-file must contain a JSON array of IDs or review-result objects");
  ids = values.map(value => typeof value === "string" ? value : value?.id);
} else ids = options.get("--ids").split(",").map(id => id.trim());
const validId = id => typeof id === "string" && /^(services|tools)\/[a-z0-9][a-z0-9-]*$/.test(id);
if (skipRefused && !ids.length) {
  console.log("Nothing to acknowledge: the ID list is empty.");
  process.exit(0);
}
if (!skipRefused && (!ids.length || ids.some(id => !validId(id)))) throw new Error("Acknowledgement requires valid non-empty content IDs");
const hashesFile = path.resolve(options.get("--hashes") ?? "data/source-hashes.json");
const baseline = JSON.parse(fs.readFileSync(hashesFile, "utf8"));
if (!baseline.entries || typeof baseline.entries !== "object" || Array.isArray(baseline.entries)) throw new Error("Invalid source baseline: missing entries object");
const dates = Object.fromEntries(readEntries().map(entry => {
  const value = entry.data.lastVerified;
  return [entry.id, value instanceof Date ? value.toISOString().slice(0, 10) : typeof value === "string" ? value.slice(0, 10) : undefined];
}));
const now = new Date().toISOString();
let entries;
if (skipRefused) {
  // Each ID is checked on its own, so one refusal leaves the others acknowledged.
  entries = baseline.entries;
  const acknowledged = [];
  const refused = [];
  for (const id of new Set(ids)) {
    if (!validId(id)) {
      refused.push(`${typeof id === "string" ? id || "(empty)" : id === undefined ? "(missing id)" : JSON.stringify(id)}: not a valid content ID`);
      continue;
    }
    try {
      entries = acknowledgeSources(entries, [id], dates, now);
      acknowledged.push(id);
    } catch (error) {
      // The messages name the ID at the start or the end; the list already shows it.
      let reason = error instanceof Error ? error.message : String(error);
      if (reason.startsWith(`${id}: `)) reason = reason.slice(id.length + 2);
      else if (reason.endsWith(`: ${id}`)) reason = reason.slice(0, -id.length - 2);
      refused.push(`${id}: ${reason}`);
    }
  }
  console.log(`Acknowledged ${acknowledged.length} of ${acknowledged.length + refused.length} IDs.`);
  if (refused.length) console.log(`Refused ${refused.length}:\n${refused.map(line => `- ${line}`).join("\n")}`);
  if (!acknowledged.length) {
    console.error("Every ID was refused, so the hashes file is unchanged.");
    process.exit(1);
  }
} else entries = acknowledgeSources(baseline.entries, [...new Set(ids)], dates, now);
const temporary = `${hashesFile}.${process.pid}.tmp`;
fs.writeFileSync(temporary, `${JSON.stringify({ ...baseline, entries }, null, 1)}\n`);
fs.renameSync(temporary, hashesFile);
