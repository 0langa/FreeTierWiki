import { describe, expect, it } from "vitest";

import { creditLabel, planDetail, planFacts, planLabel } from "@/lib/plan-type";
import type { FreeTierDetails } from "@/types/content";
import { makeEntry } from "../support/fixtures";

const details = (overrides: Partial<FreeTierDetails>): FreeTierDetails => ({ ...makeEntry().freeTierDetails, resetPeriod: "none", ...overrides });

describe("plan labels", () => {
  it.each([
    [{}, "Always free"],
    [{ resetPeriod: "hourly" }, "Always free, hourly quota"],
    [{ resetPeriod: "daily" }, "Always free, daily quota"],
    [{ resetPeriod: "weekly" }, "Always free, weekly quota"],
    [{ resetPeriod: "monthly" }, "Always free, monthly quota"],
    [{ resetPeriod: "unknown" }, "Always free, reset not confirmed"],
    [{ freeTierType: "credit", monthlyCreditAmount: "$100" }, "One-time credit, $100"],
    [{ freeTierType: "credit", monthlyCreditAmount: "From 100 requests" }, "One-time credit, from 100 requests"],
    [{ freeTierType: "trial", trialDays: 14 }, "Trial, 14 days"],
    [{ freeTierType: "trial" }, "Trial"],
    [{ freeTierType: "time-limited", resetPeriod: "monthly", trialDays: 365 }, "Time-limited, 12 months"],
  ] as Array<[Partial<FreeTierDetails>, string]>)("%o reads %s", (overrides, label) => {
    expect(planLabel(details(overrides))).toBe(label);
  });

  it("keeps a quota off offers that end: their length or amount matters more", () => {
    expect(planFacts(details({ freeTierType: "time-limited", resetPeriod: "monthly", trialDays: 365 }))).toEqual({ plan: "time-limited", quota: null, term: "12 months" });
  });

  it("ignores the paid plan's trial on an always-free plan", () => {
    expect(planDetail(planFacts(details({ trialDays: 30 })))).toBeUndefined();
  });

  it("says how a credit is given", () => {
    expect(creditLabel(details({ resetPeriod: "monthly", monthlyCreditAmount: "$5" }))).toBe("$5 monthly");
    expect(creditLabel(details({ freeTierType: "credit", monthlyCreditAmount: "250 submissions" }))).toBe("250 submissions one-time");
    expect(creditLabel(details({ freeTierType: "trial", monthlyCreditAmount: "$400" }))).toBe("$400");
    expect(creditLabel(details({ resetPeriod: "unknown", monthlyCreditAmount: "$5" }))).toBe("$5");
    expect(creditLabel(details({}))).toBeUndefined();
  });
});
