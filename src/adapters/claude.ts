import { writeFile } from "node:fs/promises";
import { execGroup, childEnv } from "../util/exec.ts";
import type { AgentAdapter, AgentResult, AgentRunOptions, ToolCall } from "./types.ts";

/**
 * Flag settings for every child run. They apply to that one process only and
 * outrank user settings: no hooks at all, and the NewTv plugin off, so
 * benchmark agents never stream into the event broadcast. Verified live.
 */
export const ISOLATION_SETTINGS = {
  disableAllHooks: true,
  enabledPlugins: { "newtv@newtv": false },
} as const;

/** Least privilege: edit files and run node/npm, nothing networked or destructive. */
export const DEFAULT_ALLOWED_TOOLS = [
  "Read", "Write", "Edit", "Glob", "Grep",
  "Bash(node:*)", "Bash(npm:*)", "Bash(npx:*)", "Bash(ls:*)", "Bash(cat:*)", "Bash(mkdir:*)",
];

export interface ClaudeArgsOptions {
  prompt: string;
  model: string;
  maxTurns: number;
  allowedTools?: string[];
}

export function buildClaudeArgs(o: ClaudeArgsOptions): string[] {
  const tools = o.allowedTools ?? DEFAULT_ALLOWED_TOOLS;
  return [
    "-p", "--model", o.model,
    "--settings", JSON.stringify(ISOLATION_SETTINGS),
    "--no-session-persistence",
    "--output-format", "stream-json", "--verbose",
    "--max-turns", String(o.maxTurns),
    // `--allowedTools` is variadic: the = form stops it swallowing the prompt.
    `--allowedTools=${tools.join(",")}`,
    o.prompt,
  ];
}

const TEST_COMMAND = /\bnpm\s+(run\s+)?test\b|\bnode\s+(--[\w-]+(=\S+)?\s+)*--test\b|\bnpx\s+(vitest|jest|mocha)\b|\bpython3?\s+-m\s+(unittest|pytest)\b|(^|[;&|]\s*)pytest\b/;

export function isTestCommand(command: string): boolean {
  return TEST_COMMAND.test(command);
}

export type StreamSummary = Omit<AgentResult, "timedOut" | "exitCode" | "stderr">;

/** Summarise a stream-json transcript. Unparseable lines are skipped. */
export function parseStreamJson(text: string): StreamSummary {
  const toolCalls: ToolCall[] = [];
  const results: Array<Record<string, any>> = [];

  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let event: any;
    try { event = JSON.parse(line); } catch { continue; }
    // The result event is not always last (a task_summary can follow it).
    if (event?.type === "result") results.push(event);
    const content = event?.type === "assistant" ? event.message?.content : undefined;
    if (Array.isArray(content)) {
      for (const block of content) {
        if (block?.type === "tool_use") toolCalls.push({ name: block.name, input: block.input });
      }
    }
  }

  const testRuns = toolCalls.filter(
    (c) => c.name === "Bash" && typeof (c.input as any)?.command === "string" && isTestCommand((c.input as any).command),
  ).length;

  if (results.length === 0) {
    return { ok: false, subtype: "no_result", costUsd: 0, numTurns: 0, durationMs: 0, testRuns, toolCalls, resultText: "" };
  }
  // A run can emit several results: when a background task the agent started
  // ends after its answer, Claude Code wakes it for a follow-up turn. Cost is
  // cumulative (take the last); turns and time are per result (add them up);
  // the answer to the task is the first; any failed result fails the run.
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const failed = results.find((r) => r.subtype !== "success" || r.is_error === true);
  const apiError = results.find((r) => r.api_error_status != null)?.api_error_status;
  const first = results[0];
  const last = results[results.length - 1];
  const subtype = (failed ?? last).subtype;
  return {
    ok: !failed,
    subtype: typeof subtype === "string" ? subtype : "unknown",
    costUsd: num(last.total_cost_usd),
    numTurns: results.reduce((n, r) => n + num(r.num_turns), 0),
    durationMs: results.reduce((n, r) => n + num(r.duration_ms), 0),
    testRuns,
    toolCalls,
    resultText: typeof first.result === "string" ? first.result : "",
    ...(apiError != null ? { apiError: String(apiError) } : {}),
  };
}

export interface ClaudeAdapterOptions {
  model?: string;
  allowedTools?: string[];
  /** Binary to run; tests point this at a fake. */
  command?: string;
  commandArgs?: string[];
  env?: Record<string, string>;
}

export function createClaudeAdapter(options: ClaudeAdapterOptions = {}): AgentAdapter {
  const model = options.model ?? "haiku";
  const command = options.command ?? "claude";

  return {
    name: `claude-${model}`,
    knowledgeFile: "CLAUDE.md",

    async run(run: AgentRunOptions): Promise<AgentResult> {
      const args = [
        ...(options.commandArgs ?? []),
        ...buildClaudeArgs({
          prompt: run.prompt, model, maxTurns: run.maxTurns,
          allowedTools: [...(options.allowedTools ?? DEFAULT_ALLOWED_TOOLS), ...(run.extraTools ?? [])],
        }),
      ];
      const r = await execGroup(command, args, { cwd: run.cwd, env: childEnv(options.env), timeoutMs: run.timeoutSec * 1000 });
      if (run.transcriptPath) await writeFile(run.transcriptPath, r.stdout);
      const summary = parseStreamJson(r.stdout);
      return {
        ...summary,
        ok: summary.ok && !r.timedOut && r.exitCode === 0,
        subtype: r.timedOut ? "timeout" : summary.subtype,
        durationMs: summary.durationMs || r.elapsedMs,
        timedOut: r.timedOut,
        exitCode: r.exitCode,
        stderr: r.stderr.slice(-4000),
      };
    },
  };
}
