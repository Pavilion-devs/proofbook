// Gather Forge's evidence from measured runs: per-arm outcomes, mined
// failure-to-fix chains, and files the playbook made agents write that
// unbriefed agents never needed.
import { readFile } from "node:fs/promises";
import type { RunRecord } from "../runner/run.ts";
import { knowledgeSha } from "../knowledge/resolve.ts";
import { mineTranscript } from "../miner/chains.ts";
import { filesWritten, scopeLeakage, type ArmEvidence, type ForgeEvidence } from "./forge.ts";

const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);

export async function collectEvidence(o: {
  task: string; runs: RunRecord[]; playbookId: string; playbookText: string; treatment: string; baseline?: string;
}): Promise<ForgeEvidence> {
  const baseline = o.baseline ?? "none";
  const valid = o.runs.filter((r) => r.task === o.task && !r.error);
  const byArm = (arm: string) => valid.filter((r) => r.arm === arm);
  const base = byArm(baseline), treat = byArm(o.treatment);
  if (!base.length || !treat.length) throw new Error(`no measured runs for ${o.task} in arms "${baseline}" and "${o.treatment}"`);

  // Forge must rewrite the exact text the runs measured, not a later edit of it.
  const sha = knowledgeSha(o.playbookText);
  const measured = [...new Set(treat.map((r) => r.knowledgeSha))];
  if (measured.length !== 1 || measured[0] !== sha) {
    throw new Error(`playbook ${o.playbookId} has changed since it was measured (runs got ${measured.join(", ")}, now ${sha}); measure it again first`);
  }

  const chains: ForgeEvidence["chains"] = [];
  const written = new Map<string, string[][]>();
  const arms: ArmEvidence[] = [];
  for (const [arm, runs] of [[baseline, base], [o.treatment, treat]] as const) {
    let failed = 0;
    for (const r of runs) {
      const text = await readFile(r.transcript, "utf8");
      const mined = mineTranscript(text);
      failed += mined.reduce((n, c) => n + c.attempts, 0);
      chains.push(...mined.map((c) => ({ ...c, arm })));
      written.set(arm, [...(written.get(arm) ?? []), filesWritten(text)]);
    }
    arms.push({
      arm, runs: runs.length, passed: runs.filter((r) => r.grade.passed).length,
      meanCostUsd: mean(runs.map((r) => r.agent.costUsd)), meanTurns: mean(runs.map((r) => r.agent.numTurns)), failedTestRuns: failed,
    });
  }
  return {
    playbookId: o.playbookId,
    playbookText: o.playbookText,
    arms,
    leakage: scopeLeakage(written.get(o.treatment) ?? [], written.get(baseline) ?? []),
    chains: chains.filter((c) => c.arm === o.treatment).concat(chains.filter((c) => c.arm !== o.treatment)),
  };
}
