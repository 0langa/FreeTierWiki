import { describe, expect, it } from "vitest";

import { ContentError } from "@/lib/content-schema";
import { listContentFiles, readEntryFile } from "@/lib/content-files";
import type { AtlasEntry } from "@/types/content";
import { makeEntry } from "../support/fixtures";

function riskProblems(entry: AtlasEntry): string[] {
  const problems: string[] = [];
  const { requiresCard, overageRisk, hasHardCap, freeTierType, billingRiskNotes } = entry.freeTierDetails;
  // "none" means you cannot be billed, which is impossible with a card on file.
  if (overageRisk === "none" && requiresCard === true) problems.push(`${entry.id}: overageRisk none with requiresCard`);
  // A documented, cardless trial that never converts can stop dashboard access while collection continues.
  const manualTrial = freeTierType === "trial" && requiresCard === false && billingRiskNotes.some((note) =>
    /\b(?:never|does not) converts? to a paid subscription automatically\b/i.test(note));
  // Otherwise credits and trials need a confirmed stopping cap; always-free offers can have no paid overage.
  if (overageRisk === "none" && hasHardCap !== true && freeTierType !== "always-free" && !manualTrial) {
    problems.push(`${entry.id}: overageRisk none without a hard cap or an always-free plan`);
  }
  if (overageRisk === "high" && hasHardCap === true) problems.push(`${entry.id}: overageRisk high with hasHardCap`);
  return problems;
}

/** An amount per period, such as "100 emails/day". Prices, unlimited amounts and trials of a paid plan do not count. */
const REFILLS = /\d[^;.]*?(?:\/\s?(?:hour|day|week|month|mo)\b|\b(?:per|a|each|every) (?:calendar |billing )?(?:hour|day|week|month)\b)|\b(?:hourly|daily|weekly|monthly)\b[^;.]*\d/i;
const NOT_A_QUOTA = /[$€£]\s?\d|\d\s?[$€£]|\b(?:unlimited|paid|pro plan|trial)\b/i;

/** Plans where the only allowance that refills is an extra, so normal use has no quota. */
const EXTRAS_ONLY = new Set([
  "services:internet-nl", // the batch API, which needs an application
  "services:rocket-chat", // push notifications of a self-hosted edition
  "services:surge", // a publishing rate on every plan
  "tools:excalidraw", // AI requests
  "tools:openobserve-ai", // the self-hosted Enterprise edition
]);

/** Offers that end, by a provider that does not publish when. */
const NO_PUBLISHED_LENGTH = new Set(["services:azure-ai-video-indexer", "services:opencage", "services:reddit-data-api", "services:zoom-video-sdk", "tools:ipapi"]);

/** The plan label comes from structured fields, so they have to say what the limits next to it say. */
function planProblems(entry: AtlasEntry): string[] {
  if (entry.status === "ended") return [];
  const { freeTierType, resetPeriod, trialDays, monthlyCreditAmount, limits } = entry.freeTierDetails;
  if (freeTierType === "credit") return monthlyCreditAmount ? [] : [`${entry.id}: credit without monthlyCreditAmount`];
  if (freeTierType !== "always-free") return trialDays || NO_PUBLISHED_LENGTH.has(entry.id) ? [] : [`${entry.id}: ${freeTierType} without trialDays`];
  // Only the limits a list row shows: an allowance further down is a detail, and the label is about the plan.
  const refill = limits.slice(0, 3).find((limit) => REFILLS.test(limit) && !NOT_A_QUOTA.test(limit));
  return resetPeriod === "none" && refill && !EXTRAS_ONLY.has(entry.id) ? [`${entry.id}: resetPeriod is none, but a limit refills: "${refill}"`] : [];
}

describe("content files", () => {
  it("every file in content/ parses, and titles are unique", async () => {
    const files = await listContentFiles();
    expect(files.length).toBeGreaterThan(100);

    const problems: string[] = [];
    const titles = new Map<string, string>();
    for (const file of files) {
      try {
        const { entry } = await readEntryFile(file);
        const key = entry.title.toLowerCase();
        const other = titles.get(key);
        if (other) problems.push(`${entry.id}: same title as ${other}`);
        titles.set(key, entry.id);
      } catch (error) {
        problems.push(error instanceof ContentError ? error.message : `${file}: ${String(error)}`);
      }
    }

    expect(problems).toEqual([]);
  }, 60_000);

  it("risk and plan fields agree with each other", async () => {
    const problems: string[] = [];
    for (const file of await listContentFiles()) {
      const { entry } = await readEntryFile(file);
      problems.push(...riskProblems(entry));
    }
    expect(problems).toEqual([]);
  }, 60_000);

  it("plan labels agree with the limits the lists show", async () => {
    const problems: string[] = [];
    for (const file of await listContentFiles()) problems.push(...planProblems((await readEntryFile(file)).entry));
    expect(problems).toEqual([]);
  }, 60_000);

  it("finds a plan label that contradicts its entry", () => {
    const plan = (details: Partial<AtlasEntry["freeTierDetails"]>) => planProblems(makeEntry({ freeTierDetails: { ...makeEntry().freeTierDetails, ...details } }));
    expect(plan({ limits: ["3,000 emails/month"], resetPeriod: "monthly" })).toEqual([]);
    expect(plan({ limits: ["3,000 emails/month"], resetPeriod: "none" })).toEqual(['services:neon: resetPeriod is none, but a limit refills: "3,000 emails/month"']);
    expect(plan({ limits: ["Unlimited emails a month", "Pro costs $5 a month", "3 projects"], resetPeriod: "none" })).toEqual([]);
    expect(plan({ freeTierType: "trial", resetPeriod: "none" })).toEqual(["services:neon: trial without trialDays"]);
    expect(plan({ freeTierType: "credit", resetPeriod: "none" })).toEqual(["services:neon: credit without monthlyCreditAmount"]);
  });

  it("rejects no-risk trials whose stopping cap is unconfirmed", () => {
    const base = makeEntry();
    const trial = makeEntry({
      freeTierDetails: { ...base.freeTierDetails, freeTierType: "trial", hasHardCap: "unknown", overageRisk: "none" },
    });
    expect(riskProblems(trial)).toEqual(["services:neon: overageRisk none without a hard cap or an always-free plan"]);
    expect(riskProblems({ ...trial, freeTierDetails: { ...trial.freeTierDetails, hasHardCap: true } })).toEqual([]);
    expect(riskProblems({ ...trial, freeTierDetails: { ...trial.freeTierDetails, overageRisk: "low" } })).toEqual([]);
    const documented = { ...trial, freeTierDetails: { ...trial.freeTierDetails, billingRiskNotes: ["The trial never converts to a paid subscription automatically."] } };
    expect(riskProblems(documented)).toEqual([]);
    expect(riskProblems({ ...documented, freeTierDetails: { ...documented.freeTierDetails, requiresCard: "unknown" } })).not.toEqual([]);
  });

  it("every entry has real search tags", async () => {
    const problems: string[] = [];
    for (const file of await listContentFiles()) {
      const { entry } = await readEntryFile(file);
      // Tags only feed search; "misc" matched everything and helped nothing.
      if (entry.tags.length === 0) problems.push(`${entry.id}: no tags`);
      if (entry.tags.includes("misc")) problems.push(`${entry.id}: tag misc`);
    }
    expect(problems).toEqual([]);
  }, 60_000);
});
