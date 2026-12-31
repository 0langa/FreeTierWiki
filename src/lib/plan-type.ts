import { FREE_TIER_TYPE_LABELS } from "@/lib/content";
import { dayLabel } from "@/lib/format";
import type { FreeTierDetails, FreeTierType, ResetPeriod } from "@/types/content";

/** The plan label's data, small enough to ship with every list row. */
export type PlanFacts = {
  plan: FreeTierType;
  /** How often an always-free plan's quota refills. Null on offers that end, where `term` says what matters. */
  quota: ResetPeriod | null;
  /** What ends an offer: "14 days", "12 months", "$100". Null when the provider does not publish it. */
  term: string | null;
};

const QUOTA_DETAIL: Record<ResetPeriod, string | undefined> = {
  none: undefined,
  hourly: "Hourly quota",
  daily: "Daily quota",
  weekly: "Weekly quota",
  monthly: "Monthly quota",
  unknown: "Reset not confirmed",
};

function offerTerm({ freeTierType, trialDays, monthlyCreditAmount }: FreeTierDetails): string | null {
  if (freeTierType === "credit") return monthlyCreditAmount ?? null;
  return trialDays ? dayLabel(trialDays) : null;
}

export function planFacts(details: FreeTierDetails): PlanFacts {
  const ongoing = details.freeTierType === "always-free";
  return {
    plan: details.freeTierType,
    quota: ongoing ? details.resetPeriod : null,
    term: ongoing ? null : offerTerm(details),
  };
}

/** The second half of the label. Undefined on an always-free plan without a quota: nothing on it runs out. */
export function planDetail({ quota, term }: PlanFacts): string | undefined {
  return term ?? (quota ? QUOTA_DETAIL[quota] : undefined);
}

/** The whole label as text: "Always free, monthly quota", "Trial, 14 days", "One-time credit, $100". */
export function planLabel(details: FreeTierDetails): string {
  const detail = planDetail(planFacts(details));
  const label = FREE_TIER_TYPE_LABELS[details.freeTierType];
  return detail ? `${label}, ${detail.charAt(0).toLowerCase()}${detail.slice(1)}` : label;
}

/** A credit with how it is given: "$5 monthly", "$100 one-time". The amount alone when it is part of a trial. */
export function creditLabel({ freeTierType, resetPeriod, monthlyCreditAmount }: FreeTierDetails): string | undefined {
  if (!monthlyCreditAmount) return undefined;
  if (freeTierType === "credit") return `${monthlyCreditAmount} one-time`;
  const renews = freeTierType === "always-free" && resetPeriod !== "none" && resetPeriod !== "unknown";
  return renews ? `${monthlyCreditAmount} ${resetPeriod}` : monthlyCreditAmount;
}
