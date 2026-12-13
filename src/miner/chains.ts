// Miner: find failure-to-fix chains in an agent transcript (stream-json).
// A chain is a failing test run, the files edited after it, and the next
// passing test run. These are the moments an agent learned something the
// hard way, which is what Forge turns into playbook pitfalls.
import { isTestCommand } from "../adapters/claude.ts";

export interface Chain {
  /** The test command that first failed. */
  command: string;
  /** Excerpt of the first failure's output (paths scrubbed, capped). */
  error: string;
  /** Excerpt of the last failure before the fix (same as error when attempts = 1). */
  lastError: string;
  /** Failing test runs in this chain. */
  attempts: number;
  /** Files edited between the first failure and the passing run, in order. */
  filesEdited: string[];
  /** True when a passing test run closed the chain. */
  resolved: boolean;
  /** Ordinal of the first failing tool call and of the passing one (null if unresolved). */
  failedAtCall: number;
  resolvedAtCall: number | null;
}

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const MAX_EXCERPT = 800;

/** Replace per-run temp directories with ./ so excerpts are short and safe to show. */
export function scrubPaths(text: string): string {
  return text
    .replace(/\/private\/tmp\/claude-\d+\/[^\s/'"`]+\/(?:[0-9a-f-]{36}\/)?scratchpad/g, "<agent-scratchpad>")
    .replace(/(?:\/private)?(?:\/var\/folders\/[^\s'"`]+?\/T|\/tmp)\/proofbook-[^\s/'"`]+(\/|(?=['"`\s)]|$))/g, (_m, slash) => (slash ? "./" : "."));
}

/** Output of a command the permission check refused: it never ran, so it is not a test result. */
const REFUSED = /requires? approval|needs approval|permission to use|was denied|was blocked/i;

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((c) => (typeof c?.text === "string" ? c.text : "")).join("\n");
  return "";
}

function failedOutput(text: string, isError: boolean): boolean {
  return isError || /^# fail [1-9]/m.test(text) || /^FAILED \(/m.test(text);
}

const INTERESTING = /not ok|error|assert|expected|actual|traceback|fail|cannot|undefined|exception/i;

function excerpt(text: string): string {
  const lines = scrubPaths(text).split("\n").map((l) => (l.length > 200 ? l.slice(0, 200) + "…" : l));
  const picked = lines.filter((l) => INTERESTING.test(l) && !/^# (fail|pass|tests) /.test(l)).slice(0, 12);
  const out = (picked.length ? picked : lines.filter((l) => l.trim()).slice(-10)).join("\n");
  return out.length > MAX_EXCERPT ? out.slice(0, MAX_EXCERPT - 1) + "…" : out;
}

export function mineTranscript(text: string): Chain[] {
  const pending = new Map<string, { name: string; input: any; call: number }>();
  const chains: Chain[] = [];
  let open: Chain | null = null;
  let call = 0;

  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let event: any;
    try { event = JSON.parse(line); } catch { continue; }
    const content = event?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (event.type === "assistant" && block?.type === "tool_use") {
        call++;
        pending.set(block.id, { name: block.name, input: block.input, call });
        if (open && EDIT_TOOLS.has(block.name) && typeof block.input?.file_path === "string") {
          const file = scrubPaths(block.input.file_path).replace(/^\.\//, "");
          if (!open.filesEdited.includes(file)) open.filesEdited.push(file);
        }
      } else if (event.type === "user" && block?.type === "tool_result") {
        const use = pending.get(block.tool_use_id);
        if (!use || use.name !== "Bash" || typeof use.input?.command !== "string" || !isTestCommand(use.input.command)) continue;
        const out = resultText(block.content);
        if (block.is_error === true && REFUSED.test(out.slice(0, 300))) continue;
        if (failedOutput(out, block.is_error === true)) {
          if (open) {
            open.attempts++;
            open.lastError = excerpt(out);
          } else {
            const e = excerpt(out);
            open = { command: scrubPaths(use.input.command), error: e, lastError: e, attempts: 1, filesEdited: [], resolved: false, failedAtCall: use.call, resolvedAtCall: null };
          }
        } else if (open) {
          open.resolved = true;
          open.resolvedAtCall = use.call;
          chains.push(open);
          open = null;
        }
      }
    }
  }
  if (open) chains.push(open);
  return chains;
}

export interface ArmChainSummary { runs: number; chains: number; failedTestRuns: number; unresolved: number }

export function summarizeChains(items: Array<{ arm: string; chains: Chain[] }>): Record<string, ArmChainSummary> {
  const out: Record<string, ArmChainSummary> = {};
  for (const { arm, chains } of items) {
    const s = (out[arm] ??= { runs: 0, chains: 0, failedTestRuns: 0, unresolved: 0 });
    s.runs++;
    s.chains += chains.length;
    s.failedTestRuns += chains.reduce((n, c) => n + c.attempts, 0);
    s.unresolved += chains.filter((c) => !c.resolved).length;
  }
  return out;
}
