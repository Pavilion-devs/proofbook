import type { RunRecord } from "../runner/run.ts";

/**
 * Pre-registered verdict rules (PLAN.md, fixed before any run):
 *   helps                 pass rate up by >= 40 points (2 of 5) and mean cost < 2x the baseline
 *   hurts                 pass rate down by >= 40 points
 *   no measurable effect  anything else
 *   too few runs          fewer than 3 valid runs in either arm
 * Raw counts, Wilson intervals and a Fisher p-value are reported alongside,
 * never instead.
 */
export const VERDICT_RULES = { minDelta: 0.4, maxCostRatio: 2, minRuns: 3 } as const;

/**
 * Pre-registered efficiency rule (PREREGISTRATION.md, fixed before the main runs).
 * Primary metric: mean cost per run.
 *   more efficient   cost >= 30% lower, exact permutation p <= 0.05, pass rate not lower
 *   less efficient   cost >= 30% higher, p <= 0.05
 *   no measurable efficiency effect   anything else
 */
export const EFFICIENCY_RULES = { minChange: 0.3, maxP: 0.05 } as const;

export type Verdict = "helps" | "hurts" | "no measurable effect" | "too few runs";
export type EfficiencyVerdict = "more efficient" | "less efficient" | "no measurable efficiency effect" | "too few runs";

export interface ArmSummary {
  arm: string;
  /** Valid runs: excludes infrastructure errors, includes agent timeouts. */
  n: number;
  passes: number;
  passRate: number;
  ci95: [number, number];
  excluded: number;
  meanCostUsd: number;
  meanTestRuns: number;
  meanTurns: number;
  meanDurationMs: number;
  meanTestsPassed: number;
  /** Distinct knowledge texts seen in this arm (should be 0 for none, 1 otherwise). */
  versions: number;
  /** Distinct turn budgets seen in this arm (should be one). */
  budgets: number[];
  /** Per-run cost of the valid runs, for the efficiency test. */
  costs: number[];
}

export interface Comparison {
  baseline: ArmSummary;
  treatment: ArmSummary;
  deltaPassRate: number;
  costRatio: number | null;
  pValue: number;
  verdict: Verdict;
  /** Relative change in mean cost (treatment / baseline - 1), null if the baseline cost is 0. */
  costChange: number | null;
  /** Two-sided exact permutation p-value for the difference in mean cost. */
  costP: number;
  efficiency: EfficiencyVerdict;
  notes: string[];
}

export interface TaskSummary {
  task: string;
  arms: ArmSummary[];
  comparisons: Comparison[];
}

function logFactorial(n: number): number {
  let s = 0;
  for (let i = 2; i <= n; i++) s += Math.log(i);
  return s;
}

/** Two-sided Fisher exact test for the 2x2 table [[a, b], [c, d]]. */
export function fisherExact(a: number, b: number, c: number, d: number): number {
  const r1 = a + b, r2 = c + d, c1 = a + c, n = a + b + c + d;
  if (n === 0) return 1;
  const logDenom = logFactorial(n) - logFactorial(r1) - logFactorial(r2) - logFactorial(c1) - logFactorial(n - c1);
  const prob = (x: number) =>
    Math.exp(-logDenom - logFactorial(x) - logFactorial(r1 - x) - logFactorial(c1 - x) - logFactorial(r2 - c1 + x));
  const observed = prob(a);
  let p = 0;
  for (let x = Math.max(0, c1 - r2); x <= Math.min(r1, c1); x++) {
    const px = prob(x);
    if (px <= observed * (1 + 1e-7)) p += px;
  }
  return Math.min(1, p);
}

/** Wilson score 95% interval for k successes in n trials. */
export function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 1];
  const p = k / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n))) / denom;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);

function choose(n: number, k: number): number {
  let c = 1;
  for (let i = 1; i <= k; i++) c = (c * (n - k + i)) / i;
  return Math.round(c);
}

/**
 * Two-sided permutation p-value for a difference in means between a and b.
 * Exact (every split of the pooled values) up to 20,000 splits; beyond
 * that, 20,000 seeded random splits, so results are reproducible.
 */
