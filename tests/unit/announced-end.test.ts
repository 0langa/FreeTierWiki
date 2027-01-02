import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { EntryList } from "@/components/entry/entry-list";
import { FactsLabel } from "@/components/entry/facts-label";
import { FreshnessNotice } from "@/components/entry/freshness-notice";
import { StatusPill } from "@/components/entry/labels";
import { endIfPast, endLabel, endPhrase, hasPassed } from "@/lib/announced-end";
import { splitCatalog } from "@/lib/availability";
import { bySafety, describeOffers } from "@/lib/catalog-facts";
import { compareSafety, toListItem } from "@/lib/entry-view";
import { getFreshness } from "@/lib/freshness";
import { latestChanges } from "@/lib/home-data";
import { llmsFullTxt } from "@/lib/llms-txt";
import { toPublicEntry } from "@/lib/public-api";
import type { AtlasEntry } from "@/types/content";
import { endSignal, lastDay, pastEnd } from "../../scripts/verify/lib/ended.mjs";
import { makeEntry } from "../support/fixtures";

const now = new Date("2027-01-01T00:00:00Z");
const day = (date: string) => new Date(`${date}T00:00:00Z`);
const ending = (ends: string, overrides: Partial<AtlasEntry> = {}) =>
  makeEntry({
    id: "services:twist",
    url: "/services/twist/",
    title: "Twist",
    status: "changed",
    lastVerified: "2026-12-30",
    changes: [{ date: "2026-11-15", kind: "changed", note: "Doist announced the shutdown." }],
    ends,
    ...overrides,
  });
const text = (markup: string) => markup.replace(/<[^>]+>/g, "");

describe("the label", () => {
  it("names the day, the month, or neither", () => {
    const ends = ["2027-03-01", "2027-04", "soon"];
    expect(ends.map((value) => endLabel(value))).toEqual(["Ends 1 Mar 2027", "Ends Apr 2027", "Ending soon"]);
    expect(ends.map((value) => endLabel(value, true))).toEqual(["Ended 1 Mar 2027", "Ended Apr 2027", "Ending soon"]);
    expect(["2027-03-01", "2027-04", "soon"].map(endPhrase)).toEqual(["on 1 Mar 2027", "in Apr 2027", undefined]);
  });

  it("replaces Changed, and gives way to Ended", () => {
    const pill = (props: Parameters<typeof StatusPill>[0]) => text(renderToStaticMarkup(createElement(StatusPill, props)));
    expect(pill({ status: "changed", ends: "2027-03-01" })).toBe("Ends 1 Mar 2027");
    expect(pill({ status: "changed", ends: null })).toBe("Changed");
    expect(pill({ status: "ended", ends: "2027-03-01" })).toBe("Ended");
    expect(pill({ status: "active" })).toBe("");
  });

  it("shows in list rows and in the facts box", () => {
    const entry = ending("2027-04");
    const row = text(renderToStaticMarkup(createElement(EntryList, { items: [toListItem(entry, now)] })));
    expect(row).toContain("Ends Apr 2027");
    expect(row).not.toContain("Changed");
    const box = (ends: string) => text(renderToStaticMarkup(createElement(FactsLabel, { entry: ending(ends), freshness: getFreshness(entry, now) })));
    expect(box("2027-04")).toContain("EndsApr 2027");
    expect(box("soon")).toContain("EndsSoon, no date yet");
  });
});

describe("the entry page notice", () => {
  const notice = (entry: AtlasEntry, hasAlternatives = false) =>
    text(renderToStaticMarkup(createElement(FreshnessNotice, { entry, freshness: getFreshness(entry, now), hasAlternatives })));

  it("says when the offer ends instead of showing the latest change", () => {
    expect(notice(ending("2027-03-01"), true)).toBe("This free offer ends on 1 Mar 2027. Plan your move before then. See the other options below.");
    expect(notice(ending("soon"))).toBe("This free offer is ending. The provider has not named a date yet.");
  });

  it("keeps the note about a site that is down", () => {
    expect(notice(ending("2027-04", { unreachableSince: "2026-12-30" }))).toMatch(/^This free offer ends in Apr 2027\..*unreachable since 30 Dec 2026/);
  });
});

