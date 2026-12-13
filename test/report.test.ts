import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { replaySteps, runTokens } from "../src/report/replay.ts";
import { lineDiff } from "../src/report/diff.ts";
import { badgeSvg } from "../src/report/badge.ts";
import { buildReportData, assertPrivacySafe, scrubText, type ReportInputs } from "../src/report/data.ts";
import { renderReport } from "../src/report/html.ts";
import { extractOriginalPlaybook, loadReportInputs } from "../src/report/build.ts";
import { parseCli } from "../src/cli.ts";
import type { RunRecord } from "../src/runner/run.ts";

// A tiny stream-json transcript: a read, a failing test run, an edit, a passing test run.
const TMP = "/private/var/folders/8k/x/T/proofbook-resp2-AbC123";
let n = 0;
const use = (name: string, input: Record<string, unknown>) => {
  const id = `t${++n}`;
  return { id, ev: { type: "assistant", message: { id: `m${n}`, usage: { input_tokens: 1, output_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000 }, content: [{ type: "tool_use", id, name, input }] } } };
};
const res = (id: string, content: string, is_error = false) => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error }] } });
const resultEv = (cost: number) => ({
  type: "result", subtype: "success", total_cost_usd: cost, num_turns: 4, duration_ms: 1000,
  modelUsage: { "claude-haiku": { inputTokens: 3, outputTokens: 40, cacheReadInputTokens: 4000, cacheCreationInputTokens: 400, thinkingTokens: 12, costUSD: cost } },
});
function transcript(cost = 0.05): string {
  const a = use("Bash", { command: `cat ${TMP}/server.js` });
  const b = use("Bash", { command: "npm test 2>&1 | tail -40" });
  const c = use("Edit", { file_path: `${TMP}/server.js`, old_string: "a", new_string: "b" });
  const d = use("Bash", { command: "npm test" });
  return [a.ev, res(a.id, "module.exports = {}"), b.ev, res(b.id, "not ok 1 - get\n# pass 2\n# fail 1", true), c.ev, res(c.id, "ok"), d.ev, res(d.id, "# pass 3\n# fail 0"), resultEv(cost)]
    .map((e) => JSON.stringify(e)).join("\n");
}

test("replay: one step per tool call, with test outcomes, failure-to-fix marks and scrubbed labels", () => {
  const steps = replaySteps(transcript(), 0.05);
  assert.deepEqual(steps.map((s) => s.kind), ["read", "test", "edit", "test"]);
  assert.deepEqual(steps.map((s) => s.ok), [true, false, true, true]);
  assert.deepEqual(steps.map((s) => s.mark), [null, "fail", null, "fix"]);
  assert.deepEqual(steps.map((s) => s.testRuns), [0, 1, 1, 2]);
  assert.equal(steps[2].label, "server.js");
  assert.ok(!JSON.stringify(steps).includes("/private"), "temp paths are scrubbed");
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i].cost >= steps[i - 1].cost, "cost so far never goes down");
  assert.equal(steps.at(-1)!.cost, 0.05, "the last step carries the run's final cost");
});

test("replay: token totals come from the result events' per-model usage", () => {
  assert.deepEqual(runTokens(transcript()), { input: 3, output: 40, thinking: 12, cacheWrite: 400, cacheRead: 4000 });
});

test("lineDiff keeps shared lines and marks removed and added ones in order", () => {
  assert.deepEqual(lineDiff("a\nb\nc\nd", "a\nc\nx\nd"), [
    { op: "same", text: "a" }, { op: "del", text: "b" }, { op: "same", text: "c" }, { op: "add", text: "x" }, { op: "same", text: "d" },
  ]);
  assert.deepEqual(lineDiff("", "new"), [{ op: "del", text: "" }, { op: "add", text: "new" }]);
});

