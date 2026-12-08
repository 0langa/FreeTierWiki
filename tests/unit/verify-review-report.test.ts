import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { mergeRun, parseOverrides, parseQueue, readerQuality, readRun, recordsJson, renderReviewMarkdown } from "../../scripts/verify/lib/review-run.mjs";

const files: Record<string, unknown[]> = {
  "reader-1.json": [
    { id: "tools/d", outcome: "status_changed", sourceUrl: "https://d.test/pricing", quote: "Free plan removed", findings: [] },
    { id: "services/b", outcome: "corrected", sourceUrl: "https://b.test/pricing", quote: "Starter $19", findings: [{ where: "limits", quote: "Starter $19" }] },
    { id: "services/a", outcome: "unchanged", sourceUrl: "https://a.test/pricing", quote: "Free plan 5 GB", findings: [] },
    { id: "services/c", outcome: "unresolved", sourceUrl: null, quote: "", findings: [], unresolvedReason: "bot wall" },
  ],
  "reader-2.json": [
    { id: "services/e", outcome: "unresolved", sourceUrl: "https://e.test/", quote: "", findings: [] },
    { id: "tools/f", outcome: "unchanged", sourceUrl: "https://f.test/pricing", quote: "Free forever", findings: [] },
  ],
  // A re-run: in natural order reader-10 comes after reader-2 and wins.
  "reader-10.json": [{ id: "services/e", outcome: "unchanged", sourceUrl: "https://e.test/", quote: "Free tier", findings: [] }],
  "verify-1.json": [
    { id: "tools/d", finalOutcome: "unchanged", findings: [{ where: "status", verdict: "Rejected", reason: "still listed" }], editsSummary: "", sourceUrl: "https://d.test/pricing", quote: "Pro plan $10" },
    { id: "services/b", finalOutcome: "corrected", findings: [{ verdict: "confirmed" }, { verdict: "rejected" }], editsSummary: "Starter is now $19 a month", sourceUrl: "https://www.b.test/pricing", quote: "Starter $19 /month" },
    { id: "services/c", finalOutcome: "corrected", findings: [], editsSummary: "Removed the unsupported claim.", sourceUrl: "https://c.test/docs", quote: "Requests | limits\napply" },
  ],
  "audit-1.json": [
    { id: "tools/f", outcome: "corrected", sourceUrl: "https://f.test/terms", quote: "Overage billed at $1", findings: [] },
    { id: "services/a", outcome: "unchanged", sourceUrl: "https://a.test/pricing", quote: "5 GB", findings: [] },
  ],
};
const queue = [
  { id: "tools/d", reason: "changed" },
  { id: "services/b", reason: "unreviewed-change" },
  { id: "services/a", reason: "noisy" },
  { id: "services/c", reason: "blocked" },
  { id: "services/zzz", reason: "noisy" },
  { id: "services/b", reason: "later duplicate" },
];
const overrides = { "tools/f": "corrected", "tools/g": "ended" };
const markdown = `## Counts

- Outcomes (7 entries): 3 unchanged, 3 corrected, 1 ended.
- Queue reasons: 1 changed, 1 unreviewed-change, 1 noisy, 1 blocked, 3 no queue reason.
- Queued entries with no record in this run: 1.

## Reader quality

- Entries flagged by readers (any outcome other than unchanged): 3 of 6.
- Flags confirmed: 2.
- Flags rejected: 1.
- Reader \`unresolved\` later compared: 1 of 1.
- Verifier findings: 2 rejected, 1 confirmed.
- Audit: 2 entries re-read, 1 flagged.

## Corrections

- **services/b**: Starter is now $19 a month. Source: [www.b.test](https://www.b.test/pricing), "Starter $19 /month".
- **services/c**: Removed the unsupported claim. Source: [c.test](https://c.test/docs), "Requests | limits apply".
- **tools/f**: No edit summary recorded. Source: [f.test](https://f.test/terms), "Overage billed at $1".
- **tools/g** (ended): No edit summary recorded.

## Disposition

| Entry | Reason | Outcome | Evidence |
| --- | --- | --- | --- |
| \`tools/d\` | changed | unchanged | [source](https://d.test/pricing): “Pro plan $10” |
| \`services/b\` | unreviewed-change | corrected | [source](https://www.b.test/pricing): “Starter $19 /month” |
| \`services/a\` | noisy | unchanged | [source](https://a.test/pricing): “Free plan 5 GB” |
| \`services/c\` | blocked | corrected | [source](https://c.test/docs): “Requests \\| limits apply” |
| \`services/e\` |  | unchanged | [source](https://e.test/): “Free tier” |
| \`tools/f\` |  | corrected | [source](https://f.test/terms): “Overage billed at $1” |
| \`tools/g\` |  | ended | none |
`;

