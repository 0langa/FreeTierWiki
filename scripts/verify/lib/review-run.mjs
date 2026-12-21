// @ts-check
// One weekly review run: the reader, audit and verifier JSON files, merged into one record per entry,
// plus the records file and the write-up tables built from them.
import fs from "node:fs";
import path from "node:path";

/** @typedef {"unchanged" | "corrected" | "status_changed" | "ended" | "page_not_found" | "unresolved"} Outcome */
/** @typedef {{ id: string, [key: string]: unknown }} RunRecord */
/** @typedef {{ readers: RunRecord[], audits: RunRecord[], verifiers: RunRecord[] }} Run */
/**
 * @typedef {{ id: string, reason: string | null, outcome: Outcome, sourceUrl: string | null, quote: string | null,
 *   readerOutcome?: Outcome, auditOutcome?: Outcome, verifierOutcome?: Outcome, overridden: boolean,
 *   editsSummary: string | null, verdicts: string[] }} MergedRecord
 */

/** @type {Outcome[]} */
export const OUTCOMES = ["unchanged", "corrected", "status_changed", "ended", "page_not_found", "unresolved"];
const LABELS = /** @type {Record<Outcome, string>} */ ({
  unchanged: "unchanged", corrected: "corrected", status_changed: "status changed", ended: "ended", page_not_found: "page not found", unresolved: "unresolved",
});
const CONTENT_ID = /^(services|tools)\/[a-z0-9][a-z0-9-]*$/;

/**
 * @param {unknown} value
 * @returns {value is Outcome}
 */
export function isOutcome(value) {
  return OUTCOMES.includes(/** @type {Outcome} */ (value));
}

/**
 * A run file: a JSON array of objects, each with a content ID.
 * @param {string} file
 * @returns {RunRecord[]}
 */
export function readRecords(file) {
  const values = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(values)) throw new Error(`${file}: expected a JSON array of review records`);
  return values.map((value, index) => {
    if (!value || typeof value !== "object" || Array.isArray(value) || typeof value.id !== "string" || !CONTENT_ID.test(value.id)) {
      throw new Error(`${file}: record ${index + 1} has no valid content id`);
    }
    return value;
  });
}

/**
 * Reads reader-*.json, audit-*.json and verify-*.json from a run folder in natural name order,
 * so a later file (reader-10 after reader-9) wins for an entry that appears twice.
 * @param {string} dir
 * @returns {Run}
 */
export function readRun(dir) {
  const names = fs.readdirSync(dir).filter((name) => /^(reader|audit|verify)-.+\.json$/.test(name))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  if (!names.length) throw new Error(`${dir} has no reader-*.json, audit-*.json or verify-*.json files`);
  /** @type {Run} */
  const run = { readers: [], audits: [], verifiers: [] };
  for (const name of names) {
    const kind = name.startsWith("verify-") ? "verifiers" : name.startsWith("audit-") ? "audits" : "readers";
    const field = kind === "verifiers" ? "finalOutcome" : "outcome";
    for (const record of readRecords(path.join(dir, name))) {
      if (!isOutcome(record[field])) throw new Error(`${name}: ${record.id} has ${field} ${JSON.stringify(record[field])}; expected one of ${OUTCOMES.join(", ")}`);
      run[kind].push(record);
    }
  }
  return run;
}

/**
 * The queue file: a JSON array of { id, reason } (or the scanner's { entries: [...] } file).
 * @param {unknown} value
 * @returns {Array<{ id: string, reason: string | null }>}
 */
export function parseQueue(value) {
  const items = Array.isArray(value) ? value : /** @type {{ entries?: unknown }} */ (value)?.entries;
  if (!Array.isArray(items)) throw new Error("--queue must be a JSON array of { id, reason }");
  return items.map((item, index) => {
    if (typeof item?.id !== "string") throw new Error(`--queue item ${index + 1} has no id`);
    return { id: item.id, reason: typeof item.reason === "string" ? item.reason : null };
  });
}

/**
 * The overrides file: a JSON object { id: outcome }.
 * @param {unknown} value
 * @returns {Record<string, Outcome>}
 */
export function parseOverrides(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("--overrides must be a JSON object { id: outcome }");
  for (const [id, outcome] of Object.entries(value)) {
    if (!CONTENT_ID.test(id)) throw new Error(`--overrides: ${id} is not a content id`);
    if (!isOutcome(outcome)) throw new Error(`--overrides: ${id} has ${JSON.stringify(outcome)}; expected one of ${OUTCOMES.join(", ")}`);
  }
  return /** @type {Record<string, Outcome>} */ (value);
}

