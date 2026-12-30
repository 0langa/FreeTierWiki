// @ts-check
// Pure logic for the weekly pricing-page check: classify a failed fetch, compare two runs, build the review queue
// and write the report.
import { missingFigures, normalizeUrl } from "./depth.mjs";
import { HASH_VERSION } from "./source-snapshot.mjs";
export { hashExcerpt } from "./source-snapshot.mjs";

/** Consecutive misses required before the report recommends fixing or removing the entry. */
export const DEAD_AFTER_RUNS = 3;

/** Review queue reasons, most urgent first. Each queued entry carries the first reason that applies. */
export const QUEUE_REASONS = /** @type {const} */ ([
  "dead", "source-not-found", "changed", "figures-missing", "unreviewed-change", "rendered-source-review",
  "overdue-review", "down", "blocked", "thin", "partial-source-access", "new-baseline",
]);

// Request failures that mean the site is down rather than refusing the request: DNS, refused or reset connections,
// timeouts, an expired certificate, or a server that ends the TLS handshake (OpenSSL 3.5 renamed that last code).
const DOWN_ERRORS = new Set([
  "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH",
  "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "TimeoutError",
  "CERT_HAS_EXPIRED", "ERR_SSL_SSL/TLS_ALERT_HANDSHAKE_FAILURE", "ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE",
]);

/** @param {{ status: number, error?: string, accessIssue?: string }} t */
const isGone = (t) => t.status === 404 || t.status === 410 || t.error === "ERR_INVALID_URL";
/** @param {{ status: number, error?: string, accessIssue?: string }} t */
const isDown = (t) => t.accessIssue === "maintenance" || (t.status >= 500 && t.status <= 599 && t.accessIssue !== "challenge") ||
  (t.status === 0 && DOWN_ERRORS.has(t.error ?? ""));

/**
 * `excerptChars` is the length of the page's price-related excerpt. A page without a single such line (a script
 * shell, a bot check, a sign-in page) is not a reading of the pricing: its hash would never change, so it counts
 * as thin, never as ok, and the weekly run cannot confirm the entry from it.
 * A failed request is dead (404 or 410, an invalid URL), down (HTTP 500-599, DNS, connection, timeout and TLS
 * handshake errors, an expired certificate, a maintenance page) or blocked (401, 403, 429, 451, a bot check or sign-in page, anything else).
 * @param {Array<{ status: number, chars: number, excerptChars?: number, error?: string, accessIssue?: string }>} tried
 * @param {number} [thinBelow]
 * @returns {"ok" | "thin" | "dead" | "down" | "blocked"}
 */
export function classifyFetch(tried, thinBelow = 400) {
  if (tried.some((t) => t.status === 200 && !t.accessIssue && t.chars >= thinBelow && t.excerptChars !== 0)) return "ok";
  if (tried.some((t) => t.status === 200 && !t.accessIssue)) return "thin";
  if (tried.length > 0 && tried.every(isGone)) return "dead";
  if (tried.length > 0 && tried.every(isDown)) return "down";
  return "blocked";
}

