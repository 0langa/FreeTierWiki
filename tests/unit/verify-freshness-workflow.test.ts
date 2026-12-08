import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

import { runStep, stepScript, workflowStep, writeExecutable } from "../support/workflow-steps";

const workflow = fs.readFileSync(new URL("../../.github/workflows/freshness.yml", import.meta.url), "utf8").replace(/\r\n/g, "\n");

it("publishes only a fast-forward from the same baseline commit the scanner read", () => {
  const steps = workflow.split("\n      - name: ");
  const read = steps.find((step) => step.startsWith("Load last week's hashes\n"));
  const write = steps.find((step) => step.startsWith("Save this week's hashes\n"));

  expect(read).toContain("id: baseline");
  expect(read).toContain("revision=$(git rev-parse FETCH_HEAD)");
  expect(read).toContain('git show "$revision:source-hashes.json" > data/source-hashes.json');
  expect(read).toContain("printf 'revision=%s\\n' \"$revision\" >> \"$GITHUB_OUTPUT\"");
  expect(read).toContain("printf 'revision=none\\n' >> \"$GITHUB_OUTPUT\"");

  expect(write).toContain('BASELINE_REVISION: ${{ steps.baseline.outputs.revision }}');
  expect(write).toContain('if [ "$BASELINE_REVISION" = "none" ]; then');
  expect(write).toContain("git switch --orphan freshness-data");
  expect(write).toContain('git switch --force -C freshness-data "$BASELINE_REVISION"');
  expect(write).not.toMatch(/\bgit\s+(?:fetch|pull|rebase)\b/);
  expect(write?.match(/^\s*git push.*$/gm)?.map((line) => line.trim())).toEqual(["git push origin freshness-data"]);
});

it("closes the older pricing-check issues only after a production run opened a new one", () => {
  const steps = workflow.split("\n      - name: ").map((step) => step.split("\n")[0]);
  expect(steps.indexOf("Open an issue when something needs a look")).toBeGreaterThan(0);
  expect(steps.indexOf("Close the issues this one supersedes")).toBe(steps.indexOf("Open an issue when something needs a look") + 1);
  expect(steps.indexOf("Save this week's hashes")).toBeGreaterThan(steps.indexOf("Close the issues this one supersedes"));

  const open = workflowStep(workflow, "Open an issue when something needs a look");
  expect(open).toContain("id: issue");
  expect(open).toContain("if: github.ref == 'refs/heads/main' && steps.check.outputs.flagged != '0'");
  const close = workflowStep(workflow, "Close the issues this one supersedes");
  expect(close).toContain("if: steps.issue.outputs.number != ''");
  // Closing old issues is housekeeping: its failure must not skip saving the hashes.
  expect(close).toContain("continue-on-error: true");
  expect(close).toContain("NEW_ISSUE: ${{ steps.issue.outputs.number }}");

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "freetier-issue-steps-"));
  try {
    const bin = path.join(dir, "bin");
    writeExecutable(bin, "gh", `printf '%s|' "$@" >> "$GH_LOG"; echo >> "$GH_LOG"
case "$1 $2" in
  "issue create") echo "$GH_ISSUE_URL" ;;
  "issue list") printf '%s\\n' 99 101 100 ;;
esac
`);
    fs.writeFileSync(path.join(dir, "freshness-report.md"), "# Pricing check\n");
    const env = { PATH: `${bin}:${process.env.PATH}`, GH_LOG: path.join(dir, "gh.log"), GITHUB_OUTPUT: path.join(dir, "output.txt"), FLAGGED: "3", RUN_URL: "https://example.test/run" };

    const opened = runStep(stepScript(open), { cwd: dir, env: { ...env, GH_ISSUE_URL: "https://github.com/owner/repo/issues/101" } });
    expect(opened.status, opened.stderr).toBe(0);
    expect(fs.readFileSync(env.GITHUB_OUTPUT, "utf8")).toBe("number=101\n");
    expect(fs.readFileSync(env.GH_LOG, "utf8")).toMatch(/^issue\|create\|--label\|freshness\|--title\|Pricing check \d{4}-\d{2}-\d{2}: 3 to look at\|--body-file\|freshness-report\.md\|$/m);

    fs.rmSync(env.GITHUB_OUTPUT);
    const odd = runStep(stepScript(open), { cwd: dir, env: { ...env, GH_ISSUE_URL: "created" } });
    expect(odd.status, odd.stderr).toBe(0);
    expect(odd.stdout).toContain("::warning::Could not read the new issue number");
    expect(fs.existsSync(env.GITHUB_OUTPUT)).toBe(false);

    fs.writeFileSync(env.GH_LOG, "");
    const closed = runStep(stepScript(close), { cwd: dir, env: { ...env, NEW_ISSUE: "101" } });
    expect(closed.status, closed.stderr).toBe(0);
    const comment = "Superseded by #101. Each weekly check carries the full review queue forward.";
    expect(fs.readFileSync(env.GH_LOG, "utf8")).toBe([
      "issue|list|--label|freshness|--state|open|--limit|100|--json|number|--jq|.[].number|",
      `issue|close|99|--comment|${comment}|`,
      `issue|close|100|--comment|${comment}|`,
      "",
    ].join("\n"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
