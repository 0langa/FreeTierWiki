import { formatDay, formatMonth } from "@/lib/format";
import type { AtlasEntry } from "@/types/content";

/** `ends` while the provider has announced the end without a date. */
export const END_WITHOUT_DATE = "soon";

const isMonth = (ends: string) => ends.length === 7;

/** "1 Mar 2027", "Apr 2027" when the provider names only the month, or undefined without a date. */
export function endDate(ends: string): string | undefined {
  if (ends === END_WITHOUT_DATE) return undefined;
  return isMonth(ends) ? formatMonth(`${ends}-01`) : formatDay(ends);
}

/** The label in lists: "Ends 1 Mar 2027", "Ends Apr 2027" or "Ending soon", and "Ended 1 Mar 2027" once that has passed. */
export function endLabel(ends: string, passed = false): string {
  const date = endDate(ends);
  return date ? `${passed ? "Ended" : "Ends"} ${date}` : "Ending soon";
}

/** "on 1 Mar 2027" or "in Apr 2027", to follow a verb. Undefined without a date. */
export function endPhrase(ends: string): string | undefined {
  const date = endDate(ends);
  return date && `${isMonth(ends) ? "in" : "on"} ${date}`;
}

/** The announced day, or the last day of the announced month: the offer counts as running through it. */
function lastDay(ends: string): string | undefined {
  if (ends === END_WITHOUT_DATE) return undefined;
  if (!isMonth(ends)) return ends;
  const [year, month] = ends.split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

/** Whether the announced end is over on `today` (YYYY-MM-DD). Never without a date. */
export function hasPassed(ends: string, today: string): boolean {
  const last = lastDay(ends);
  return last !== undefined && today > last;
}

/**
 * The entry as it stands on the build day. Once the announced end has passed it counts as ended everywhere, before a
 * review gets to it. The added note repeats the announcement and does not claim that anyone checked the provider since.
 */
export function endIfPast(entry: AtlasEntry, now: Date): AtlasEntry {
  const last = entry.ends && lastDay(entry.ends);
  if (!entry.ends || !last || entry.status === "ended" || !hasPassed(entry.ends, now.toISOString().slice(0, 10))) return entry;
  const note = `The provider announced that this free offer would end ${endPhrase(entry.ends)}.`;
  return { ...entry, status: "ended", changes: [{ date: last, kind: "ended", note }, ...entry.changes] };
}