let dir = "";
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "freetier-review-"));
  fs.mkdirSync(path.join(dir, "run"));
  for (const [name, records] of Object.entries(files)) fs.writeFileSync(path.join(dir, "run", name), JSON.stringify(records));
  fs.writeFileSync(path.join(dir, "run", "notes.json"), "{}");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("mergeRun", () => {
  it("takes the override, else the verifier, else the reader, and keeps the queue order", () => {
    const records = mergeRun(readRun(path.join(dir, "run")), { queue: parseQueue(queue), overrides: parseOverrides(overrides) });
    expect(records.map(({ id, reason, outcome, sourceUrl, quote }) => ({ id, reason, outcome, sourceUrl, quote }))).toEqual([
      { id: "tools/d", reason: "changed", outcome: "unchanged", sourceUrl: "https://d.test/pricing", quote: "Pro plan $10" },
      { id: "services/b", reason: "unreviewed-change", outcome: "corrected", sourceUrl: "https://www.b.test/pricing", quote: "Starter $19 /month" },
      { id: "services/a", reason: "noisy", outcome: "unchanged", sourceUrl: "https://a.test/pricing", quote: "Free plan 5 GB" },
      { id: "services/c", reason: "blocked", outcome: "corrected", sourceUrl: "https://c.test/docs", quote: "Requests | limits\napply" },
      { id: "services/e", reason: null, outcome: "unchanged", sourceUrl: "https://e.test/", quote: "Free tier" },
      // The audit found what the override decided, so its evidence is used.
      { id: "tools/f", reason: null, outcome: "corrected", sourceUrl: "https://f.test/terms", quote: "Overage billed at $1" },
      { id: "tools/g", reason: null, outcome: "ended", sourceUrl: null, quote: null },
    ]);
    expect(readerQuality(records)).toEqual({
      read: 6, flagged: 3, confirmed: 2, rejected: 1, stillUnresolved: 0, notChecked: 0, readerUnresolved: 1, laterCompared: 1,
      audited: 2, auditFlagged: 1, verdicts: { rejected: 2, confirmed: 1 },
    });
  });

  it("uses the reader's outcome when no verifier saw the entry, and the audit's only without a reader", () => {
    const run = {
      readers: [{ id: "services/a", outcome: "corrected", quote: "q1" }, { id: "services/b", outcome: "unresolved" }],
      audits: [{ id: "services/a", outcome: "unchanged", quote: "q2" }, { id: "services/c", outcome: "page_not_found", sourceUrl: "https://c.test/" }],
      verifiers: [],
    };
    const records = mergeRun(run);
    expect(records.map(({ id, outcome, quote, sourceUrl }) => ({ id, outcome, quote, sourceUrl }))).toEqual([
      { id: "services/a", outcome: "corrected", quote: "q1", sourceUrl: null },
      { id: "services/b", outcome: "unresolved", quote: null, sourceUrl: null },
      { id: "services/c", outcome: "page_not_found", quote: null, sourceUrl: "https://c.test/" },
    ]);
    expect(readerQuality(records)).toMatchObject({ flagged: 2, confirmed: 0, rejected: 0, notChecked: 2, laterCompared: 0 });
    expect(renderReviewMarkdown(records)).toContain("- Flags no verifier or override decided: 2.\n");
  });
});

