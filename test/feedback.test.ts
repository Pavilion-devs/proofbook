import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFeedback } from "../src/newtv/feedback.ts";
import type { Comparison } from "../src/stats/stats.ts";

function comparison(o: { nonePass: number; pbPass: number; noneCost: number; pbCost: number; verdict: string; efficiency: string; costP: number; pValue?: number }): Comparison {
  const arm = (name: string, passes: number, cost: number) => ({ arm: name, n: 5, passes, passRate: passes / 5, meanCostUsd: cost });
  return {
    baseline: arm("none", o.nonePass, o.noneCost), treatment: arm("newtv", o.pbPass, o.pbCost),
    deltaPassRate: (o.pbPass - o.nonePass) / 5, costRatio: o.pbCost / o.noneCost, pValue: o.pValue ?? 1,
    verdict: o.verdict, costChange: o.pbCost / o.noneCost - 1, costP: o.costP, efficiency: o.efficiency, notes: [],
  } as unknown as Comparison;
}

test("a playbook that costs measurably more is reported as not worked, with raw numbers", () => {
  const f = buildFeedback("pe07c476799769c01", comparison({ nonePass: 5, pbPass: 5, noneCost: 0.038, pbCost: 0.249, verdict: "no measurable effect", efficiency: "less efficient", costP: 0.008 }), "Step 1 overrides the project's module format.");
  assert.equal(f.id, "pe07c476799769c01");
  assert.equal(f.worked, false);
  assert.match(f.note, /5\/5 with vs 5\/5 without/);
  assert.match(f.note, /\$0\.249 vs \$0\.038/);
  assert.match(f.note, /\+555%|\+554%/);
  assert.match(f.note, /p=0\.008/);
  assert.match(f.note, /module format/);
  assert.ok(f.note.length <= 300, `${f.note.length} chars`);
});

test("a playbook with no measurable cost or pass-rate penalty is reported as worked", () => {
  const f = buildFeedback("pc717a007ffe5b29a", comparison({ nonePass: 5, pbPass: 5, noneCost: 0.033, pbCost: 0.033, verdict: "no measurable effect", efficiency: "no measurable efficiency effect", costP: 0.944 }));
  assert.equal(f.worked, true);
  assert.match(f.note, /no measurable/);
});

test("a lower pass rate is never 'worked', and 'helps' is", () => {
  assert.equal(buildFeedback("p1234567890", comparison({ nonePass: 5, pbPass: 4, noneCost: 0.03, pbCost: 0.03, verdict: "no measurable effect", efficiency: "no measurable efficiency effect", costP: 1 })).worked, false);
  assert.equal(buildFeedback("p1234567890", comparison({ nonePass: 1, pbPass: 4, noneCost: 0.03, pbCost: 0.03, verdict: "helps", efficiency: "no measurable efficiency effect", costP: 1, pValue: 0.2 })).worked, true);
});

test("a long extra note is trimmed to fit 300 characters", () => {
  const f = buildFeedback("p1234567890", comparison({ nonePass: 5, pbPass: 5, noneCost: 0.03, pbCost: 0.03, verdict: "no measurable effect", efficiency: "no measurable efficiency effect", costP: 1 }), "x".repeat(500));
  assert.ok(f.note.length <= 300);
  assert.match(f.note, /…$/);
});

test("too few runs is refused: nothing to publish", () => {
  assert.throws(() => buildFeedback("p1234567890", comparison({ nonePass: 1, pbPass: 1, noneCost: 1, pbCost: 1, verdict: "too few runs", efficiency: "too few runs", costP: 1 })), /too few runs/);
});
