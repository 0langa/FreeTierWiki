// @ts-check
// Checks every quote in review-run files against the entry's stored evidence (development/verify/deepen/evidence).
// Usage: node scripts/verify/check-quotes.mjs <reader-*.json | verify-*.json | audit-*.json ...>
// Each file is a JSON array of records with id, quote and findings[].quote. A quote matches ignoring case, runs of
// whitespace and straight or curly quote marks. A quote shortened with … or ... matches when every part longer than
// three characters appears on one stored page. Exits 1 when any quote is missing.
import { readEvidence } from "./lib/evidence.mjs";
import { checkQuotes } from "./lib/quotes.mjs";
import { readRecords } from "./lib/review-run.mjs";

const files = process.argv.slice(2);
if (!files.length || files.some((file) => file.startsWith("--"))) {
  console.error("Usage: check-quotes.mjs <reader-*.json | verify-*.json | audit-*.json ...>");
  process.exit(2);
}
const records = files.flatMap((file) => readRecords(file));
const { found, missing, noEvidence } = checkQuotes(records, (id) => readEvidence(id)?.map((page) => page.text));
console.log(`${found} found, ${missing.length} missing`);
for (const { id, quote } of missing) console.log(`${id}: ${quote}`);
if (noEvidence.length) console.log(`No stored evidence for ${noEvidence.join(", ")}. Run: npm run verify:evidence -- --ids ${noEvidence.join(",")}`);
process.exit(missing.length ? 1 : 0);
