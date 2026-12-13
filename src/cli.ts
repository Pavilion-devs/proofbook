import { parseArgs } from "node:util";
import { readFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { loadTaskPack } from "./tasks/pack.ts";
import { resolveKnowledge } from "./knowledge/resolve.ts";
import { createClaudeAdapter } from "./adapters/claude.ts";
import { runExperiment, type ResultsFile } from "./runner/run.ts";
import { summarizeTask, VERDICT_RULES, EFFICIENCY_RULES, type TaskSummary } from "./stats/stats.ts";
import { collectEvidence } from "./forge/evidence.ts";
import { runForge } from "./forge/forge.ts";
import { buildFeedback } from "./newtv/feedback.ts";
import { writeReport } from "./report/build.ts";

export const USAGE = `proofbook: unit tests for agent knowledge

Usage:
  proofbook run <task> --playbook <source> [--playbook <source>...] [options]
  proofbook summary [task] [--results results.json] [--baseline none]
  proofbook forge <task> [--arm newtv] [--model sonnet] [--out forge/<task>]
  proofbook publish <task> [--note "..."]   print NewTv.Dev feedback for a measured playbook
  proofbook report [--out docs/index.html]  build the static HTML report (privacy-checked)

<task>      a folder under tasks/ (e.g. calibration) or a path to a task pack
<source>    none | newtv (the pack's NewTv.Dev playbook) | newtv:<playbook id>
            | a name from the pack's knowledge/ folder | a file path
            (a "none" baseline arm is always added unless --no-baseline)

Options:
  --reps N          runs per arm (default 5)
  --concurrency N   runs at once (default 4)
  --model M         Claude model for the agent (default haiku)
  --results FILE    results file, appended to (default results.json)
  --runs DIR        transcript folder (default runs)
  --no-baseline     don't add the "none" arm
  --baseline ARM    (summary) the arm others are compared with (default none)
  --arm SOURCE      (forge) the measured NewTv playbook arm to rewrite (default newtv)
  --out DIR         (forge) where the forged playbook and its audit go
  --note TEXT       (publish) an observation to append to the measured numbers
  --out FILE        (report) where the single-file report goes (default docs/index.html)
`;

export type Cli =
  | { command: "help" }
  | { command: "summary"; results: string; task: string | undefined; baseline: string }
  | { command: "forge"; task: string; results: string; model: string; arm: string; out: string | undefined }
  | { command: "publish"; task: string; results: string; note: string | undefined }
  | { command: "report"; out: string }
  | {
      command: "run"; task: string; playbooks: string[]; reps: number;
      concurrency: number; model: string; results: string; runsDir: string;
    };

function positiveInt(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${name} must be a whole number of 1 or more (got "${raw}")`);
  return n;
}

export function parseCli(argv: string[]): Cli {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      playbook: { type: "string", multiple: true },
      reps: { type: "string" },
      concurrency: { type: "string" },
      model: { type: "string" },
      results: { type: "string" },
      runs: { type: "string" },
      "no-baseline": { type: "boolean" },
      baseline: { type: "string" },
      arm: { type: "string" },
      out: { type: "string" },
      note: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [command, task] = positionals;
  if (values.help || command === undefined || command === "help") return { command: "help" };
  const results = values.results ?? "results.json";

  if (command === "report") return { command: "report", out: values.out ?? "docs/index.html" };
  if (command === "summary") return { command: "summary", results, task, baseline: values.baseline ?? "none" };
  if (command === "publish") {
    if (!task) throw new Error("publish needs a task, e.g. proofbook publish resp2");
    return { command: "publish", task, results, note: values.note };
  }
  if (command === "forge") {
    if (!task) throw new Error("forge needs a task, e.g. proofbook forge resp2");
    return { command: "forge", task, results, model: values.model ?? "sonnet", arm: values.arm ?? "newtv", out: values.out };
  }
  if (command !== "run") throw new Error(`Unknown command "${command}". Try: proofbook --help`);
  if (!task) throw new Error("run needs a task, e.g. proofbook run calibration --playbook rule");

  // Baseline first, then the rest in the order given, without duplicates.
  const arms = values["no-baseline"] ? [] : ["none"];
  for (const p of values.playbook ?? []) if (!arms.includes(p)) arms.push(p);
  if (arms.length === 0) throw new Error("no arms to run: give --playbook, or drop --no-baseline");

  return {
    command: "run", task, playbooks: arms,
    reps: positiveInt("--reps", values.reps, 5),
    concurrency: positiveInt("--concurrency", values.concurrency, 4),
    model: values.model ?? "haiku",
    results, runsDir: values.runs ?? "runs",
  };
}

/** A bare name is a pack under tasks/; anything with a slash is a path. */
export function resolveTaskDir(task: string, root: string): string {
  if (isAbsolute(task)) return task;
  if (task.includes("/")) return resolve(root, task);
  return join(root, "tasks", task);
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const signed = (x: number) => (x > 0 ? `+${x}` : `${x}`);

export function formatSummary(s: TaskSummary): string {
  const lines = [`Task: ${s.task}`, ""];
  lines.push("arm           passed   95% CI        hidden tests  turns  test runs  mean cost  mean time");
  for (const a of s.arms) {
    lines.push([
      a.arm.padEnd(13),
      `${a.passes}/${a.n}`.padEnd(8),
      `${pct(a.ci95[0])}–${pct(a.ci95[1])}`.padEnd(13),
      a.meanTestsPassed.toFixed(1).padEnd(13),
      a.meanTurns.toFixed(1).padEnd(6),
      a.meanTestRuns.toFixed(1).padEnd(10),
      `$${a.meanCostUsd.toFixed(3)}`.padEnd(10),
      `${Math.round(a.meanDurationMs / 1000)}s`,
    ].join(" ") + (a.excluded ? `  (${a.excluded} excluded: infrastructure errors)` : ""));
  }
  lines.push("");
  for (const c of s.comparisons) {
    const dp = c.treatment.passes - c.baseline.passes;
    const points = Math.round(c.deltaPassRate * 100);
    lines.push(`${c.treatment.arm} vs ${c.baseline.arm}: ${c.verdict} (${signed(dp)}/${c.treatment.n} → ${signed(points)} points, p=${c.pValue.toFixed(3)})`);
    const cost = c.costChange === null ? "cost n/a" : `cost ${c.costChange > 0 ? "+" : ""}${Math.round(c.costChange * 100)}%`;
    lines.push(`${c.treatment.arm} vs ${c.baseline.arm} efficiency: ${c.efficiency} (${cost}, p=${c.costP.toFixed(3)})`);
    for (const n of c.notes) lines.push(`  note: ${n}`);
  }
  lines.push("");
  lines.push(`Verdict rules (fixed before running): helps = pass rate up ${VERDICT_RULES.minDelta * 100}+ points at under ${VERDICT_RULES.maxCostRatio}x cost; hurts = down ${VERDICT_RULES.minDelta * 100}+ points; at least ${VERDICT_RULES.minRuns} valid runs per arm.`);
  lines.push(`Efficiency rule (fixed before the main runs): mean cost ${EFFICIENCY_RULES.minChange * 100}%+ lower (or higher) with permutation p <= ${EFFICIENCY_RULES.maxP}, and for "more efficient" a pass rate no lower.`);
  lines.push("These are small samples: read the raw counts, not just the verdict.");
  return lines.join("\n");
}

async function readResultsFile(path: string): Promise<ResultsFile> {
  return JSON.parse(await readFile(path, "utf8"));
}

export async function main(argv: string[], root = process.cwd()): Promise<number> {
  const cli = parseCli(argv);
  if (cli.command === "help") { console.log(USAGE); return 0; }

  if (cli.command === "summary") {
    const { runs } = await readResultsFile(resolve(root, cli.results));
    const tasks = cli.task ? [cli.task] : [...new Set(runs.map((r) => r.task))];
    console.log(tasks.map((t) => formatSummary(summarizeTask(t, runs, cli.baseline))).join("\n\n"));
    return 0;
  }

  if (cli.command === "report") {
    const out = resolve(root, cli.out);
    const r = await writeReport(root, out);
    console.log(`Report: ${cli.out} (${Math.round(r.bytes / 1024)} KB, ${r.replaySteps} replay steps, privacy check passed)`);
    return 0;
  }

  if (cli.command === "publish") {
    // Dry run by design: posting to NewTv.Dev is public, so a person sends it
    // (through the authenticated rate_playbook tool) after reading this.
    const pack = await loadTaskPack(resolveTaskDir(cli.task, root));
    if (!pack.newtvPlaybook) throw new Error(`${pack.id} names no NewTv.Dev playbook`);
    const { runs } = await readResultsFile(resolve(root, cli.results));
    const c = summarizeTask(pack.id, runs).comparisons.find((x) => x.treatment.arm === "newtv");
    if (!c) throw new Error(`no measured "newtv" arm for ${pack.id} in ${cli.results}`);
    console.log(JSON.stringify(buildFeedback(pack.newtvPlaybook, c, cli.note), null, 2));
    return 0;
  }

  if (cli.command === "forge") {
    const pack = await loadTaskPack(resolveTaskDir(cli.task, root));
    if (!cli.arm.startsWith("newtv")) throw new Error("forge rewrites a NewTv.Dev playbook arm: use --arm newtv or newtv:<id>");
    const source = await resolveKnowledge(cli.arm, pack);
    const playbookId = cli.arm === "newtv" ? pack.newtvPlaybook! : cli.arm.slice("newtv:".length);
    const { runs } = await readResultsFile(resolve(root, cli.results));
    const evidence = await collectEvidence({ task: pack.id, runs, playbookId, playbookText: source.text ?? "", treatment: cli.arm });
    const outDir = resolve(root, cli.out ?? join("forge", pack.id));
    console.log(`Forging ${playbookId} for ${pack.id} with ${cli.model}: ${evidence.chains.length} chains, scope leaks: ${evidence.leakage.map((l) => l.file).join(", ") || "none"}`);
    const rec = await runForge({ task: pack.id, evidence, adapter: createClaudeAdapter({ model: cli.model }), outDir, model: cli.model });
    console.log(`Forged playbook: ${join(cli.out ?? join("forge", pack.id), "forged.md")} (sha ${rec.forgedSha}, from ${rec.sourceSha}), cost ${rec.costUsd.toFixed(3)}`);
    return 0;
  }

  const pack = await loadTaskPack(resolveTaskDir(cli.task, root));
  const arms = await Promise.all(cli.playbooks.map((p) => resolveKnowledge(p, pack)));
  const adapter = createClaudeAdapter({ model: cli.model });
  const resultsPath = resolve(root, cli.results);
  console.log(`Running ${pack.id}: arms ${arms.map((a) => a.label).join(", ")} × ${cli.reps} reps, ${cli.concurrency} at a time, ${adapter.name}`);

  const runs = await runExperiment({
    pack, arms, reps: cli.reps, adapter, concurrency: cli.concurrency,
    resultsPath, runsDir: resolve(root, cli.runsDir),
    onRun: (r, done, total) => {
      const status = r.error ? `ERROR ${r.error}` : r.grade.passed ? "PASS" : "fail";
      console.log(
        `[${done}/${total}] ${r.arm} #${r.rep}: ${status}  hidden ${r.grade.passedTests}/${r.grade.total}` +
        `  ${r.agent.subtype}  $${r.agent.costUsd.toFixed(3)}  ${r.agent.testRuns} test runs  ${Math.round(r.agent.durationMs / 1000)}s`,
      );
    },
  });

  const { runs: all } = await readResultsFile(resultsPath);
  console.log("\n" + formatSummary(summarizeTask(pack.id, all)));
  console.log(`\nThis batch: ${runs.length} runs, $${runs.reduce((s, r) => s + r.agent.costUsd, 0).toFixed(2)}. Results: ${cli.results}`);
  return 0;
}
