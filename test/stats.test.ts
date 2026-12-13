import { test } from "node:test";
import assert from "node:assert/strict";
import { fisherExact, wilson, summarizeArm, compareArms, summarizeTask } from "../src/stats/stats.ts";
import type { RunRecord } from "../src/runner/run.ts";

const close = (a: number, b: number, eps = 1e-4) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test("Fisher exact two-sided p, hand-checked", () => {
  close(fisherExact(5, 0, 0, 5), 2 / 252);      // 5/5 vs 0/5
  close(fisherExact(3, 2, 1, 4), 132 / 252);    // 3/5 vs 1/5
  close(fisherExact(2, 3, 2, 3), 1);            // identical arms
  close(fisherExact(0, 0, 0, 0), 1);            // no data
});

test("Wilson 95% interval", () => {
  const [lo, hi] = wilson(0, 5);
  close(lo, 0); close(hi, 0.4345, 1e-3);
  const [lo5, hi5] = wilson(5, 5);
  close(lo5, 0.5655, 1e-3); close(hi5, 1);
  assert.deepEqual(wilson(0, 0), [0, 1]);
});

let seq = 0;
function run(arm: string, passed: boolean, extra: Partial<RunRecord> & { cost?: number; testRuns?: number } = {}): RunRecord {
  const { cost = 0.02, testRuns = 2, ...rest } = extra;
  return {
    runId: `r${seq++}`, task: "t", arm, rep: 1, adapter: "fake", startedAt: "2026-12-13T00:00:00Z",
    agent: { ok: true, subtype: "success", timedOut: false, costUsd: cost, numTurns: 5, durationMs: 1000, testRuns },
    grade: { passed, total: 5, passedTests: passed ? 5 : 3, failedTests: passed ? 0 : 2, exitCode: passed ? 0 : 1, timedOut: false, elapsedMs: 10, outputTail: "" },
    transcript: "x.jsonl",
    knowledgeSha: null,
    maxTurns: 30,
    timeoutSec: 600,
    ...rest,
  } as RunRecord;
}
const arm = (label: string, passes: number, n: number, extra = {}) =>
  Array.from({ length: n }, (_, i) => run(label, i < passes, extra));

test("summarises an arm and leaves infrastructure errors out of n", () => {
  const runs = [...arm("none", 2, 5), run("none", false, { error: "rate limited" })];
  const s = summarizeArm("none", runs);
  assert.equal(s.n, 5);
  assert.equal(s.passes, 2);
  assert.equal(s.passRate, 0.4);
  assert.equal(s.excluded, 1);
  close(s.meanCostUsd, 0.02);
  assert.equal(s.meanTestRuns, 2);
});

test("agent timeouts count as failures, not exclusions", () => {
  const timedOut = run("none", false, { agent: { ok: false, subtype: "timeout", timedOut: true, costUsd: 0.05, numTurns: 9, durationMs: 600000, testRuns: 0 } });
  const s = summarizeArm("none", [timedOut]);
  assert.equal(s.n, 1);
  assert.equal(s.excluded, 0);
});

test("verdict: helps when pass rate rises by 2 of 5 at similar cost", () => {
  const c = compareArms(summarizeArm("none", arm("none", 1, 5)), summarizeArm("rule", arm("rule", 3, 5)));
  assert.equal(c.verdict, "helps");
  close(c.deltaPassRate, 0.4);
  assert.ok(c.pValue > 0 && c.pValue <= 1);
});

test("verdict: no measurable effect on a 1-of-5 change", () => {
  const c = compareArms(summarizeArm("none", arm("none", 2, 5)), summarizeArm("placebo", arm("placebo", 3, 5)));
  assert.equal(c.verdict, "no measurable effect");
});

test("verdict: hurts when pass rate drops by 2 of 5", () => {
  const c = compareArms(summarizeArm("none", arm("none", 4, 5)), summarizeArm("bad", arm("bad", 2, 5)));
  assert.equal(c.verdict, "hurts");
});

test("a gain bought with a cost blow-up is not 'helps', and says why", () => {
  const c = compareArms(summarizeArm("none", arm("none", 0, 5, { cost: 0.02 })), summarizeArm("rule", arm("rule", 5, 5, { cost: 0.05 })));
  assert.equal(c.verdict, "no measurable effect");
  assert.ok(c.notes.some((n) => /cost/.test(n)));
});

test("too few valid runs gets no verdict", () => {
  const c = compareArms(summarizeArm("none", arm("none", 0, 2)), summarizeArm("rule", arm("rule", 2, 2)));
  assert.equal(c.verdict, "too few runs");
});

