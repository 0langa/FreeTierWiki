import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

import { HASH_VERSION } from "../../scripts/verify/lib/source-snapshot.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const cli = path.join(root, "scripts/verify/acknowledge-freshness.mjs");
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "freetier-ack-"));
  fs.mkdirSync(path.join(dir, "content/services"), { recursive: true });
  const entry = "---\ntitle: A\nlastVerified: 2026-10-21\n---\nA\n";
  fs.writeFileSync(path.join(dir, "content/services/a.mdx"), entry);
  fs.writeFileSync(path.join(dir, "content/services/b.mdx"), entry);
  const source = { state: "ok", hash: "h1", hashVersion: HASH_VERSION, markupHash: "m1", url: "https://a.test/pricing", checkedAt: "2026-10-21T20:00:00Z", changedAt: "2026-10-21T20:00:00Z", failures: 0, flaps: 0 };
  const baseline = { updatedAt: source.checkedAt, entries: { "services/a": source, "services/b": source } };
  fs.writeFileSync(path.join(dir, "hashes.json"), JSON.stringify(baseline));
  return { dir, baseline, source, entry };
}
function run(dir: string, ...args: string[]) {
  return spawnSync(process.execPath, [cli, "--hashes", "hashes.json", ...args], { cwd: dir, encoding: "utf8" });
}
it("acknowledges only explicitly selected current readable sources and leaves content untouched", () => {
  const f = fixture();
  try {
    const result = run(f.dir, "--ids", "services/a");
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toBe("");
    const after = JSON.parse(fs.readFileSync(path.join(f.dir, "hashes.json"), "utf8"));
    expect(after.entries["services/a"].reviewedFingerprint).toMatchObject({ hash: "h1", hashVersion: HASH_VERSION, markupHash: "m1", url: "a.test/pricing", verificationDate: "2026-10-21", acknowledgedAt: expect.any(String) });
    expect(after.entries["services/b"]).toEqual(f.source);
    expect(fs.readFileSync(path.join(f.dir, "content/services/a.mdx"), "utf8")).toBe(f.entry);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});
it("records the price-line hash, so a later change elsewhere on the pages keeps the review current", () => {
  const f = fixture();
  try {
    const file = path.join(f.dir, "hashes.json");
    fs.writeFileSync(file, JSON.stringify({ ...f.baseline, entries: { ...f.baseline.entries, "services/a": { ...f.source, priceHash: "p1" } } }));
    const result = run(f.dir, "--ids", "services/a");
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(fs.readFileSync(file, "utf8")).entries["services/a"].reviewedFingerprint).toMatchObject({ hash: "h1", markupHash: "m1", priceHash: "p1" });
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});
it("accepts explicit JSON ID and review-result arrays", () => {
  const f = fixture();
  try {
    for (const ids of [["services/a"], [{ id: "services/a", resolution: "qualified" }]]) {
      fs.writeFileSync(path.join(f.dir, "ids.json"), JSON.stringify(ids));
      const result = run(f.dir, "--ids-file", "ids.json");
      expect(result.status, result.stderr).toBe(0);
    }
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});
it("rejects missing, empty or invalid IDs and invalidates no other record on a failed batch", () => {
  const f = fixture();
  try {
    for (const args of [[], ["--ids", ""], ["--ids", "services/a,services/missing"], ["--ids", "../a"]]) {
      const before = fs.readFileSync(path.join(f.dir, "hashes.json"), "utf8");
      const result = run(f.dir, ...args);
      expect(result.status).not.toBe(0);
      expect(fs.readFileSync(path.join(f.dir, "hashes.json"), "utf8")).toBe(before);
    }
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});
it("rejects unreadable, incomplete, legacy or unreviewed revisions before writing", () => {
  const f = fixture();
  try {
    for (const change of [{ state: "blocked" }, { hash: undefined }, { hash: 12 }, { markupHash: undefined }, { markupHash: {} }, { hashVersion: 1 }, { hashVersion: HASH_VERSION + 1 }, { url: undefined }, { url: "https://" }, { changedAt: "2026-10-22T12:00:00Z" }]) {
      const baseline = { ...f.baseline, entries: { ...f.baseline.entries, "services/a": { ...f.source, ...change } } };
      const file = path.join(f.dir, "hashes.json");
      fs.writeFileSync(file, JSON.stringify(baseline));
      const before = fs.readFileSync(file, "utf8");
      const result = run(f.dir, "--ids", "services/a");
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("changedAt" in change ? "lastVerified must record" : "acknowledgement needs");
      expect(fs.readFileSync(file, "utf8")).toBe(before);
    }
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});
it("requires a recorded source-comparison date and rejects malformed JSON ID batches", () => {
  const f = fixture();
  try {
    const file = path.join(f.dir, "hashes.json"), before = fs.readFileSync(file, "utf8");
    for (const value of [[], {}, [null], [{ noId: "services/a" }]]) {
      fs.writeFileSync(path.join(f.dir, "ids.json"), JSON.stringify(value));
      expect(run(f.dir, "--ids-file", "ids.json").status).not.toBe(0);
      expect(fs.readFileSync(file, "utf8")).toBe(before);
    }
    fs.writeFileSync(path.join(f.dir, "content/services/a.mdx"), "---\ntitle: A\n---\nA\n");
    const result = run(f.dir, "--ids", "services/a");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("lastVerified must record");
    expect(fs.readFileSync(file, "utf8")).toBe(before);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});
it("with --skip-refused acknowledges every valid ID and lists each refused one with its reason", () => {
  const f = fixture();
  try {
    const file = path.join(f.dir, "hashes.json");
    fs.writeFileSync(file, JSON.stringify({ ...f.baseline, entries: { ...f.baseline.entries, "services/b": { ...f.source, state: "blocked" } } }));
    const ids = ["services/a", { id: "services/b", outcome: "corrected" }, "services/missing", "../a", { noId: "services/a" }, "services/a"];
    fs.writeFileSync(path.join(f.dir, "ids.json"), JSON.stringify(ids));
    const result = run(f.dir, "--ids-file", "ids.json", "--skip-refused");
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toBe([
      "Acknowledged 1 of 5 IDs.",
      "Refused 4:",
      `- services/b: acknowledgement needs a current readable v2 or v${HASH_VERSION} source fingerprint; scan the source first`,
      "- services/missing: Unknown content id",
      "- ../a: not a valid content ID",
      "- (missing id): not a valid content ID",
      "",
    ].join("\n"));
    const after = JSON.parse(fs.readFileSync(file, "utf8"));
    expect(after.entries["services/a"].reviewedFingerprint).toMatchObject({ hash: "h1", verificationDate: "2026-10-21" });
    expect(after.entries["services/b"]).toEqual({ ...f.source, state: "blocked" });
    expect(fs.readFileSync(path.join(f.dir, "content/services/a.mdx"), "utf8")).toBe(f.entry);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});
it("with --skip-refused fails and writes nothing only when every ID is refused", () => {
  const f = fixture();
  try {
    const file = path.join(f.dir, "hashes.json");
    fs.writeFileSync(file, JSON.stringify({ ...f.baseline, entries: { ...f.baseline.entries, "services/b": { ...f.source, changedAt: "2026-10-22T12:00:00Z" } } }));
    const before = fs.readFileSync(file, "utf8");
    const result = run(f.dir, "--skip-refused", "--ids", "services/b,services/missing");
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("Acknowledged 0 of 2 IDs.\nRefused 2:\n- services/b: lastVerified must record a source comparison on or after 2026-10-22\n- services/missing: Unknown content id\n");
    expect(result.stderr).toContain("Every ID was refused");
    expect(fs.readFileSync(file, "utf8")).toBe(before);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});
it("with --skip-refused accepts an empty list, while a mixed batch without the flag still fails", () => {
  const f = fixture();
  try {
    const file = path.join(f.dir, "hashes.json"), before = fs.readFileSync(file, "utf8");
    fs.writeFileSync(path.join(f.dir, "ids.json"), "[]");
    const empty = run(f.dir, "--ids-file", "ids.json", "--skip-refused");
    expect(empty.status, empty.stderr).toBe(0);
    expect(empty.stdout).toBe("Nothing to acknowledge: the ID list is empty.\n");
    expect(run(f.dir, "--ids-file", "ids.json").status).not.toBe(0);
    const mixed = run(f.dir, "--ids", "services/a,services/missing");
    expect(mixed.status).not.toBe(0);
    expect(mixed.stderr).toContain("Unknown content id: services/missing");
    expect(fs.readFileSync(file, "utf8")).toBe(before);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});
