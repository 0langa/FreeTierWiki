import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET as entriesRoute } from "@/app/api/v1/entries.json/route";
import { GET as explorerRoute } from "@/app/data/explorer.json/route";
import { GET as searchRoute } from "@/app/data/search.json/route";
import EndedOffersPage from "@/app/ended-offers/page";
import { GET as llmsRoute } from "@/app/llms.txt/route";
import sitemap from "@/app/sitemap";
import { FreshnessNotice } from "@/components/entry/freshness-notice";
import { BUILD_NOW } from "@/lib/build-info";
import { getAllEntries, getCatalogEntries, getEntryWithBody, getProviderGroups } from "@/lib/content.server";
import { fromExplorerData } from "@/lib/entry-view";
import { formatDay } from "@/lib/format";
import { getFreshness } from "@/lib/freshness";
import { absoluteUrl } from "@/lib/links";
import type { PublicCatalog } from "@/lib/public-api";
import type { AtlasEntry } from "@/types/content";
import { makeEntry } from "../support/fixtures";

// The content loader reads these fixtures instead of content/, so the real catalog split and every route run on them.
const fixtures = vi.hoisted(() => ({ entries: [] as AtlasEntry[] }));
vi.mock("@/lib/content-files", () => ({
  CONTENT_DIR: "fixtures",
  listContentFiles: async () => fixtures.entries.map((entry) => entry.id),
  readEntryFile: async (id: string) => ({ entry: fixtures.entries.find((entry) => entry.id === id), body: "" }),
}));

// Dates count from the build day, as on the site.
const daysAgo = (days: number) => new Date(BUILD_NOW.getTime() - days * 86_400_000).toISOString().slice(0, 10);

const fixture = (slug: string, overrides: Partial<AtlasEntry> = {}) =>
  makeEntry({ id: `services:${slug}`, slug, url: `/services/${slug}/`, title: slug.charAt(0).toUpperCase() + slug.slice(1), ...overrides });

const live = fixture("live");
const recent = fixture("recent", { unreachableSince: daysAgo(3) });
const hidden = fixture("hidden", { unreachableSince: daysAgo(8) });
const gone = fixture("gone", {
  status: "ended",
  lastVerified: "2026-10-01",
  unreachableSince: daysAgo(30),
  changes: [{ date: "2026-10-01", kind: "ended", note: "The free plan ended." }],
});

const ids = (rows: { id: string }[]) => rows.map((row) => row.id).sort();
const LISTED = ["services:live", "services:recent"];
// Outside a Next build, next/link leaves off the trailing slash.
const link = (slug: string) => new RegExp(`href="/services/${slug}/?"`);

beforeEach(() => {
  fixtures.entries = [live, recent, hidden, gone];
});

describe("listings", () => {
  it("leave out an entry whose site has been down for 8 days, and keep one down for 3 days", async () => {
    expect(ids(await getCatalogEntries())).toEqual(LISTED);
    expect(ids(fromExplorerData(await (await explorerRoute()).json()))).toEqual(LISTED);
    expect(ids(await (await searchRoute()).json())).toEqual(LISTED);
    const [group] = await getProviderGroups();
    expect(ids(group.entries)).toEqual(LISTED);
    expect(await (await llmsRoute()).text()).toContain("The catalog has 2 services and tools.");
  }, 60_000);

  it("export the date of an outage that is less than a week old", async () => {
    const api = (await (await entriesRoute()).json()) as PublicCatalog;
    expect(ids(api.entries)).toEqual(LISTED);
    expect(api.entries.find((entry) => entry.id === "services:recent")?.unreachableSince).toBe(daysAgo(3));
    expect(api.entries.find((entry) => entry.id === "services:live")?.unreachableSince).toBeNull();
  }, 60_000);
});

describe("the page of a hidden entry", () => {
  it("stays online and in the sitemap", async () => {
    expect(ids(await getAllEntries())).toContain("services:hidden");
    expect((await getEntryWithBody("services", "hidden"))?.id).toBe("services:hidden");
    const urls = (await sitemap()).map((item) => item.url);
    expect(urls).toEqual(expect.arrayContaining(["/services/live/", "/services/recent/", "/services/hidden/"].map((path) => absoluteUrl(path))));
    expect(urls).not.toContain(absoluteUrl("/services/gone/"));
  }, 60_000);
});

describe("the ended offers page", () => {
  it("lists hidden entries under Currently unreachable, with the date and a link", async () => {
    const markup = renderToStaticMarkup(await EndedOffersPage());
    const at = markup.indexOf("Currently unreachable");
    expect(at).toBeGreaterThan(0);
    const [ended, unreachable] = [markup.slice(0, at), markup.slice(at)];
    expect(ended).toMatch(link("gone"));
    expect(unreachable).toMatch(link("hidden"));
    expect(unreachable).toContain(formatDay(daysAgo(8)));
    expect(unreachable).not.toMatch(link("recent"));
    expect(unreachable).not.toMatch(link("gone"));
  }, 60_000);

  it("has no unreachable section when no entry is hidden", async () => {
    fixtures.entries = [live, recent, gone];
    const markup = renderToStaticMarkup(await EndedOffersPage());
    expect(markup).toMatch(link("gone"));
    expect(markup).not.toContain("Currently unreachable");
  }, 60_000);
});

describe("the entry page notice", () => {
  const text = (entry: AtlasEntry) =>
    renderToStaticMarkup(createElement(FreshnessNotice, { entry, freshness: getFreshness(entry, BUILD_NOW), hasAlternatives: false }))
      .replace(/<[^>]+>/g, "")
      .replace(/&#x27;/g, "'");
  const sentence = (date: string) => `The provider's site has been unreachable since ${formatDay(date)}, so these limits cannot be confirmed right now.`;

  it("shows whenever the date is set, hidden or not", () => {
    expect(text(recent)).toBe(sentence(daysAgo(3)));
    expect(text(hidden)).toBe(sentence(daysAgo(8)));
    expect(text(live)).not.toContain("unreachable");
  });

  it("replaces the advice to confirm a stale entry on the pricing page", () => {
    const stale = fixture("stale", { lastVerified: "2025-01-01", unreachableSince: daysAgo(3) });
    expect(text(stale)).toBe(sentence(daysAgo(3)));
  });

  it("follows the change note of a changed entry", () => {
    const changed = fixture("changed", {
      status: "changed",
      lastVerified: daysAgo(10),
      unreachableSince: daysAgo(3),
      changes: [{ date: "2026-11-02", kind: "changed", note: "The free plan lost its custom domain." }],
    });
    expect(text(changed)).toBe(`Changed in Nov 2026: The free plan lost its custom domain.${sentence(daysAgo(3))}`);
  });

  it("is left out for an ended entry, which keeps its ended notice only", () => {
    expect(text(gone)).toBe("This free tier ended in Oct 2026. The free plan ended.");
  });
});
