// Turn a measured comparison into NewTv.Dev playbook feedback: { id, worked, note }.
// "worked" means the playbook helped or at least cost nothing: a pass rate no lower
// than without it, and not judged less efficient. The note carries the raw numbers,
// because one boolean hides the cost of a playbook that "works".
import type { Comparison } from "../stats/stats.ts";

export interface PlaybookFeedback { id: string; worked: boolean; note: string }

const MAX_NOTE = 300;

export function buildFeedback(playbookId: string, c: Comparison, extra?: string): PlaybookFeedback {
  if (c.verdict === "too few runs") throw new Error(`playbook ${playbookId}: too few runs to publish anything`);
  const b = c.baseline, t = c.treatment;
  const worked = t.passRate >= b.passRate && c.verdict !== "hurts" && c.efficiency !== "less efficient";
  const change = c.costChange === null ? "n/a" : `${c.costChange > 0 ? "+" : ""}${Math.round(c.costChange * 100)}%`;
  const base =
    `Proofbook, Haiku, hidden tests, ${t.n} runs per arm: passed ${t.passes}/${t.n} with vs ${b.passes}/${b.n} without ` +
    `(${c.verdict}); mean cost $${t.meanCostUsd.toFixed(3)} vs $${b.meanCostUsd.toFixed(3)} (${change}, p=${c.costP.toFixed(3)}: ${c.efficiency}).`;
  let note = extra ? `${base} ${extra.trim()}` : base;
  if (note.length > MAX_NOTE) note = note.slice(0, MAX_NOTE - 1) + "…";
  return { id: playbookId, worked, note };
}
