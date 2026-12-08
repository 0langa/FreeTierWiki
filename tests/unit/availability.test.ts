import { describe, expect, it } from "vitest";

import {
  HIDE_UNREACHABLE_AFTER_DAYS,
  isHiddenUnreachable,
  isListed,
  isUnreachable,
  splitCatalog,
  unreachableSince,
} from "@/lib/availability";
import { capRiskTable } from "@/lib/changes-report";
import { relatedItems } from "@/lib/entry-view";
import { latestChanges } from "@/lib/home-data";
import { makeEntry } from "../support/fixtures";

const now = new Date("2026-12-08T00:00:00Z");
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);

const active = makeEntry({ id: "services:active", title: "Active" });
const recent = makeEntry({ id: "services:recent", title: "Recent", unreachableSince: daysAgo(3) });
const hidden = makeEntry({ id: "services:hidden", title: "Hidden", unreachableSince: daysAgo(8) });
const ended = makeEntry({ id: "services:ended", title: "Ended", status: "ended", unreachableSince: daysAgo(30) });

describe("unreachableSince and isUnreachable", () => {
  it("read the optional date the weekly review sets", () => {
    expect(unreachableSince(active)).toBeUndefined();
    expect(isUnreachable(active)).toBe(false);
    expect(unreachableSince(recent)).toBe("2026-12-05");
    expect(isUnreachable(recent)).toBe(true);
  });
});

describe("isHiddenUnreachable", () => {
  it("is true once the site has been unreachable for 7 days or more", () => {
    expect(HIDE_UNREACHABLE_AFTER_DAYS).toBe(7);
    expect(isHiddenUnreachable(active, now)).toBe(false);
    expect(isHiddenUnreachable(makeEntry({ unreachableSince: daysAgo(0) }), now)).toBe(false);
    expect(isHiddenUnreachable(makeEntry({ unreachableSince: daysAgo(6) }), now)).toBe(false);
    expect(isHiddenUnreachable(makeEntry({ unreachableSince: daysAgo(7) }), now)).toBe(true);
    expect(isHiddenUnreachable(makeEntry({ unreachableSince: daysAgo(40) }), now)).toBe(true);
  });

  it("counts from midnight UTC of the date", () => {
    const entry = makeEntry({ unreachableSince: "2026-12-01" });
    expect(isHiddenUnreachable(entry, new Date("2026-12-07T23:59:59Z"))).toBe(false);
    expect(isHiddenUnreachable(entry, new Date("2026-12-08T00:00:00Z"))).toBe(true);
  });
});

describe("isListed", () => {
  it("lists active and changed entries, and unreachable ones during their first week", () => {
    expect(isListed(active, now)).toBe(true);
    expect(isListed(makeEntry({ status: "changed" }), now)).toBe(true);
    expect(isListed(recent, now)).toBe(true);
  });

  it("leaves out ended entries and entries hidden as unreachable", () => {
    expect(isListed(makeEntry({ status: "ended" }), now)).toBe(false);
    expect(isListed(hidden, now)).toBe(false);
  });
});

describe("splitCatalog", () => {
  it("moves an entry unreachable for 8 days out of the catalog and keeps one unreachable for 3 days", () => {
    const split = splitCatalog([active, recent, hidden, ended], now);
    expect(split.catalog.map((entry) => entry.id)).toEqual(["services:active", "services:recent"]);
    expect(split.unreachable.map((entry) => entry.id)).toEqual(["services:hidden"]);
    // An ended offer stays with the ended offers, whatever its site does.
    expect(split.ended.map((entry) => entry.id)).toEqual(["services:ended"]);
  });
});

describe("listings that read every entry", () => {
  it("never suggest a hidden entry as an alternative", () => {
    expect(relatedItems(active, [active, recent, hidden, ended], now).map((item) => item.id)).toEqual(["services:recent"]);
  });

  it("leave hidden entries out of the hard cap and billing risk counts", () => {
    expect(capRiskTable([active, recent, hidden, ended], now).total).toBe(2);
  });

  it("link a removal to the explorer when every entry left in its category is hidden", () => {
    const removal = { date: "2026-11-02", kind: "removed" as const, title: "Gone", category: "design" as const, note: "Closed." };
    const design = (since: string) => makeEntry({ domain: "design", unreachableSince: since });
    expect(latestChanges([design(daysAgo(8))], undefined, [removal], now)[0].url).toBe("/explorer/");
    expect(latestChanges([design(daysAgo(3))], undefined, [removal], now)[0].url).toBe("/category/design/");
  });
});