export function permutationP(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0) return 1;
  const pooled = [...a, ...b];
  const n = pooled.length, k = a.length;
  const total = pooled.reduce((s, x) => s + x, 0);
  const observed = Math.abs(mean(a) - mean(b));
  const eps = 1e-12;
  const extreme = (sumA: number) => Math.abs(sumA / k - (total - sumA) / (n - k)) >= observed - eps;

  if (choose(n, k) <= 20_000) {
    let hits = 0, splits = 0;
    const walk = (start: number, left: number, sum: number) => {
      if (left === 0) { splits++; if (extreme(sum)) hits++; return; }
      for (let i = start; i <= n - left; i++) walk(i + 1, left - 1, sum + pooled[i]);
    };
    walk(0, k, 0);
    return hits / splits;
  }
  let seed = 0x9e3779b9;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  let hits = 0;
  const samples = 20_000;
  for (let s = 0; s < samples; s++) {
    const idx = pooled.map((_, i) => i);
    for (let i = 0; i < k; i++) { const j = i + Math.floor(rand() * (n - i)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
    let sum = 0;
    for (let i = 0; i < k; i++) sum += pooled[idx[i]];
    if (extreme(sum)) hits++;
  }
  return (hits + 1) / (samples + 1);
}

export function summarizeArm(arm: string, runs: RunRecord[]): ArmSummary {
  const mine = runs.filter((r) => r.arm === arm);
  // An infrastructure error (rate limit, crash before the agent ran) says
  // nothing about the knowledge, so it is excluded and counted separately.
  const valid = mine.filter((r) => !r.error);
  const passes = valid.filter((r) => r.grade.passed).length;
  return {
    arm,
    n: valid.length,
    passes,
    passRate: valid.length ? passes / valid.length : 0,
    ci95: wilson(passes, valid.length),
    excluded: mine.length - valid.length,
    meanCostUsd: mean(valid.map((r) => r.agent.costUsd)),
    meanTestRuns: mean(valid.map((r) => r.agent.testRuns)),
    meanTurns: mean(valid.map((r) => r.agent.numTurns)),
    meanDurationMs: mean(valid.map((r) => r.agent.durationMs)),
    meanTestsPassed: mean(valid.map((r) => r.grade.passedTests)),
    versions: new Set(mine.map((r) => r.knowledgeSha).filter(Boolean)).size,
    costs: valid.map((r) => r.agent.costUsd),
    budgets: [...new Set(mine.map((r) => r.maxTurns).filter((x): x is number => typeof x === "number"))].sort((a, b) => a - b),
  };
}

export function compareArms(baseline: ArmSummary, treatment: ArmSummary): Comparison {
  const deltaPassRate = treatment.passRate - baseline.passRate;
  const costRatio = baseline.meanCostUsd > 0 ? treatment.meanCostUsd / baseline.meanCostUsd : null;
  const pValue = fisherExact(treatment.passes, treatment.n - treatment.passes, baseline.passes, baseline.n - baseline.passes);
  const notes: string[] = [];
  const eps = 1e-9;

  let verdict: Verdict;
  if (baseline.n < VERDICT_RULES.minRuns || treatment.n < VERDICT_RULES.minRuns) {
    verdict = "too few runs";
  } else if (deltaPassRate >= VERDICT_RULES.minDelta - eps) {
    if (costRatio !== null && costRatio >= VERDICT_RULES.maxCostRatio) {
      verdict = "no measurable effect";
      notes.push(`pass rate rose, but mean cost was ${costRatio.toFixed(1)}x the baseline (rule: under ${VERDICT_RULES.maxCostRatio}x)`);
    } else {
      verdict = "helps";
    }
  } else if (deltaPassRate <= -VERDICT_RULES.minDelta + eps) {
    verdict = "hurts";
  } else {
    verdict = "no measurable effect";
  }
  for (const a of [baseline, treatment]) {
    if (a.budgets.length > 1) notes.push(`arm ${a.arm} mixes turn budgets (${a.budgets.join(", ")}); compare like with like`);
    if (a.versions > 1) notes.push(`arm ${a.arm} mixes ${a.versions} versions of its knowledge text; compare like with like`);
  }
  if (baseline.excluded || treatment.excluded) {
    notes.push(`${baseline.excluded + treatment.excluded} run(s) excluded for infrastructure errors`);
  }
  const costChange = costRatio === null ? null : costRatio - 1;
  const costP = permutationP(treatment.costs, baseline.costs);
  let efficiency: EfficiencyVerdict = "no measurable efficiency effect";
  if (verdict === "too few runs") {
    efficiency = "too few runs";
  } else if (costChange !== null && costP <= EFFICIENCY_RULES.maxP) {
    if (costChange <= -EFFICIENCY_RULES.minChange) {
      if (treatment.passRate >= baseline.passRate - eps) efficiency = "more efficient";
      else notes.push("cost fell, but so did the pass rate, so this is not counted as more efficient");
    } else if (costChange >= EFFICIENCY_RULES.minChange) {
      efficiency = "less efficient";
    }
  }
  return { baseline, treatment, deltaPassRate, costRatio, pValue, verdict, costChange, costP, efficiency, notes };
}

/** Summarise one task: every arm, and each non-baseline arm against the baseline. */
export function summarizeTask(task: string, runs: RunRecord[], baselineArm = "none"): TaskSummary {
  const mine = runs.filter((r) => r.task === task);
  const labels = [...new Set(mine.map((r) => r.arm))].sort((a, b) =>
    a === baselineArm ? -1 : b === baselineArm ? 1 : a.localeCompare(b));
  const arms = labels.map((label) => summarizeArm(label, mine));
  const base = arms.find((a) => a.arm === baselineArm);
  const comparisons = base ? arms.filter((a) => a !== base).map((a) => compareArms(base, a)) : [];
  return { task, arms, comparisons };
}
