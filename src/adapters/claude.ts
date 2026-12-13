import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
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

const TEST_COMMAND = /\bnpm\s+(run\s+)?test\b|\bnode\s+(--[\w-]+(=\S+)?\s+)*--test\b|\bnpx\s+(vitest|jest|mocha)\b/;

export function isTestCommand(command: string): boolean {
  return TEST_COMMAND.test(command);
}

export type StreamSummary = Omit<AgentResult, "timedOut" | "exitCode" | "stderr">;

/** Summarise a stream-json transcript. Unparseable lines are skipped. */
export function parseStreamJson(text: string): StreamSummary {
  const toolCalls: ToolCall[] = [];
  let result: Record<string, unknown> | undefined;

  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let event: any;
    try { event = JSON.parse(line); } catch { continue; }
    // The result event is not always last (a task_summary can follow it).
    if (event?.type === "result") result = event;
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

  if (!result) {
    return { ok: false, subtype: "no_result", costUsd: 0, numTurns: 0, durationMs: 0, testRuns, toolCalls, resultText: "" };
  }
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return {
    ok: result.subtype === "success" && result.is_error !== true,
    subtype: typeof result.subtype === "string" ? result.subtype : "unknown",
    costUsd: num(result.total_cost_usd),
    numTurns: num(result.num_turns),
    durationMs: num(result.duration_ms),
    testRuns,
    toolCalls,
    resultText: typeof result.result === "string" ? result.result : "",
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

const KILL_GRACE_MS = 3000;

export function createClaudeAdapter(options: ClaudeAdapterOptions = {}): AgentAdapter {
  const model = options.model ?? "haiku";
  const command = options.command ?? "claude";

  return {
    name: `claude-${model}`,
    knowledgeFile: "CLAUDE.md",

    run(run: AgentRunOptions): Promise<AgentResult> {
      const args = [
        ...(options.commandArgs ?? []),
        ...buildClaudeArgs({ prompt: run.prompt, model, maxTurns: run.maxTurns, allowedTools: options.allowedTools }),
      ];
      // Inherit auth and PATH, but never node:test's context marker.
      const { NODE_TEST_CONTEXT: _ctx, ...baseEnv } = process.env;
      const env = { ...baseEnv, ...options.env };

      return new Promise((resolve) => {
        const started = Date.now();
        // Own process group, so a timeout also kills servers the agent started.
        const child = spawn(command, args, { cwd: run.cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
        let stdout = "";
        let stderr = "";
        let timedOut = false;
        child.stdout.setEncoding("utf8").on("data", (d: string) => { stdout += d; });
        child.stderr.setEncoding("utf8").on("data", (d: string) => { stderr += d; });

        const killGroup = (signal: NodeJS.Signals) => {
          try { process.kill(-child.pid!, signal); } catch { /* already gone */ }
        };
        const timer = setTimeout(() => {
          timedOut = true;
          killGroup("SIGTERM");
          setTimeout(() => killGroup("SIGKILL"), KILL_GRACE_MS).unref();
        }, run.timeoutSec * 1000);

        let finished = false;
        // 'error' and 'close' can both fire; settle once.
        const finish = async (exitCode: number | null) => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          if (run.transcriptPath) await writeFile(run.transcriptPath, stdout);
          const summary = parseStreamJson(stdout);
          resolve({
            ...summary,
            ok: summary.ok && !timedOut && exitCode === 0,
            subtype: timedOut ? "timeout" : summary.subtype,
            durationMs: summary.durationMs || Date.now() - started,
            timedOut,
            exitCode,
            stderr: stderr.slice(-4000),
          });
        };
        child.on("error", (err) => { stderr += String(err); void finish(null); });
        child.on("close", (code) => { void finish(code); });
      });
    },
  };
}
