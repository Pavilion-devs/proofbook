import { readFile, readdir, stat } from "node:fs/promises";
import { join, basename, extname } from "node:path";

/**
 * A task pack is a plain folder:
 *   task.json   prompt, turn budget, timeout, check command
 *   starter/    copied into the agent's workdir before it starts
 *   hidden/     tests the agent never sees; copied in only after it stops
 *   knowledge/  optional named playbooks for this task (e.g. rule.md, placebo.md)
 */
export interface TaskPack {
  id: string;
  title: string;
  prompt: string;
  maxTurns: number;
  timeoutSec: number;
  /** Shell command run in the workdir after hidden/ is copied in. Exit 0 = pass. */
  check: string;
  dir: string;
  starterDir: string;
  hiddenDir: string;
  /** Knowledge files shipped with the pack, by name (file name without extension). */
  knowledge: Record<string, string>;
  /** NewTv.Dev playbook this task comes from; `--playbook newtv` fetches it. */
  newtvPlaybook?: string;
  /** Tools the agent needs beyond the defaults, e.g. "Bash(python3:*)". */
  extraTools: string[];
  /** How the check command reports results: node:test TAP or Python unittest. */
  reporter: Reporter;
  /** Optional command run in the workdir before the agent starts, e.g. "npm ci". */
  setup?: string;
  setupTimeoutSec: number;
}

export type Reporter = "tap" | "unittest";
const REPORTERS: Reporter[] = ["tap", "unittest"];

export class TaskPackError extends Error {
  constructor(dir: string, problem: string) {
    super(`Task pack ${dir}: ${problem}`);
    this.name = "TaskPackError";
  }
}

const DEFAULT_MAX_TURNS = 30;
const DEFAULT_TIMEOUT_SEC = 600;

async function isDir(path: string): Promise<boolean> {
  try { return (await stat(path)).isDirectory(); } catch { return false; }
}

function intInRange(dir: string, raw: Record<string, unknown>, key: string, fallback: number, min: number, max: number): number {
  const value = raw[key];
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new TaskPackError(dir, `${key} must be a whole number from ${min} to ${max}`);
  }
  return value;
}

function nonEmptyString(dir: string, raw: Record<string, unknown>, key: string): string {
  const value = raw[key];
  if (typeof value !== "string" || value.trim() === "") {
    throw new TaskPackError(dir, `${key} must be a non-empty string`);
  }
  return value;
}

export async function loadTaskPack(dir: string): Promise<TaskPack> {
  let text: string;
  try {
    text = await readFile(join(dir, "task.json"), "utf8");
  } catch {
    throw new TaskPackError(dir, "task.json is missing");
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new TaskPackError(dir, "task.json is not valid JSON");
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new TaskPackError(dir, "task.json must hold an object");
  }
  const obj = raw as Record<string, unknown>;

  const id = nonEmptyString(dir, obj, "id");
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
    throw new TaskPackError(dir, "id must be lowercase letters, digits and dashes");
  }
  const prompt = nonEmptyString(dir, obj, "prompt");
  const check = nonEmptyString(dir, obj, "check");
  const title = typeof obj.title === "string" && obj.title.trim() ? obj.title : id;
  const maxTurns = intInRange(dir, obj, "maxTurns", DEFAULT_MAX_TURNS, 1, 200);
  const timeoutSec = intInRange(dir, obj, "timeoutSec", DEFAULT_TIMEOUT_SEC, 10, 3600);

  const reporter = (obj.reporter ?? "tap") as Reporter;
  if (!REPORTERS.includes(reporter)) throw new TaskPackError(dir, `reporter must be one of: ${REPORTERS.join(", ")}`);

  const extraTools = obj.extraTools ?? [];
  // Extra tools must be scoped: a bare "Bash" would hand the agent every command.
  if (!Array.isArray(extraTools) || !extraTools.every((t) => typeof t === "string" && t.trim() && t !== "Bash")) {
    throw new TaskPackError(dir, "extraTools must be a list of scoped tool names, e.g. \"Bash(python3:*)\"");
  }

  const newtvPlaybook = obj.newtvPlaybook;
  if (newtvPlaybook !== undefined && (typeof newtvPlaybook !== "string" || !/^p[0-9a-f]{8,32}$/.test(newtvPlaybook))) {
    throw new TaskPackError(dir, "newtvPlaybook must be a NewTv.Dev playbook id like p0123abcd...");
  }

  const setup = obj.setup === undefined ? undefined : nonEmptyString(dir, obj, "setup");
  const setupTimeoutSec = intInRange(dir, obj, "setupTimeoutSec", 300, 10, 1800);

  const starterDir = join(dir, "starter");
  const hiddenDir = join(dir, "hidden");
  if (!(await isDir(starterDir))) throw new TaskPackError(dir, "starter/ folder is missing");
  if (!(await isDir(hiddenDir))) throw new TaskPackError(dir, "hidden/ folder is missing");
  if ((await readdir(hiddenDir)).length === 0) throw new TaskPackError(dir, "hidden/ folder is empty");
  // The hidden tests land at <workdir>/hidden after the agent stops; a starter that
  // already has one would leak the answer key (or be silently overwritten).
  if (await isDir(join(starterDir, "hidden"))) {
    throw new TaskPackError(dir, "starter/ must not contain a hidden/ folder");
  }

  const knowledge: Record<string, string> = {};
  const knowledgeDir = join(dir, "knowledge");
  if (await isDir(knowledgeDir)) {
    for (const name of (await readdir(knowledgeDir)).sort()) {
      knowledge[basename(name, extname(name))] = join(knowledgeDir, name);
    }
  }

  return {
    id, title, prompt, maxTurns, timeoutSec, check, dir, starterDir, hiddenDir, knowledge,
    newtvPlaybook: newtvPlaybook as string | undefined, extraTools: extraTools as string[], reporter,
    setup, setupTimeoutSec,
  };
}