/** @param {unknown} value */
const text = (value) => (typeof value === "string" && value.trim() ? value.trim() : null);

/**
 * One record per entry. The final outcome is the override, else the verifier's finalOutcome, else the reader's
 * outcome (the audit's only when no reader saw the entry). Entries follow the queue order; the rest follow by ID.
 * The evidence comes from the first of verifier, reader and audit that reached the final outcome and gave a quote.
 * @param {Run} run
 * @param {{ queue?: Array<{ id: string, reason: string | null }>, overrides?: Record<string, Outcome> }} [options]
 * @returns {MergedRecord[]}
 */
export function mergeRun(run, { queue = [], overrides = {} } = {}) {
  /** @param {RunRecord[]} records */
  const byId = (records) => new Map(records.map((record) => [record.id, record]));
  const readers = byId(run.readers), audits = byId(run.audits), verifiers = byId(run.verifiers);
  /** @type {Map<string, { index: number, reason: string | null }>} */
  const queued = new Map();
  queue.forEach(({ id, reason }, index) => { if (!queued.has(id)) queued.set(id, { index, reason }); });
  const ids = [...new Set([...readers.keys(), ...verifiers.keys(), ...audits.keys(), ...Object.keys(overrides)])];
  ids.sort((a, b) => (queued.get(a)?.index ?? Infinity) - (queued.get(b)?.index ?? Infinity) || a.localeCompare(b));
  return ids.map((id) => {
    const reader = readers.get(id), audit = audits.get(id), verifier = verifiers.get(id);
    const readerOutcome = /** @type {Outcome | undefined} */ (reader?.outcome);
    const auditOutcome = /** @type {Outcome | undefined} */ (audit?.outcome);
    const verifierOutcome = /** @type {Outcome | undefined} */ (verifier?.finalOutcome);
    const outcome = overrides[id] ?? verifierOutcome ?? readerOutcome ?? auditOutcome;
    if (!outcome) throw new Error(`${id}: no outcome`);
    /** @type {Array<{ record: RunRecord, said: Outcome | undefined }>} */
    const sources = [];
    if (verifier) sources.push({ record: verifier, said: verifierOutcome });
    if (reader) sources.push({ record: reader, said: readerOutcome });
    if (audit) sources.push({ record: audit, said: auditOutcome });
    const evidence = sources.find(({ record, said }) => said === outcome && text(record.quote))?.record
      ?? sources.find(({ record }) => text(record.quote))?.record
      ?? sources.find(({ record }) => text(record.sourceUrl))?.record;
    const findings = Array.isArray(verifier?.findings) ? verifier.findings : [];
    return {
      id,
      reason: queued.get(id)?.reason ?? null,
      outcome,
      sourceUrl: text(evidence?.sourceUrl),
      quote: text(evidence?.quote),
      ...(readerOutcome ? { readerOutcome } : {}),
      ...(auditOutcome ? { auditOutcome } : {}),
      ...(verifierOutcome ? { verifierOutcome } : {}),
      overridden: Object.hasOwn(overrides, id),
      editsSummary: text(verifier?.editsSummary),
      verdicts: findings.flatMap((finding) => (text(finding?.verdict) ? [String(finding.verdict).trim().toLowerCase()] : [])),
    };
  });
}

/**
 * The records file that the acknowledge-review workflow reads after the review PR merges.
 * @param {MergedRecord[]} records
 */
export function recordsJson(records) {
  return `${JSON.stringify(records.map(({ id, reason, outcome, sourceUrl, quote }) => ({ id, reason, outcome, sourceUrl, quote })), null, 2)}\n`;
}

/**
 * Reader quality, judged against the final outcomes. A flag is any reader outcome other than unchanged; it counts
 * as checked once a verifier or an override decided the entry.
 * @param {MergedRecord[]} records
 */
export function readerQuality(records) {
  const flagged = records.filter((record) => record.readerOutcome && record.readerOutcome !== "unchanged");
  const checked = flagged.filter((record) => record.verifierOutcome || record.overridden);
  const unresolved = records.filter((record) => record.readerOutcome === "unresolved");
  const audited = records.filter((record) => record.auditOutcome);
  /** @type {Record<string, number>} */
  const counts = {};
  for (const verdict of records.flatMap((record) => record.verdicts)) counts[verdict] = (counts[verdict] ?? 0) + 1;
  const verdicts = Object.fromEntries(Object.entries(counts).sort(([a, x], [b, y]) => y - x || a.localeCompare(b)));
  return {
    read: records.filter((record) => record.readerOutcome).length,
    flagged: flagged.length,
    confirmed: checked.filter((record) => record.outcome !== "unchanged" && record.outcome !== "unresolved").length,
    rejected: checked.filter((record) => record.outcome === "unchanged").length,
    stillUnresolved: checked.filter((record) => record.outcome === "unresolved").length,
    notChecked: flagged.length - checked.length,
    readerUnresolved: unresolved.length,
    laterCompared: unresolved.filter((record) => record.outcome !== "unresolved").length,
    audited: audited.length,
    auditFlagged: audited.filter((record) => record.auditOutcome !== "unchanged").length,
    verdicts,
  };
}

