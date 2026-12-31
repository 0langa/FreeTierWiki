import { describe, expect, it } from "vitest";

import {
  activeFilterCount,
  applyQuery,
  DEFAULT_QUERY,
  facetCounts,
  filterChips,
  isDefaultQuery,
  parseQuery,
  serializeQuery,
  toggleValue,
} from "@/lib/explorer-query";
import { makeItem } from "../support/fixtures";

const parse = (search: string) => parseQuery(new URLSearchParams(search));

describe("parseQuery", () => {
  it("returns the default for an empty URL", () => {
    expect(parse("")).toEqual(DEFAULT_QUERY);
    expect(isDefaultQuery(parse(""))).toBe(true);
  });

  it("reads the new parameters", () => {
    expect(parse("q=postgres&type=tools&cat=hosting,database&risk=none,low&plan=trial&quota=none,daily&ready=prototype&nocard=1&cap=1&recent=1&sort=az")).toEqual({
      q: "postgres",
      type: "tools",
      cats: ["hosting", "database"],
      risks: ["none", "low"],
      plans: ["trial"],
      quotas: ["none", "daily"],
      ready: ["prototype"],
      noCard: true,
      hardCap: true,
      recent: true,
      sort: "az",
    });
  });

  it("maps the old parameters", () => {
    expect(parse("kind=services&domain=database&overageRisk=none&freeTierType=credit&productionReadiness=production-ready&requiresCard=no&sort=best-overall&provider=Supabase")).toMatchObject({
      q: "Supabase",
      type: "services",
      cats: ["database"],
      risks: ["none"],
      plans: ["credit"],
      ready: ["production-ready"],
      noCard: true,
      sort: "safest",
    });
    expect(parse("tag=serverless").q).toBe("serverless");
    expect(parse("tag=all&provider=all").q).toBe("");
  });

  it("ignores unknown values", () => {
    expect(parse("cat=foo,database,database&risk=&sort=evil&type=widgets&plan=gratis&quota=yearly")).toEqual({
      ...DEFAULT_QUERY,
      cats: ["database"],
    });
  });

  it("treats the removed resources type as all", () => {
    expect(parse("type=resources").type).toBe("all");
    expect(parse("kind=resources").type).toBe("all");
  });
});

describe("serializeQuery", () => {
  it("is empty for the default", () => {
    expect(serializeQuery(DEFAULT_QUERY)).toBe("");
  });

  it("round-trips and keeps commas readable", () => {
    const query = parse("cat=hosting,database&risk=none&plan=always-free&quota=daily,monthly&nocard=1&q=edge functions");
    const text = serializeQuery(query);
    expect(text).toBe("q=edge+functions&cat=hosting,database&risk=none&plan=always-free&quota=daily,monthly&nocard=1");
    expect(parse(text)).toEqual(query);
  });
});

