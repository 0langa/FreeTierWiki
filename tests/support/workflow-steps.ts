import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Reads a workflow file with Unix line endings. */
export function readWorkflow(name: string): string {
  return fs.readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
}

/** The text of the step with this exact name, up to the next step. */
export function workflowStep(workflow: string, name: string): string {
  const step = workflow.split("\n      - name: ").find((text) => text.startsWith(`${name}\n`));
  if (!step) throw new Error(`No step named ${name}`);
  return step;
}

/** The step's `run: |` block without its indentation, as GitHub hands it to bash. */
export function stepScript(step: string): string {
  const lines = step.split("\n");
  const start = lines.findIndex((line) => /^\s+run: \|$/.test(line));
  if (start < 0) throw new Error("The step has no run block");
  const indent = lines[start].indexOf("run:") + 2;
  const body: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() && line.length - line.trimStart().length < indent) break;
    body.push(line.slice(indent));
  }
  return `${body.join("\n").trimEnd()}\n`;
}

/** Runs a step script the way the runner does by default (`bash -e`). */
export function runStep(script: string, { cwd, env }: { cwd: string; env: Record<string, string> }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "freetier-step-"));
  const file = path.join(dir, "step.sh");
  fs.writeFileSync(file, script);
  try {
    return spawnSync("bash", ["-e", file], { cwd, env: { ...process.env, ...env }, encoding: "utf8" });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * GitHub's runners ship `jq`; a contributor's PC, above all on Windows, often does not. Tests of steps that call it
 * use `it.skipIf(jqMissing)`: they are skipped on such a PC, while in CI a missing `jq` still fails them.
 */
export const jqMissing = !process.env.CI && spawnSync("bash", ["-c", "command -v jq"]).status !== 0;

/** Writes an executable script into `dir`, for fake commands placed first on PATH. */
export function writeExecutable(dir: string, name: string, body: string) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), `#!/usr/bin/env bash\n${body}`, { mode: 0o755 });
}
