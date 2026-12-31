import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { HASH_VERSION } from "../../scripts/verify/lib/source-snapshot.mjs";
import { jqMissing, readWorkflow, runStep, stepScript, workflowStep, writeExecutable } from "../support/workflow-steps";

const workflow = readWorkflow("acknowledge-review.yml");
const root = fileURLToPath(new URL("../../", import.meta.url));
const steps = ["Find the review records", "List the reviewed entries", "Acknowledge on freshness-data"];

let dir = "";
let gitEnv: Record<string, string> = {};
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "freetier-ack-review-"));
  // Isolate the test repositories from the developer's git settings, such as commit signing.
  fs.writeFileSync(path.join(dir, "gitconfig"), "");
  gitEnv = { GIT_CONFIG_GLOBAL: path.join(dir, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" };
  fs.mkdirSync(path.join(dir, "runner"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=Scanner", "-c", "user.email=scanner@example.test", ...args], { cwd, encoding: "utf8", env: { ...process.env, ...gitEnv } }).trim();

it("runs for merged routine review branches of this repository, and by hand with a PR number", () => {
  expect(workflow).toContain("on:\n  pull_request:\n    types: [closed]\n    branches: [main]\n  workflow_dispatch:\n    inputs:\n      pr:\n");
  expect(workflow).toContain("permissions:\n  contents: write\n  pull-requests: read\n\njobs:");
  expect(workflow).toContain([
    "    if: >-",
    "      github.event_name == 'workflow_dispatch' ||",
    "      (github.event.pull_request.merged == true &&",
    "      startsWith(github.event.pull_request.head.ref, 'routine/pricing-review-') &&",
    "      github.event.pull_request.head.repo.full_name == github.repository)",
  ].join("\n"));
  // The weekly scan's group, so a scan and an acknowledgement never write freshness-data at the same time.
  const group = readWorkflow("freshness.yml").match(/^concurrency:\n {2}group: (\S+)\n {2}cancel-in-progress: false$/m)?.[1];
  expect(group).toBe("freshness");
  expect(workflow).toContain(`    concurrency:\n      group: ${group}\n      cancel-in-progress: false\n`);
  expect(workflowStep(workflow, "Check out the merge commit")).toContain("ref: ${{ steps.review.outputs.commit }}");
  expect(workflowStep(workflow, "Set up Node")).toContain("node-version-file: .nvmrc");
  expect(workflowStep(workflow, "Install dependencies")).toContain("run: npm ci");
  // Event fields reach the shell only through environment variables.
  for (const name of steps) expect(stepScript(workflowStep(workflow, name))).not.toContain("${{");
  expect(stepScript(workflowStep(workflow, "Acknowledge on freshness-data"))).toContain(
    'node scripts/verify/acknowledge-freshness.mjs --hashes data/source-hashes.json \\\n    --ids-file "$RUNNER_TEMP/reviewed-ids.json" --skip-refused',
  );
});

describe("Find the review records", () => {
  const script = stepScript(workflowStep(workflow, "Find the review records"));
  const commit = "0123456789abcdef0123456789abcdef01234567";
  const run = (pr: string) => {
    const bin = path.join(dir, "bin"), fixtures = path.join(dir, "api");
    // A stand-in for `gh api <path> [--paginate] --jq <filter>` that answers from fixture files. The real `gh` always
    // ends lines with LF, while `jq` on Windows writes CRLF, so the stand-in drops the CR.
    writeExecutable(bin, "gh", [
      'set -o pipefail; shift; filter="."; endpoint=""',
      'while [ $# -gt 0 ]; do case "$1" in --paginate) shift ;; --jq) filter=$2; shift 2 ;; *) endpoint=$1; shift ;; esac; done',
      'jq -r "$filter" "$GH_FIXTURES/$(printf %s "$endpoint" | tr / _).json" | tr -d "\\r"',
      "",
    ].join("\n"));
    const write = (name: string, value: unknown) => {
      fs.mkdirSync(fixtures, { recursive: true });
      fs.writeFileSync(path.join(fixtures, `repos_owner_repo_pulls_${name}.json`), JSON.stringify(value));
    };
    write("95", { merged: true, base: { ref: "main" }, merge_commit_sha: commit });
    write("95_files", [
      { filename: "docs/reviews/2026-12-08-pricing-94.json", status: "added" },
      { filename: "docs/reviews/2026-12-08-pricing-94.md", status: "added" },
      { filename: "docs/reviews/2026-11-23-pricing-review.json", status: "modified" },
      { filename: "docs/reviews/2026-11-16-pricing-review.json", status: "removed" },
      { filename: "docs/reviews/archive/2026-10-01-pricing-1.json", status: "added" },
      { filename: "docs/reviews/source-review-policy.json", status: "modified" },
      { filename: "content/services/a.mdx", status: "modified" },
    ]);
    write("96", { merged: false, base: { ref: "main" }, merge_commit_sha: null });
    write("97", { merged: true, base: { ref: "main" }, merge_commit_sha: commit });
    write("97_files", [{ filename: "content/services/a.mdx", status: "modified" }]);
    const env = {
      PATH: `${bin}:${process.env.PATH}`, GH_FIXTURES: fixtures, GITHUB_REPOSITORY: "owner/repo", PR: pr, RUNNER_TEMP: path.join(dir, "runner"),
      GITHUB_OUTPUT: path.join(dir, `output-${pr}.txt`), GITHUB_STEP_SUMMARY: path.join(dir, `summary-${pr}.md`),
    };
    const result = runStep(script, { cwd: dir, env });
    const read = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");
    return { ...result, output: read(env.GITHUB_OUTPUT), summary: read(env.GITHUB_STEP_SUMMARY), records: read(path.join(env.RUNNER_TEMP, "records.txt")) };
  };

  it.skipIf(jqMissing)("lists the records files the merged PR adds or changes", () => {
    const result = run("95");
    expect(result.status, result.stderr).toBe(0);
    expect(result.records).toBe("docs/reviews/2026-12-08-pricing-94.json\ndocs/reviews/2026-11-23-pricing-review.json\n");
    expect(result.output).toBe(`commit=${commit}\nrecords=2\n`);
  });

  it.skipIf(jqMissing)("ends quietly without a records file and fails for an unmerged PR or a bad number", () => {
    const none = run("97");
    expect(none.status, none.stderr).toBe(0);
    expect(none.output).toBe(`commit=${commit}\nrecords=0\n`);
    expect(none.summary).toBe("PR #97 adds or changes no docs/reviews/*-pricing-*.json records file, so there is nothing to acknowledge.\n");
    const unmerged = run("96");
    expect(unmerged.status).not.toBe(0);
    expect(unmerged.stdout).toContain("::error::PR #96 is not merged into main");
    expect(unmerged.output).toBe("");
    const bad = run("9x");
    expect(bad.status).not.toBe(0);
    expect(bad.stdout).toContain("is not a pull request number");
  });
});

it.skipIf(jqMissing)("lists every reviewed entry except unresolved ones, once each", () => {
  const checkout = path.join(dir, "checkout");
  fs.mkdirSync(path.join(checkout, "docs/reviews"), { recursive: true });
  const files: Record<string, unknown> = {
    "docs/reviews/2026-12-08-pricing-94.json": [
      { id: "services/b", outcome: "corrected" }, { id: "services/a", outcome: "unchanged" }, { id: "tools/c", outcome: "unresolved" },
      { id: "services/a", outcome: "unchanged" }, "not a record",
    ],
    "docs/reviews/2026-12-08-2-pricing-94.json": [{ id: "tools/d", outcome: "page_not_found" }],
    "docs/reviews/2026-11-23-pricing-review.json": { entries: [{ id: "tools/e", outcome: "corrected" }] },
  };
  for (const [name, value] of Object.entries(files)) fs.writeFileSync(path.join(checkout, name), JSON.stringify(value));
  fs.writeFileSync(path.join(dir, "runner/records.txt"), `${Object.keys(files).join("\n")}\n`);
  const env = { RUNNER_TEMP: path.join(dir, "runner"), GITHUB_OUTPUT: path.join(dir, "output.txt") };
  const result = runStep(stepScript(workflowStep(workflow, "List the reviewed entries")), { cwd: checkout, env });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain("::warning::docs/reviews/2026-11-23-pricing-review.json is not a JSON array of review records, so it was skipped.");
  expect(JSON.parse(fs.readFileSync(path.join(dir, "runner/reviewed-ids.json"), "utf8"))).toEqual(["services/a", "services/b", "tools/d"]);
  expect(fs.readFileSync(env.GITHUB_OUTPUT, "utf8")).toBe("count=3\n");
});

// Each test starts dozens of git processes, which takes seconds on Windows.
describe("Acknowledge on freshness-data", { timeout: 60_000 }, () => {
  const script = stepScript(workflowStep(workflow, "Acknowledge on freshness-data"));
  const source = { state: "ok", hash: "h1", hashVersion: HASH_VERSION, markupHash: "m1", url: "https://a.test/pricing", checkedAt: "2026-12-07T20:00:00Z", changedAt: "2026-12-07T20:00:00Z", failures: 0, flaps: 0 };
  // services/b changed after its review date, so the acknowledgement refuses it.
  const baseline = { updatedAt: "2026-12-07T20:00:00Z", entries: { "services/a": source, "services/b": { ...source, changedAt: "2026-12-09T20:00:00Z" } } };
  const publication = '{"published":"2026-11-15"}\n';

  /** A bare origin whose freshness-data branch was written by a scan, and a checkout of the merged review. */
  const setup = (ids: string[]) => {
    const origin = path.join(dir, "origin.git"), seed = path.join(dir, "seed"), checkout = path.join(dir, "checkout");
    git(dir, "init", "-q", "--bare", origin);
    fs.mkdirSync(seed);
    fs.writeFileSync(path.join(seed, "source-hashes.json"), `${JSON.stringify(baseline, null, 1)}\n`);
    fs.writeFileSync(path.join(seed, "review-publication-2026-11-15.json"), publication);
    git(seed, "init", "-q", "-b", "freshness-data");
    git(seed, "add", ".");
    git(seed, "commit", "-q", "-m", "pricing hashes 2026-12-07");
    git(seed, "remote", "add", "origin", `file://${origin}`);
    git(seed, "push", "-q", "origin", "freshness-data");
    fs.mkdirSync(path.join(checkout, "content/services"), { recursive: true });
    for (const slug of ["a", "b"]) fs.writeFileSync(path.join(checkout, `content/services/${slug}.mdx`), `---\ntitle: ${slug}\nlastUpdated: 2026-10-01\nlastVerified: 2026-12-08\n---\n${slug}\n`);
    fs.symlinkSync(path.join(root, "scripts"), path.join(checkout, "scripts"));
    git(checkout, "init", "-q", "-b", "main");
    git(checkout, "add", ".");
    git(checkout, "commit", "-q", "-m", "Review December 8 pricing");
    git(checkout, "remote", "add", "origin", `file://${origin}`);
    fs.writeFileSync(path.join(dir, "runner/reviewed-ids.json"), JSON.stringify(ids));
    // Passes every call to git through, except that it can fail a push or move the branch just before one.
    const realGit = execFileSync("bash", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    const bin = path.join(dir, "bin");
    writeExecutable(bin, "git", [
      'if [ "$1" = "push" ] && [ -n "$FAIL_PUSH" ]; then echo "fatal: simulated push failure" >&2; exit 1; fi',
      'if [ "$1" = "push" ] && [ -n "$MOVE_BEFORE_PUSH" ] && [ ! -e "$MOVE_BEFORE_PUSH" ]; then',
      '  touch "$MOVE_BEFORE_PUSH"',
      `  ${JSON.stringify(realGit)} -C "$SEED" push -q origin HEAD:refs/heads/freshness-data`,
      "fi",
      `exec ${JSON.stringify(realGit)} "$@"`,
      "",
    ].join("\n"));
    const env = {
      ...gitEnv, PATH: `${bin}:${process.env.PATH}`, PR: "95", SEED: seed, RUNNER_TEMP: path.join(dir, "runner"),
      GITHUB_OUTPUT: path.join(dir, "output.txt"), GITHUB_STEP_SUMMARY: path.join(dir, "summary.md"),
    };
    return { origin, seed, checkout, env };
  };
  const hashesAt = (origin: string) => JSON.parse(git(origin, "show", "freshness-data:source-hashes.json"));

  it("commits the acknowledged revisions on freshness-data as the bot and lists the refused IDs", () => {
    const { origin, checkout, env } = setup(["services/a", "services/b"]);
    const result = runStep(script, { cwd: checkout, env });
    expect(result.status, result.stderr).toBe(0);
    expect(git(origin, "log", "--format=%s|%an|%ae", "freshness-data").split("\n")).toEqual([
      "Acknowledge 1 reviewed source revisions from PR #95|github-actions[bot]|41898282+github-actions[bot]@users.noreply.github.com",
      "pricing hashes 2026-12-07|Scanner|scanner@example.test",
    ]);
    const hashes = hashesAt(origin);
    expect(hashes.entries["services/a"].reviewedFingerprint).toMatchObject({ hash: "h1", markupHash: "m1", verificationDate: "2026-12-08" });
    expect(hashes.entries["services/b"]).toEqual(baseline.entries["services/b"]);
    expect(`${git(origin, "show", "freshness-data:review-publication-2026-11-15.json")}\n`).toBe(publication);
    expect(fs.readFileSync(env.GITHUB_STEP_SUMMARY, "utf8")).toBe([
      "### Acknowledged source revisions from PR #95",
      "",
      "Acknowledged 1 of 2 IDs.",
      "Refused 1:",
      "- services/b: lastVerified must record a source comparison on or after 2026-12-09",
      "",
    ].join("\n"));
  });

  it("redoes the acknowledgement once on the new revision when the branch moved before the push", () => {
    const { origin, seed, checkout, env } = setup(["services/a", "services/b"]);
    // A scan that lands between reading freshness-data and pushing to it.
    fs.writeFileSync(path.join(seed, "source-hashes.json"), `${JSON.stringify({ ...baseline, updatedAt: "2026-12-14T20:00:00Z", entries: { ...baseline.entries, "services/c": source } }, null, 1)}\n`);
    git(seed, "commit", "-q", "-am", "pricing hashes 2026-12-14");
    const scan = git(seed, "rev-parse", "HEAD");
    const result = runStep(script, { cwd: checkout, env: { ...env, MOVE_BEFORE_PUSH: path.join(dir, "moved") } });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("freshness-data moved after it was read, so the acknowledgement is redone on the new revision.");
    expect(git(origin, "log", "--format=%s", "freshness-data").split("\n")).toEqual([
      "Acknowledge 1 reviewed source revisions from PR #95", "pricing hashes 2026-12-14", "pricing hashes 2026-12-07",
    ]);
    expect(git(origin, "rev-parse", "freshness-data^")).toBe(scan);
    const hashes = hashesAt(origin);
    expect(hashes.updatedAt).toBe("2026-12-14T20:00:00Z");
    expect(hashes.entries["services/c"]).toEqual(source);
    expect(hashes.entries["services/a"].reviewedFingerprint).toMatchObject({ verificationDate: "2026-12-08" });
  });

  it("fails without publishing when the push fails for another reason or every ID is refused", () => {
    const { origin, checkout, env } = setup(["services/a"]);
    const before = git(origin, "rev-parse", "freshness-data");
    const failed = runStep(script, { cwd: checkout, env: { ...env, FAIL_PUSH: "1" } });
    expect(failed.status).not.toBe(0);
    expect(failed.stdout).toContain("::error::The push failed although freshness-data did not move.");
    expect(git(origin, "rev-parse", "freshness-data")).toBe(before);

    fs.writeFileSync(path.join(dir, "runner/reviewed-ids.json"), JSON.stringify(["services/b", "services/missing"]));
    const refused = runStep(script, { cwd: checkout, env });
    expect(refused.status).not.toBe(0);
    expect(refused.stdout).toContain("::error::Every reviewed ID was refused, so nothing was acknowledged.");
    expect(fs.readFileSync(env.GITHUB_STEP_SUMMARY, "utf8")).toContain("Acknowledged 0 of 2 IDs.\nRefused 2:\n");
    expect(git(origin, "rev-parse", "freshness-data")).toBe(before);
  });
});
