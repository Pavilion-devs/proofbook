// Forge: rewrite a playbook from what measured runs actually did.
// Forge sees the original playbook and mined evidence (costs, failure-to-fix
// chains, files the playbook made agents write that unbriefed agents never
// needed). It never sees the hidden tests or the task statement, and its
// rewrite is judged only on fresh runs (see PREREGISTRATION.md).
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentAdapter } from "../adapters/types.ts";
import { knowledgeSha } from "../knowledge/resolve.ts";
import { scrubPaths, type Chain } from "../miner/chains.ts";

const EDIT_TOOLS = new Set(["Write"]);

/** Files in the run's workdir that the agent created with Write, in first-seen order. */
export function filesWritten(transcript: string): string[] {
  const files: string[] = [];
  for (const line of transcript.split("\n")) {
    if (!line.trim()) continue;
    let event: any;
    try { event = JSON.parse(line); } catch { continue; }
    const content = event?.type === "assistant" ? event.message?.content : undefined;
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (b?.type !== "tool_use" || !EDIT_TOOLS.has(b.name) || typeof b.input?.file_path !== "string") continue;
      const f = scrubPaths(b.input.file_path);
      if (!f.startsWith("./")) continue; // scratchpad or anywhere outside the workdir
      const rel = f.slice(2);
      if (!files.includes(rel)) files.push(rel);
    }
  }
  return files;
}

export interface Leak { file: string; treatmentRuns: number; of: number }

/** Files written in a majority of treatment runs and in no baseline run. */
export function scopeLeakage(treatment: string[][], baseline: string[][]): Leak[] {
  const inBaseline = new Set(baseline.flat());
  const counts = new Map<string, number>();
  for (const run of treatment) for (const f of new Set(run)) counts.set(f, (counts.get(f) ?? 0) + 1);
  return [...counts]
    .filter(([f, n]) => !inBaseline.has(f) && n > treatment.length / 2)
    .map(([file, n]) => ({ file, treatmentRuns: n, of: treatment.length }))
    .sort((a, b) => b.treatmentRuns - a.treatmentRuns || a.file.localeCompare(b.file));
}

export interface ArmEvidence { arm: string; runs: number; passed: number; meanCostUsd: number; meanTurns: number; failedTestRuns: number }

export interface ForgeEvidence {
  playbookId: string;
  playbookText: string;
  arms: ArmEvidence[];
  leakage: Leak[];
  chains: Array<Chain & { arm: string }>;
}

const MAX_CHAINS = 12;

export function buildForgePrompt(e: ForgeEvidence): string {
  const arms = e.arms
    .map((a) => `- ${a.arm === "none" ? "Without the playbook" : "With the playbook"}: ${a.passed}/${a.runs} passed, mean cost $${a.meanCostUsd.toFixed(3)}, mean turns ${a.meanTurns.toFixed(1)}, failing test runs ${a.failedTestRuns} in total`)
    .join("\n");
  const leaks = e.leakage.length
    ? e.leakage.map((l) => `- ${l.file}: written in ${l.treatmentRuns} of ${l.of} runs with the playbook, and in no run without it`).join("\n")
    : "- none found";
  const chains = [...e.chains]
    .sort((a, b) => Number(b.resolved) - Number(a.resolved) || b.attempts - a.attempts)
    .slice(0, MAX_CHAINS)
    .map((c, i) => {
      const last = c.lastError !== c.error ? `\n  Last failure before the fix:\n${indent(c.lastError)}` : "";
      return `${i + 1}. (${c.arm === "none" ? "without" : "with"} the playbook) \`${c.command.slice(0, 120)}\` failed ${c.attempts} time(s), ${c.resolved ? "then passed" : "never passed"} after edits to ${c.filesEdited.join(", ") || "no files"}.\n  First failure:\n${indent(c.error)}${last}`;
    })
    .join("\n\n");

  return `You are improving a NewTv.Dev playbook: instructions that other coding agents read as their project's CLAUDE.md before doing a task.

Claude Haiku did the playbook's task several times with the playbook and several times without it. Hidden tests graded every run. Below are the playbook and what the runs showed. Rewrite the playbook so that an agent that reads it finishes the same task correctly at lower cost.

Rules:
- Keep the playbook's goal. Cut every step that is not needed to reach it. Extras the goal doesn't ask for cost money and add failure points.
- Never tell the agent to change what the project already sets up, such as its module format, file layout or package.json, unless the goal requires it.
- Turn the failures below into short pitfalls. State the cause and the fix, not the test names.
- Keep it short. Use this structure: a "# " title line, one summary line, a "**Goal:**" line, a "## Steps" numbered list and a "## Pitfalls" bullet list.
- Reply with the playbook in markdown only. Add no preamble and no commentary.

## The original playbook (${e.playbookId})

${e.playbookText.trim()}

## Measured runs

${arms}

## Files that agents with the playbook wrote and agents without it never needed

${leaks}

## Failure-to-fix chains: a failing test run, the edits, then the outcome

${chains || "None."}
`;
}

const indent = (s: string) => s.split("\n").map((l) => `    ${l}`).join("\n");

function stripFences(text: string): string {
  const t = text.trim();
  const m = t.match(/^```[a-z]*\n([\s\S]*?)\n```$/);
  return (m ? m[1] : t).trim();
}

export interface ForgeRecord {
  task: string;
  playbookId: string;
  model: string;
  createdAt: string;
  costUsd: number;
  sourceSha: string;
  forgedSha: string;
  evidence: { chains: number; leakedFiles: string[]; arms: ArmEvidence[] };
}

export async function runForge(o: { task: string; evidence: ForgeEvidence; adapter: AgentAdapter; outDir: string; model: string }): Promise<ForgeRecord> {
  const prompt = buildForgePrompt(o.evidence);
  await mkdir(o.outDir, { recursive: true });
  await writeFile(join(o.outDir, "prompt.md"), prompt);
  const work = await mkdtemp(join(tmpdir(), `proofbook-forge-${o.task}-`));
  let result;
  try {
    result = await o.adapter.run({ cwd: work, prompt, maxTurns: 3, timeoutSec: 300, transcriptPath: join(o.outDir, "transcript.jsonl") });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  const forged = stripFences(result.resultText);
  if (!result.ok || !forged) throw new Error(`forge produced an empty or failed rewrite (${result.subtype}): ${result.stderr.slice(-300)}`);
  const text = forged + "\n";
  await writeFile(join(o.outDir, "forged.md"), text);
  const record: ForgeRecord = {
    task: o.task,
    playbookId: o.evidence.playbookId,
    model: o.model,
    createdAt: new Date().toISOString(),
    costUsd: result.costUsd,
    sourceSha: knowledgeSha(o.evidence.playbookText),
    forgedSha: knowledgeSha(text),
    evidence: { chains: o.evidence.chains.length, leakedFiles: o.evidence.leakage.map((l) => l.file), arms: o.evidence.arms },
  };
  await writeFile(join(o.outDir, "forge.json"), JSON.stringify(record, null, 2) + "\n");
  return record;
}