describe("applyQuery", () => {
  it("only includes confirmed no-card and hard-cap policies in those filters", () => {
    const policies = [
      makeItem({ id: "confirmed", card: false, cap: true }),
      makeItem({ id: "unknown-card", card: "unknown", cap: true }),
      makeItem({ id: "unknown-cap", card: false, cap: "unknown" }),
      makeItem({ id: "card-soft-cap", card: true, cap: false }),
    ];
    expect(applyQuery(policies, parse("nocard=1")).map((item) => item.id).sort()).toEqual(["confirmed", "unknown-cap"]);
    expect(applyQuery(policies, parse("cap=1")).map((item) => item.id).sort()).toEqual(["confirmed", "unknown-card"]);
    expect(applyQuery(policies, parse("nocard=1&cap=1")).map((item) => item.id)).toEqual(["confirmed"]);
  });

  it("filters by quota reset, which only always-free plans have", () => {
    const plans = [
      makeItem({ id: "fixed", quota: "none" }),
      makeItem({ id: "monthly", quota: "monthly" }),
      makeItem({ id: "daily", quota: "daily" }),
      makeItem({ id: "trial", plan: "trial", quota: null, term: "14 days" }),
    ];
    const ids = (search: string) => applyQuery(plans, parse(search)).map((item) => item.id).sort();
    expect(ids("quota=none")).toEqual(["fixed"]);
    expect(ids("quota=daily,monthly")).toEqual(["daily", "monthly"]);
    expect(ids("plan=trial")).toEqual(["trial"]);
    expect(ids("plan=trial&quota=none")).toEqual([]);
    expect([...facetCounts(plans, DEFAULT_QUERY, "quotas")]).toEqual([["none", 1], ["monthly", 1], ["daily", 1]]);
  });

  const items = [
    makeItem({ id: "a", title: "Alpha", domain: "hosting", haystack: "alpha hosting c++ tools" }),
    makeItem({ id: "b", title: "Beta", card: true }),
    makeItem({ id: "d", title: "Delta", status: "ended", freshness: { state: "ended" } }),
    makeItem({ id: "e", title: "Epsilon", freshness: { state: "checked", date: "2026-09-01" } }),
  ];
  const titles = (search: string) => applyQuery(items, parse(search)).map((item) => item.title);

  it("orders current offers safest first", () => {
    expect(titles("")).toEqual(["Epsilon", "Alpha", "Beta"]);
  });

  it("filters by card, category, and recency", () => {
    expect(titles("nocard=1")).not.toContain("Beta");
    expect(titles("cat=hosting")).toEqual(["Alpha"]);
    expect(titles("recent=1")).toEqual(["Epsilon"]);
  });

  it("treats search text literally and by words", () => {
    expect(titles("q=C%2B%2B")).toEqual(["Alpha"]);
    expect(titles("q=%20%20alpha%20%20hosting%20")).toEqual(["Alpha"]);
    expect(titles("q=(")).toEqual([]);
  });

  it("sorts current offers A–Z", () => {
    expect(titles("sort=az")).toEqual(["Alpha", "Beta", "Epsilon"]);
  });

  it("works on an empty list", () => {
    expect(applyQuery([], DEFAULT_QUERY)).toEqual([]);
  });

  it("excludes ended entries from search and filters", () => {
    const ended = makeItem({
      id: "z",
      title: "Zulu",
      haystack: "zulu database",
      status: "ended",
      freshness: { state: "ended" },
      card: false,
      cap: true,
      risk: "none",
    });
    const items2 = [...items, ended];
    const search = (q: string) => applyQuery(items2, parse(q)).map((item) => item.title);
    expect(search("nocard=1")).not.toContain("Zulu");
    expect(search("cap=1")).not.toContain("Zulu");
    expect(search("recent=1")).not.toContain("Zulu");
    expect(search("risk=none")).not.toContain("Zulu");
    expect(search("plan=always-free")).not.toContain("Zulu");
    expect(search("ready=side-project")).not.toContain("Zulu");
    expect(search("q=zulu")).toEqual([]);
    expect(search("type=services")).not.toContain("Zulu");
  });
});

describe("counts and chips", () => {
  const items = [
    makeItem({ id: "a", domain: "hosting" }),
    makeItem({ id: "b", domain: "database" }),
  ];

  it("counts a facet while ignoring its own filter", () => {
    const counts = facetCounts(items, parse("cat=hosting"), "cats");
    expect(counts.get("hosting")).toBe(1);
    expect(counts.get("database")).toBe(1);
  });

  it("counts active filters and builds removable chips", () => {
    const query = parse("q=pg&cat=hosting,database&plan=credit&quota=none,daily&nocard=1");
    expect(activeFilterCount(query)).toBe(5);
    expect(filterChips(query)).toEqual([
      { key: "q", label: `“pg”`, patch: { q: "" } },
      { key: "cats", label: "Hosting, Database", patch: { cats: [] } },
      { key: "plans", label: "One-time credit", patch: { plans: [] } },
      { key: "quotas", label: "Quota: no usage quota, daily", patch: { quotas: [] } },
      { key: "noCard", label: "No card", patch: { noCard: false } },
    ]);
  });

  it("toggles a value and keeps the canonical order", () => {
    expect(toggleValue(["database"], "hosting", true, ["hosting", "database"])).toEqual(["hosting", "database"]);
    expect(toggleValue(["hosting", "database"], "hosting", false, ["hosting", "database"])).toEqual(["database"]);
  });
});
