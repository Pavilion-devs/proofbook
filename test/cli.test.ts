import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { parseCli, formatSummary, resolveTaskDir } from "../src/cli.ts";
import type { TaskSummary } from "../src/stats/stats.ts";

test("parses run with defaults and adds the none baseline", () => {
  const c = parseCli(["run", "calibration", "--playbook", "rule"]);
  assert.deepEqual(c, {
    command: "run", task: "calibration", playbooks: ["none", "rule"], reps: 5,
    concurrency: 4, model: "haiku", results: "results.json", runsDir: "runs",
  });
});

test("--playbook repeats, and none is not duplicated", () => {
  const c = parseCli(["run", "calibration", "--playbook", "rule", "--playbook", "none", "--playbook", "placebo", "--reps", "3", "--concurrency", "2"]);
  assert.equal(c.command, "run");
  if (c.command !== "run") return;
  assert.deepEqual(c.playbooks, ["none", "rule", "placebo"]);
  assert.equal(c.reps, 3);
  assert.equal(c.concurrency, 2);
});

test("--no-baseline drops the none arm", () => {
  const c = parseCli(["run", "t", "--playbook", "rule", "--no-baseline"]);
  assert.ok(c.command === "run" && c.playbooks.join() === "rule");
});

test("rejects bad input with a clear message", () => {
  assert.throws(() => parseCli(["run"]), /task/);
  assert.throws(() => parseCli(["run", "t", "--reps", "0"]), /--reps/);
  assert.throws(() => parseCli(["run", "t", "--reps", "2.5"]), /--reps/);
  assert.throws(() => parseCli(["run", "t", "--concurrency", "x"]), /--concurrency/);
  assert.throws(() => parseCli(["run", "t", "--no-baseline"]), /no arms/);
  assert.throws(() => parseCli(["fly"]), /Unknown command/);
});

test("parses summary and help", () => {
  assert.deepEqual(parseCli(["summary"]), { command: "summary", results: "results.json", task: undefined, baseline: "none" });
  assert.deepEqual(parseCli(["summary", "calibration", "--results", "x.json"]), { command: "summary", results: "x.json", task: "calibration", baseline: "none" });
  assert.deepEqual(parseCli([]), { command: "help" });
  assert.deepEqual(parseCli(["--help"]), { command: "help" });
});

test("a task name resolves under tasks/, a path stays a path", () => {
  assert.equal(resolveTaskDir("calibration", "/repo"), join("/repo", "tasks", "calibration"));
  assert.equal(resolveTaskDir("./my/pack", "/repo"), join("/repo", "my", "pack"));
  assert.equal(resolveTaskDir("/abs/pack", "/repo"), "/abs/pack");
});

const arm = (a: string, passes: number, n: number) => ({
  arm: a, n, passes, passRate: passes / n, ci95: [0.1, 0.9] as [number, number], excluded: 0,
  meanCostUsd: 0.0412, meanTestRuns: 2.4, meanDurationMs: 61000, meanTestsPassed: 3.2, versions: a === "none" ? 0 : 1, budgets: [30], costs: [0.0412], meanTurns: 9.4,
});

test("summary shows raw counts, verdicts and the noise caveat", () => {
  const none = arm("none", 0, 5);
  const rule = arm("rule", 5, 5);
  const s: TaskSummary = {
    task: "calibration",
    arms: [none, rule],
    comparisons: [{
      baseline: none, treatment: rule, deltaPassRate: 1, costRatio: 0.62, pValue: 2 / 252, verdict: "helps",
      costChange: -0.38, costP: 0.0317, efficiency: "more efficient", notes: ["a note"],
    }],
  };
  const out = formatSummary(s);
  assert.match(out, /calibration/);
  assert.match(out, /none\s+0\/5/);
  assert.match(out, /rule\s+5\/5/);
  assert.match(out, /\$0\.041/);
  assert.match(out, /rule vs none: helps \(\+5\/5 → \+100 points, p=0\.008\)/);
  assert.match(out, /a note/);
  assert.match(out, /turns/);
  assert.match(out, /9\.4/);
  assert.match(out, /rule vs none efficiency: more efficient \(cost -38%, p=0\.032\)/);
  assert.match(out, /small samples/i);
});

test("parses forge and summary --baseline", () => {
  assert.deepEqual(parseCli(["forge", "resp2"]), { command: "forge", task: "resp2", results: "results.json", model: "sonnet", arm: "newtv", out: undefined });
  assert.deepEqual(parseCli(["forge", "resp2", "--model", "opus", "--arm", "newtv:pabc12345", "--out", "x"]), { command: "forge", task: "resp2", results: "results.json", model: "opus", arm: "newtv:pabc12345", out: "x" });
  assert.throws(() => parseCli(["forge"]), /forge needs a task/);
  assert.deepEqual(parseCli(["summary", "resp2", "--baseline", "newtv"]), { command: "summary", results: "results.json", task: "resp2", baseline: "newtv" });
});

test("parses publish (dry run: it only prints the feedback)", () => {
  assert.deepEqual(parseCli(["publish", "resp2", "--note", "Step 1 is wrong."]), { command: "publish", task: "resp2", results: "results.json", note: "Step 1 is wrong." });
  assert.throws(() => parseCli(["publish"]), /publish needs a task/);
});
