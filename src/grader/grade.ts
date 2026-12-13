import { cp, rm } from "node:fs/promises";
import { join } from "node:path";
import type { TaskPack } from "../tasks/pack.ts";
import { execGroup } from "../util/exec.ts";

export interface TapSummary {
  total: number;
  passed: number;
  failed: number;
}

export interface GradeResult {
  /** Exit 0, at least one test ran, none failed, no timeout. */
  passed: boolean;
  total: number;
  passedTests: number;
  failedTests: number;
  exitCode: number | null;
  timedOut: boolean;
  elapsedMs: number;
  /** Last part of the check output, for the report and the miner. */
  outputTail: string;
}

/** Read node:test's TAP summary (`# tests N`, `# pass N`, `# fail N`, `# cancelled N`). */
export function parseTapSummary(output: string): TapSummary | null {
  const read = (key: string) => {
    const m = output.match(new RegExp(`^# ${key} (\\d+)$`, "m"));
    return m ? Number(m[1]) : undefined;
  };
  const total = read("tests");
  const passed = read("pass");
  const failed = read("fail");
  if (total === undefined || passed === undefined || failed === undefined) return null;
  return { total, passed, failed: failed + (read("cancelled") ?? 0) };
}

/**
 * Copy the pack's hidden tests into the workdir (replacing anything the agent
 * put at hidden/) and run the check command. Call only after the agent stops.
 */
export async function grade(pack: TaskPack, workdir: string, o: { timeoutSec?: number } = {}): Promise<GradeResult> {
  const hidden = join(workdir, "hidden");
  await rm(hidden, { recursive: true, force: true });
  await cp(pack.hiddenDir, hidden, { recursive: true });

  const r = await execGroup(pack.check, [], { cwd: workdir, shell: true, timeoutMs: (o.timeoutSec ?? 120) * 1000 });
  const output = r.stdout + (r.stderr ? `\n${r.stderr}` : "");
  const summary = parseTapSummary(r.stdout);
  const total = summary?.total ?? 0;
  const failedTests = summary?.failed ?? 0;

  return {
    passed: r.exitCode === 0 && !r.timedOut && total > 0 && failedTests === 0,
    total,
    passedTests: summary?.passed ?? 0,
    failedTests,
    exitCode: r.exitCode,
    timedOut: r.timedOut,
    elapsedMs: r.elapsedMs,
    outputTail: output.slice(-6000),
  };
}
