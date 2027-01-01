import { describe, expect, it } from "vitest";

import { ContentError, normalizeListItem, parseEntry } from "@/lib/content-schema";

function baseData(): Record<string, unknown> {
  return {
    title: "Neon",
    description: "Serverless Postgres.",
    answer: "Neon has a free Postgres plan with a hard cap and no card.",
    provider: "Neon",
    domain: "database",
    tags: ["postgres"],
    freeTierDetails: {
      summary: "Free plan.",
      limits: ["0.5 GB storage"],
      resetPeriod: "none",
      freeTierType: "always-free",
      overageRisk: "none",
      hasHardCap: true,
      requiresCard: false,
    },
    whenToUse: "Small apps.",
    whenNotToUse: "Large apps.",
    productionReadiness: "side-project",
    lastUpdated: new Date("2024-06-09T00:00:00.000Z"),
    popularityScore: 8,
    usefulnessScore: 8,
    officialUrl: "https://neon.tech/",
  };
}

function problemsOf(data: Record<string, unknown>, now?: Date): string[] {
  try {
    parseEntry({ kind: "services", slug: "x", data, now });
  } catch (error) {
    if (error instanceof ContentError) return error.problems;
    throw error;
  }
  return [];
}

describe("normalizeListItem", () => {
  it("keeps text and strips bullet prefixes", () => {
    expect(normalizeListItem("• 5 GB storage")).toBe("5 GB storage");
    expect(normalizeListItem("  - 3 projects ")).toBe("3 projects");
  });

  it("turns a YAML key-value object back into text", () => {
    expect(normalizeListItem({ "WireGuard peers": 2 })).toBe("WireGuard peers: 2");
    expect(normalizeListItem({ Run: "npm i", Then: "deploy" })).toBe("Run: npm i; Then: deploy");
  });

  it("turns numbers into text", () => {
    expect(normalizeListItem(100)).toBe("100");
  });

  it("rejects empty values", () => {
    expect(() => normalizeListItem(null)).toThrow(TypeError);
  });
});

