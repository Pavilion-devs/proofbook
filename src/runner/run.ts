import { publicRecord } from "../report/scrub.ts";
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import type { AgentAdapter } from "../adapters/types.ts";
import type { KnowledgeArm } from "../knowledge/resolve.ts";
import type { TaskPack } from "../tasks/pack.ts";
import { grade, type GradeResult } from "../grader/grade.ts";
import { runPool } from "./pool.ts";
import { execGroup } from "../util/exec.ts";

export interface RunRecord {
  runId: string;
  task: string;
  arm: string;
  rep: number;
  adapter: string;
  startedAt: string;
  agent: {
    ok: boolean; subtype: string; timedOut: boolean; costUsd: number;
    numTurns: number; durationMs: number; testRuns: number;
  };
  grade: Omit<GradeResult, "outputTail"> & { outputTail: string };
  transcript: string;
  /** The task budget this run ran under, so batches at different budgets stay distinguishable. */
  maxTurns: number;
  timeoutSec: number;
  /** Hash of the knowledge text this run got (null = no knowledge file). */
  knowledgeSha: string | null;
  error?: string;
}

export interface ResultsFile {
  version: 1;
  runs: RunRecord[];
}

export interface ExperimentOptions {
  pack: TaskPack;
  arms: KnowledgeArm[];
  reps: number;
  adapter: AgentAdapter;
  concurrency?: number;
  resultsPath: string;
  runsDir: string;
  /** Called as each run finishes, for live progress. */
  onRun?: (run: RunRecord, done: number, total: number) => void;
}

/** Order runs rep by rep across arms, so drift (rate limits, load) hits every arm alike. */
export function interleave<A>(arms: A[], reps: number): Array<{ arm: A; rep: number }> {
  const out: Array<{ arm: A; rep: number }> = [];
  for (let rep = 1; rep <= reps; rep++) for (const arm of arms) out.push({ arm, rep });
  return out;
}

async function readResults(path: string): Promise<ResultsFile> {
  try {
    const saved = JSON.parse(await readFile(path, "utf8"));
    if (saved?.version === 1 && Array.isArray(saved.runs)) return saved;
  } catch { /* first batch */ }
  return { version: 1, runs: [] };
}

/** Write via a temp file and rename, so a crash never leaves half a file. */
async function writeResults(path: string, data: ResultsFile): Promise<void> {
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2) + "\n");
  await rename(tmp, path);
}

const failedGrade = (outputTail: string): RunRecord["grade"] => ({
  passed: false, total: 0, passedTests: 0, failedTests: 0, exitCode: null, timedOut: false, elapsedMs: 0, outputTail,
});

// Records are committed to a public repo: repo-relative transcript paths, scrubbed output.
const runOne = async (o: ExperimentOptions, arm: KnowledgeArm, rep: number): Promise<RunRecord> =>
  publicRecord(await runOneRaw(o, arm, rep), process.cwd());

async function runOneRaw(o: ExperimentOptions, arm: KnowledgeArm, rep: number): Promise<RunRecord> {
  const runId = `${o.pack.id}-${arm.label}-${rep}-${randomUUID().slice(0, 8)}`;
  const transcript = resolve(o.runsDir, `${runId}.jsonl`);
  const startedAt = new Date().toISOString();
  const workdir = await mkdtemp(join(tmpdir(), `proofbook-${o.pack.id}-`));
  const record: RunRecord = {
    runId, task: o.pack.id, arm: arm.label, rep, adapter: o.adapter.name, startedAt,
    agent: { ok: false, subtype: "not_started", timedOut: false, costUsd: 0, numTurns: 0, durationMs: 0, testRuns: 0 },
    grade: failedGrade(""), transcript, knowledgeSha: arm.sha,
    maxTurns: o.pack.maxTurns, timeoutSec: o.pack.timeoutSec,
  };
  try {
    await cp(o.pack.starterDir, workdir, { recursive: true });
    // Setup (e.g. npm ci) is the task's environment, not the agent's work:
    // it runs before the agent, and a failure is an infrastructure error.
    if (o.pack.setup) {
      const s = await execGroup(o.pack.setup, [], { cwd: workdir, shell: true, timeoutMs: o.pack.setupTimeoutSec * 1000 });
      if (s.exitCode !== 0 || s.timedOut) {
        record.error = `setup failed (${s.timedOut ? "timed out" : `exit ${s.exitCode}`}): ${(s.stderr || s.stdout).trim().slice(-300)}`;
        return record;
      }
    }
    if (arm.text !== null) await writeFile(join(workdir, o.adapter.knowledgeFile), arm.text);

    const a = await o.adapter.run({
      cwd: workdir, prompt: o.pack.prompt, maxTurns: o.pack.maxTurns,
      timeoutSec: o.pack.timeoutSec, transcriptPath: transcript, extraTools: o.pack.extraTools,
    });
    record.agent = {
      ok: a.ok, subtype: a.subtype, timedOut: a.timedOut, costUsd: a.costUsd,
      numTurns: a.numTurns, durationMs: a.durationMs, testRuns: a.testRuns,
    };
    // No result at all (auth failure, crash) or an API error is the
    // infrastructure failing, not the agent: excluded from n, never graded.
    // A timeout or an exhausted turn budget is the agent's own failure.
    if (a.apiError) {
      record.error = `API error ${a.apiError}`;
    } else if (a.subtype === "no_result" && !a.timedOut) {
      record.error = `agent produced no result (exit ${a.exitCode}): ${a.stderr.trim().slice(-300)}`;
    } else {
      // Only now, with the agent stopped, do the hidden tests enter the workdir.
      record.grade = await grade(o.pack, workdir);
    }
  } catch (err) {
    record.error = err instanceof Error ? err.message : String(err);
  } finally {
    await rm(workdir, { recursive: true, force: true });
  }
  return record;
}

/** Run every arm `reps` times, `concurrency` at a time, saving results as each run finishes. */
export async function runExperiment(o: ExperimentOptions): Promise<RunRecord[]> {
  await mkdir(o.runsDir, { recursive: true });
  const plan = interleave(o.arms, o.reps);
  let done = 0;
  let saving = Promise.resolve();

  return runPool(plan, o.concurrency ?? 4, async ({ arm, rep }) => {
    const record = await runOne(o, arm, rep);
    // One writer at a time: append to whatever is on disk, then replace it.
    // (.catch: one failed write must not block every later save.)
    saving = saving.catch(() => {}).then(async () => {
      const results = await readResults(o.resultsPath);
      results.runs.push(record);
      await writeResults(o.resultsPath, results);
    });
    await saving;
    o.onRun?.(record, ++done, plan.length);
    return record;
  });
}