test("summarises a task against the none arm", () => {
  const runs = [...arm("none", 0, 5), ...arm("rule", 5, 5), ...arm("placebo", 0, 5), ...arm("other-task", 5, 5).map((r) => ({ ...r, task: "x" }))];
  const s = summarizeTask("t", runs);
  assert.deepEqual(s.arms.map((a) => a.arm), ["none", "placebo", "rule"]);
  assert.deepEqual(s.comparisons.map((c) => [c.treatment.arm, c.verdict]), [["placebo", "no measurable effect"], ["rule", "helps"]]);
});

test("an arm that mixes knowledge versions gets a note", () => {
  const runs = [
    ...arm("none", 0, 5),
    ...arm("newtv", 3, 5).map((r, i) => ({ ...r, knowledgeSha: i < 2 ? "aaaaaaaaaaaa" : "bbbbbbbbbbbb" })),
  ];
  const s = summarizeTask("t", runs);
  assert.equal(s.arms.find((a) => a.arm === "newtv")!.versions, 2);
  assert.ok(s.comparisons[0].notes.some((n) => /2 versions/.test(n)));
});

test("an arm that mixes turn budgets gets a note", () => {
  const runs = [...arm("none", 2, 5).map((r, i) => ({ ...r, maxTurns: i < 3 ? 10 : 30 })), ...arm("rule", 4, 5).map((r) => ({ ...r, maxTurns: 10 }))];
  const c = summarizeTask("t", runs).comparisons[0];
  assert.ok(c.notes.some((n) => /arm none mixes turn budgets \(10, 30\)/.test(n)), c.notes.join("; "));
});

import { permutationP } from "../src/stats/stats.ts";

test("exact permutation p for a difference in means, hand-checked", () => {
  // Fully separated 5 vs 5: only 2 of the 252 splits are this extreme.
  close(permutationP([1, 1, 1, 1, 1], [2, 2, 2, 2, 2]), 2 / 252);
  close(permutationP([1, 2, 3, 4, 5], [1, 2, 3, 4, 5]), 1);
  close(permutationP([3], [3]), 1);
  assert.equal(permutationP([], [1, 2]), 1);
});

const costed = (label: string, passes: number, costs: number[]) =>
  costs.map((cost, i) => run(label, i < passes, { cost }));

test("efficiency: more efficient at 30%+ lower cost, p <= 0.05, pass rate not lower", () => {
  const runs = [...costed("none", 5, [0.10, 0.11, 0.12, 0.10, 0.11]), ...costed("newtv", 5, [0.05, 0.06, 0.05, 0.06, 0.05])];
  const c = summarizeTask("t", runs).comparisons[0];
  assert.equal(c.efficiency, "more efficient");
  assert.ok(c.costChange! < -0.3);
  assert.ok(c.costP <= 0.05);
});

test("efficiency: less efficient at 30%+ higher cost", () => {
  const runs = [...costed("none", 5, [0.05, 0.06, 0.05, 0.06, 0.05]), ...costed("newtv", 5, [0.10, 0.11, 0.12, 0.10, 0.11])];
  assert.equal(summarizeTask("t", runs).comparisons[0].efficiency, "less efficient");
});

test("efficiency: a big but noisy cost gap is no measurable effect", () => {
  const runs = [...costed("none", 5, [0.02, 0.20, 0.03, 0.18, 0.05]), ...costed("newtv", 5, [0.01, 0.02, 0.15, 0.03, 0.04])];
  const c = summarizeTask("t", runs).comparisons[0];
  assert.ok(c.costChange! < -0.3, "the means differ by more than 30%");
  assert.equal(c.efficiency, "no measurable efficiency effect");
});

test("efficiency: cheaper but passing less often is not 'more efficient'", () => {
  const runs = [...costed("none", 5, [0.10, 0.11, 0.12, 0.10, 0.11]), ...costed("newtv", 4, [0.05, 0.06, 0.05, 0.06, 0.05])];
  const c = summarizeTask("t", runs).comparisons[0];
  assert.equal(c.efficiency, "no measurable efficiency effect");
  assert.ok(c.notes.some((n) => /pass rate/.test(n)));
});

test("efficiency: too few runs gets no efficiency verdict", () => {
  const runs = [...costed("none", 2, [0.1, 0.1]), ...costed("newtv", 2, [0.01, 0.01])];
  assert.equal(summarizeTask("t", runs).comparisons[0].efficiency, "too few runs");
});