describe("parseEntry", () => {
  it("preserves explicitly unknown card and cap policies instead of inventing a boolean", () => {
    const entry = parseEntry({
      kind: "services",
      slug: "unpublished-policy",
      data: {
        ...baseData(),
        freeTierDetails: { ...(baseData().freeTierDetails as object), requiresCard: "unknown", hasHardCap: "unknown" },
      },
    });
    expect(entry.freeTierDetails).toMatchObject({ requiresCard: "unknown", hasHardCap: "unknown" });
  });

  it("does not turn missing card and cap evidence into confirmed no answers", () => {
    const details = { ...(baseData().freeTierDetails as Record<string, unknown>) };
    delete details.requiresCard;
    delete details.hasHardCap;
    const entry = parseEntry({ kind: "services", slug: "missing-policy", data: { ...baseData(), freeTierDetails: details } });
    expect(entry.freeTierDetails).toMatchObject({ requiresCard: "unknown", hasHardCap: "unknown" });
  });

  it.each([true, false])("keeps confirmed boolean policies (%s) compatible", (value) => {
    const entry = parseEntry({
      kind: "services",
      slug: "confirmed-policy",
      data: { ...baseData(), freeTierDetails: { ...(baseData().freeTierDetails as object), requiresCard: value, hasHardCap: value } },
    });
    expect(entry.freeTierDetails).toMatchObject({ requiresCard: value, hasHardCap: value });
  });

  it("rejects policy strings other than the explicit unknown value", () => {
    expect(problemsOf({
      ...baseData(),
      freeTierDetails: { ...(baseData().freeTierDetails as object), requiresCard: "false", hasHardCap: "maybe" },
    })).toEqual(expect.arrayContaining([
      expect.stringContaining("'freeTierDetails.requiresCard'"),
      expect.stringContaining("'freeTierDetails.hasHardCap'"),
    ]));
  });

  it("parses a valid entry and fills defaults for the new fields", () => {
    const entry = parseEntry({ kind: "services", slug: "neon", data: baseData() });
    expect(entry).toMatchObject({
      id: "services:neon",
      url: "/services/neon/",
      status: "active",
      changes: [],
      lastUpdated: "2024-06-09",
      sourceUrls: [],
    });
    expect(entry.lastVerified).toBeUndefined();
    expect(entry.freeTierDetails.caveats).toEqual([]);
    expect(entry.bestFor).toEqual([]);
  });

  it("reads the freshness fields and sorts changes newest first", () => {
    const entry = parseEntry({
      kind: "services",
      slug: "planetscale",
      data: {
        ...baseData(),
        status: "ended",
        lastVerified: "2026-09-25",
        pricingUrl: "https://planetscale.com/pricing",
        changes: [
          { date: "2023-01-01", kind: "changed", note: "Older." },
          { date: "2024-04-08", kind: "ended", note: "Hobby plan ended." },
        ],
      },
    });
    expect(entry.status).toBe("ended");
    expect(entry.lastVerified).toBe("2026-09-25");
    expect(entry.pricingUrl).toBe("https://planetscale.com/pricing");
    expect(entry.changes.map((change) => change.date)).toEqual(["2024-04-08", "2023-01-01"]);
  });

  it("reports every problem at once", () => {
    const problems = problemsOf({
      ...baseData(),
      domain: "space",
      lastVerified: "last week",
      freeTierDetails: { ...(baseData().freeTierDetails as object), limits: [null] },
    });
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining("'domain'"),
        expect.stringContaining("'lastVerified'"),
        expect.stringContaining("'freeTierDetails.limits[0]'"),
      ]),
    );
  });

  it("requires a reset period from the fixed list", () => {
    const withPeriod = (resetPeriod: unknown) => problemsOf({ ...baseData(), freeTierDetails: { ...(baseData().freeTierDetails as object), resetPeriod } });
    expect(withPeriod("daily")).toEqual([]);
    expect(withPeriod("unknown")).toEqual([]);
    for (const value of [undefined, "", "Monthly", "rolling 30 days"]) {
      expect(withPeriod(value)).toEqual(["'freeTierDetails.resetPeriod' must be one of: none, hourly, daily, weekly, monthly, unknown"]);
    }
  });

  it("keeps the credit type for credits that are given once", () => {
    const credit = (resetPeriod: string) => problemsOf({ ...baseData(), freeTierDetails: { ...(baseData().freeTierDetails as object), freeTierType: "credit", resetPeriod } });
    expect(credit("none")).toEqual([]);
    expect(credit("monthly")).toEqual([expect.stringContaining("a credit that renews is always-free")]);
  });

  it("requires at least one limit", () => {
    const problems = problemsOf({ ...baseData(), freeTierDetails: { ...(baseData().freeTierDetails as object), limits: [] } });
    expect(problems).toEqual([expect.stringContaining("'freeTierDetails.limits' needs at least one item")]);
  });

  it("requires the one-line answer", () => {
    const withoutAnswer = baseData();
    delete withoutAnswer.answer;
    expect(problemsOf(withoutAnswer)).toEqual([expect.stringContaining("'answer'")]);
    expect(problemsOf({ ...baseData(), answer: "  " })).toEqual([expect.stringContaining("'answer'")]);
  });

  it("treats a blank limit as no limit at all", () => {
    const problems = problemsOf({ ...baseData(), freeTierDetails: { ...(baseData().freeTierDetails as object), limits: [""] } });
    expect(problems).toEqual([expect.stringContaining("'freeTierDetails.limits' needs at least one item")]);
  });

  it("requires a change note and a check date when status is not active", () => {
    const problems = problemsOf({ ...baseData(), status: "changed" });
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining("needs at least one 'changes' item"),
        expect.stringContaining("needs 'lastVerified'"),
      ]),
    );
  });

  it("rejects a pricing URL that is not http(s)", () => {
    expect(problemsOf({ ...baseData(), pricingUrl: "javascript:alert(1)" })).toEqual([
      expect.stringContaining("'pricingUrl' must be an http(s) URL"),
    ]);
  });

  it("rejects an impossible date", () => {
    expect(problemsOf({ ...baseData(), lastVerified: "2024-02-30" })).toEqual([
      expect.stringContaining("'lastVerified' must be a date like 2026-09-25"),
    ]);
  });

  describe("unreachableSince", () => {
    const now = new Date("2026-12-08T15:00:00Z");
    const parse = (unreachableSince: unknown) => parseEntry({ kind: "services", slug: "neon", data: { ...baseData(), unreachableSince }, now });
    const problemsWith = (unreachableSince: unknown) => problemsOf({ ...baseData(), unreachableSince }, now);

    it("is optional", () => {
      expect(parse(undefined).unreachableSince).toBeUndefined();
      expect(parse("").unreachableSince).toBeUndefined();
    });

    it("reads a YAML date or a date string, up to and including today", () => {
      expect(parse(new Date("2026-12-01T00:00:00.000Z")).unreachableSince).toBe("2026-12-01");
      expect(parse("2026-12-08").unreachableSince).toBe("2026-12-08");
    });

    it("rejects text and impossible dates like the other date fields", () => {
      expect(problemsWith("last week")).toEqual(["'unreachableSince' must be a date like 2026-09-25"]);
      expect(problemsWith("2026-02-30")).toEqual(["'unreachableSince' must be a date like 2026-09-25"]);
    });

    it("rejects a date in the future", () => {
      expect(problemsWith("2026-12-09")).toEqual(["'unreachableSince' must not be in the future"]);
      expect(problemsWith(new Date("2027-01-01T00:00:00.000Z"))).toEqual(["'unreachableSince' must not be in the future"]);
    });
  });

  describe("ends", () => {
    const change = { status: "changed", lastVerified: "2026-12-08", changes: [{ date: "2026-12-08", kind: "changed", note: "Shutdown announced." }] };
    const parse = (ends: unknown) => parseEntry({ kind: "services", slug: "neon", data: { ...baseData(), ...change, ends } });

    it("reads a day, a month, or soon", () => {
      expect(parse(undefined).ends).toBeUndefined();
      expect(parse(new Date("2027-03-01T00:00:00.000Z")).ends).toBe("2027-03-01");
      expect(parse("2027-03-01").ends).toBe("2027-03-01");
      expect(parse("2027-04").ends).toBe("2027-04");
      expect(parse("soon").ends).toBe("soon");
    });

    it("rejects anything else", () => {
      for (const ends of ["2027-13", "2027-02-30", "April 2027", 2027]) {
        expect(problemsOf({ ...baseData(), ...change, ends })).toEqual(["'ends' must be a day like 2027-03-01, a month like 2027-04, or soon"]);
      }
    });

    it("needs a change note about the announcement", () => {
      expect(problemsOf({ ...baseData(), ends: "2027-04" })).toEqual(["'ends' needs 'status: changed' and a 'changes' item about the announcement"]);
    });
  });

  it("accepts numbers in optional text fields", () => {
    const entry = parseEntry({
      kind: "services",
      slug: "azure",
      data: { ...baseData(), freeTierDetails: { ...(baseData().freeTierDetails as object), monthlyCreditAmount: 200 } },
    });
    expect(entry.freeTierDetails.monthlyCreditAmount).toBe("200");
  });
});
