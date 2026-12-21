import type { AtlasEntry } from "@/types/content";

/** An entry whose provider's site has been down this many days leaves every listing until the site is back. */
export const HIDE_UNREACHABLE_AFTER_DAYS = 7;
const DAY_MS = 86_400_000;

type Reachability = Pick<AtlasEntry, "unreachableSince">;

/** The day the weekly review first found the provider's site down, or undefined while the site is reachable. */
export function unreachableSince(entry: Reachability): string | undefined {
  return entry.unreachableSince;
}

export function isUnreachable(entry: Reachability): boolean {
  return unreachableSince(entry) !== undefined;
}

/** True once the site has been unreachable for HIDE_UNREACHABLE_AFTER_DAYS or more. Pass the build time as `now`. */
export function isHiddenUnreachable(entry: Reachability, now: Date): boolean {
  const since = unreachableSince(entry);
  if (!since) return false;
  return (now.getTime() - Date.parse(`${since}T00:00:00Z`)) / DAY_MS >= HIDE_UNREACHABLE_AFTER_DAYS;
}

/** Whether an entry belongs in the live catalog: not ended, and not hidden because its provider's site is down. */
export function isListed(entry: Pick<AtlasEntry, "status" | "unreachableSince">, now: Date): boolean {
  return entry.status !== "ended" && !isHiddenUnreachable(entry, now);
}

export type CatalogSplit = {
  /** Every listing reads this: home, explorer, categories, providers, comparisons, search, exports. */
  catalog: AtlasEntry[];
  ended: AtlasEntry[];
  /** Not ended, but hidden while the provider's site is down. Their pages stay up. */
  unreachable: AtlasEntry[];
};

export function splitCatalog(entries: AtlasEntry[], now: Date): CatalogSplit {
  return {
    catalog: entries.filter((entry) => isListed(entry, now)),
    ended: entries.filter((entry) => entry.status === "ended"),
    unreachable: entries.filter((entry) => entry.status !== "ended" && isHiddenUnreachable(entry, now)),
  };
}