/**
 * @typedef {typeof QUEUE_REASONS[number]} QueueReason
 * @typedef {{ requestedUrl: string, url: string, state: string, status: number, accessIssue?: string, error?: string, hash?: string, markupHash?: string, priceHash?: string, hashVersion?: number, retainedFingerprint?: boolean }} SourceDocument
 * @typedef {{ url: string, state: string, status: number, accessIssue?: string, error?: string }} SourceIssue
 * @typedef {{ url: string, change: "price-lines" | "added" | "removed" | "moved" | "readable", from?: string, to?: string, priceLines?: string }} SourceChange
 * @typedef {{ hash: string, hashVersion: number, markupHash: string, priceHash?: string, url: string, coverageVersion?: number, verificationDate: string, acknowledgedAt: string }} ReviewedFingerprint
 * @typedef {{ hash?: string, hashVersion?: number, markupHash?: string, priceHash?: string, url?: string | null, coverageVersion?: number, sourceDocuments?: SourceDocument[], reviewedFingerprint?: ReviewedFingerprint, checkedAt: string, changedAt?: string, failures: number, flaps: number, state: string, downSince?: string, downRuns?: number }} StoredEntry
 * @typedef {{ id: string, state: "ok" | "thin" | "dead" | "down" | "blocked", down?: boolean, hash?: string, legacyHash?: string, hashVersion?: number, markupHash?: string, legacyMarkupHash?: string, priceHash?: string, url?: string | null, coverageVersion?: number, sourceDocuments?: SourceDocument[], priceLines?: Record<string, string>, figures?: Array<{ raw: string, value: number | undefined }> }} RunResult
 * @typedef {{ next: Record<string, StoredEntry>, changed: string[], dead: string[], thin: string[], blocked: string[], down: string[], added: string[], changes: Record<string, SourceChange[]>, counts: Record<string, number> }} Comparison
 * @typedef {{ id: string, reason: QueueReason, url: string | null, sourceIssues?: SourceIssue[], browserSources?: string[], downSince?: string, downRuns?: number, changedSources?: SourceChange[], missingFigures?: string[] }} QueueItem
 */

/**
 * The sources whose price lines changed, that were added or removed, that now resolve to another page, or that were
 * read for the first time. Changes elsewhere on a page do not count. A source stored before price lines were
 * tracked takes its first price-line hash silently. A record without source documents counts as one source.
 * @param {StoredEntry} before
 * @param {RunResult} result
 * @returns {SourceChange[]}
 */
export function changedSources(before, result) {
  /** @param {StoredEntry | RunResult} entry @returns {Map<string, Partial<SourceDocument>>} */
  const documents = (entry) => new Map((entry.sourceDocuments ?? [{ requestedUrl: "", url: entry.url ?? "", hash: entry.hash, priceHash: entry.priceHash }])
    .map((source) => [source.requestedUrl ?? "", source]));
  const old = documents(before);
  const current = documents(result);
  /** @type {SourceChange[]} */
  const changes = [];
  for (const [url, source] of current) {
    const prior = old.get(url);
    const lines = result.priceLines?.[url];
    /** @param {SourceChange["change"]} change @param {{ from?: string, to?: string }} [moved] */
    const add = (change, moved = {}) => changes.push({ url, change, ...moved, ...(lines !== undefined ? { priceLines: lines } : {}) });
    if (!prior) add("added");
    // A source that was not read in this run keeps its last fingerprint and cannot have changed.
    else if (!source.hash || source.retainedFingerprint) continue;
    else if (!prior.hash) add("readable");
    else if (normalizeUrl(prior.url ?? "") !== normalizeUrl(source.url ?? "")) add("moved", { from: prior.url, to: source.url });
    else if (prior.priceHash && source.priceHash && prior.priceHash !== source.priceHash) add("price-lines");
  }
  for (const url of old.keys()) if (!current.has(url)) changes.push({ url, change: "removed" });
  return changes;
}

/** @param {StoredEntry | undefined} entry */
function withoutDownStreak(entry) {
  const copy = { ...entry };
  delete copy.downSince;
  delete copy.downRuns;
  return copy;
}

/**
 * Only a source-level change flags an entry: price lines, the source set or a source's final URL (see changedSources).
 * Text and markup changes elsewhere still update the stored hashes and the `flaps` counter, which is information only.
 * @param {Record<string, StoredEntry>} previous
 * @param {RunResult[]} results
 * @param {string} now
 * @returns {Comparison}
 */
