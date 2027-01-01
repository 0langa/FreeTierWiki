export const CONTENT_KINDS = ["services", "tools"] as const;
export type ContentKind = (typeof CONTENT_KINDS)[number];

export const DOMAINS = [
  "hosting",
  "compute",
  "database",
  "storage",
  "auth",
  "messaging",
  "observability",
  "ai",
  "devops",
  "security",
  "networking",
  "collaboration",
  "forms",
  "localization",
  "documents",
  "apis",
  "scraping",
  "automation",
  "learning",
  "design",
  "analytics",
  "other",
] as const;
export type Domain = (typeof DOMAINS)[number];

/** How the free offer ends, if it does. A credit is one-time; one that renews belongs to an always-free plan. */
export const FREE_TIER_TYPES = ["always-free", "credit", "trial", "time-limited"] as const;
export type FreeTierType = (typeof FREE_TIER_TYPES)[number];

/**
 * How often the quota refills that normal use draws down. "none" is a plan without one: fixed limits, such as a
 * number of projects, or no limits. "unknown" is a quota whose reset the provider does not publish.
 */
export const RESET_PERIODS = ["none", "hourly", "daily", "weekly", "monthly", "unknown"] as const;
export type ResetPeriod = (typeof RESET_PERIODS)[number];

export const OVERAGE_RISKS = ["none", "low", "medium", "high"] as const;
export type OverageRisk = (typeof OVERAGE_RISKS)[number];

export const PRODUCTION_READINESS_LEVELS = ["prototype", "side-project", "production-light", "production-ready"] as const;
export type ProductionReadiness = (typeof PRODUCTION_READINESS_LEVELS)[number];

export const ENTRY_STATUSES = ["active", "changed", "ended"] as const;
export type EntryStatus = (typeof ENTRY_STATUSES)[number];

export const CHANGE_KINDS = ["ended", "changed", "new"] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

export type EntryChange = {
  date: string;
  kind: ChangeKind;
  note: string;
};

export type ChangelogKind = ChangeKind | "removed";

/** An entry that was deleted from the catalog, kept in content/changelog.json so the changelog still shows it. */
export type RemovalRecord = {
  date: string;
  kind: "removed";
  title: string;
  category: Domain;
  note: string;
};

/** An official-source policy answer; unknown is neither a confirmed yes nor a confirmed no. */
export type PolicyConfirmation = boolean | "unknown";

export type FreeTierDetails = {
  summary: string;
  limits: string[];
  caveats: string[];
  resetPeriod: ResetPeriod;
  requiresCard: PolicyConfirmation;
  freeTierType: FreeTierType;
  hasHardCap: PolicyConfirmation;
  overageRisk: OverageRisk;
  billingRiskNotes: string[];
  /** How long a trial, a time-limited offer, or an expiring credit lasts. On an always-free plan, the separate trial of a paid one. */
  trialDays?: number;
  /** A credit in short form, such as "$5" or "250 submissions". Monthly on an always-free plan, otherwise given once. */
  monthlyCreditAmount?: string;
};

export type AtlasEntry = {
  id: string;
  kind: ContentKind;
  slug: string;
  url: string;

  title: string;
  description: string;
  /** One sentence: is it free, what you get, and whether it can bill you. */
  answer: string;
  provider: string;
  domain: Domain;
  tags: string[];
  freeTierDetails: FreeTierDetails;
  whenToUse: string;
  whenNotToUse: string;
  quickstartSteps: string[];
  bestFor: string[];
  avoidIf: string[];
  productionReadiness: ProductionReadiness;
  lastUpdated: string;
  popularityScore: number;
  usefulnessScore: number;
  officialUrl?: string;
  docsUrl?: string;
  sourceUrls: string[];

  status: EntryStatus;
  lastVerified?: string;
  /** Most recent inconclusive review. Never advances lastVerified. */
  lastCheckAttempt?: string;
  pricingUrl?: string;
  /** Day the weekly review first found the provider's site down. Cleared once the site is back. */
  unreachableSince?: string;
  /** When the whole free offer ends, as the provider announced it: a day, a month (`2027-04`), or `soon` without a date. */
  ends?: string;
  changes: EntryChange[];
};

export type AtlasEntryWithBody = AtlasEntry & {
  body: {
    raw: string;
  };
};

export type SearchRecord = {
  id: string;
  url: string;
  title: string;
  provider: string;
  domain: Domain;
  description: string;
  tags: string[];
};
