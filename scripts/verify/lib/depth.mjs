// @ts-check
// Pure rules for a "deep" entry body: the `##` sections in SECTIONS, in that order, and 350 to 700 words in all.
// The CLI in scripts/verify/check-depth.mjs feeds real files in; the unit tests feed fixtures.
import { detectNumericLocale, numericValue, parseNumericLocale } from "./numeric-format.mjs";

export const SECTIONS = [
  { title: "What the free plan gives you", minWords: 80, maxWords: 140 },
  { title: "When you hit a limit", minWords: 60, maxWords: 120 },
  { title: "Gotchas", bullets: 3 },
  { title: "Alternatives in this atlas", minLinks: 2, maxLinks: 3 },
  { title: "Questions people ask", questions: 3 },
];

export const BODY_MIN_WORDS = 350;
export const BODY_MAX_WORDS = 700;

/** A body counts as deepened once it has at least one `##` heading. */
/** @param {string} body */
export function isDeep(body) {
  return /^##\s/m.test(body ?? "");
}

/** Link targets do not count as words or figures; only the visible text does. */
/** @param {string} markdown */
export function visibleText(markdown) {
  return markdown
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*]\s+/gm, "")
    .replace(/[*_`]/g, "");
}

/** @param {string} markdown */
export function countWords(markdown) {
  return visibleText(markdown).split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

/**
 * Splits a body into the text before the first `##` heading and one part per `##` heading.
 * @param {string} body
 * @returns {{ intro: string, sections: Array<{ title: string, text: string }> }}
 */
export function splitSections(body) {
  const parts = body.split(/^##\s+(.+)$/m);
  const intro = parts[0].trim();
  const sections = [];
  for (let i = 1; i < parts.length; i += 2) sections.push({ title: parts[i].trim(), text: (parts[i + 1] ?? "").trim() });
  return { intro, sections };
}

const MULTIPLIERS = /** @type {Record<string, number>} */ ({ k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, b: 1e9, billion: 1e9 });
const FIGURE = /(?<![\p{L}\d.,])((?:\d+(?:[.,]\d+|[ \u00a0\u202f]\d{3}(?!\d))*|[.,]\d+)(?:e[+-]?\d+)?)(?:\s?(thousand|million|billion)\b|(k|m|b)(?![\p{L}\d]))?/giu;
const GROUP_SPACE = /[ \u00a0\u202f]/;
// A currency sign, perhaps with a space, right before a number.
const CURRENCY_BEFORE = /\p{Sc}\s?$/u;
// A price split across elements: "$19 .99" from <span>$19</span><span>.99</span>.
const SPLIT_PRICE = /\p{Sc}\s?(\d+)\s([.,]\d{1,2})(?![\d.,])/gu;

/**
 * Every number in the text, as the value a reader would take from it ("2 million" and "2,000,000" are the same).
 * @param {string} text
 * English notation is the default. Source-specific hints resolve ambiguous values such as 1.234.
 * Malformed numeric tokens are retained with an undefined value so claims cannot evade checking.
 * After a currency sign a space ends the number: "$119 105 \u20ac" is two prices (often two currencies side by side),
 * not 119,105; no locale writes a space-grouped amount after the sign.
 * @param {{ numericLocale?: import("./numeric-format.mjs").NumericLocale }} [options]
 * @returns {Array<{ raw: string, value: number | undefined }>}
 */
export function extractFigures(text, { numericLocale } = {}) {
  const locale = parseNumericLocale(numericLocale) ?? "en-US";
  const out = [];
  const figures = new RegExp(FIGURE.source, FIGURE.flags);
  for (let match; (match = figures.exec(text)); ) {
    let raw = match[0];
    let digits = match[1];
    // A lowercase single "m" or "b" is minutes, meters, or bits ("60m"), never million or billion.
    /** @type {string | undefined} */
    let multiplier = match[2] ?? (match[3] === "m" || match[3] === "b" ? undefined : match[3]);
    if (GROUP_SPACE.test(digits) && CURRENCY_BEFORE.test(text.slice(Math.max(0, match.index - 2), match.index))) {
      raw = digits = digits.split(GROUP_SPACE)[0];
      multiplier = undefined;
      figures.lastIndex = match.index + digits.length;
    }
    const base = numericValue(digits, locale);
    const value = base === undefined ? undefined : multiplier ? base * MULTIPLIERS[multiplier.toLowerCase()] : base;
    out.push({ raw: raw.trim(), value: Number.isFinite(value) ? value : undefined });
  }
  return out;
}

/**
 * The figures a fetched source page supports. Without an explicit hint the page's own number typography is used
 * when it is unambiguous (see detectNumericLocale), and a price split across elements ("$19 .99") also counts whole.
 * @param {string} text
 * @param {import("./numeric-format.mjs").NumericLocale} [numericLocale]
 * @returns {Array<{ raw: string, value: number | undefined }>}
 */
export function sourceFigures(text, numericLocale) {
  const locale = numericLocale ?? detectNumericLocale(text);
  const figures = extractFigures(text, { numericLocale: locale });
  for (const match of text.matchAll(SPLIT_PRICE)) {
    const value = numericValue(`${match[1]}${match[2]}`, locale ?? "en-US");
    if (value !== undefined) figures.push({ raw: match[0], value });
  }
  return figures;
}

/**
 * Figures in `body` that never appear in `evidence`. The body may only state numbers the source shows.
 * @param {string} body
 * @param {string} evidence
 * @param {{ numericLocale?: import("./numeric-format.mjs").NumericLocale }} [options]
 * @returns {string[]}
 */
export function unsupportedFigures(body, evidence, options) {
  return missingFigures(body, extractFigures(evidence, options));
}

/** Canonical semantic versions and IPv4 examples are literal identifiers, never alternative numeric magnitudes.
 * @param {string} raw
 */
function dottedIdentifier(raw) {
  if (!/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2,3}$/.test(raw)) return false;
  const parts = raw.split('.');
  return parts.length === 3 || parts.every(part => Number(part) <= 255);
}

/**
 * Figures in an entry body that no figure in `evidence` supports, as written in the body.
 * @param {string} body
 * @param {Array<{raw: string, value: number | undefined}>} evidence
 * @returns {string[]}
 */
export function missingFigures(body, evidence) {
  const known = new Set(evidence.map((figure) => figure.value).filter((value) => value !== undefined));
  const identifiers = new Set(evidence.filter(figure => figure.value === undefined && dottedIdentifier(figure.raw)).map(figure => figure.raw));
  const missing = new Set();
  for (const figure of extractFigures(visibleText(body))) {
    const supported = figure.value === undefined ? identifiers.has(figure.raw) : known.has(figure.value);
    if (!supported) missing.add(figure.raw);
  }
  return [...missing];
}

/** @param {string} url */
export function normalizeUrl(url) {
  try {
    const parsed = new URL(url);
    // Query values and path case can identify different documents (for example IBM's ?topic=).
    // Sort keys only: repeated values may be order-sensitive. Fragments do not change the fetched page.
    parsed.searchParams.sort();
    const query = parsed.searchParams.toString();
    return `${parsed.host.replace(/^www\./, "")}${parsed.pathname.replace(/\/+$/, "")}${query ? `?${query}` : ""}`;
  } catch {
    return url;
  }
}

/** @param {unknown} value */
function dateString(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  return typeof value === "string" ? value.slice(0, 10) : undefined;
}

/**
 * @typedef {{ url: string, fetchedAt: string, text: string, status?: number, accessIssue?: string, numericLocale?: import("./numeric-format.mjs").NumericLocale }} EvidencePage
 * @typedef {{
 *   id: string,
 *   data: Record<string, unknown>,
 *   body: string,
 *   entries: Map<string, { status?: unknown }>,
 *   evidence?: EvidencePage[],
 *   skipped?: boolean,
 * }} DepthInput
 */

/**
 * Every rule a deep body must pass. Returns problems; an empty list means the entry passes.
 * `evidence` is the fetched page text for this entry (local runs only). Without it the number check
 * is skipped, which is what CI does: the fetched pages are never committed.
 * A `skipped` entry (no page could be fetched) may only state numbers its frontmatter already holds.
 * @param {DepthInput} input
 * @returns {string[]}
 */
export function checkDepth({ id, data, body, entries, evidence, skipped = false }) {
  const problems = [];
  const words = countWords(body);
  if (words < BODY_MIN_WORDS || words > BODY_MAX_WORDS) {
    problems.push(`body has ${words} words; needs ${BODY_MIN_WORDS} to ${BODY_MAX_WORDS}`);
  }
  if (/[<>{}]/.test(body)) problems.push("body contains < > { or }; MDX would read them as code");
  if (body.split('\n').some(line => !/^#{2,3}\s/.test(line) && /#{2,3}\s/.test(line))) problems.push('body contains an embedded heading inside prose');

  const { sections } = splitSections(body);
  const titles = sections.map((section) => section.title);
  const expected = SECTIONS.map((section) => section.title);
  for (const title of expected) if (!titles.includes(title)) problems.push(`missing section "## ${title}"`);
  for (const title of titles) if (!expected.includes(title)) problems.push(`unexpected section "## ${title}"`);
  const order = titles.filter((title) => expected.includes(title));
  if (order.join("|") !== expected.filter((title) => order.includes(title)).join("|")) {
    problems.push(`sections out of order; expected: ${expected.join(", ")}`);
  }

  for (const rule of SECTIONS) {
    const section = sections.find((candidate) => candidate.title === rule.title);
    if (!section) continue;
    const name = `"${rule.title}"`;
    if (rule.minWords !== undefined && rule.maxWords !== undefined) {
      const count = countWords(section.text);
      if (count < rule.minWords || count > rule.maxWords) {
        problems.push(`${name} has ${count} words; needs ${rule.minWords} to ${rule.maxWords}`);
      }
    }
    if (rule.bullets !== undefined) {
      const bullets = section.text.split("\n").filter((line) => /^\s*[-*]\s+\S/.test(line)).length;
      if (bullets !== rule.bullets) problems.push(`${name} has ${bullets} bullets; needs ${rule.bullets}`);
    }
    if (rule.minLinks !== undefined && rule.maxLinks !== undefined) {
      const links = [...section.text.matchAll(/\]\(\/(services|tools)\/([^)#?]+?)\/?\)/g)].map((m) => `${m[1]}/${m[2]}`);
      const unique = [...new Set(links)];
      if (unique.length < rule.minLinks || unique.length > rule.maxLinks) {
        problems.push(`${name} links ${unique.length} entries; needs ${rule.minLinks} to ${rule.maxLinks}`);
      }
      for (const target of unique) {
        const found = entries.get(target);
        if (!found) problems.push(`${name} links /${target}/, which does not exist`);
        else if (found.status === "ended") problems.push(`${name} links /${target}/, which has status: ended`);
        if (target === id) problems.push(`${name} links the entry to itself`);
      }
      const external = [...section.text.matchAll(/\]\((https?:[^)]+)\)/g)];
      if (external.length) problems.push(`${name} must link only to entries in this atlas`);
    }
    if (rule.questions !== undefined) {
      const parts = section.text.split(/^###\s+(.+)$/m);
      const questions = [];
      for (let i = 1; i < parts.length; i += 2) questions.push({ q: parts[i].trim(), a: (parts[i + 1] ?? "").trim() });
      if (questions.length !== rule.questions) problems.push(`${name} has ${questions.length} questions; needs ${rule.questions}`);
      for (const { q, a } of questions) {
        if (!q.endsWith("?")) problems.push(`question "${q}" must end with "?"`);
        const sentences = a.split(/(?<=[.!?])\s+/).filter((s) => /[\p{L}\p{N}]/u.test(s)).length;
        if (sentences < 1 || sentences > 3) problems.push(`answer to "${q}" has ${sentences} sentences; needs 1 to 3`);
      }
    }
  }

  const sourceUrls = Array.isArray(data.sourceUrls) ? data.sourceUrls.map(String) : [];
  const figures = extractFigures(visibleText(body));
  if (figures.length && sourceUrls.length === 0) problems.push("body states numbers but 'sourceUrls' is empty");
  const pricingUrl = typeof data.pricingUrl === "string" ? data.pricingUrl : undefined;
  if (figures.length && pricingUrl && !sourceUrls.some((url) => normalizeUrl(url) === normalizeUrl(pricingUrl))) {
    problems.push("body states numbers but 'sourceUrls' does not list the 'pricingUrl'");
  }

  if (skipped) {
    const ft = /** @type {Record<string, unknown>} */ (data.freeTierDetails ?? {});
    const frontmatter = JSON.stringify([ft, data.description, data.whenToUse, data.whenNotToUse]);
    const missing = unsupportedFigures(body, frontmatter);
    if (missing.length) problems.push(`skipped entry states numbers its frontmatter lacks: ${missing.join(", ")}`);
  } else if (evidence) {
    const listed = new Set(sourceUrls.map(normalizeUrl));
    // Only pages the entry cites count as evidence: a number from an uncited page has no matching source.
    const usable = evidence.filter((page) => (page.status === undefined || page.status === 200) && !page.accessIssue && listed.has(normalizeUrl(page.url)));
    if (usable.length === 0) {
      problems.push("no fetched page for this entry matches 'sourceUrls'");
    } else {
      const missing = missingFigures(body, usable.flatMap((page) => sourceFigures(page.text, page.numericLocale)));
      if (missing.length) problems.push(`numbers not found on any fetched source page: ${missing.join(", ")}`);
      const fetched = usable.map((page) => page.fetchedAt.slice(0, 10)).sort().at(-1) ?? "";
      // A source review advances lastVerified; unchanged content keeps its lastUpdated date.
      const verified = dateString(data.lastVerified);
      if (!verified || verified < fetched) problems.push(`'lastVerified' (${verified ?? "none"}) is older than the fetch date ${fetched}`);
    }
  }

  return problems;
}