export function compareRuns(previous, results, now) {
  /** @type {Record<string, StoredEntry>} */
  const next = {};
  /** @type {string[]} */
  const changed = [];
  /** @type {string[]} */
  const dead = [];
  /** @type {string[]} */
  const added = [];
  /** @type {string[]} */
  const thin = [];
  /** @type {string[]} */
  const blocked = [];
  /** @type {string[]} */
  const down = [];
  /** @type {Record<string, SourceChange[]>} */
  const changes = {};
  /** @type {Record<string, number>} */
  const counts = { ok: 0, thin: 0, dead: 0, down: 0, blocked: 0 };
  for (const result of results) {
    const before = previous[result.id];
    counts[result.state] += 1;
    // A down streak counts the consecutive runs in which the entry's pricing source (or every source) was down.
    /** @type {{ downSince?: string, downRuns?: number }} */
    const streak = (result.down ?? result.state === "down")
      ? { downSince: before?.downRuns && before.downSince ? before.downSince : now.slice(0, 10), downRuns: (before?.downRuns ?? 0) + 1 }
      : {};
    if (streak.downRuns) down.push(result.id);
    if (result.state === "ok" && result.hash) {
      const storedVersion = before?.hashVersion ?? 1;
      const comparableHash = storedVersion >= 2 ? result.hash : (result.legacyHash ?? result.hash);
      // Version 3 kept the text hash and normalised the markup, so a version 2 record is compared with the version 2 markup hash.
      const comparableMarkup = storedVersion === 2 && result.hashVersion !== 2 ? (result.legacyMarkupHash ?? result.markupHash) : result.markupHash;
      const markupChanged = before?.markupHash !== undefined && comparableMarkup !== undefined && before.markupHash !== comparableMarkup;
      const expandedBaseline = Boolean(before?.hash) && (((result.hashVersion ?? 1) >= 2 && storedVersion < 2) || (result.coverageVersion ?? 0) > (before?.coverageVersion ?? 0));
      const baseline = !before?.hash || expandedBaseline;
      const sourceChanges = before && !baseline ? changedSources(before, result) : [];
      const differs = sourceChanges.length > 0 || (Boolean(before?.hash) && (before?.hash !== comparableHash || markupChanged));
      next[result.id] = {
        hash: result.hash,
        hashVersion: result.hashVersion ?? before?.hashVersion,
        markupHash: result.markupHash,
        ...(result.priceHash ? { priceHash: result.priceHash } : {}),
        url: result.url ?? before?.url ?? null,
        checkedAt: now,
        changedAt: baseline || sourceChanges.length ? now : before?.changedAt,
        failures: 0,
        flaps: differs && !baseline ? (before?.flaps ?? 0) + 1 : 0,
        state: "ok",
        ...(result.coverageVersion ? { coverageVersion: result.coverageVersion, sourceDocuments: result.sourceDocuments } : {}),
        ...streak,
      };
      // A review stays current until a flagged change. An unflagged one, such as the first price-line hash of a source
      // stored before price lines were tracked or a version 2 record read as version 3, re-states it with the current hashes.
      const review = before?.reviewedFingerprint;
      if (!baseline && !sourceChanges.length && review && before && reviewMatches(before)) {
        const current = next[result.id];
        current.reviewedFingerprint = {
          ...review,
          hash: result.hash,
          hashVersion: current.hashVersion ?? review.hashVersion,
          markupHash: current.markupHash ?? review.markupHash,
          ...(current.priceHash ? { priceHash: current.priceHash } : {}),
        };
      }
      if (baseline) added.push(result.id);
      else if (sourceChanges.length) {
        changed.push(result.id);
        changes[result.id] = sourceChanges;
      }
      continue;
    }
    const failures = result.state === "dead" ? (before?.state === "dead" ? before.failures : 0) + 1 : 0;
    // Keep the last successful fingerprint and its provenance. Store current access failures separately.
    next[result.id] = {
      ...withoutDownStreak(before),
      url: before?.hash ? before.url ?? null : result.url ?? before?.url ?? null,
      checkedAt: now,
      failures,
      flaps: before?.flaps ?? 0,
      state: result.state,
      sourceDocuments: result.sourceDocuments,
      ...streak,
    };
    if (!reviewMatches(next[result.id])) delete next[result.id].reviewedFingerprint;
    if (result.state === "dead" && failures >= DEAD_AFTER_RUNS) dead.push(result.id);
    if (result.state === "thin") thin.push(result.id);
    if (result.state === "blocked") blocked.push(result.id);
  }
  return { next, changed, dead, thin, blocked, down, added, changes, counts };
}

