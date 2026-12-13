// Report data: everything the static report shows, built from the committed
// result files and the local transcripts, with private paths scrubbed.
// Pure: all I/O is in build.ts, so the tests can feed it synthetic runs.
import type { RunRecord } from "../runner/run.ts";
import { summarizeArm, compareArms, summarizeTask, type Comparison, type Verdict, type EfficiencyVerdict } from "../stats/stats.ts";
import { filesWritten, scopeLeakage, type Leak } from "../forge/forge.ts";
import { replaySteps, runTokens, type Step, type Tokens } from "./replay.ts";
import { lineDiff, type DiffLine } from "./diff.ts";
import { badgeSvg, type BadgeTone } from "./badge.ts";
import { scrubText, assertPrivacySafe } from "./scrub.ts";

export { scrubText, assertPrivacySafe };

export interface ForgeMeta { costUsd: number; sourceSha: string; forgedSha: string; model: string; createdAt: string }

export interface ReportInputs {
  main: RunRecord[];
  forge: RunRecord[];
  incident: { note: string; runs: RunRecord[] } | null;
  tasks: Array<{ id: string; title: string; newtvPlaybook?: string }>;
  forged: Array<{ task: string; meta: ForgeMeta; original: string; forged: string }>;
  calibrationKnowledge: Record<string, string>;
  published: { postedAt: string; via: string; feedback: Array<{ id: string; worked: boolean; note: string; countsAfterPosting?: { worked: number; failed: number } }> } | null;
  preregistration: string;
  tokenNote: string;
  readTranscript: (path: string) => string | null;
  generatedAt: string;
  /** Names that must never appear in the output, such as the local user name. */
  privateNeedles: string[];
}

export interface RunRow {
  id: string; arm: string; rep: number; passed: boolean; hidden: string; cost: number;
  turns: number; testRuns: number; durationS: number; subtype: string; tokens: Tokens | null;
}
export interface ArmView {
  arm: string; n: number; passes: number; costs: number[]; turns: number[];
  meanCost: number; meanTurns: number; meanTestRuns: number; meanDurationS: number;
  /** Mean tokens over the runs whose transcripts were available (zeros if none). */
  tokens: Tokens; tokenRuns: number;
}
export interface Cmp {
  baseline: string; treatment: string; verdict: Verdict; pValue: number; deltaPassRate: number;
  efficiency: EfficiencyVerdict; costChange: number | null; costP: number;
}
export interface TaskView {
  id: string; title: string; playbook: string | null;
  arms: Record<string, ArmView>; comparison: Cmp; runs: RunRow[]; leaks: Leak[];
  badge: { message: string; tone: BadgeTone; svg: string };
}
export interface ForgeView {
  task: string; title: string; playbook: string | null; meta: ForgeMeta;
  original: string; forged: string; diff: DiffLine[];
  arms: Record<string, ArmView>; vsOriginal: Cmp; vsNone: Cmp; originalVsNone: Cmp; kept: boolean;
}
export interface ReplayRun {
  arm: string; runId: string; cost: number; turns: number; timelineTurns: number; testRuns: number;
  durationS: number; passed: boolean; hidden: string; steps: Step[];
}
export interface ReportData {
  generatedAt: string;
  totals: { mainRuns: number; mainPassed: number; tasks: number; spendUsd: number; freshRuns: number; allRuns: number; rewrites: number };
  tasks: TaskView[];
  calibration: { title: string; arms: Array<ArmView & { hiddenPassed: number[]; hiddenTotal: number }>; vsNone: Cmp[]; knowledge: Record<string, string> };
  forge: ForgeView[];
  replays: { resp2: ReplayRun[]; calibration: ReplayRun[]; leaks: string[] };
  incident: { note: string; runs: RunRow[] } | null;
  feedback: ReportInputs["published"];
  preregistration: string;
  tokenNote: string;
}

const ZERO: Tokens = { input: 0, output: 0, thinking: 0, cacheWrite: 0, cacheRead: 0 };
const r4 = (x: number) => +x.toFixed(4);
const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);

function cmp(c: Comparison): Cmp {
  return {
    baseline: c.baseline.arm, treatment: c.treatment.arm, verdict: c.verdict, pValue: r4(c.pValue),
    deltaPassRate: c.deltaPassRate, efficiency: c.efficiency, costChange: c.costChange === null ? null : r4(c.costChange), costP: r4(c.costP),
  };
}

