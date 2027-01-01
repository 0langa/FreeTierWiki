import "server-only";

import { cache } from "react";

import { endIfPast } from "@/lib/announced-end";
import { splitCatalog } from "@/lib/availability";
import { BUILD_NOW } from "@/lib/build-info";
import { readRemovals } from "@/lib/changelog-file";
import { readComparisons, type Comparison } from "@/lib/comparisons-file";
import { CONTENT_DIR, listContentFiles, readEntryFile } from "@/lib/content-files";
import { readPopular, type Popular } from "@/lib/popular-file";
import { readChangesReport, type ChangesReport } from "@/lib/report-file";
import { providerGroups, type ProviderGroup } from "@/lib/providers";
import type { AtlasEntry, AtlasEntryWithBody, ContentKind, RemovalRecord } from "@/types/content";

async function load() {
  const files = await listContentFiles(CONTENT_DIR);
  const read = await Promise.all(files.map((file) => readEntryFile(file)));
  const loaded = read.map(({ entry, body }) => ({ entry: endIfPast(entry, BUILD_NOW), body }));
  const entries = loaded.map(({ entry }) => entry).sort((a, b) => a.title.localeCompare(b.title));
  // Unreachable entries hide after a week, counted from the build day like the freshness labels.
  const { catalog, ended, unreachable } = splitCatalog(entries, BUILD_NOW);
  const byPath = new Map<string, AtlasEntryWithBody>(
    loaded.map(({ entry, body }) => [`${entry.kind}/${entry.slug}`, { ...entry, body: { raw: body } }]),
  );
  const removals = await readRemovals();
  const comparisons = await readComparisons();
  const popular = await readPopular();
  const changesReport = await readChangesReport();
  const providers = providerGroups(catalog);
  return { entries, catalog, ended, unreachable, byPath, removals, comparisons, popular, providers, changesReport };
}

// Static export prerenders every entry page as its own render. React's `cache()`
// only dedupes calls within a single render — it does not share results across pages in the same
// build worker — so without memoization every page re-walks and re-parses all content files.
// That multiplies into thousands of concurrent file reads per worker and made local builds OOM.
// Content is static for the lifetime of a build/server process, so memoize per process in
// production; dev keeps the per-request `cache()` so editing content shows up without a restart.
let memoized: ReturnType<typeof load> | undefined;
const loadAll: () => ReturnType<typeof load> =
  process.env.NODE_ENV === "production" ? () => (memoized ??= load()) : cache(load);

/** Includes archived records for detail routes, changelogs and historical reports. */
export async function getAllEntries(): Promise<AtlasEntry[]> {
  return (await loadAll()).entries;
}

/** The live catalog: no ended offers, and no offers whose provider's site has been down for a week or more. */
export async function getCatalogEntries(): Promise<AtlasEntry[]> {
  return (await loadAll()).catalog;
}

export async function getEndedEntries(): Promise<AtlasEntry[]> {
  return (await loadAll()).ended;
}

/** Offers left out of the catalog because their provider's site has been down for a week or more. */
export async function getUnreachableEntries(): Promise<AtlasEntry[]> {
  return (await loadAll()).unreachable;
}

export async function getEntryWithBody(kind: ContentKind, slug: string): Promise<AtlasEntryWithBody | undefined> {
  return (await loadAll()).byPath.get(`${kind}/${slug}`);
}

export async function getRemovals(): Promise<RemovalRecord[]> {
  return (await loadAll()).removals;
}

export async function getComparisons(): Promise<Comparison[]> {
  return (await loadAll()).comparisons;
}

/** The weekly "most visited" list, or `undefined` until the job has run once. */
export async function getPopular(): Promise<Popular | undefined> {
  return (await loadAll()).popular;
}

export async function getComparison(slug: string): Promise<Comparison | undefined> {
  return (await loadAll()).comparisons.find((comparison) => comparison.slug === slug);
}

/** Providers with a page of their own (two or more entries). */
export async function getProviderGroups(): Promise<ProviderGroup[]> {
  return (await loadAll()).providers;
}

/** The dated "Free tiers that ended or changed" report: hand-checked provider events, each with a vendor source. */
export async function getChangesReport(): Promise<ChangesReport> {
  return (await loadAll()).changesReport;
}