/**
 * Numbers in entry bodies that appear on none of the entry's fetched sources. Only entries whose every cited source
 * was read as static text in this run are checked, and entries with sources that need a browser are skipped.
 * @param {RunResult[]} results
 * @param {Record<string, string>} bodies entry bodies by id; leave out entries that should not be checked
 * @param {Record<string, string[]>} [browserSources]
 * @returns {Record<string, string[]>}
 */
export function missingBodyFigures(results, bodies, browserSources = {}) {
  /** @type {Record<string, string[]>} */
  const gaps = {};
  for (const result of results) {
    if (!result.figures || browserSources[result.id]?.length || !bodies[result.id]) continue;
    const missing = missingFigures(bodies[result.id], result.figures);
    if (missing.length) gaps[result.id] = missing;
  }
  return gaps;
}

/**
 * The complete queue is independent of report length. An unchanged hash does not erase an earlier
 * unreviewed change; unreadable pages still need a source comparison. Each entry appears once, under the first
 * reason in QUEUE_REASONS that applies, and carries the details of every reason (down streak, changed sources,
 * missing figures, unreadable sources).
 * @param {Comparison} run
 * @param {Record<string, string | undefined>} lastVerifiedById
 * @param {{browserSources?: Record<string, string[]>, browserMaxAgeDays?: number, maxAgeDays?: number}} [policy]
 * @param {{missingFigures?: Record<string, string[]>}} [checks]
 * @returns {QueueItem[]}
 */
export function reviewQueue(run, lastVerifiedById, { browserSources = {}, browserMaxAgeDays = 7, maxAgeDays = 90 } = {}, { missingFigures = {} } = {}) {
  const dead = new Set(run.dead);
  const changed = new Set(run.changed);
  const added = new Set(run.added);
  /** @type {QueueItem[]} */
  const queue = [];
  for (const [id, entry] of Object.entries(run.next)) {
    const date = Object.hasOwn(lastVerifiedById, id) ? lastVerifiedById[id] : entry.reviewedFingerprint?.verificationDate;
    const elapsed = date ? (Date.parse(entry.checkedAt.slice(0, 10)) - Date.parse(date)) / 86_400_000 : Infinity;
    const ageDays = Number.isFinite(elapsed) ? elapsed : Infinity;
    const dateRolledBack = Boolean(lastVerifiedById[id] && lastVerifiedById[id] < (entry.reviewedFingerprint?.verificationDate ?? ""));
    const sourceIssues = entry.sourceDocuments?.filter((source) => source.state !== "ok").map(({ requestedUrl, state, status, accessIssue, error }) => ({
      url: requestedUrl, state, status, ...(accessIssue ? { accessIssue } : {}), ...(error ? { error } : {}),
    }));
    /** @type {Record<QueueReason, boolean>} */
    const applies = {
      dead: dead.has(id),
      "source-not-found": entry.state === "dead",
      changed: changed.has(id),
      "figures-missing": Boolean(missingFigures[id]?.length),
      // An earlier change or baseline that has not been acknowledged since. This run's own baseline is new-baseline.
      "unreviewed-change": entry.state === "ok" && !added.has(id) && (!hasCurrentReview(entry) || dateRolledBack),
      "rendered-source-review": Boolean(browserSources[id]?.length) && ageDays >= browserMaxAgeDays,
      "overdue-review": ageDays >= maxAgeDays,
      down: Boolean(entry.downRuns),
      blocked: entry.state === "blocked",
      thin: entry.state === "thin",
      "partial-source-access": entry.state === "ok" && Boolean(sourceIssues?.length),
      "new-baseline": added.has(id),
    };
    const reason = QUEUE_REASONS.find((candidate) => applies[candidate]);
    if (!reason) continue;
    queue.push({
      id, reason, url: entry.url ?? null,
      ...(sourceIssues?.length ? { sourceIssues } : {}),
      ...(browserSources[id]?.length ? { browserSources: browserSources[id] } : {}),
      ...(entry.downRuns ? { downSince: entry.downSince, downRuns: entry.downRuns } : {}),
      ...(run.changes?.[id]?.length ? { changedSources: run.changes[id] } : {}),
      ...(missingFigures[id]?.length ? { missingFigures: missingFigures[id] } : {}),
    });
  }
  return queue.sort((a, b) => a.id.localeCompare(b.id));
}

