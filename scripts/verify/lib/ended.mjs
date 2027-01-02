// @ts-check
// Pure logic for the ended-offers job: which listed offers are past their announced end, and what their pages say now.

/** The last day an announced end still counts as running, or undefined without a date. Same rule as src/lib/announced-end.ts. @param {string} ends */
export function lastDay(ends) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(ends)) return ends;
  const month = ends.match(/^(\d{4})-(\d{2})$/);
  return month ? new Date(Date.UTC(Number(month[1]), Number(month[2]), 0)).toISOString().slice(0, 10) : undefined;
}

/**
 * Rows of the live catalog whose announced end was before `today` (YYYY-MM-DD).
 * @template {{ ends?: string | null }} T
 * @param {T[]} entries
 * @param {string} today
 * @returns {T[]}
 */
export function pastEnd(entries, today) {
  return entries.filter(({ ends }) => {
    const last = ends ? lastDay(ends) : undefined;
    return last !== undefined && today > last;
  });
}

const NOTICE = /\b(?:shut(?:s|ting)? ?down|sunset(?:ting)?|wind(?:s|ing)?[ -]down|clos(?:e|es|ed|ing) (?:on|in|down)|retire[ds]?|retirement|discontinued|no longer (?:available|accept\w*|offer\w*)|has ended)\b/i;

/** @param {string} url */
const site = (url) => new URL(url).hostname.split(".").slice(-2).join(".");

/**
 * What the provider's pages say after the announced end. A closed service often keeps its website up, so only two
 * answers mean something: `gone` (the pricing page is missing or now leads to another site) supports the end, and
 * `no-notice` (the pricing page loads, and no readable page mentions a shutdown) suggests the provider changed its mind.
 * @typedef {{ url: string, status: number, finalUrl?: string, text: string, accessIssue?: string }} Page
 * @param {Page[]} pages The pricing page first.
 * @returns {"gone" | "notice" | "no-notice" | "unreadable"}
 */
export function endSignal(pages) {
  const [pricing] = pages;
  if (!pricing) return "unreadable";
  if (pricing.status === 404 || pricing.status === 410) return "gone";
  if (pricing.status === 200 && pricing.finalUrl && site(pricing.finalUrl) !== site(pricing.url)) return "gone";
  if (pages.some((page) => NOTICE.test(page.text))) return "notice";
  return pricing.status === 200 && !pricing.accessIssue && pricing.text.length >= 400 ? "no-notice" : "unreadable";
}
