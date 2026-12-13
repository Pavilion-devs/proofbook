import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import type { TaskPack } from "../tasks/pack.ts";

/** One arm of an experiment: what the agent is told, and a label for reports. */
export interface KnowledgeArm {
  label: string;
  /** Text written to the agent's knowledge file; null = no file at all. */
  text: string | null;
}

/**
 * Resolve a --playbook source:
 *   "none"          no knowledge file (the control arm)
 *   a pack name     a file in the task's knowledge/ folder, e.g. "rule"
 *   a file path     any local CLAUDE.md, AGENTS.md, SKILL.md, .cursorrules...
 * NewTv.Dev playbooks by id come in a later piece.
 */
export async function resolveKnowledge(source: string, pack: TaskPack): Promise<KnowledgeArm> {
  if (source === "none") return { label: "none", text: null };
  if (source in pack.knowledge) {
    return { label: source, text: await readFile(pack.knowledge[source], "utf8") };
  }
  try {
    return { label: basename(source), text: await readFile(source, "utf8") };
  } catch {
    const names = ["none", ...Object.keys(pack.knowledge)].join(", ");
    throw new Error(`Unknown knowledge source "${source}": not a file, and not one of: ${names}`);
  }
}
