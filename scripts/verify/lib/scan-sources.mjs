// Read every explicitly cited policy document, once per run. A readable pricing page cannot hide
// a changed billing/help page or a failed secondary source. This is source tracking, not verification.
import crypto from "node:crypto";
import { sourceFigures } from "./depth.mjs";
import { fetchText } from "./fetch.mjs";
import { classifyFetch } from "./freshness.mjs";
import { SOURCE_NUMERIC_LOCALES } from "./numeric-format.mjs";
import { priceLines } from "./pages.mjs";
import { HASH_VERSION } from "./source-snapshot.mjs";

export const SOURCE_COVERAGE_VERSION = 1;
/** Characters of a changed source's price lines that the review queue shows. */
export const PRICE_LINES_CHARS = 1500;

const valid = (value) => typeof value === "string" && /^https?:\/\//i.test(value);
const sourceIdentity = (url) => {
  try { const parsed = new URL(url); parsed.hash = ""; return parsed.href; }
  catch { return url; } // fetchText records malformed URLs as failed sources without aborting the catalog.
};

/** @param {Record<string, unknown>} data */
export function trackedSourceUrls(data) {
  const cited = [data.pricingUrl, ...(Array.isArray(data.sourceUrls) ? data.sourceUrls : [])];
  const sources = cited.filter(valid);
  if (!sources.length) sources.push(...[data.docsUrl, data.officialUrl].filter(valid));
  return [...new Set(sources.map(sourceIdentity))];
}

/** The tracked identity of the entry's pricingUrl, or undefined when it cites none.
 * @param {Record<string, unknown>} data */
export function pricingSourceUrl(data) {
  return valid(data.pricingUrl) ? sourceIdentity(data.pricingUrl) : undefined;
}

/** A page's price lines for a reviewer, trimmed and capped at `max` characters.
 * @param {string} lines the price lines, one per line @param {number} [max] */
export function priceLinesExcerpt(lines, max = PRICE_LINES_CHARS) {
  const trimmed = lines.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1).trimEnd()}…` : trimmed;
}

/** @param {string} value */
const digest = (value) => crypto.createHash("sha256").update(value).digest("hex");

/**
 * An entry is down when its pricing source is down, or every source when it cites no pricing page.
 * `priceLines` (current price lines per readable source) and `figures` (every number on the sources, only when
 * all of them were read) serve this run's review queue; neither is stored.
 * @param {string} id
 * @param {Array<Awaited<ReturnType<typeof fetchText>> & { requestedUrl: string }>} pages
 * @param {import('./freshness.mjs').SourceDocument[]} [previousDocuments]
 * @param {{ pricingUrl?: string }} [options]
 */
export function summarizeSources(id, pages, previousDocuments = [], { pricingUrl } = {}) {
  const previous = new Map(previousDocuments.map((source) => [source.requestedUrl, source]));
  const tried = [];
  /** @type {Record<string, string>} */
  const currentLines = {};
  const sourceDocuments = pages.map((page) => {
    const attempt = { status: page.status, chars: page.text.length, error: page.error, accessIssue: page.accessIssue };
    tried.push(attempt);
    // Secondary API/setup/policy documents need not contain a pricing keyword to be worth tracking.
    const state = classifyFetch([attempt]);
    const before = previous.get(page.requestedUrl);
    const retained = state !== "ok" && before?.hash && before?.markupHash ? before : undefined;
    if (state === "ok") currentLines[page.requestedUrl] = priceLinesExcerpt(page.priceText ?? priceLines(page.text).join("\n"));
    return {
      requestedUrl: page.requestedUrl,
      url: retained?.url || page.finalUrl || page.url,
      state,
      status: page.status,
      ...(page.accessIssue ? { accessIssue: page.accessIssue } : {}),
      ...(page.error ? { error: page.error } : {}),
      ...(state === "ok" ? { hash: page.hash, markupHash: page.markupHash, ...(page.priceHash ? { priceHash: page.priceHash } : {}), hashVersion: page.hashVersion } : {}),
      ...(retained ? { hash: retained.hash, markupHash: retained.markupHash, ...(retained.priceHash ? { priceHash: retained.priceHash } : {}), hashVersion: retained.hashVersion, retainedFingerprint: true } : {}),
    };
  // Byte-wise URL ordering keeps Windows and Actions baselines identical regardless of locale.
  }).sort((a, b) => a.requestedUrl < b.requestedUrl ? -1 : a.requestedUrl > b.requestedUrl ? 1 : 0);
  const readable = classifyFetch(tried);
  const pricing = sourceDocuments.find((source) => source.requestedUrl === pricingUrl);
  const down = pricing ? pricing.state === "down" : sourceDocuments.length > 0 && sourceDocuments.every((source) => source.state === "down");
  const vector = (field) => sourceDocuments.map((source) => source.hash
    ? [source.requestedUrl, source.url, "ok", source[field]]
    : [source.requestedUrl, source.requestedUrl, "unavailable", null]);
  // Requested source order determines the primary identity, never response size or a temporary fallback.
  const primary = sourceDocuments.find((source) => source.requestedUrl === pages[0]?.requestedUrl);
  const readAll = sourceDocuments.length > 0 && sourceDocuments.every((source) => source.state === "ok");
  /** @type {ReturnType<typeof classifyFetch>} */
  const state = readable === "ok" || !down ? readable : "down";
  return {
    id,
    state,
    down,
    url: (primary?.hash ? primary.url : primary?.requestedUrl) ?? null,
    coverageVersion: SOURCE_COVERAGE_VERSION,
    sourceDocuments,
    ...(readable === "ok" ? {
      hash: digest(JSON.stringify(vector("hash"))),
      markupHash: digest(JSON.stringify(vector("markupHash"))),
      priceHash: digest(JSON.stringify(vector("priceHash"))),
      hashVersion: HASH_VERSION,
    } : {}),
    priceLines: currentLines,
    ...(readAll ? { figures: pages.flatMap((page) => sourceFigures(page.text, SOURCE_NUMERIC_LOCALES[page.requestedUrl])) } : {}),
  };
}

/**
 * @param {Array<{id: string, data: Record<string, unknown>}>} entries
 * @param {{fetchPage?: typeof fetchText, concurrency?: number, hostDelayMs?: number, previous?: Record<string, import('./freshness.mjs').StoredEntry>}} [options]
 */
export async function scanSources(entries, { fetchPage = fetchText, concurrency = 6, hostDelayMs = 250, previous = {} } = {}) {
  const urlsById = new Map(entries.map((entry) => [entry.id, trackedSourceUrls(entry.data)]));
  const pending = [...new Set([...urlsById.values()].flat())].map((url) => {
    let host;
    try { host = new URL(url).hostname; } catch { host = "invalid-url"; }
    return { url, host };
  });
  const fetched = new Map();
  const busy = new Set();
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function worker() {
    while (pending.length) {
      const index = pending.findIndex(({ host }) => !busy.has(host));
      if (index < 0) { await sleep(10); continue; }
      const { url, host } = pending.splice(index, 1)[0];
      busy.add(host);
      try { fetched.set(url, { ...await fetchPage(url), requestedUrl: url }); }
      finally { if (hostDelayMs > 0) await sleep(hostDelayMs); busy.delete(host); }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(6, concurrency)) }, worker));
  return entries.filter((entry) => urlsById.get(entry.id).length).map((entry) => summarizeSources(entry.id, urlsById.get(entry.id).map((url) => fetched.get(url)), previous[entry.id]?.sourceDocuments, { pricingUrl: pricingSourceUrl(entry.data) }));
}