export function buildReportData(i: ReportInputs): ReportData {
  const cache = new Map<string, string | null>();
  const text = (r: RunRecord) => {
    if (!r.transcript) return null;
    if (!cache.has(r.transcript)) cache.set(r.transcript, i.readTranscript(r.transcript));
    return cache.get(r.transcript)!;
  };
  const valid = (rs: RunRecord[]) => rs.filter((r) => !r.error);

  const row = (r: RunRecord): RunRow => {
    const t = text(r);
    return {
      id: r.runId, arm: r.arm, rep: r.rep, passed: r.grade.passed, hidden: `${r.grade.passedTests}/${r.grade.total}`,
      cost: r4(r.agent.costUsd), turns: r.agent.numTurns, testRuns: r.agent.testRuns, durationS: Math.round(r.agent.durationMs / 1000),
      subtype: r.agent.subtype, tokens: t ? runTokens(t) : null,
    };
  };

  const armView = (arm: string, rs: RunRecord[]): ArmView => {
    const s = summarizeArm(arm, rs);
    const toks = rs.map((r) => text(r)).filter((t): t is string => !!t).map(runTokens);
    const tokens = { ...ZERO };
    for (const k of Object.keys(ZERO) as (keyof Tokens)[]) tokens[k] = Math.round(mean(toks.map((t) => t[k])));
    const v = valid(rs);
    return {
      arm, n: s.n, passes: s.passes, costs: v.map((r) => r4(r.agent.costUsd)), turns: v.map((r) => r.agent.numTurns),
      meanCost: r4(s.meanCostUsd), meanTurns: +s.meanTurns.toFixed(1), meanTestRuns: +s.meanTestRuns.toFixed(1),
      meanDurationS: Math.round(s.meanDurationMs / 1000), tokens, tokenRuns: toks.length,
    };
  };

  const byArm = (rs: RunRecord[], arm: string) => rs.filter((r) => r.arm === arm);
  const leaksFor = (treatment: RunRecord[], baseline: RunRecord[]): Leak[] => {
    const tw = treatment.map(text), bw = baseline.map(text);
    if (tw.some((t) => !t) || bw.some((t) => !t) || !tw.length) return [];
    return scopeLeakage(tw.map((t) => filesWritten(t!)), bw.map((t) => filesWritten(t!)));
  };

  // Main experiment: one view per task pack, in the order the packs are listed.
  const tasks: TaskView[] = i.tasks.filter((t) => i.main.some((r) => r.task === t.id && r.arm === "newtv")).map((t) => {
    const rs = i.main.filter((r) => r.task === t.id);
    const c = summarizeTask(t.id, rs).comparisons.find((x) => x.treatment.arm === "newtv")!;
    const passed = c.treatment.passes === c.baseline.passes && c.treatment.n === c.baseline.n
      ? `passed ${c.treatment.passes}/${c.treatment.n} either way`
      : `passed ${c.treatment.passes}/${c.treatment.n} with, ${c.baseline.passes}/${c.baseline.n} without`;
    const msg = `${passed}, ${c.costChange === null ? "cost n/a" : `${c.costChange > 0 ? "+" : ""}${Math.round(c.costChange * 100)}% cost`}`;
    const tone: BadgeTone = c.verdict === "hurts" || c.efficiency === "less efficient" ? "hurt" : c.verdict === "helps" || c.efficiency === "more efficient" ? "win" : "neutral";
    return {
      id: t.id, title: t.title, playbook: t.newtvPlaybook ?? null,
      arms: { none: armView("none", byArm(rs, "none")), newtv: armView("newtv", byArm(rs, "newtv")) },
      comparison: cmp(c), runs: rs.map(row), leaks: leaksFor(byArm(rs, "newtv"), byArm(rs, "none")),
      badge: { message: msg, tone, svg: badgeSvg({ label: "Measured by Proofbook", message: msg, tone }) },
    };
  });

  // Calibration: does the instrument see a known effect?
  const cal = i.main.filter((r) => r.task === "calibration");
  const calArms = ["none", "placebo", "rule"].filter((a) => cal.some((r) => r.arm === a)).map((a) => {
    const rs = valid(byArm(cal, a));
    return { ...armView(a, rs), hiddenPassed: rs.map((r) => r.grade.passedTests), hiddenTotal: rs[0]?.grade.total ?? 0 };
  });
  const calSummary = cal.length ? summarizeTask("calibration", cal) : null;

  // Forge: each rewrite judged on fresh, interleaved runs.
  const forge: ForgeView[] = i.forged.map((f) => {
    const rs = i.forge.filter((r) => r.task === f.task);
    const s = summarizeArm("forged.md", byArm(rs, "forged.md"));
    const o = summarizeArm("newtv", byArm(rs, "newtv"));
    const z = summarizeArm("none", byArm(rs, "none"));
    const vsOriginal = cmp(compareArms(o, s));
    const t = i.tasks.find((x) => x.id === f.task);
    return {
      task: f.task, title: t?.title ?? f.task, playbook: t?.newtvPlaybook ?? null, meta: f.meta,
      original: scrubText(f.original), forged: scrubText(f.forged), diff: lineDiff(scrubText(f.original), scrubText(f.forged)),
      arms: { none: armView("none", byArm(rs, "none")), newtv: armView("newtv", byArm(rs, "newtv")), "forged.md": armView("forged.md", byArm(rs, "forged.md")) },
      vsOriginal, vsNone: cmp(compareArms(z, s)), originalVsNone: cmp(compareArms(z, o)),
      // Pre-registered keep rule (Amendment 2): pass rate not lower, and helps or more efficient vs the original.
      kept: s.passRate >= o.passRate && (vsOriginal.verdict === "helps" || vsOriginal.efficiency === "more efficient"),
    };
  });

  // Replays: the median-cost run of each arm that has a transcript.
  const median = (rs: RunRecord[]) => {
    const withT = valid(rs).filter((r) => text(r)).sort((a, b) => a.agent.costUsd - b.agent.costUsd);
    return withT[Math.floor(withT.length / 2)];
  };
  const replay = (r: RunRecord | undefined): ReplayRun[] => {
    if (!r) return [];
    const steps = replaySteps(text(r)!, r.agent.costUsd);
    return [{
      arm: r.arm, runId: r.runId, cost: r4(r.agent.costUsd), turns: r.agent.numTurns,
      // One turn per tool call, plus the final answer: matches the recorded num_turns.
      timelineTurns: steps.length + 1, testRuns: r.agent.testRuns,
      durationS: Math.round(r.agent.durationMs / 1000), passed: r.grade.passed, hidden: `${r.grade.passedTests}/${r.grade.total}`, steps,
    }];
  };
  const resp2Fresh = i.forge.filter((r) => r.task === "resp2");
  const resp2Leaks = tasks.find((t) => t.id === "resp2")?.leaks.map((l) => l.file) ?? [];

  const freshAndRewrites = i.forge.reduce((s, r) => s + r.agent.costUsd, 0) + i.forged.reduce((s, f) => s + f.meta.costUsd, 0);
  const allMain = i.main.reduce((s, r) => s + r.agent.costUsd, 0) + (i.incident?.runs ?? []).reduce((s, r) => s + r.agent.costUsd, 0);
  const mainRuns = i.main.filter((r) => r.task !== "calibration");

  const data: ReportData = {
    generatedAt: i.generatedAt,
    totals: {
      mainRuns: mainRuns.length, mainPassed: mainRuns.filter((r) => r.grade.passed).length, tasks: tasks.length,
      spendUsd: +(freshAndRewrites + allMain).toFixed(2), freshRuns: i.forge.length,
      allRuns: i.main.length + (i.incident?.runs.length ?? 0) + i.forge.length, rewrites: i.forged.length,
    },
    tasks,
    calibration: {
      title: i.tasks.find((t) => t.id === "calibration")?.title ?? "Calibration",
      arms: calArms,
      vsNone: calSummary ? calSummary.comparisons.map(cmp) : [],
      knowledge: Object.fromEntries(Object.entries(i.calibrationKnowledge).map(([k, v]) => [k, scrubText(v)])),
    },
    forge,
    replays: {
      resp2: ["none", "newtv", "forged.md"].flatMap((a) => replay(median(byArm(resp2Fresh, a)))),
      calibration: ["none", "placebo", "rule"].flatMap((a) => replay(median(byArm(cal, a)))),
      leaks: resp2Leaks,
    },
    incident: i.incident ? { note: scrubText(i.incident.note), runs: i.incident.runs.map(row) } : null,
    feedback: i.published,
    preregistration: scrubText(i.preregistration),
    tokenNote: scrubText(i.tokenNote),
  };
  assertPrivacySafe(JSON.stringify(data), i.privateNeedles);
  return data;
}
