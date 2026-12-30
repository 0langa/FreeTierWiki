import { describe, expect, it } from "vitest";

import {
  DEAD_AFTER_RUNS,
  QUEUE_REASONS,
  classifyFetch,
  compareRuns,
  hasCurrentReview,
  hashExcerpt,
  missingBodyFigures,
  reviewQueue,
  renderReport,
} from "../../scripts/verify/lib/freshness.mjs";
import { HASH_VERSION } from "../../scripts/verify/lib/source-snapshot.mjs";

const NOW = "2026-10-05T04:17:00.000Z";

describe("hashExcerpt", () => {
  it("ignores case and spacing, but not numbers", () => {
    expect(hashExcerpt("Free plan\n5 GB")).toBe(hashExcerpt("  free   PLAN 5 gb "));
    expect(hashExcerpt("Free plan 5 GB")).not.toBe(hashExcerpt("Free plan 10 GB"));
  });
});

describe("classifyFetch", () => {
  it("is ok when a page has enough text", () => {
    expect(classifyFetch([{ status: 404, chars: 0 }, { status: 200, chars: 5000 }])).toBe("ok");
  });

  it("is thin when the only good answer has almost no text", () => {
    expect(classifyFetch([{ status: 200, chars: 40 }])).toBe("thin");
  });

  it("is thin when a long page has no price-related line, so its fixed hash can never confirm the entry", () => {
    // A script shell or a bot check: plenty of text, none of it about prices.
    expect(classifyFetch([{ status: 200, chars: 900, excerptChars: 0 }])).toBe("thin");
    expect(classifyFetch([{ status: 200, chars: 900, excerptChars: 0 }, { status: 200, chars: 5000, excerptChars: 1200 }])).toBe("ok");
  });

  it("is dead only when every attempt says the page is gone", () => {
    expect(classifyFetch([{ status: 404, chars: 0 }, { status: 410, chars: 0 }])).toBe("dead");
    expect(classifyFetch([{ status: 0, chars: 0, error: "ERR_INVALID_URL" }])).toBe("dead");
    expect(classifyFetch([{ status: 404, chars: 0 }, { status: 403, chars: 0 }])).toBe("blocked");
  });

  it("tells a site that is down from a request that is blocked", () => {
    const down = [
      { status: 500 }, { status: 503 }, { status: 520 }, { status: 530 },
      { status: 0, error: "ENOTFOUND" }, { status: 0, error: "EAI_AGAIN" }, { status: 0, error: "ECONNREFUSED" },
      { status: 0, error: "ECONNRESET" }, { status: 0, error: "UND_ERR_CONNECT_TIMEOUT" }, { status: 0, error: "TimeoutError" },
      { status: 0, error: "CERT_HAS_EXPIRED" }, { status: 0, error: "ERR_SSL_SSL/TLS_ALERT_HANDSHAKE_FAILURE" },
      { status: 0, error: "ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE" },
      { status: 200, accessIssue: "maintenance" },
    ];
    for (const attempt of down) expect(classifyFetch([{ chars: 0, ...attempt }]), JSON.stringify(attempt)).toBe("down");
    const blocked = [
      { status: 401 }, { status: 403 }, { status: 429 }, { status: 451 }, { status: 202 },
      { status: 200, accessIssue: "challenge" }, { status: 503, accessIssue: "challenge" }, { status: 200, accessIssue: "login" },
      // A wrong host name or a missing intermediate certificate often means a bad link or a strict client, not an outage.
      { status: 0, error: "ERR_TLS_CERT_ALTNAME_INVALID" }, { status: 0, error: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" },
    ];
    for (const attempt of blocked) expect(classifyFetch([{ chars: 0, ...attempt }]), JSON.stringify(attempt)).toBe("blocked");
    expect(classifyFetch([{ status: 503, chars: 0 }, { status: 0, chars: 0, error: "ENOTFOUND" }])).toBe("down");
    expect(classifyFetch([{ status: 503, chars: 0 }, { status: 403, chars: 0 }])).toBe("blocked");
  });
});

describe("compareRuns", () => {
  const stored = (hash: string, extra = {}) => ({ hash, checkedAt: "2026-09-28", failures: 0, flaps: 0, state: "ok", ...extra });

  it("builds a baseline on the first run and flags nothing", () => {
    const run = compareRuns({}, [{ id: "services/a", state: "ok", hash: "h1", priceHash: "p1", url: "https://a.test" }], NOW);
    expect(run.added).toEqual(["services/a"]);
    expect(run.changed).toEqual([]);
    expect(run.next["services/a"]).toMatchObject({ hash: "h1", priceHash: "p1" });
  });

  it("flags changed price lines and records when they changed", () => {
    const run = compareRuns({ "services/a": stored("h1", { priceHash: "p1" }) }, [{ id: "services/a", state: "ok", hash: "h2", priceHash: "p2" }], NOW);
    expect(run.changed).toEqual(["services/a"]);
    expect(run.changes["services/a"]).toEqual([{ url: "", change: "price-lines" }]);
    expect(run.next["services/a"].changedAt).toBe(NOW);
  });

  it("records a change elsewhere on the page without flagging it", () => {
    const before = { "services/a": stored("h1", { priceHash: "p1", markupHash: "m1", changedAt: "2026-09-01T00:00:00Z", flaps: 2 }) };
    const run = compareRuns(before, [{ id: "services/a", state: "ok", hash: "h2", markupHash: "m2", priceHash: "p1" }], NOW);
    expect(run.changed).toEqual([]);
    expect(run.next["services/a"]).toMatchObject({ hash: "h2", markupHash: "m2", priceHash: "p1", changedAt: "2026-09-01T00:00:00Z", flaps: 3 });
  });

  it("does not flag an unchanged hash", () => {
    const run = compareRuns({ "services/a": stored("h1", { priceHash: "p1" }) }, [{ id: "services/a", state: "ok", hash: "h1", priceHash: "p1" }], NOW);
    expect(run.changed).toEqual([]);
    expect(run.next["services/a"].flaps).toBe(0);
  });

  it("requires review when identical price lines come from a different source document", () => {
    const before = { "services/a": stored("h1", { priceHash: "p1", url: "https://example.com/docs?topic=free" }) };
    const run = compareRuns(before, [{ id: "services/a", state: "ok", hash: "h1", priceHash: "p1", url: "https://example.com/docs?topic=paid" }], NOW);
    expect(run.changed).toEqual(["services/a"]);
    expect(run.changes["services/a"]).toMatchObject([{ change: "moved", from: "https://example.com/docs?topic=free", to: "https://example.com/docs?topic=paid" }]);
  });

  it("keeps flagging a page whose price lines change every run and never demotes it to noise", () => {
    let previous: Parameters<typeof compareRuns>[0] = { "services/a": stored("h1", { priceHash: "p1" }) };
    for (let i = 2; i < 7; i += 1) {
      const run = compareRuns(previous, [{ id: "services/a", state: "ok", hash: `h${i}`, priceHash: `p${i}` }], NOW);
      expect(run.changed).toEqual(["services/a"]);
      expect(run.next["services/a"].flaps).toBe(i - 1);
      expect(reviewQueue(run, {}).map((item) => item.reason)).toEqual(["changed"]);
      previous = run.next;
    }
  });

  it("takes a first price-line hash silently and keeps an acknowledgement made before price lines were tracked", () => {
    const url = "https://a.test/pricing";
    const reviewedFingerprint = { hash: "h1", hashVersion: HASH_VERSION, markupHash: "m1", url: "a.test/pricing", verificationDate: "2026-09-20", acknowledgedAt: "2026-09-21T10:00:00Z" };
    const legacy = { "services/a": stored("h1", { hashVersion: HASH_VERSION, markupHash: "m1", url, changedAt: "2026-09-14T00:00:00Z", reviewedFingerprint }) };
    expect(hasCurrentReview(legacy["services/a"])).toBe(true);
    // The page text changed elsewhere since the acknowledgement; without a stored price-line hash that cannot flag.
    const result = { id: "services/a", state: "ok" as const, hash: "h2", hashVersion: HASH_VERSION, markupHash: "m2", priceHash: "p1", url };
    const run = compareRuns(legacy, [result], NOW);
    expect([...run.changed, ...run.added]).toEqual([]);
    expect(run.next["services/a"]).toMatchObject({ priceHash: "p1", changedAt: "2026-09-14T00:00:00Z" });
    expect(run.next["services/a"].reviewedFingerprint).toMatchObject({ priceHash: "p1", verificationDate: "2026-09-20", acknowledgedAt: "2026-09-21T10:00:00Z" });
    expect(reviewQueue(run, { "services/a": "2026-09-20" })).toEqual([]);
    // From then on a change elsewhere keeps the review, and a price-line change ends it.
    const elsewhere = compareRuns(run.next, [{ ...result, hash: "h3", markupHash: "m3" }], "2026-10-12T04:17:00.000Z");
    expect(reviewQueue(elsewhere, { "services/a": "2026-09-20" })).toEqual([]);
    const priced = compareRuns(elsewhere.next, [{ ...result, hash: "h4", priceHash: "p2" }], "2026-10-19T04:17:00.000Z");
    expect(priced.changed).toEqual(["services/a"]);
    expect(priced.next["services/a"].reviewedFingerprint).toBeUndefined();
  });

  it("keeps the old hash when a page is blocked or thin, and never reports it as dead", () => {
    const before = { "services/a": stored("h1") };
    const run = compareRuns(before, [{ id: "services/a", state: "blocked" }], NOW);
    expect(run.next["services/a"].hash).toBe("h1");
    expect(run.dead).toEqual([]);
    expect(run.blocked).toEqual(["services/a"]);
    expect(run.thin).toEqual([]);
  });

  it("preserves the reviewed digest and records access issues when the expanded scan cannot read a source", () => {
    const id = "services/a";
    const url = "https://a.test/pricing";
    const challengedAt = "https://a.test/verify-human";
    const reviewedFingerprint = { hash: "old", hashVersion: HASH_VERSION, markupHash: "old-markup", url, verificationDate: "2026-10-01", acknowledgedAt: "2026-10-01T22:00:00Z" };
    const before = { [id]: stored("old", { ...reviewedFingerprint, reviewedFingerprint }) };
    const failed = compareRuns(before, [{
      id, state: "blocked", url: challengedAt, coverageVersion: 1,
      sourceDocuments: [{ requestedUrl: url, url: challengedAt, state: "blocked", status: 403, accessIssue: "challenge" }],
    }], NOW);
    expect(failed.next[id]).toMatchObject({ hash: "old", url, reviewedFingerprint });
    expect(failed.next[id].coverageVersion).toBeUndefined();
    expect(reviewQueue(failed, {})).toEqual([{
      id, reason: "blocked", url, sourceIssues: [{ url, state: "blocked", status: 403, accessIssue: "challenge" }],
    }]);

    const recovered = compareRuns(failed.next, [{
      id, state: "ok", url, coverageVersion: 1, hash: "aggregate", markupHash: "aggregate-markup", hashVersion: HASH_VERSION,
    }], "2026-10-12T04:17:00.000Z");
    expect(recovered.added).toEqual([id]);
    expect(recovered.changed).toEqual([]);
    expect(recovered.next[id].coverageVersion).toBe(1);
    expect(recovered.next[id].reviewedFingerprint).toBeUndefined();
  });

  it("retains the acknowledgement through a failed attempt when the same expanded fingerprint returns", () => {
    const id = "services/a";
    const url = "https://a.test/pricing";
    const reviewedFingerprint = { hash: "current", hashVersion: HASH_VERSION, markupHash: "markup", url, coverageVersion: 1, verificationDate: "2026-10-01", acknowledgedAt: "2026-10-01T22:00:00Z" };
    const before = { [id]: stored("current", { ...reviewedFingerprint, reviewedFingerprint }) };
    const failed = compareRuns(before, [{ id, state: "blocked", url: "https://a.test/maintenance", coverageVersion: 1 }], NOW);
    const recovered = compareRuns(failed.next, [{
      id, state: "ok", url, coverageVersion: 1, hash: "current", markupHash: "markup", hashVersion: HASH_VERSION,
    }], "2026-10-12T04:17:00.000Z");
    expect(recovered.added).toEqual([]);
    expect(recovered.changed).toEqual([]);
    expect(recovered.next[id].reviewedFingerprint).toEqual(reviewedFingerprint);
  });

  it("reports a dead page only after it failed in enough runs in a row", () => {
    let previous = { "services/a": stored("h1") };
    for (let i = 1; i < DEAD_AFTER_RUNS; i += 1) {
      const run = compareRuns(previous, [{ id: "services/a", state: "dead" }], NOW);
      expect(run.dead).toEqual([]);
      previous = run.next as typeof previous;
    }
    expect(compareRuns(previous, [{ id: "services/a", state: "dead" }], NOW).dead).toEqual(["services/a"]);
  });

  it("resets the failure count when the page comes back", () => {
    const before = { "services/a": stored("h1", { failures: 5 }) };
    const run = compareRuns(before, [{ id: "services/a", state: "ok", hash: "h1" }], NOW);
    expect(run.next["services/a"].failures).toBe(0);
  });

  it("does not count separated not-found responses as consecutive dead runs", () => {
    const blocked = compareRuns({ "services/a": stored("h1", { failures: 1 }) }, [{ id: "services/a", state: "blocked" }], NOW);
    const dead = compareRuns(blocked.next, [{ id: "services/a", state: "dead" }], NOW);
    expect(dead.dead).toEqual([]);
    const legacyBlocked = { "services/a": stored("h1", { state: "blocked", failures: 5 }) };
    expect(compareRuns(legacyBlocked, [{ id: "services/a", state: "dead" }], NOW).dead).toEqual([]);
  });

  it("records when a down streak started and how many runs it lasted, and forgets it once the site is back", () => {
    const id = "services/a";
    let previous: Parameters<typeof compareRuns>[0] = { [id]: stored("h1", { priceHash: "p1" }) };
    const dates = ["2026-10-04T19:23:00Z", "2026-10-11T19:23:00Z", "2026-10-18T19:23:00Z"];
    dates.forEach((date, i) => {
      const run = compareRuns(previous, [{ id, state: "down", down: true }], date);
      expect(run.down).toEqual([id]);
      expect(run.next[id]).toMatchObject({ hash: "h1", state: "down", downSince: "2026-10-04", downRuns: i + 1 });
      expect(run.counts.down).toBe(1);
      previous = run.next;
    });
    const back = compareRuns(previous, [{ id, state: "ok", hash: "h1", priceHash: "p1" }], "2026-10-25T19:23:00Z");
    expect(back.next[id].downSince).toBeUndefined();
    expect(back.next[id].downRuns).toBeUndefined();
    const blocked = compareRuns(previous, [{ id, state: "blocked" }], "2026-10-25T19:23:00Z");
    expect(blocked.next[id].downRuns).toBeUndefined();
    const again = compareRuns(blocked.next, [{ id, state: "down" }], "2026-11-01T19:23:00Z");
    expect(again.next[id]).toMatchObject({ downSince: "2026-11-01", downRuns: 1 });
  });

  it("keeps comparing readable secondary sources while the pricing source is down", () => {
    const id = "services/a";
    const run = compareRuns({ [id]: stored("h1", { priceHash: "p1" }) }, [{ id, state: "ok", down: true, hash: "h1", priceHash: "p2" }], NOW);
    expect(run.changed).toEqual([id]);
    expect(run.next[id]).toMatchObject({ state: "ok", downRuns: 1 });
    expect(reviewQueue(run, {})).toMatchObject([{ id, reason: "changed", downSince: "2026-10-05", downRuns: 1 }]);
  });
});

describe("renderReport", () => {
  it("makes unreadable pages and unreviewed earlier changes actionable", () => {
    const run = compareRuns({}, [
      { id: "services/thin", state: "thin", url: "https://thin.test" },
      { id: "services/blocked", state: "blocked", url: "https://blocked.test" },
    ], NOW);
    const md = renderReport(reviewQueue(run, {}), { date: "2026-10-05", titles: {}, counts: run.counts });
    expect(md).toContain("`services/thin`");
    expect(md).toContain("`services/blocked`");
    expect(md).toContain("Read 2 entries: 0 readable, 1 with too little readable text, 0 down, 1 blocked, 0 not found.");
  });

  it("lists entries with title and URL, and caps long lists", () => {
    const changed = Array.from({ length: 5 }, (_, i) => `services/s${i}`);
    const titles = Object.fromEntries(changed.map((id) => [id, `Title ${id}`]));
    const queue = changed.map((id, i) => ({ id, reason: "changed" as const, url: i === 0 ? "https://s0.test/pricing" : null }));
    const md = renderReport(queue, { date: "2026-10-05", titles, counts: { ok: 5, thin: 0, dead: 0, down: 0, blocked: 0 }, max: 3 });
    expect(md).toContain("# Pricing check 2026-10-05");
    expect(md).toContain("Price lines or cited sources changed: compare the entry with the changed sources (5)");
    expect(md).toContain("- `services/s0` — Title services/s0 — `https://s0.test/pricing`");
    expect(md).toContain("… and 2 more");
    expect(md).not.toMatch(/noise|noisy/i);
  });

  it("has one section per queue reason, in queue order, with each entry's details", () => {
    const queue = [
      { id: "services/new", reason: "new-baseline" as const, url: null },
      { id: "services/down", reason: "down" as const, url: "https://down.test", downSince: "2026-09-21", downRuns: 3, sourceIssues: [{ url: "https://down.test", state: "down", status: 0, error: "ENOTFOUND" }] },
      { id: "services/figures", reason: "figures-missing" as const, url: null, missingFigures: ["5", "1,000"] },
      { id: "services/changed", reason: "changed" as const, url: null, changedSources: [{ url: "https://c.test", change: "price-lines" as const }] },
    ];
    const md = renderReport(queue, { date: "2026-10-05", titles: {}, counts: { ok: 3, down: 1 } });
    const headings = [...md.matchAll(/^## (.+) \(\d+\)$/gm)].map((m) => m[1]);
    expect(headings).toHaveLength(4);
    expect(headings[0]).toMatch(/^Price lines or cited sources changed/);
    expect(headings[1]).toMatch(/^Numbers in the entry appear on none of its fetched sources/);
    expect(headings[2]).toMatch(/^Pricing source down/);
    expect(headings[3]).toMatch(/^New or expanded source baseline/);
    expect(md).toContain("- `services/down` — services/down — `https://down.test` (fetch errors `ENOTFOUND`; down since 2026-09-21, 3 runs)");
    expect(md).toContain("(not on sources: `5`, `1,000`)");
    expect(md).toContain("(1 changed source)");
    expect(md).toContain("1 down");
  });
});

describe("reviewQueue", () => {
  it("keeps a change detected after an earlier same-day review pending on later stable runs", () => {
    const reviewedFingerprint = { hash: "h1", hashVersion: HASH_VERSION, markupHash: "m", priceHash: "p1", url: "a.test/pricing", verificationDate: "2026-10-21", acknowledgedAt: "2026-10-21T10:00:00Z" };
    const prior = { "services/a": { hash: "h1", hashVersion: HASH_VERSION, markupHash: "m", priceHash: "p1", url: "https://a.test/pricing", reviewedFingerprint, checkedAt: NOW, failures: 0, flaps: 0, state: "ok" } };
    const result = { id: "services/a", state: "ok" as const, hash: "h2", hashVersion: HASH_VERSION, markupHash: "m", priceHash: "p2", url: "https://a.test/pricing" };
    const changed = compareRuns(prior, [result], "2026-10-21T20:00:00Z");
    const stable = compareRuns(changed.next, [result], "2026-10-28T20:00:00Z");
    expect(reviewQueue(stable, { "services/a": "2026-10-21" }).map(x => [x.id, x.reason])).toEqual([["services/a", "unreviewed-change"]]);
  });

  it("keeps an explicit review until the price lines, source URL or hash version change", () => {
    const reviewedFingerprint = { hash: "h1", hashVersion: HASH_VERSION, markupHash: "m", priceHash: "p1", url: "https://a.test/pricing", verificationDate: "2026-10-21", acknowledgedAt: "2026-10-21T22:00:00Z" };
    const prior = { "services/a": { ...reviewedFingerprint, reviewedFingerprint, checkedAt: NOW, failures: 0, flaps: 0, state: "ok" } };
    const result = { id: "services/a", state: "ok" as const, hash: "h1", hashVersion: HASH_VERSION, markupHash: "m", priceHash: "p1", url: "https://a.test/pricing" };
    const stable = compareRuns(prior, [result], "2026-10-28T20:00:00Z");
    expect(stable.next["services/a"].reviewedFingerprint).toEqual(reviewedFingerprint);
    expect(reviewQueue(stable, {})).toEqual([]);
    expect(reviewQueue(stable, { "services/a": "2026-10-18" }).map(x => x.id)).toEqual(["services/a"]);
    for (const change of [{ hash: "h2" }, { markupHash: "m2" }]) {
      const run = compareRuns(prior, [{ ...result, ...change }], "2026-10-28T20:00:00Z");
      expect(run.changed).toEqual([]);
      expect(hasCurrentReview(run.next["services/a"])).toBe(true);
      expect(reviewQueue(run, { "services/a": "2026-10-21" })).toEqual([]);
    }
    for (const change of [{ priceHash: "p2" }, { url: "https://a.test/new" }]) {
      const run = compareRuns(prior, [{ ...result, ...change }], "2026-10-28T20:00:00Z");
      expect(run.next["services/a"].reviewedFingerprint).toBeUndefined();
      const next = compareRuns(run.next, [{ ...result, ...change }], "2026-11-04T20:00:00Z");
      expect(reviewQueue(next, { "services/a": "2026-11-04" }).map(x => x.id)).toEqual(["services/a"]);
    }
    const bumped = compareRuns(prior, [{ ...result, hashVersion: HASH_VERSION + 1 }], "2026-10-28T20:00:00Z");
    expect(hasCurrentReview(bumped.next["services/a"])).toBe(false);
    expect(reviewQueue(bumped, { "services/a": "2026-10-21" }).map(x => x.reason)).toEqual(["unreviewed-change"]);
  });

  it("keeps a new baseline pending on later unchanged runs until someone reviews it", () => {
    const baseline = compareRuns({}, [{ id: "services/new", state: "ok", hash: "h1" }], NOW);
    expect(reviewQueue(baseline, { "services/new": "2026-10-04" })).toEqual([{ id: "services/new", reason: "new-baseline", url: null }]);
    // An entry never compared at all is overdue, which ranks above a new baseline.
    expect(reviewQueue(baseline, {})).toEqual([{ id: "services/new", reason: "overdue-review", url: null }]);
    const next = compareRuns(baseline.next, [{ id: "services/new", state: "ok", hash: "h1" }], "2026-10-12T00:00:00Z");
    expect(reviewQueue(next, { "services/new": "2026-10-04" })).toEqual([{ id: "services/new", reason: "unreviewed-change", url: null }]);
    expect(reviewQueue(next, { "services/new": "2026-10-05" }).map(x => x.id)).toEqual(["services/new"]);
  });

  it("retains every unreadable entry even when there are no newly changed or dead pages", () => {
    const run = compareRuns({
      "services/churn": { hash: "h1", priceHash: "p1", checkedAt: NOW, failures: 0, flaps: 3, state: "ok" },
    }, [
      { id: "services/thin", state: "thin" },
      { id: "services/blocked", state: "blocked" },
      { id: "services/down", state: "down", down: true },
      { id: "services/churn", state: "ok", hash: "h2", priceHash: "p1" },
    ], NOW);
    const dates = Object.fromEntries(["blocked", "churn", "down", "thin"].map((name) => [`services/${name}`, "2026-10-01"]));
    expect(reviewQueue(run, dates).map(({ id, reason }) => [id, reason])).toEqual([
      ["services/blocked", "blocked"], ["services/churn", "unreviewed-change"], ["services/down", "down"], ["services/thin", "thin"],
    ]);
    expect(reviewQueue(run, dates).find((item) => item.id === "services/down")).toEqual({ id: "services/down", reason: "down", url: null, downSince: "2026-10-05", downRuns: 1 });
  });

  it("queues each entry once, under the first reason that applies, with the details of the others", () => {
    expect(QUEUE_REASONS).toEqual(["dead", "source-not-found", "changed", "figures-missing", "unreviewed-change", "rendered-source-review", "overdue-review", "down", "blocked", "thin", "partial-source-access", "new-baseline"]);
    const reviewedFingerprint = { hash: "h1", hashVersion: HASH_VERSION, markupHash: "m", priceHash: "p1", url: "https://a.test", verificationDate: "2026-10-01", acknowledgedAt: "2026-10-01T22:00:00Z" };
    const reviewed = { ...reviewedFingerprint, reviewedFingerprint, checkedAt: NOW, failures: 0, flaps: 0, state: "ok" };
    const same = { state: "ok" as const, hash: "h1", hashVersion: HASH_VERSION, markupHash: "m", priceHash: "p1", url: "https://a.test" };
    const covered = { coverageVersion: 1, sourceDocuments: [
      { requestedUrl: "https://a.test", url: "https://a.test", state: "ok", status: 200, hash: "s1", markupHash: "sm", priceHash: "sp", hashVersion: HASH_VERSION },
      { requestedUrl: "https://a.test/docs", url: "https://a.test/docs", state: "blocked", status: 403 },
    ] };
    const reviewedCovered = { ...reviewed, ...covered, reviewedFingerprint: { ...reviewedFingerprint, coverageVersion: 1 } };
    const run = compareRuns({ "services/changed": reviewed, "services/figures": reviewed, "services/partial": reviewedCovered }, [
      { id: "services/changed", ...same, priceHash: "p2", priceLines: { "": "Free plan: 5 GB" } },
      { id: "services/figures", ...same, down: true },
      { id: "services/partial", ...same, ...covered },
      { id: "services/new", ...same, ...covered },
    ], NOW);
    const missingFigures = { "services/changed": ["7"], "services/figures": ["9"] };
    const dates = { "services/changed": "2026-10-01", "services/figures": "2026-10-01", "services/partial": "2026-10-01", "services/new": "2026-10-01" };
    const queue = reviewQueue(run, dates, {}, { missingFigures });
    expect(queue.map(({ id, reason }) => [id, reason])).toEqual([
      ["services/changed", "changed"], ["services/figures", "figures-missing"], ["services/new", "partial-source-access"], ["services/partial", "partial-source-access"],
    ]);
    expect(queue[0]).toMatchObject({ changedSources: [{ url: "", change: "price-lines", priceLines: "Free plan: 5 GB" }], missingFigures: ["7"] });
    expect(queue[1]).toMatchObject({ missingFigures: ["9"], downSince: "2026-10-05", downRuns: 1 });
    expect(queue[2].sourceIssues).toEqual([{ url: "https://a.test/docs", state: "blocked", status: 403 }]);
  });

  it("queues the first two missing-source scans and escalates on the third", () => {
    const id = "services/a";
    const url = "https://a.test/pricing";
    const result = {
      id, url, state: "dead" as const, coverageVersion: 1,
      sourceDocuments: [{ requestedUrl: url, url, state: "dead", status: 404 }],
    };
    const dates = { [id]: "2026-10-01" };
    const expected = { id, url, sourceIssues: [{ url, state: "dead", status: 404 }] };
    const first = compareRuns({}, [result], NOW);
    const second = compareRuns(first.next, [result], NOW);
    for (const missed of [first, second]) {
      expect(missed.dead).toEqual([]);
      expect(reviewQueue(missed, dates)).toEqual([{ ...expected, reason: "source-not-found" }]);
    }
    const third = compareRuns(second.next, [result], NOW);
    expect(third.dead).toEqual([id]);
    expect(reviewQueue(third, dates)).toEqual([{ ...expected, reason: "dead" }]);
  });

  it("keeps older changes pending until their source comparison has been reviewed", () => {
    const previous = { "services/pending": { hash: "h1", checkedAt: NOW, changedAt: "2026-10-04T12:00:00Z", failures: 0, flaps: 0, state: "ok" } };
    const run = compareRuns(previous, [{ id: "services/pending", state: "ok", hash: "h1" }], NOW);
    expect(reviewQueue(run, { "services/pending": "2026-10-03" })).toEqual([
      { id: "services/pending", reason: "unreviewed-change", url: null },
    ]);
    expect(reviewQueue(run, { "services/pending": "2026-10-04" }).map(x => x.id)).toEqual(["services/pending"]);
  });

  it("keeps the complete queue independently of a capped human report", () => {
    const results = Array.from({ length: 120 }, (_, i) => ({ id: `services/s${i}`, state: "thin" as const }));
    const run = compareRuns({}, results, NOW);
    const queue = reviewQueue(run, {});
    expect(queue).toHaveLength(120);
    expect(renderReport(queue, { date: "2026-10-05", titles: {}, counts: run.counts, max: 3 })).toContain("117 more");
  });
});

describe("missingBodyFigures", () => {
  const figures = [{ raw: "5", value: 5 }, { raw: "1,000", value: 1000 }];
  it("lists body numbers that appear on no source of an entry read in full", () => {
    const results = [
      { id: "services/a", state: "ok" as const, figures },
      { id: "services/b", state: "ok" as const, figures },
      { id: "services/unread", state: "ok" as const },
      { id: "services/rendered", state: "ok" as const, figures },
    ];
    const bodies = { "services/a": "Free plan: 5 GB and 1,000 requests.", "services/b": "Free plan: 5 GB, 2,000 requests and 3 projects.", "services/unread": "9 GB", "services/rendered": "9 GB" };
    expect(missingBodyFigures(results, bodies, { "services/rendered": ["https://rendered.test/pricing"] })).toEqual({ "services/b": ["2,000", "3"] });
  });
});