test("badge: an accessible SVG whose width grows with its text, with text escaped", () => {
  const short = badgeSvg({ label: "Measured by Proofbook", message: "+1% cost", tone: "neutral" });
  const long = badgeSvg({ label: "Measured by Proofbook", message: "5/5 vs 5/5, +554% cost", tone: "hurt" });
  assert.match(short, /^<svg [^>]*role="img"[^>]*aria-label="Measured by Proofbook: \+1% cost"/);
  assert.match(short, /<title>Measured by Proofbook: \+1% cost<\/title>/);
  const width = (s: string) => Number(/width="(\d+)"/.exec(s)![1]);
  assert.ok(width(long) > width(short));
  const evil = badgeSvg({ label: "a<b", message: "c&d\"", tone: "win" });
  assert.ok(!evil.includes("a<b") && evil.includes("a&lt;b") && evil.includes("c&amp;d&quot;"));
});

test("privacy: home folders and temp paths are scrubbed, and the guard refuses anything left", () => {
  assert.equal(scrubText(`cd ${TMP}/src && ls /Users/someone/Desktop/x`), "cd ./src && ls ~/Desktop/x");
  assert.throws(() => assertPrivacySafe('{"a":"/Users/someone/x"}'), /private path/);
  assert.throws(() => assertPrivacySafe('{"a":"/private/var/folders/x"}'), /private path/);
  assert.throws(() => assertPrivacySafe('{"a":"hello-jdoe"}', ["jdoe"]), /private/);
  assert.doesNotThrow(() => assertPrivacySafe('{"a":"./server.js"}'));
});

function rec(task: string, arm: string, rep: number, cost: number, passed = true, withTranscript = true): RunRecord {
  return {
    runId: `${task}-${arm}-${rep}`, task, arm, rep, adapter: "claude-haiku", startedAt: "2026-12-13T00:00:00Z",
    agent: { ok: true, subtype: "success", timedOut: false, costUsd: cost, numTurns: 10 + rep, durationMs: 60000, testRuns: 2 },
    grade: { passed, total: 14, passedTests: passed ? 14 : 9, failedTests: passed ? 0 : 5, exitCode: passed ? 0 : 1, timedOut: false, elapsedMs: 10, outputTail: `at ${TMP}/hidden/a.test.mjs:1` },
    transcript: withTranscript ? `/Users/someone/proofbook/runs/${task}-${arm}-${rep}.jsonl` : "", maxTurns: 40, timeoutSec: 900,
    knowledgeSha: arm === "none" ? null : "abc123",
  };
}

function inputs(): ReportInputs {
  const main = [
    ...[1, 2, 3, 4, 5].map((r) => rec("resp2", "none", r, 0.03 + r / 1000)),
    ...[1, 2, 3, 4, 5].map((r) => rec("resp2", "newtv", r, 0.2 + r / 100)),
    ...[1, 2, 3, 4, 5].map((r) => rec("calibration", "none", r, 0.01, false)),
    ...[1, 2, 3, 4, 5].map((r) => rec("calibration", "placebo", r, 0.01, false)),
    ...[1, 2, 3, 4, 5].map((r) => rec("calibration", "rule", r, 0.01, true)),
  ];
  const forge = [
    ...[1, 2, 3, 4, 5].map((r) => rec("resp2", "none", r, 0.04 + r / 1000)),
    ...[1, 2, 3, 4, 5].map((r) => rec("resp2", "newtv", r, 0.28 + r / 100)),
    ...[1, 2, 3, 4, 5].map((r) => rec("resp2", "forged.md", r, 0.11 + r / 1000)),
  ];
  return {
    main, forge,
    incident: { note: "Archived.", runs: [rec("resp2", "newtv", 3, 0.3, false)] },
    tasks: [{ id: "resp2", title: "RESP2 server", newtvPlaybook: "pe07c476799769c01" }],
    forged: [{ task: "resp2", meta: { costUsd: 0.18, sourceSha: "32d6f6632c9b", forgedSha: "240dc8957430", model: "sonnet", createdAt: "2026-12-13" }, original: "# Old\n1. Set commonjs\n2. Test", forged: "# Old\n2. Test" }],
    calibrationKnowledge: { rule: "Use the error envelope.", placebo: "Write tidy code." },
    published: { postedAt: "2026-12-13", via: "rate_playbook", feedback: [{ id: "pe07c476799769c01", worked: false, note: "Costs more." }] },
    preregistration: "# Pre-registration\n\n## Amendment 1 (2026-12-13)\n\nText.",
    tokenNote: "Token totals alone don't explain the gap.",
    readTranscript: (p) => (p ? transcript(0.05) : null),
    generatedAt: "2026-12-13T20:00:00Z",
    privateNeedles: ["someone"],
  };
}

