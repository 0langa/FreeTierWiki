// @ts-check
// Sets the review dates in an entry's frontmatter. Only the lastVerified and lastUpdated lines change; every other
// byte of the file, line endings included, stays as it was.

/** @param {string} key */
const dateLine = (key) => new RegExp(`^${key}:([ \\t]+)(['"]?)(\\d{4}-\\d{2}-\\d{2})(?:T[0-9:.]+Z?)?\\2[ \\t]*$`);

/**
 * Sets `lastVerified: <date>`, and `lastUpdated: <date>` when `updated` is true. A missing lastVerified line is
 * added right after lastUpdated. A quoted date stays quoted. Throws, changing nothing, when the file has no
 * frontmatter or a date line holds something other than a single date.
 * @param {string} text the entry file
 * @param {string} date YYYY-MM-DD
 * @param {{ updated?: boolean }} [options]
 * @returns {{ text: string, before: { lastVerified?: string, lastUpdated?: string } }}
 */
export function setEntryDates(text, date, { updated = false } = {}) {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const fence = (/** @type {string | undefined} */ line) => line !== undefined && /^---[ \t]*\r?\n?$/.test(line);
  const end = fence(lines[0]) ? lines.findIndex((line, index) => index > 0 && fence(line)) : -1;
  if (end < 0) throw new Error("no frontmatter");
  /** @param {"lastVerified" | "lastUpdated"} key */
  const find = (key) => {
    const at = lines.slice(1, end).flatMap((line, index) => (line.startsWith(`${key}:`) ? [index + 1] : []));
    if (at.length > 1) throw new Error(`${key} appears ${at.length} times in the frontmatter`);
    if (!at.length) return undefined;
    const [, body, eol] = /** @type {RegExpExecArray} */ (/^([^\r\n]*)(\r?\n?)$/.exec(lines[at[0]]));
    const match = dateLine(key).exec(body);
    if (!match) throw new Error(`${key} is not a single date: ${body}`);
    return { index: at[0], space: match[1], quote: match[2], value: match[3], eol };
  };
  const verified = find("lastVerified");
  const lastUpdated = find("lastUpdated");
  /** @type {{ lastVerified?: string, lastUpdated?: string }} */
  const before = {};
  if (verified) before.lastVerified = verified.value;
  if (lastUpdated) before.lastUpdated = lastUpdated.value;
  if (updated) {
    if (!lastUpdated) throw new Error("no lastUpdated line to set");
    lines[lastUpdated.index] = `lastUpdated:${lastUpdated.space}${lastUpdated.quote}${date}${lastUpdated.quote}${lastUpdated.eol}`;
  }
  if (verified) {
    lines[verified.index] = `lastVerified:${verified.space}${verified.quote}${date}${verified.quote}${verified.eol}`;
  } else {
    if (!lastUpdated) throw new Error("no lastUpdated line to add lastVerified after");
    lines.splice(lastUpdated.index + 1, 0, `lastVerified: ${date}${lastUpdated.eol}`);
  }
  return { text: lines.join(""), before };
}
