import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { checkQuotes, normalizeQuote, quoteFound, quoteFragments, recordQuotes } from "../../scripts/verify/lib/quotes.mjs";

describe("normalizeQuote", () => {
  it("ignores case, runs of whitespace and straight or curly quote marks", () => {
    expect(normalizeQuote("  The “Free”\n plan's\tLIMIT ")).toBe("the free plans limit");
    expect(normalizeQuote(`"Free" plan’s ‘limit’`)).toBe("free plans limit");
  });
});

describe("quoteFragments", () => {
  it("cuts a shortened quote at … or ... and keeps parts longer than three characters", () => {
    expect(quoteFragments("Up to 10 projects … no card required")).toEqual(["up to 10 projects", "no card required"]);
    expect(quoteFragments("Free plan... $0 ... 5 GB storage")).toEqual(["free plan", "5 gb storage"]);
    expect(quoteFragments("Yes")).toEqual(["yes"]);
    expect(quoteFragments("$0 … 5 GB")).toEqual(["5 gb"]);
    expect(quoteFragments("$0 … GB")).toEqual([]);
    expect(quoteFragments("  ")).toEqual([]);
  });
});

describe("quoteFound", () => {
  const pages = ["Pricing\nFree plan: up to 10 projects.\nNo card   required.", "Docs: the API returns 429 after 60 requests"].map(normalizeQuote);

  it("finds a quote across line breaks, case and quote-mark differences", () => {
    expect(quoteFound("free PLAN: up to 10 “projects”", pages)).toBe(true);
    expect(quoteFound("The API returns 429", pages)).toBe(true);
    expect(quoteFound("up to 20 projects", pages)).toBe(false);
  });

  it("needs every part of a shortened quote on one page", () => {
    expect(quoteFound("Free plan … no card required", pages)).toBe(true);
    expect(quoteFound("Free plan … returns 429", pages)).toBe(false);
    expect(quoteFound("Free plan … unlimited seats", pages)).toBe(false);
  });

  it("never passes a quote with nothing to look for", () => {
    expect(quoteFound("Pricing … GB", [normalizeQuote("Pricing in GB")])).toBe(true);
    expect(quoteFound("$0 … GB", [normalizeQuote("$0 in GB")])).toBe(false);
    expect(quoteFound("anything", [])).toBe(false);
  });
});

describe("checkQuotes", () => {
  it("checks each record's quote and finding quotes against that entry's pages", () => {
    expect(recordQuotes({ quote: "a", findings: [{ quote: "b" }, { quote: "" }, {}, null] })).toEqual(["a", "b"]);
    const pages: Record<string, string[]> = { "services/a": ["Free plan includes 5 GB"], "services/b": ["Starter $19 /month"] };
    const records = [
      { id: "services/a", quote: "includes 5 GB", findings: [{ quote: "includes 6 GB" }] },
      { id: "services/b", quote: "", findings: [{ quote: "Starter $19 /month" }] },
      { id: "tools/c", quote: "Free forever" },
    ];
    const read: string[] = [];
    const result = checkQuotes(records, (id) => { read.push(id); return pages[id]; });
    expect(result).toEqual({
      found: 2,
      missing: [{ id: "services/a", quote: "includes 6 GB" }, { id: "tools/c", quote: "Free forever" }],
      noEvidence: ["tools/c"],
    });
    expect(read).toEqual(["services/a", "services/b", "tools/c"]);
  });
});

describe("check-quotes CLI", () => {
  const cli = fileURLToPath(new URL("../../scripts/verify/check-quotes.mjs", import.meta.url));

  it("prints the counts and each missing quote, and fails when one is missing", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "freetier-quotes-"));
    try {
      const evidence = path.join(dir, "development/verify/deepen/evidence");
      fs.mkdirSync(evidence, { recursive: true });
      const page = { url: "https://a.test/pricing", status: 200, fetchedAt: "2026-12-07T10:00:00Z", via: "fetch", text: "Free plan\nUp to 3 seats, no card required." };
      fs.writeFileSync(path.join(evidence, "services__a.json"), JSON.stringify({ id: "services/a", pages: [page] }));
      fs.writeFileSync(path.join(dir, "reader-1.json"), JSON.stringify([{ id: "services/a", outcome: "unchanged", quote: "up to 3 seats", findings: [] }]));
      fs.writeFileSync(path.join(dir, "verify-1.json"), JSON.stringify([{ id: "services/a", finalOutcome: "corrected", quote: "Free plan … no card required", findings: [{ verdict: "confirmed", quote: "Up to 5 seats" }] }]));

      const failed = spawnSync(process.execPath, [cli, "reader-1.json", "verify-1.json"], { cwd: dir, encoding: "utf8" });
      expect(failed.status).toBe(1);
      expect(failed.stdout).toBe("2 found, 1 missing\nservices/a: Up to 5 seats\n");

      const passed = spawnSync(process.execPath, [cli, "reader-1.json"], { cwd: dir, encoding: "utf8" });
      expect(passed.status, passed.stderr).toBe(0);
      expect(passed.stdout).toBe("1 found, 0 missing\n");

      fs.writeFileSync(path.join(dir, "audit-1.json"), JSON.stringify([{ id: "tools/b", outcome: "unchanged", quote: "Free" }]));
      const noEvidence = spawnSync(process.execPath, [cli, "audit-1.json"], { cwd: dir, encoding: "utf8" });
      expect(noEvidence.status).toBe(1);
      expect(noEvidence.stdout).toContain("0 found, 1 missing\ntools/b: Free\nNo stored evidence for tools/b.");

      expect(spawnSync(process.execPath, [cli], { cwd: dir, encoding: "utf8" }).status).toBe(2);
      fs.writeFileSync(path.join(dir, "bad.json"), JSON.stringify([{ quote: "no id" }]));
      const bad = spawnSync(process.execPath, [cli, "bad.json"], { cwd: dir, encoding: "utf8" });
      expect(bad.status).not.toBe(0);
      expect(bad.stderr).toContain("record 1 has no valid content id");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
