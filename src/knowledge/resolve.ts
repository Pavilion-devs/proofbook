import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { createHash } from "node:crypto";
import type { TaskPack } from "../tasks/pack.ts";
import { fetchPlaybook, renderPlaybook, type FetchOptions } from "../newtv/playbooks.ts";

/** One arm of an experiment: what the agent is told, and a label for reports. */
export interface KnowledgeArm {
  label: string;
  /** Text written to the agent's knowledge file; null = no file at all. */
  text: string | null;
  /** Short hash of text, so results show exactly which version was measured. */
  sha: string | null;
}

export function knowledgeSha(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}

const arm = (label: string, text: string | null): KnowledgeArm => ({ label, text, sha: text === null ? null : knowledgeSha(text) });

/**
 * Resolve a --playbook source:
 *   none            no knowledge file (the control arm)
 *   newtv           the pack's own NewTv.Dev playbook (task.json newtvPlaybook)
 *   newtv:<id>      any NewTv.Dev playbook by id
 *   a pack name     a file in the task's knowledge/ folder, e.g. "rule"
 *   a file path     any local CLAUDE.md, AGENTS.md, SKILL.md, .cursorrules...
 */
export async function resolveKnowledge(source: string, pack: TaskPack, o: FetchOptions = {}): Promise<KnowledgeArm> {
  if (source === "none") return arm("none", null);

  if (source === "newtv" || source.startsWith("newtv:")) {
    const id = source === "newtv" ? pack.newtvPlaybook : source.slice("newtv:".length);
    if (!id) throw new Error(`Task ${pack.id} has no newtvPlaybook in task.json; use newtv:<id>`);
    return arm(source, renderPlaybook(await fetchPlaybook(id, o)));
  }

  if (source in pack.knowledge) return arm(source, await readFile(pack.knowledge[source], "utf8"));
  try {
    return arm(basename(source), await readFile(source, "utf8"));
  } catch {
    const names = ["none", "newtv", ...Object.keys(pack.knowledge)].join(", ");
    throw new Error(`Unknown knowledge source "${source}": not a file, and not one of: ${names}`);
  }
}