/** @type {Record<QueueReason, string>} */
const SECTIONS = {
  dead: `Official page not found for ${DEAD_AFTER_RUNS}+ runs: fix the link or remove the entry`,
  "source-not-found": "Source not found: recheck the cited URL",
  changed: "Price lines or cited sources changed: compare the entry with the changed sources",
  "figures-missing": "Numbers in the entry appear on none of its fetched sources: check each one",
  "unreviewed-change": "Earlier source changes still need review",
  "rendered-source-review": "Rendered source comparison is due: static text cannot establish current plan cells",
  "overdue-review": "Entry comparison is overdue even though source hashes may be stable",
  down: "Pricing source down (server error, DNS, connection or timeout): check again later; a long streak can mean the service closed",
  blocked: "Source request blocked: use a browser or another official source",
  thin: "Too little readable source text: use a browser or another official source",
  "partial-source-access": "Some cited sources are unreadable: check the exact URLs in the complete queue",
  "new-baseline": "New or expanded source baseline: compare the published entry",
};

/**
 * One section per queue reason, in queue order. Lines show the entry's details but never fetched page text.
 * @param {QueueItem[]} queue
 * @param {{ date: string, titles: Record<string, string>, counts: Record<string, number>, max?: number }} options
 * @returns {string}
 */