/** @param {string} value */
const oneLine = (value) => value.replace(/\s+/g, " ").trim();
/** @param {string} value */
const cell = (value) => oneLine(value).replace(/\|/g, "\\|");
/** @param {string} url */
const host = (url) => {
  try { return new URL(url).hostname || url; } catch { return url; }
};
/** @param {Record<string, number>} counts @param {(key: string) => string} [label] */
const countList = (counts, label = (key) => key) =>
  Object.entries(counts).filter(([, count]) => count > 0).map(([key, count]) => `${count} ${label(key)}`).join(", ") || "none";

/**
 * The write-up sections: counts, reader quality, corrections and the full disposition table.
 * @param {MergedRecord[]} records
 * @param {{ unqueued?: number }} [options] queued entries that have no record in this run
 */
export function renderReviewMarkdown(records, { unqueued = 0 } = {}) {
  /** @type {Record<string, number>} */
  const outcomes = Object.fromEntries(OUTCOMES.map((outcome) => [outcome, 0]));
  /** @type {Record<string, number>} */
  const reasons = {};
  for (const record of records) {
    outcomes[record.outcome] += 1;
    const reason = record.reason ?? "no queue reason";
    reasons[reason] = (reasons[reason] ?? 0) + 1;
  }
  const quality = readerQuality(records);
  const lines = [
    "## Counts",
    "",
    `- Outcomes (${records.length} entries): ${countList(outcomes, (outcome) => LABELS[/** @type {Outcome} */ (outcome)])}.`,
    `- Queue reasons: ${countList(reasons)}.`,
    ...(unqueued ? [`- Queued entries with no record in this run: ${unqueued}.`] : []),
    "",
    "## Reader quality",
    "",
    `- Entries flagged by readers (any outcome other than unchanged): ${quality.flagged} of ${quality.read}.`,
    `- Flags confirmed: ${quality.confirmed}.`,
    `- Flags rejected: ${quality.rejected}.`,
    ...(quality.stillUnresolved ? [`- Flags still unresolved: ${quality.stillUnresolved}.`] : []),
    ...(quality.notChecked ? [`- Flags no verifier or override decided: ${quality.notChecked}.`] : []),
    `- Reader \`unresolved\` later compared: ${quality.laterCompared} of ${quality.readerUnresolved}.`,
    ...(Object.keys(quality.verdicts).length ? [`- Verifier findings: ${countList(quality.verdicts)}.`] : []),
    ...(quality.audited ? [`- Audit: ${quality.audited} entries re-read, ${quality.auditFlagged} flagged.`] : []),
    "",
    "## Corrections",
    "",
  ];
  const corrections = records.filter((record) => ["corrected", "status_changed", "ended"].includes(record.outcome));
  for (const record of corrections) {
    const summary = record.editsSummary ? oneLine(record.editsSummary) : "No edit summary recorded.";
    const source = record.sourceUrl
      ? ` Source: [${host(record.sourceUrl)}](${record.sourceUrl})${record.quote ? `, "${oneLine(record.quote)}"` : ""}.`
      : "";
    const kind = record.outcome === "corrected" ? "" : ` (${LABELS[record.outcome]})`;
    lines.push(`- **${record.id}**${kind}: ${summary}${/[.!?]$/.test(summary) ? "" : "."}${source}`);
  }
  if (!corrections.length) lines.push("None.");
  lines.push("", "## Disposition", "", "| Entry | Reason | Outcome | Evidence |", "| --- | --- | --- | --- |");
  for (const record of records) {
    const evidence = [
      record.sourceUrl ? `[source](${cell(record.sourceUrl)})` : "",
      record.quote ? `“${cell(record.quote)}”` : "",
    ].filter(Boolean).join(": ") || "none";
    lines.push(`| \`${record.id}\` | ${cell(record.reason ?? "")} | ${LABELS[record.outcome]} | ${evidence} |`);
  }
  return `${lines.join("\n")}\n`;
}
