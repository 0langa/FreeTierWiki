// @ts-check
import { pageAccessIssue, sourceSnapshot } from "./source-snapshot.mjs";

export const USER_AGENT = "freetier.wiki-verify/1.0 (+https://freetier.wiki/about/)";

/** Response header bytes a page may send. Node's fetch accepts 16 KiB by default; Webflow's pricing page sends more. */
export const MAX_HEADER_BYTES = 65_536;

/** @type {object | null | undefined} */
let dispatcher;

/**
 * A dispatcher of the same class as the one Node's fetch uses (a direct agent, or the proxy agent that
 * NODE_USE_ENV_PROXY selects), with a larger response header limit. Node keeps that class on its shared global
 * dispatcher, so no extra package is needed. Without one, requests use Node's default dispatcher.
 * @returns {object | undefined}
 */
export function largeHeaderDispatcher() {
  if (dispatcher === undefined) {
    /** @type {{ constructor: new (options: { maxHeaderSize: number }) => object } | undefined} */
    const builtin = Reflect.get(globalThis, Symbol.for("undici.globalDispatcher.1"));
    try {
      dispatcher = builtin ? new builtin.constructor({ maxHeaderSize: MAX_HEADER_BYTES }) : null;
    } catch {
      dispatcher = null;
    }
  }
  return dispatcher ?? undefined;
}

/**
 * Fetches a page and returns its readable text. Never throws: a failure comes back as status 0 plus an error code.
 * @param {string} url
 * @returns {Promise<{ url: string, status: number, finalUrl?: string, error?: string, text: string, hash?: string, priceHash?: string, priceText?: string, legacyHash?: string, hashVersion?: number, markupHash?: string, legacyMarkupHash?: string, accessIssue?: string }>}
 */
export async function fetchText(url) {
  try {
    /** @type {RequestInit & { dispatcher?: object }} */
    const init = {
      redirect: "follow",
      // Without a language, some sites (Google's docs, for one) pick a different translation per request.
      headers: { "user-agent": USER_AGENT, accept: "text/html", "accept-language": "en-US,en;q=0.9" },
      signal: AbortSignal.timeout(15_000),
      dispatcher: largeHeaderDispatcher(),
    };
    const response = await fetch(url, init);
    if (!response.ok) {
      // A bot check can answer with a server error status. It is a blocked request, not a site that is down.
      let challenge = response.headers.get("cf-mitigated") === "challenge";
      if (!challenge && response.status >= 500) challenge = pageAccessIssue(await response.text().catch(() => "")) === "challenge";
      else await response.body?.cancel().catch(() => {});
      return { url, status: response.status, finalUrl: response.url, text: "", ...(challenge ? { accessIssue: "challenge" } : {}) };
    }
    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (type && !/^(?:text\/|application\/(?:xhtml\+xml|json|xml)$)/i.test(type)) {
      await response.body?.cancel().catch(() => {});
      return {url,status:response.status,finalUrl:response.url,text:'',accessIssue:'non-text'};
    }
    return { url, status: response.status, finalUrl: response.url, ...sourceSnapshot(await response.text()) };
  } catch (error) {
    const cause = /** @type {{ cause?: { code?: string }, name?: string }} */ (error);
    return { url, status: 0, error: String(cause?.cause?.code ?? cause?.name ?? error), text: "" };
  }
}
