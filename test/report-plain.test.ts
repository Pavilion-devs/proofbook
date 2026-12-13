// Plain-language cover and the standalone /setup page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderReport, luck } from "../src/report/html.ts";
import { renderSetup, renderArchitecture } from "../src/report/setup.ts";
import { writeReport } from "../src/report/build.ts";
import { assertPrivacySafe } from "../src/report/scrub.ts";
import { buildReportData, type ReportInputs } from "../src/report/data.ts";

function tinyData() {
  const rec = (task: string, arm: string, rep: number, cost: number) => ({
    runId: `${task}-${arm}-${rep}`, task, arm, rep, adapter: "claude-haiku", startedAt: "2026-12-13T00:00:00Z",
    agent: { ok: true, subtype: "success", timedOut: false, costUsd: cost, numTurns: 10, durationMs: 60000, testRuns: 2 },
    grade: { passed: true, total: 14, passedTests: 14, failedTests: 0, exitCode: 0, timedOut: false, elapsedMs: 10, outputTail: "" },
    transcript: "", maxTurns: 40, timeoutSec: 900, knowledgeSha: arm === "none" ? null : "abc",
  });
  const i: ReportInputs = {
    main: [1, 2, 3, 4, 5].flatMap((r) => [rec("resp2", "none", r, 0.03 + r / 1000), rec("resp2", "newtv", r, 0.2 + r / 100)]),
    forge: [], incident: null, tasks: [{ id: "resp2", title: "RESP2 server", newtvPlaybook: "pe07c476799769c01" }], forged: [],
    calibrationKnowledge: {}, published: null, preregistration: "# Pre-registration", tokenNote: "", readTranscript: () => null,
    generatedAt: "2026-12-13T20:00:00Z", privateNeedles: [],
  };
  return buildReportData(i);
}

test("cover: says what Proofbook does in plain words before any number", () => {
  const html = renderReport(tinyData());
  const cover = html.slice(html.indexOf('id="cover"'), html.indexOf('id="bench"'));
  assert.match(cover, /Does your AI agent.s playbook actually help\?/);
  assert.match(cover, /same task twice/);
  assert.match(cover, /tests the agent never sees/);
  assert.ok(cover.indexOf("same task twice") < cover.indexOf("data-count"), "the explanation comes before the stats");
  assert.match(cover, /href="setup\/"/, "the cover links to the setup page");
});

test("cover: the hero's buttons are the setup page and the lab workbench; the replay link sits under the results", () => {
  const html = renderReport(tinyData());
  const hero = html.slice(html.indexOf('class="hero"'), html.indexOf('class="result"'));
  const r0 = html.indexOf('class="result"');
  const result = html.slice(r0, html.indexOf('class="cover-foot"', r0));
  assert.match(hero, /href="setup\/"[^>]*>Test your own playbook/);
  assert.match(hero, /href="#\/verdicts"[^>]*>Open Lab Workbench/);
  assert.doesNotMatch(hero, /Watch RESP2 Replay/);
  assert.match(result, /href="#\/replay\?play"[^>]*>.*Watch RESP2 Replay/);
  assert.doesNotMatch(result, /Open Lab Workbench/);
});

test("workbench sidebar has no separate Cover link (the brand still goes home)", () => {
  const html = renderReport(tinyData());
  const side = html.slice(html.indexOf('class="side"'), html.indexOf("</aside>"));
  assert.doesNotMatch(side, /← Cover/);
  assert.doesNotMatch(side, /class="back"/);
  assert.match(side, /class="brand" href="#\/"/);
});

test("luck(): p-values in plain words, without claiming the chance the result is wrong", () => {
  assert.equal(luck(0.008), "a gap this big would happen by luck less than 1% of the time");
  assert.equal(luck(0.03), "a gap this big would happen by luck about 3% of the time");
  assert.equal(luck(0.46), "gaps this big happen by luck 46% of the time, so this is not a real difference");
});

test("setup page: a standalone doc with copyable commands, a way back, and the repo link when known", () => {
  const sample = "Task: resp2\n\narm  passed";
  const withRepo = renderSetup({ repoUrl: "https://github.com/example/proofbook", sampleSummary: sample, minCost: 0.012, maxCost: 0.357 });
  assert.match(withRepo, /^<!DOCTYPE html>/);
  for (const cmd of ["git clone https://github.com/example/proofbook", "npx proofbook run resp2 --playbook ./CLAUDE.md --reps 5", "npx proofbook summary resp2", "npx proofbook report", "--playbook newtv:"]) {
    assert.ok(withRepo.includes(cmd), cmd);
  }
  assert.match(withRepo, /data-copy=/);
  assert.match(withRepo, /href="\.\.\/"/, "links back to the results");
  assert.ok(withRepo.includes("Task: resp2"), "shows real sample output");
  const noRepo = renderSetup({ repoUrl: null, sampleSummary: sample, minCost: 0.012, maxCost: 0.357 });
  assert.ok(!noRepo.includes("git clone https://"), "no made-up repo link");
  assert.match(noRepo, /repo link/i);
});

test("real data: writeReport also writes setup/index.html, both privacy-safe", { skip: !existsSync("runs") && "no local transcripts" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "pb-report-"));
  await writeReport(process.cwd(), join(dir, "index.html"));
  const setup = readFileSync(join(dir, "setup", "index.html"), "utf8");
  assertPrivacySafe(setup);
  assert.match(setup, /Task: resp2/);
});

test("architecture: own page with the diagram, downloads and a way back; setup shows it too", () => {
  const arch = renderArchitecture({ width: 3620, height: 2860 });
  assert.match(arch, /<h1>[^<]*architecture/i);
  // Served at /architecture and /architecture/: links must resolve the same either way.
  assert.match(arch, /<img [^>]*src="\.\.\/architecture\/architecture\.png"[^>]*width="3620"[^>]*height="2860"[^>]*alt="[^"]{40,}"/);
  assert.match(arch, /href="\.\.\/architecture\/architecture\.excalidraw"[^>]*download/);
  assert.ok(!/(src|href)="architecture\./.test(arch), "no folder-relative links");
  assert.match(arch, /href="\.\.\/setup\/"/);
  assert.match(arch, /href="#doc" aria-current="page">Architecture/);
  const setup = renderSetup({ repoUrl: null, sampleSummary: "x", minCost: 0.01, maxCost: 0.3, arch: { width: 3620, height: 2860 } });
  assert.match(setup, /<section id="how"[\s\S]*<img [^>]*src="\.\.\/architecture\/architecture\.png"[^>]*width="3620"/);
  assert.match(setup, /href="\.\.\/architecture\/"/);
  assert.match(renderReport(tinyData()), /href="architecture\/">Architecture/);
});

test("real data: writeReport writes the architecture page next to its diagram files", { skip: !existsSync("runs") && "no local transcripts" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "pb-arch-"));
  await writeReport(process.cwd(), join(dir, "index.html"));
  for (const f of ["index.html", "architecture.png", "architecture.excalidraw"]) assert.ok(existsSync(join(dir, "architecture", f)), f);
  assertPrivacySafe(readFileSync(join(dir, "architecture", "index.html"), "utf8"));
});

test("sidebar spend line shows money with a dollar sign", () => {
  const d = tinyData();
  const html = renderReport(d);
  assert.ok(html.includes(`rewrites cost <span class="num">$${d.totals.spendUsd.toFixed(2)}</span>`), "spend shows $");
});
