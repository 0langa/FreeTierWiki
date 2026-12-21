import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, it } from "vitest";

import { compareRuns } from "../../scripts/verify/lib/freshness.mjs";
import { sourceSnapshot } from "../../scripts/verify/lib/source-snapshot.mjs";
import { summarizeSources } from "../../scripts/verify/lib/scan-sources.mjs";

// Entry dates relative to the run, so the 90-day overdue rule never changes the expected reasons.
const today = new Date().toISOString().slice(0, 10);

it("writes an actionable queue and workflow flag for a blocked source without any changed or dead page", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "freetier-freshness-"));
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const hashes = path.join(dir, "hashes.json");
  const report = path.join(dir, "report.md");
  const queue = path.join(dir, "queue.json");
  const output = path.join(dir, "output.txt");
  const runner = path.join(dir, "run.mjs");
  const script = pathToFileURL(path.join(root, "scripts/verify/check-freshness.mjs")).href;
  fs.mkdirSync(path.join(dir, "content/services"), { recursive: true });
  fs.writeFileSync(path.join(dir, "content/services/open-meteo.mdx"), `---\ntitle: Open-Meteo\npricingUrl: https://open-meteo.com/en/pricing\nsourceUrls:\n  - https://open-meteo.com/en/pricing\n  - https://open-meteo.com/en/docs\nlastVerified: ${today}\n---\nOpen-Meteo.\n`);
  fs.writeFileSync(runner, `
    globalThis.fetch = async (url) => {
      if (String(url).endsWith("/en/docs")) throw new DOMException("Request timed out", "TimeoutError");
      return new Response("", { status: 403 });
    };
    await import(${JSON.stringify(script)});
  `);
  try {
    const result = spawnSync(process.execPath, [runner, "--ids", "services/open-meteo", "--hashes", hashes, "--report", report, "--review-json", queue], {
      cwd: dir, encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: output },
    });
    expect(result.status, result.stderr).toBe(0);
    // A timeout means the site may be down; the 403 on the pricing page keeps the entry blocked.
    const timeoutSource = { url: "https://open-meteo.com/en/docs", state: "down", status: 0, error: "TimeoutError" };
    expect(JSON.parse(fs.readFileSync(hashes, "utf8")).entries["services/open-meteo"].sourceDocuments).toEqual(expect.arrayContaining([
      expect.objectContaining({ requestedUrl: timeoutSource.url, error: timeoutSource.error }),
    ]));
    expect(JSON.parse(fs.readFileSync(queue, "utf8")).entries).toEqual([{
      id: "services/open-meteo", reason: "blocked", url: "https://open-meteo.com/en/pricing",
      sourceIssues: [{ url: "https://open-meteo.com/en/docs", state: "down", status: 0, error: "TimeoutError" }, { url: "https://open-meteo.com/en/pricing", state: "blocked", status: 403 }],
    }]);
    expect(fs.readFileSync(report, "utf8")).toContain("`services/open-meteo`");
    expect(fs.readFileSync(report, "utf8")).toContain("`TimeoutError`");
    expect(fs.readFileSync(output, "utf8")).toContain("flagged=1");
  } finally {
    // dir is created by mkdtemp under the system temp directory, never a caller-supplied target.
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it("queues a down pricing page with its streak, changed price lines with their text, and numbers missing from the sources", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "freetier-freshness-signals-"));
  const script = new URL("../../scripts/verify/check-freshness.mjs", import.meta.url).href;
  const page = (price: string) => `<title>Pricing</title><h1>Plans</h1><p>Free plan includes ${price} per month.</p><p>${"Lorem ipsum dolor sit amet. ".repeat(20)}</p>`;
  fs.mkdirSync(path.join(dir, "content/services"), { recursive: true });
  for (const [name, body] of [["down", "Free plan includes 5 GB per month."], ["priced", "Free plan includes 8 GB per month."], ["figures", "Free plan includes 5 GB and 3 projects per month."]]) {
    const url = `https://${name}.test/pricing`;
    fs.writeFileSync(path.join(dir, `content/services/${name}.mdx`), `---\ntitle: ${name}\npricingUrl: ${url}\nsourceUrls:\n  - ${url}\nlastVerified: ${today}\n---\n${body}\n`);
  }
  // Last week's scan: the down site was already down, the priced page showed 5 GB.
  const source = (name: string, html: string, status = 200) => ({ ...(status === 200 ? sourceSnapshot(html) : { text: "" }), url: `https://${name}.test/pricing`, requestedUrl: `https://${name}.test/pricing`, status });
  const lastWeek = compareRuns({}, [
    summarizeSources("services/down", [source("down", "", 503)], [], { pricingUrl: "https://down.test/pricing" }),
    summarizeSources("services/priced", [source("priced", page("5 GB"))], [], { pricingUrl: "https://priced.test/pricing" }),
  ], "2026-11-30T19:23:00.000Z");
  fs.writeFileSync(path.join(dir, "hashes.json"), JSON.stringify({ entries: lastWeek.next }));
  const runner = path.join(dir, "run.mjs");
  fs.writeFileSync(runner, `
    const page = ${page.toString()};
    globalThis.fetch = async (url) => String(url).startsWith("https://down.test") ? new Response("", { status: 503 })
      : new Response(page(String(url).startsWith("https://priced.test") ? "8 GB" : "5 GB"), { status: 200 });
    await import(${JSON.stringify(script)});
  `);
  try {
    const result = spawnSync(process.execPath, [runner, "--hashes", "hashes.json", "--report", "report.md"], {
      cwd: dir, encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: path.join(dir, "output.txt") },
    });
    expect(result.status, result.stderr).toBe(0);
    const { entries } = JSON.parse(fs.readFileSync(path.join(dir, "freshness-review.json"), "utf8"));
    expect(entries).toEqual([
      { id: "services/down", reason: "down", url: "https://down.test/pricing", downSince: "2026-11-30", downRuns: 2, sourceIssues: [{ url: "https://down.test/pricing", state: "down", status: 503 }] },
      { id: "services/figures", reason: "figures-missing", url: "https://figures.test/pricing", missingFigures: ["3"] },
      { id: "services/priced", reason: "changed", url: "https://priced.test/pricing", changedSources: [
        { url: "https://priced.test/pricing", change: "price-lines", priceLines: expect.stringContaining("Free plan includes 8 GB per month.") },
      ] },
    ]);
    const report = fs.readFileSync(path.join(dir, "report.md"), "utf8");
    expect(report).toContain("Read 3 entries: 2 readable, 0 with too little readable text, 1 down, 0 blocked, 0 not found.");
    expect(report).toContain("(down since 2026-11-30, 2 runs)");
    expect(report).toContain("(not on sources: `3`)");
    // The report never carries fetched page text; only the complete queue does.
    expect(report).not.toContain("Lorem ipsum");
    expect(fs.readFileSync(path.join(dir, "output.txt"), "utf8")).toContain("flagged=3");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it("reports the first not-found result without a removal recommendation", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "freetier-freshness-not-found-"));
  const script = new URL("../../scripts/verify/check-freshness.mjs", import.meta.url).href;
  const runner = path.join(dir, "run.mjs");
  const report = path.join(dir, "report.md");
  const source = "https://example.com/pricing";
  fs.mkdirSync(path.join(dir, "content/services"), { recursive: true });
  fs.writeFileSync(path.join(dir, "content/services/a.mdx"), `---\ntitle: Example\nofficialUrl: ${source}\n---\nExample.\n`);
  fs.writeFileSync(runner, `globalThis.fetch = async () => new Response("", { status: 404 }); await import(${JSON.stringify(script)});`);

  try {
    const result = spawnSync(process.execPath, [runner, "--report", report], { cwd: dir, encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
    const { entries } = JSON.parse(fs.readFileSync(path.join(dir, "freshness-review.json"), "utf8"));
    expect(entries).toEqual([{
      id: "services/a", reason: "source-not-found", url: source,
      sourceIssues: [{ url: source, state: "dead", status: 404 }],
    }]);
    const markdown = fs.readFileSync(report, "utf8");
    expect(markdown).toContain("Source not found: recheck the cited URL");
    expect(markdown).not.toContain("remove the entry");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it("leaves an existing baseline intact when validation or atomic publication fails", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "freetier-freshness-baseline-"));
  const script = new URL("../../scripts/verify/check-freshness.mjs", import.meta.url).href;
  const baseline = path.join(dir, "hashes.json");
  const report = path.join(dir, "report.md");
  const runner = path.join(dir, "run.mjs");
  fs.mkdirSync(path.join(dir, "content/services"), { recursive: true });
  fs.writeFileSync(path.join(dir, "content/services/a.mdx"), "---\ntitle: Example\nofficialUrl: https://example.com/\n---\nExample.\n");
  fs.writeFileSync(runner, `
    import fs from "node:fs";
    fs.renameSync = () => { throw new Error("Simulated baseline publication failure"); };
    globalThis.fetch = async () => {
      fs.writeFileSync("fetched.txt", "yes");
      return new Response("Free plan includes 5 GB monthly. ".repeat(30), { status: 200 });
    };
    await import(${JSON.stringify(script)});
  `);
  const run = () => spawnSync(process.execPath, [runner, "--hashes", baseline, "--report", report], { cwd: dir, encoding: "utf8" });

  try {
    for (const invalid of ["{}", '{"entries":[]}', '{"entries":"discarded reviews"}']) {
      fs.writeFileSync(baseline, invalid);
      const failed = run();
      expect(failed.status).not.toBe(0);
      expect(failed.stderr).toContain("Invalid source baseline");
      expect(fs.readFileSync(baseline, "utf8")).toBe(invalid);
      expect(fs.existsSync(path.join(dir, "fetched.txt"))).toBe(false);
      expect(fs.existsSync(report)).toBe(false);
    }

    const valid = '{"entries":{"services/a":{"hash":"prior-reviewed-fingerprint"}}}';
    fs.writeFileSync(baseline, valid);
    const failed = run();
    expect(failed.status).not.toBe(0);
    expect(failed.stderr).toContain("Simulated baseline publication failure");
    expect(fs.readFileSync(baseline, "utf8")).toBe(valid);
    expect(fs.readdirSync(dir).some((name) => name.endsWith(".tmp"))).toBe(false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it("leaves entry dates untouched on normal full and subset scans, even for acknowledged unchanged sources", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "freetier-freshness-subset-"));
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const script = pathToFileURL(path.join(root, "scripts/verify/check-freshness.mjs")).href;
  const html = "<p>Free plan $0 includes 1 GB per month.</p>".repeat(30);
  const snapshot = sourceSnapshot(html);
  fs.mkdirSync(path.join(dir, "content/services"), { recursive: true });
  const content = `---\ntitle: Example\nofficialUrl: https://example.com/\nlastUpdated: 2026-10-01\nlastVerified: ${today}\n---\nExample.\n`;
  const fileA = path.join(dir, "content/services/a.mdx");
  const fileB = path.join(dir, "content/services/b.mdx");
  fs.writeFileSync(fileA, content);
  fs.writeFileSync(fileB, content);
  const aggregate = summarizeSources("services/a", [{...snapshot,url:"https://example.com/",requestedUrl:"https://example.com/",status:200}]);
  // An acknowledgement from before price lines were tracked: the first scan adds the price-line hash silently.
  const reviewedFingerprint = { hash: aggregate.hash, hashVersion: aggregate.hashVersion, markupHash: aggregate.markupHash, coverageVersion: aggregate.coverageVersion, url: "example.com", verificationDate: today, acknowledgedAt: `${today}T00:00:00Z` };
  const stored = { ...aggregate, reviewedFingerprint, url: "https://example.com/", checkedAt: today, failures: 0, flaps: 0, state: "ok" };
  fs.writeFileSync(path.join(dir, "hashes.json"), JSON.stringify({ entries: { "services/a": stored, "services/b": stored } }));
  const runner = path.join(dir, "run.mjs");
  fs.writeFileSync(runner, `globalThis.fetch = async () => new Response(${JSON.stringify(html)}, { status: 200 }); await import(${JSON.stringify(script)});`);
  try {
    for (const selection of [["--ids", "services/a"], []]) {
      const result = spawnSync(process.execPath, [runner, ...selection, "--hashes", "hashes.json", "--report", "report.md"], {
        cwd: dir, encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: path.join(dir, "output.txt") },
      });
      expect(result.status, result.stderr).toBe(0);
      expect(fs.readFileSync(fileA, "utf8")).toBe(content);
      expect(fs.readFileSync(fileB, "utf8")).toBe(content);
      expect(result.stdout).toBe("");
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it("rejects deprecated automatic verification before fetching or writing reports and hashes", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "freetier-no-auto-verify-"));
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const script = pathToFileURL(path.join(root, "scripts/verify/check-freshness.mjs")).href;
  fs.mkdirSync(path.join(dir, "content/services"), { recursive: true });
  fs.writeFileSync(path.join(dir, "content/services/a.mdx"), '---\ntitle: Example\nofficialUrl: https://example.com/\nlastVerified: 2026-10-18\n---\nExample.\n');
  const runner = path.join(dir, "run.mjs");
  fs.writeFileSync(runner, `import fs from 'node:fs'; globalThis.fetch = async () => { fs.writeFileSync('fetched.txt','yes'); return new Response('Free plan', { status:200 }); }; await import(${JSON.stringify(script)});`);
  try {
    const result = spawnSync(process.execPath, [runner, "--mark-verified", "--hashes", "hashes.json", "--report", "report.md"], { cwd: dir, encoding: "utf8" });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("--mark-verified is no longer supported");
    expect(fs.existsSync(path.join(dir, "fetched.txt"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "hashes.json"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "report.md"))).toBe(false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

it("chooses a readable alternate over a longer HTTP 200 maintenance page", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "freetier-freshness-maintenance-"));
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const script = pathToFileURL(path.join(root, "scripts/verify/check-freshness.mjs")).href;
  const maintenance = '<title>Security maintenance</title><h1>Our apps are offline today</h1>' + '<p>Free pricing plans unavailable during maintenance.</p>'.repeat(100);
  const pricing = '<title>Pricing</title><p>Free plan includes 5 GB per month.</p>'.repeat(30);
  fs.mkdirSync(path.join(dir, "content/services"), { recursive: true });
  fs.writeFileSync(path.join(dir, "content/services/a.mdx"), '---\ntitle: Example\npricingUrl: https://example.com/pricing\nsourceUrls:\n  - https://example.com/free-plan\nlastUpdated: 2026-10-01\nlastVerified: 2026-10-18\n---\nExample.\n');
  const runner = path.join(dir, "run.mjs");
  fs.writeFileSync(runner, `globalThis.fetch = async (url) => new Response(String(url).endsWith('/pricing') ? ${JSON.stringify(maintenance)} : ${JSON.stringify(pricing)}, { status: 200 }); await import(${JSON.stringify(script)});`);
  try {
    const result = spawnSync(process.execPath, [runner, '--hashes', 'hashes.json', '--report', 'report.md'], { cwd: dir, encoding: 'utf8' });
    expect(result.status, result.stderr).toBe(0);
    const stored = JSON.parse(fs.readFileSync(path.join(dir, 'hashes.json'), 'utf8')).entries['services/a'];
    expect(stored).toMatchObject({ state: 'ok', url: 'https://example.com/pricing', sourceDocuments: expect.arrayContaining([{ requestedUrl: 'https://example.com/free-plan', url:'https://example.com/free-plan', state:'ok',status:200, hash:sourceSnapshot(pricing).hash, markupHash:sourceSnapshot(pricing).markupHash, priceHash:sourceSnapshot(pricing).priceHash, hashVersion:sourceSnapshot(pricing).hashVersion }]) });
    // A maintenance page means the pricing site is down for now, not that the request was refused.
    expect(stored).toMatchObject({ downRuns: 1 });
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'freshness-review.json'), 'utf8')).entries[0].sourceIssues).toEqual([{url:'https://example.com/pricing',state:'down',status:200,accessIssue:'maintenance'}]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