describe("ranking and summaries", () => {
  it("put an offer with an announced end below a riskier plan that stays", () => {
    const base = makeEntry().freeTierDetails;
    const stays = makeEntry({ id: "services:stays", title: "Stays", freeTierDetails: { ...base, requiresCard: true, hasHardCap: false, overageRisk: "high" } });
    const ends = ending("2028-09-25");
    expect([ends, stays].map((entry) => toListItem(entry, now)).sort(compareSafety).map((item) => item.title)).toEqual(["Stays", "Twist"]);
    expect(bySafety([ends, stays]).map((entry) => entry.title)).toEqual(["Stays", "Twist"]);
  });

  it("do not count it as always free", () => {
    expect(describeOffers([ending("2027-03-01"), makeEntry()], "entries")).toBe(
      "1 of 2 entries is not always free. Offers whose provider has announced the end: Twist (1 Mar 2027).",
    );
  });
});

describe("exports", () => {
  it("carry the end", () => {
    expect(toPublicEntry(ending("2027-04")).ends).toBe("2027-04");
    expect(toPublicEntry(makeEntry()).ends).toBeNull();
    expect(llmsFullTxt([ending("2027-03-01")], "2027-01-01")).toContain("**The free tier ends on 1 Mar 2027.** ");
    expect(llmsFullTxt([ending("soon")], "2027-01-01")).toContain("**The free tier ends soon, with no date yet.** ");
  });
});

describe("after the announced end", () => {
  it("counts the day itself and the whole month as running", () => {
    expect(endIfPast(ending("2027-03-01"), day("2027-03-01")).status).toBe("changed");
    expect(endIfPast(ending("2027-03-01"), day("2027-03-02")).status).toBe("ended");
    expect(endIfPast(ending("2027-04"), day("2027-04-30")).status).toBe("changed");
    expect(endIfPast(ending("2027-04"), day("2027-05-01")).status).toBe("ended");
    expect(endIfPast(ending("2027-12"), day("2028-01-01")).status).toBe("ended");
  });

  it("never ends an offer without a date, and leaves other entries alone", () => {
    for (const entry of [ending("soon"), makeEntry(), ending("2027-03-01", { status: "ended" })]) expect(endIfPast(entry, day("2030-01-01"))).toBe(entry);
  });

  it("moves the entry to the ended offers and the changelog with the announced date", () => {
    const entry = endIfPast(ending("2027-04"), day("2027-05-03"));
    const split = splitCatalog([entry, makeEntry()], day("2027-05-03"));
    expect(split.catalog.map(({ title }) => title)).toEqual(["Neon"]);
    expect(split.ended.map(({ title }) => title)).toEqual(["Twist"]);
    expect(latestChanges([entry], 1)[0]).toMatchObject({
      date: "2027-04-30",
      kind: "ended",
      note: "The provider announced that this free offer would end in Apr 2027.",
    });
  });
});

describe("the ended-offers job", () => {
  const row = (ends: string | null) => ({ name: String(ends), ends });

  it("finds listed offers past their end, by the same rule as the site", () => {
    const rows = ["2027-03-01", "2027-02", "2027-04", "2028-02", "soon", null].map(row);
    expect(pastEnd(rows, "2027-03-01").map(({ name }) => name)).toEqual(["2027-02"]);
    expect(pastEnd(rows, "2027-03-02").map(({ name }) => name)).toEqual(["2027-03-01", "2027-02"]);
    expect(lastDay("2028-02")).toBe("2028-02-29");
    for (const ends of ["2027-03-01", "2027-04", "2028-02", "2027-12", "soon"]) {
      for (const today of ["2027-03-01", "2027-03-02", "2027-04-30", "2027-05-01", "2028-01-01", "2028-02-29", "2028-03-01"]) {
        expect(pastEnd([row(ends)], today).length === 1, `${ends} on ${today}`).toBe(hasPassed(ends, today));
      }
    }
  });

  const page = (overrides: object = {}) => ({ url: "https://app.example.com/pricing", finalUrl: "https://example.com/pricing", status: 200, text: "Free plan ".repeat(60), ...overrides });

  it("takes a missing pricing page or a redirect to another site as a sign that the offer is gone", () => {
    expect(endSignal([page({ status: 404, text: "" }), page({ text: "We are shutting down." })])).toBe("gone");
    expect(endSignal([page({ finalUrl: "https://www.sonarsource.com/" })])).toBe("gone");
  });

  it("reports a pricing page without any shutdown notice, and nothing it cannot read", () => {
    expect(endSignal([page()])).toBe("no-notice");
    expect(endSignal([page(), page({ text: "Twist closes on March 1, 2027." })])).toBe("notice");
    expect(endSignal([page({ status: 403, text: "" }), page()])).toBe("unreadable");
    expect(endSignal([page({ text: "Loading" })])).toBe("unreadable");
    expect(endSignal([])).toBe("unreadable");
  });
});