describe("review files", () => {
  it("rejects unknown outcomes, records without an id and empty run folders", () => {
    fs.writeFileSync(path.join(dir, "run", "verify-2.json"), JSON.stringify([{ id: "services/a", finalOutcome: "fixed" }]));
    expect(() => readRun(path.join(dir, "run"))).toThrow('verify-2.json: services/a has finalOutcome "fixed"; expected one of unchanged, corrected, status_changed, ended, page_not_found, unresolved');
    fs.writeFileSync(path.join(dir, "run", "verify-2.json"), JSON.stringify([{ finalOutcome: "unchanged" }]));
    expect(() => readRun(path.join(dir, "run"))).toThrow("record 1 has no valid content id");
    fs.mkdirSync(path.join(dir, "empty"));
    expect(() => readRun(path.join(dir, "empty"))).toThrow("has no reader-*.json");
  });

  it("validates the queue and overrides files", () => {
    expect(parseQueue({ checkedAt: "x", entries: [{ id: "services/a", reason: "changed", url: null }] })).toEqual([{ id: "services/a", reason: "changed" }]);
    expect(parseQueue([{ id: "services/a" }])).toEqual([{ id: "services/a", reason: null }]);
    expect(() => parseQueue({})).toThrow("--queue must be a JSON array");
    expect(() => parseQueue([{ reason: "changed" }])).toThrow("--queue item 1 has no id");
    expect(() => parseOverrides({ "services/a": "fixed" })).toThrow('services/a has "fixed"');
    expect(() => parseOverrides({ "../a": "ended" })).toThrow("../a is not a content id");
    expect(() => parseOverrides([])).toThrow("--overrides must be a JSON object");
  });
});

describe("review-report CLI", () => {
  const cli = fileURLToPath(new URL("../../scripts/verify/review-report.mjs", import.meta.url));

  it("writes the records file and the write-up sections", () => {
    fs.writeFileSync(path.join(dir, "queue.json"), JSON.stringify(queue));
    fs.writeFileSync(path.join(dir, "overrides.json"), JSON.stringify(overrides));
    const args = ["--run", "run", "--queue", "queue.json", "--overrides", "overrides.json", "--json", "out/records.json", "--md", "out/report.md"];
    const result = spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toBe("7 entries: records in out/records.json, write-up sections in out/report.md\n");
    const records = JSON.parse(fs.readFileSync(path.join(dir, "out/records.json"), "utf8"));
    expect(records).toHaveLength(7);
    expect(records[0]).toEqual({ id: "tools/d", reason: "changed", outcome: "unchanged", sourceUrl: "https://d.test/pricing", quote: "Pro plan $10" });
    expect(Object.keys(records[6])).toEqual(["id", "reason", "outcome", "sourceUrl", "quote"]);
    expect(fs.readFileSync(path.join(dir, "out/records.json"), "utf8")).toBe(recordsJson(mergeRun(readRun(path.join(dir, "run")), { queue, overrides: parseOverrides(overrides) })));
    expect(fs.readFileSync(path.join(dir, "out/report.md"), "utf8")).toBe(markdown);
  });

  it("works without a queue or overrides and requires both outputs", () => {
    const result = spawnSync(process.execPath, [cli, "--run", "run", "--json", "r.json", "--md", "r.md"], { cwd: dir, encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
    const report = fs.readFileSync(path.join(dir, "r.md"), "utf8");
    expect(report).toContain("- Outcomes (6 entries): 4 unchanged, 2 corrected.\n- Queue reasons: 6 no queue reason.\n\n");
    expect(report).toContain("- **services/c**: Removed the unsupported claim.");
    expect(spawnSync(process.execPath, [cli, "--run", "run", "--json", "r.json"], { cwd: dir, encoding: "utf8" }).status).toBe(2);
    expect(spawnSync(process.execPath, [cli, "--run", "run", "--json", "r.json", "--md", "r.md", "--extra", "x"], { cwd: dir, encoding: "utf8" }).status).toBe(2);
  });
});
