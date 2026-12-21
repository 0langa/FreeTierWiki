import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { setEntryDates } from "../../scripts/verify/lib/entry-dates.mjs";

describe("setEntryDates", () => {
  const entry = "---\ntitle: A\ndescription: >-\n  lastVerified: 2020-01-01 in a folded string\nlastUpdated: 2026-10-01\nlastVerified: 2026-11-02\nstatus: active\n---\nBody with\nlastVerified: 2020-01-01\n";

  it("changes only the lastVerified line", () => {
    expect(setEntryDates(entry, "2026-12-08")).toEqual({
      text: entry.replace("lastVerified: 2026-11-02", "lastVerified: 2026-12-08"),
      before: { lastVerified: "2026-11-02", lastUpdated: "2026-10-01" },
    });
  });

  it("also sets lastUpdated with updated, including a timestamp value", () => {
    expect(setEntryDates(entry, "2026-12-08", { updated: true }).text)
      .toBe(entry.replace("lastUpdated: 2026-10-01", "lastUpdated: 2026-12-08").replace("lastVerified: 2026-11-02", "lastVerified: 2026-12-08"));
    const timestamp = "---\nlastUpdated: 2026-10-21T00:00:00.000Z\nlastVerified: 2026-10-21\n---\n";
    expect(setEntryDates(timestamp, "2026-12-08", { updated: true }).text).toBe("---\nlastUpdated: 2026-12-08\nlastVerified: 2026-12-08\n---\n");
  });

  it("keeps quotes, spacing and Windows line endings", () => {
    const text = "---\r\ntitle: A\r\nlastUpdated:  '2026-10-01'\r\nlastVerified: \"2026-11-02\"\r\n---\r\nBody\r\n";
    expect(setEntryDates(text, "2026-12-08", { updated: true }).text)
      .toBe("---\r\ntitle: A\r\nlastUpdated:  '2026-12-08'\r\nlastVerified: \"2026-12-08\"\r\n---\r\nBody\r\n");
  });

  it("adds a missing lastVerified line after lastUpdated", () => {
    expect(setEntryDates("---\ntitle: A\nlastUpdated: 2026-10-01\nstatus: active\n---\nBody\n", "2026-12-08").text)
      .toBe("---\ntitle: A\nlastUpdated: 2026-10-01\nlastVerified: 2026-12-08\nstatus: active\n---\nBody\n");
    expect(setEntryDates("---\r\nlastUpdated: 2026-10-01\r\n---\r\n", "2026-12-08", { updated: true }).text)
      .toBe("---\r\nlastUpdated: 2026-12-08\r\nlastVerified: 2026-12-08\r\n---\r\n");
  });

  it("refuses files it cannot edit line by line", () => {
    expect(() => setEntryDates("title: A\nlastVerified: 2026-10-01\n", "2026-12-08")).toThrow("no frontmatter");
    expect(() => setEntryDates("---\ntitle: A\nlastVerified: 2026-10-01\n", "2026-12-08")).toThrow("no frontmatter");
    expect(() => setEntryDates("---\nlastVerified: 2026-10-01\nlastVerified: 2026-10-02\n---\n", "2026-12-08")).toThrow("appears 2 times");
    expect(() => setEntryDates("---\nlastVerified: null\nlastUpdated: 2026-10-01\n---\n", "2026-12-08")).toThrow("not a single date");
    expect(() => setEntryDates("---\nlastVerified: 2026-10-01 # checked\n---\n", "2026-12-08")).toThrow("not a single date");
    expect(() => setEntryDates("---\ntitle: A\n---\n", "2026-12-08")).toThrow("no lastUpdated line");
    expect(() => setEntryDates("---\nlastVerified: 2026-10-01\n---\n", "2026-12-08", { updated: true })).toThrow("no lastUpdated line");
  });
});

