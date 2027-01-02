// @ts-check
// Looks for offers that the live site still lists after their announced end. Writes commit.txt when the site needs a
// rebuild, and issue.md when a provider's pages no longer mention the end. Run by .github/workflows/ended-offers.yml.
// Usage: node scripts/verify/check-ended.mjs --out <dir> [--api <url>] [--today YYYY-MM-DD]
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { endSignal, lastDay, pastEnd } from "./lib/ended.mjs";
import { fetchText } from "./lib/fetch.mjs";

const { values } = parseArgs({
  options: {
    out: { type: "string" },
    api: { type: "string", default: "https://freetier.wiki/api/v1/entries.json" },
    today: { type: "string", default: new Date().toISOString().slice(0, 10) },
  },
});
if (!values.out) throw new Error("--out <dir> is required");

const SAYS = {
  gone: "its pricing page is gone or leads to another site",
  notice: "its pages still carry the shutdown notice",
  "no-notice": "its pricing page loads and no page mentions a shutdown any more",
  unreadable: "its pages could not be read",
};

const response = await fetch(values.api, { signal: AbortSignal.timeout(30_000) });
if (!response.ok) throw new Error(`${values.api}: HTTP ${response.status}`);
/** @type {{ generated: string, entries: Array<{ name: string, url: string, ends?: string | null, pricingUrl: string | null, officialUrl: string | null, sources: string[] }> }} */
const catalog = await response.json();
const rows = pastEnd(catalog.entries, values.today);

if (rows.length === 0) {
  console.log(`No listed offer is past its end on ${values.today}.`);
} else {
  const stuck = rows.filter(({ ends }) => catalog.generated > (lastDay(ends ?? "") ?? ""));
  // A build after the end should have moved these, so another one would change nothing.
  if (stuck.length > 0) throw new Error(`Still listed by the build of ${catalog.generated}: ${stuck.map(({ name }) => name).join(", ")}`);

  const found = await Promise.all(
    rows.map(async (row) => {
      const urls = [...new Set([row.pricingUrl ?? row.officialUrl, row.officialUrl, ...row.sources])].filter((url) => url !== null).slice(0, 8);
      return { ...row, signal: endSignal(await Promise.all(urls.map((url) => fetchText(url)))) };
    }),
  );
  const line = (/** @type {typeof found[number]} */ { name, ends, signal }) => `- ${name} (${ends}): ${SAYS[signal]}.`;
  fs.writeFileSync(path.join(values.out, "commit.txt"), [`content: move ended offers ${values.today}`, "", ...found.map(line), ""].join("\n"));
  console.log(found.map(line).join("\n"));

  const doubtful = found.filter(({ signal }) => signal === "no-notice");
  if (doubtful.length > 0) {
    fs.writeFileSync(
      path.join(values.out, "issue.md"),
      [
        "The announced end of these offers has passed and the site now lists them as ended. Their pricing page still loads, and none of their pages mentions a shutdown any more, so the provider may have changed its mind.",
        "",
        ...doubtful.map(({ name, url, ends, pricingUrl, officialUrl }) => `- [${name}](${url}), announced end ${ends}: ${pricingUrl ?? officialUrl}`),
        "",
        "If an offer goes on, correct or remove `ends` in its entry. Otherwise archive it as described in docs/content-maintenance.md.",
        "",
      ].join("\n"),
    );
  }
}
