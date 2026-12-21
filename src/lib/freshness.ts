import type { AtlasEntry } from "@/types/content";

export const STALE_AFTER_DAYS = 90;
const DAY_MS = 86_400_000;

export type Freshness =
  | { state: "checked" | "stale" | "imported"; date: string }
  | { state: "unconfirmed"; attempted: string }
  | { state: "ended"; date?: string };

export type FreshnessState = Freshness["state"];

export function pendingCheck(entry: Pick<AtlasEntry, "lastVerified" | "lastCheckAttempt" | "status">): string | undefined {
  const attempt = entry.lastCheckAttempt;
  return entry.status !== "ended" && attempt && (!entry.lastVerified || attempt > entry.lastVerified) ? attempt : undefined;
}

export function getFreshness(
  entry: Pick<AtlasEntry, "status" | "lastVerified" | "lastUpdated" | "lastCheckAttempt">,
  now: Date,
): Freshness {
  if (entry.status === "ended") return entry.lastVerified ? { state: "ended", date: entry.lastVerified } : { state: "ended" };
  const attempted = pendingCheck(entry);
  if (attempted) return { state: "unconfirmed", attempted };
  if (entry.lastVerified) {
    const ageDays = (now.getTime() - Date.parse(`${entry.lastVerified}T00:00:00Z`)) / DAY_MS;
    return { state: ageDays <= STALE_AFTER_DAYS ? "checked" : "stale", date: entry.lastVerified };
  }
  return { state: "imported", date: entry.lastUpdated };
}

export function freshnessDate(freshness: Freshness): string | undefined {
  return "date" in freshness ? freshness.date : undefined;
}