test("report data: per-task verdicts, forge keep rule, calibration, replays, and no private paths", () => {
  const d = buildReportData(inputs());
  const t = d.tasks.find((x) => x.id === "resp2")!;
  assert.equal(t.runs.length, 10);
  assert.equal(t.comparison.efficiency, "less efficient");
  assert.equal(t.arms.none.costs.length, 5);
  assert.ok(t.arms.newtv.tokens.output > 0, "token means come from transcripts");

  const f = d.forge.find((x) => x.task === "resp2")!;
  assert.equal(f.kept, true, "cheaper than the original with the same pass rate is kept");
  assert.equal(f.vsOriginal.efficiency, "more efficient");
  assert.equal(f.vsNone.efficiency, "less efficient", "the honest comparison with no playbook is reported too");
  assert.deepEqual(f.diff.map((l) => l.op), ["same", "del", "same"]);

  assert.deepEqual(d.calibration.arms.map((a) => [a.arm, a.passes, a.n]), [["none", 0, 5], ["placebo", 0, 5], ["rule", 5, 5]]);
  assert.equal(d.replays.resp2.map((r) => r.arm).join(","), "none,newtv,forged.md");
  assert.equal(d.replays.calibration.map((r) => r.arm).join(","), "none,placebo,rule");
  assert.equal(d.incident!.runs.length, 1);

  const json = JSON.stringify(d);
  assert.ok(!json.includes("/Users/") && !json.includes("/private/") && !json.includes("someone"), "no private paths or names");
  assert.ok(!json.includes("outputTail"), "raw grader output stays out");
});

test("report data: runs without transcripts still get numbers, and their replay is left out", () => {
  const i = inputs();
  i.readTranscript = () => null;
  const d = buildReportData(i);
  assert.equal(d.tasks[0].runs.length, 10);
  assert.deepEqual(d.replays.resp2, []);
});

test("html: one self-contained page with every route, data that round-trips, and script-safe embedding", () => {
  const d = buildReportData(inputs());
  d.preregistration += "\n</script><script>alert(1)</script>";
  const html = renderReport(d);
  assert.match(html, /^<!DOCTYPE html>/);
  for (const route of ["#/verdicts", "#/replay", "#/forge", "#/calibration", "#/method"]) assert.ok(html.includes(`href="${route}"`), route);
  assert.equal(html.match(/<\/script>/g)!.length, html.match(/<script[\s>]/g)!.length, "embedded text cannot close a script tag");
  const raw = /<script id="data" type="application\/json">([\s\S]*?)<\/script>/.exec(html)![1];
  assert.deepEqual(JSON.parse(raw), JSON.parse(JSON.stringify(d)));
  assert.match(html, /prefers-reduced-motion/);
  assert.ok(!/<link[^>]+stylesheet[^>]+http(?!s:\/\/fonts\.googleapis\.com)/.test(html), "only the font stylesheet is external");
});

test("build: the original playbook is cut from the forge prompt", () => {
  const prompt = "# Rewrite\n\n## The original playbook (pe07c476799769c01)\n\n# Title\n\n## Steps\n\n1. One\n\n## Measured runs\n\nstuff";
  assert.equal(extractOriginalPlaybook(prompt), "# Title\n\n## Steps\n\n1. One");
  assert.throws(() => extractOriginalPlaybook("no section"), /original playbook/);
});

test("cli: report writes docs/index.html by default", () => {
  assert.deepEqual(parseCli(["report"]), { command: "report", out: "docs/index.html" });
  assert.deepEqual(parseCli(["report", "--out", "x.html"]), { command: "report", out: "x.html" });
});

test("real data: the committed results build a report with no private paths", { skip: !existsSync("runs") && "no local transcripts" }, async () => {
  const d = buildReportData(await loadReportInputs(process.cwd()));
  assertPrivacySafe(JSON.stringify(d));
  assert.equal(d.tasks.length, 5);
  assert.equal(d.tasks.reduce((s, t) => s + t.runs.length, 0), 50);
  assert.equal(d.replays.resp2.length, 3);
});