describe("mark-verified CLI", () => {
  const cli = fileURLToPath(new URL("../../scripts/verify/mark-verified.mjs", import.meta.url));
  const a = "---\ntitle: A\nlastUpdated: 2026-10-01\nlastVerified: 2026-11-02\n---\nA\n";
  const b = "---\ntitle: B\nlastUpdated: '2026-10-01'\n---\nB\n";
  const fixture = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "freetier-mark-"));
    fs.mkdirSync(path.join(dir, "content/services"), { recursive: true });
    fs.mkdirSync(path.join(dir, "content/tools"), { recursive: true });
    fs.writeFileSync(path.join(dir, "content/services/a.mdx"), a);
    fs.writeFileSync(path.join(dir, "content/tools/b.mdx"), b);
    return dir;
  };
  const run = (dir: string, ...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: "utf8" });
  const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, "content", file), "utf8");

  it("sets the dates on the listed entries from --ids or an --ids-file of records", () => {
    const dir = fixture();
    try {
      const first = run(dir, "--ids", "services/a, tools/b", "--date", "2026-12-08");
      expect(first.status, first.stderr).toBe(0);
      expect(first.stdout).toBe("Set lastVerified to 2026-12-08 on 2 entries (2 files changed).\n");
      expect(read(dir, "services/a.mdx")).toBe(a.replace("2026-11-02", "2026-12-08"));
      expect(read(dir, "tools/b.mdx")).toBe("---\ntitle: B\nlastUpdated: '2026-10-01'\nlastVerified: 2026-12-08\n---\nB\n");

      fs.writeFileSync(path.join(dir, "records.json"), JSON.stringify([{ id: "services/a", outcome: "corrected" }, "tools/b", "services/a"]));
      const second = run(dir, "--ids-file", "records.json", "--date", "2026-12-09", "--updated");
      expect(second.status, second.stderr).toBe(0);
      expect(second.stdout).toBe("Set lastVerified and lastUpdated to 2026-12-09 on 2 entries (2 files changed).\n");
      expect(read(dir, "services/a.mdx")).toBe("---\ntitle: A\nlastUpdated: 2026-12-09\nlastVerified: 2026-12-09\n---\nA\n");
      expect(read(dir, "tools/b.mdx")).toBe("---\ntitle: B\nlastUpdated: '2026-12-09'\nlastVerified: 2026-12-09\n---\nB\n");

      const back = run(dir, "--ids", "services/a", "--date", "2026-12-01");
      expect(back.stdout).toBe("Set lastVerified to 2026-12-01 on 1 entry (1 file changed).\nNote: services/a moved lastVerified back from 2026-12-09.\n");
      const same = run(dir, "--ids", "services/a", "--date", "2026-12-01");
      expect(same.stdout).toBe("Set lastVerified to 2026-12-01 on 1 entry (0 files changed).\n");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails on unknown or malformed IDs and bad arguments before writing anything", () => {
    const dir = fixture();
    try {
      const unknown = run(dir, "--ids", "services/a,services/missing", "--date", "2026-12-08");
      expect(unknown.status).not.toBe(0);
      expect(unknown.stderr).toContain("Unknown content IDs: services/missing");
      fs.writeFileSync(path.join(dir, "ids.json"), JSON.stringify(["services/a", { noId: true }, "../a"]));
      const malformed = run(dir, "--ids-file", "ids.json", "--date", "2026-12-08");
      expect(malformed.status).not.toBe(0);
      expect(malformed.stderr).toContain('Not content IDs: (missing id), "../a"');
      fs.writeFileSync(path.join(dir, "content/tools/b.mdx"), "---\ntitle: B\n---\nB\n");
      const noDate = run(dir, "--ids", "services/a,tools/b", "--date", "2026-12-08");
      expect(noDate.status).not.toBe(0);
      expect(noDate.stderr).toContain("tools/b: no lastUpdated line");
      for (const args of [[], ["--ids", "services/a"], ["--ids", "services/a", "--date", "2026-02-30"], ["--ids", "services/a", "--ids-file", "ids.json", "--date", "2026-12-08"], ["--ids", "services/a", "--date", "2026-12-08", "--force"]]) {
        expect(run(dir, ...args).status).toBe(2);
      }
      expect(read(dir, "services/a.mdx")).toBe(a);
      fs.writeFileSync(path.join(dir, "ids.json"), "[]");
      expect(run(dir, "--ids-file", "ids.json", "--date", "2026-12-08").stdout).toBe("No IDs given; nothing changed.\n");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