export function renderReport(queue, { date, titles, counts, max = 80 }) {
  const plural = (/** @type {number} */ n, /** @type {string} */ word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  // The URL is shown as code so a redirect target is never a clickable link in the issue.
  const line = (/** @type {QueueItem} */ item) => {
    const errors = [...new Set((item.sourceIssues ?? []).flatMap(({ error }) => error ? [error] : []))];
    const details = [
      ...(errors.length ? [`fetch errors ${errors.map((error) => `\`${error}\``).join(", ")}`] : []),
      ...(item.downRuns ? [`down since ${item.downSince}, ${plural(item.downRuns, "run")}`] : []),
      ...(item.changedSources?.length ? [plural(item.changedSources.length, "changed source")] : []),
      ...(item.missingFigures?.length ? [`not on sources: ${item.missingFigures.map((figure) => `\`${figure}\``).join(", ")}`] : []),
    ];
    return `- \`${item.id}\` — ${titles[item.id] ?? item.id}${item.url ? ` — \`${item.url}\`` : ""}${details.length ? ` (${details.join("; ")})` : ""}`;
  };
  const section = (/** @type {QueueReason} */ reason) => {
    const items = queue.filter((item) => item.reason === reason);
    return items.length === 0
      ? ""
      : `\n## ${SECTIONS[reason]} (${items.length})\n${items.slice(0, max).map(line).join("\n")}${items.length > max ? `\n- … and ${items.length - max} more` : ""}\n`;
  };
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return `${[
    `# Pricing check ${date}`,
    "",
    `Read ${total} entries: ${counts.ok ?? 0} readable, ${counts.thin ?? 0} with too little readable text, ${counts.down ?? 0} down, ${counts.blocked ?? 0} blocked, ${counts.dead ?? 0} not found.`,
    ...QUEUE_REASONS.map(section),
    "\nThe complete review queue is saved as freshness-review.json (in the Actions pricing-check artifact for workflow runs), with the current price lines of each changed source. Section lists above may be shortened.\n",
  ]
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd()}\n`;
}

/** A date label never acknowledges a source revision; only a deliberate fingerprint review does.
 * @param {StoredEntry} entry
 */
export function hasCurrentReview(entry) {
  return entry.hashVersion === HASH_VERSION && reviewMatches(entry);
}

/** @param {StoredEntry} entry */
function reviewMatches(entry) {
  const review = entry.reviewedFingerprint;
  if (!review || !entry.hash || !entry.url || !review.verificationDate || !review.acknowledgedAt) return false;
  if (review.coverageVersion !== entry.coverageVersion || normalizeUrl(review.url) !== normalizeUrl(entry.url)) return false;
  // A review covers the price lines it saw. One made before price lines were tracked covers the whole text and markup.
  if (review.priceHash !== undefined) return review.priceHash === entry.priceHash;
  return Boolean(entry.markupHash && review.hashVersion === entry.hashVersion && review.hash === entry.hash && review.markupHash === entry.markupHash);
}

/** Validate the complete explicit batch before returning any changed records.
 * @param {Record<string, StoredEntry>} entries
 * @param {string[]} ids
 * @param {Record<string, string | undefined>} lastVerifiedById
 * @param {string} now
 * @returns {Record<string, StoredEntry>}
 */
export function acknowledgeSources(entries, ids, lastVerifiedById, now) {
  if (!ids.length) throw new Error("Acknowledgement requires explicit non-empty IDs");
  const next = { ...entries };
  for (const id of ids) {
    if (!Object.hasOwn(lastVerifiedById, id)) throw new Error(`Unknown content id: ${id}`);
    const entry = entries[id];
    let validUrl = false;
    try { const url = new URL(entry?.url ?? ""); validUrl = ["http:", "https:"].includes(url.protocol) && Boolean(url.hostname); } catch { /* Invalid source identity cannot be acknowledged. */ }
    // A version 2 record (scanned before version 3) can still be acknowledged; compareRuns carries the review over.
    if (!entry || entry.state !== "ok" || (entry.hashVersion !== 2 && entry.hashVersion !== HASH_VERSION) || typeof entry.hash !== "string" || !entry.hash.trim() || typeof entry.markupHash !== "string" || !entry.markupHash.trim() || typeof entry.url !== "string" || !validUrl) {
      throw new Error(`${id}: acknowledgement needs a current readable v2 or v${HASH_VERSION} source fingerprint; scan the source first`);
    }
    if (entry.coverageVersion && (!Array.isArray(entry.sourceDocuments) || !entry.sourceDocuments.length ||
      entry.sourceDocuments.some((source) => source?.state !== "ok" || !source.hash || !source.markupHash))) {
      throw new Error(`${id}: acknowledgement requires a readable fingerprint for every cited source`);
    }
    const date = lastVerifiedById[id];
    const changedDate = (entry.changedAt ?? entry.checkedAt)?.slice(0, 10);
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !changedDate || !/^\d{4}-\d{2}-\d{2}$/.test(changedDate) || date < changedDate) {
      throw new Error(`${id}: lastVerified must record a source comparison on or after ${changedDate ?? "the stored revision date"}`);
    }
    // The price-line hash keeps the review current through later changes elsewhere on the pages.
    const priceHash = typeof entry.priceHash === "string" && entry.priceHash ? { priceHash: entry.priceHash } : {};
    next[id] = { ...entry, reviewedFingerprint: { hash: entry.hash, hashVersion: entry.hashVersion, markupHash: entry.markupHash, ...priceHash, url: normalizeUrl(entry.url), ...(entry.coverageVersion ? { coverageVersion: entry.coverageVersion } : {}), verificationDate: date, acknowledgedAt: now } };
  }
  return next;
}
