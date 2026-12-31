import { CONTENT_KINDS, DOMAINS } from "@/types/content";
import type {
  ContentKind,
  Domain,
  FreeTierType,
  OverageRisk,
  ProductionReadiness,
  ResetPeriod,
} from "@/types/content";

export const KIND_LABELS: Record<ContentKind, string> = {
  services: "Services",
  tools: "Tools",
};

export const DOMAIN_LABELS: Record<Domain, string> = {
  hosting: "Hosting",
  compute: "Compute",
  database: "Database",
  storage: "Storage",
  auth: "Auth",
  messaging: "Messaging",
  observability: "Observability",
  ai: "AI",
  devops: "DevOps & CI",
  security: "Security",
  networking: "Networking",
  collaboration: "Collaboration",
  forms: "Forms",
  localization: "Localization",
  documents: "Documents & PDF",
  apis: "APIs & data",
  scraping: "Scraping",
  automation: "Automation & webhooks",
  learning: "Learning",
  design: "Design",
  analytics: "Analytics",
  other: "Other",
};

/** A category label inside a sentence: "database" and "documents & PDF", while "AI", "APIs & data" and "DevOps & CI" keep their capitals. */
export function domainPhrase(domain: Domain): string {
  const label = DOMAIN_LABELS[domain];
  return /^[A-Z][a-z]+\b/.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label;
}

export const FREE_TIER_TYPE_LABELS: Record<FreeTierType, string> = {
  "always-free": "Always free",
  "time-limited": "Time-limited",
  credit: "One-time credit",
  trial: "Trial",
};

export const RESET_PERIOD_LABELS: Record<ResetPeriod, string> = {
  none: "No usage quota",
  hourly: "Hourly",
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  unknown: "Not confirmed",
};

export const OVERAGE_RISK_LABELS: Record<OverageRisk, string> = {
  none: "None",
  low: "Low",
  medium: "Medium",
  high: "High",
};

export const PRODUCTION_READINESS_LABELS: Record<ProductionReadiness, string> = {
  prototype: "Prototype",
  "side-project": "Side project",
  "production-light": "Production light",
  "production-ready": "Production ready",
};

export function isContentKind(value: string): value is ContentKind {
  return (CONTENT_KINDS as readonly string[]).includes(value);
}

export function isDomain(value: string): value is Domain {
  return (DOMAINS as readonly string[]).includes(value);
}
