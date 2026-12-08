// @ts-check
// Quote check for a review run: every quote a reader, verifier or auditor gives must appear in the stored source text.

/** Straight and curly quote marks, which pages and reviewers use interchangeably. */
const QUOTE_MARKS = /["'‘’‚‛“”„‟]/g;
const ELLIPSIS = /…|\.{3,}/;

/**
 * Lowercase, without quote marks, with every run of whitespace as one space.
 * @param {string} text
 */
export function normalizeQuote(text) {
  return text.toLowerCase().replace(QUOTE_MARKS, "").replace(/\s+/g, " ").trim();
}

/**
 * The normalized parts of a quote that must appear in the source. A quote shortened with … or ... is cut there,
 * and only parts longer than three characters count. A quote with no part to look for cannot pass.
 * @param {string} quote
 * @returns {string[]}
 */
export function quoteFragments(quote) {
  const normalized = normalizeQuote(quote);
  if (!ELLIPSIS.test(normalized)) return normalized ? [normalized] : [];
  return normalized.split(ELLIPSIS).map((part) => part.trim()).filter((part) => part.length > 3);
}

/**
 * True when one page holds every part of the quote.
 * @param {string} quote
 * @param {string[]} pages page texts, already passed through normalizeQuote
 */
export function quoteFound(quote, pages) {
  const fragments = quoteFragments(quote);
  return fragments.length > 0 && pages.some((page) => fragments.every((fragment) => page.includes(fragment)));
}

/**
 * The record's own quote and the quote of each finding, skipping empty ones.
 * @param {{ quote?: unknown, findings?: unknown }} record
 * @returns {string[]}
 */
export function recordQuotes(record) {
  const findings = Array.isArray(record.findings) ? record.findings : [];
  return [record.quote, ...findings.map((finding) => finding?.quote)].filter(
    /** @returns {quote is string} */ (quote) => typeof quote === "string" && quote.trim() !== "",
  );
}

/**
 * @param {Array<{ id: string, quote?: unknown, findings?: unknown }>} records
 * @param {(id: string) => string[] | undefined} readPages the stored page texts of an entry
 * @returns {{ found: number, missing: Array<{ id: string, quote: string }>, noEvidence: string[] }}
 */
export function checkQuotes(records, readPages) {
  /** @type {Map<string, string[]>} */
  const pages = new Map();
  let found = 0;
  /** @type {Array<{ id: string, quote: string }>} */
  const missing = [];
  for (const record of records) {
    let texts = pages.get(record.id);
    if (!texts) pages.set(record.id, (texts = (readPages(record.id) ?? []).map(normalizeQuote)));
    for (const quote of recordQuotes(record)) {
      if (quoteFound(quote, texts)) found += 1;
      else missing.push({ id: record.id, quote });
    }
  }
  const noEvidence = [...new Set(missing.map(({ id }) => id))].filter((id) => !pages.get(id)?.length);
  return { found, missing, noEvidence };
}
