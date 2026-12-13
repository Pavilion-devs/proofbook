/** What every agent adapter (Claude today; Codex or a generic command later) must provide. */
export interface AgentRunOptions {
  /** Workdir the agent runs in; starter files and knowledge are already there. */
  cwd: string;
  prompt: string;
  maxTurns: number;
  timeoutSec: number;
  /** Tools this task needs beyond the adapter defaults. */
  extraTools?: string[];
  /** Where to save the raw event stream, for replay and mining. */
  transcriptPath?: string;
}

export interface ToolCall {
  name: string;
  input: unknown;
}

export interface AgentResult {
  /** The agent finished its turn normally (it may still fail the hidden tests). */
  ok: boolean;
  /** Why it stopped: "success", "error_max_turns", "no_result", "timeout"... */
  subtype: string;
  timedOut: boolean;
  exitCode: number | null;
  costUsd: number;
  numTurns: number;
  durationMs: number;
  /** How many times the agent ran a test command. */
  testRuns: number;
  toolCalls: ToolCall[];
  resultText: string;
  stderr: string;
  /** Set when the model API reported an error (overload, rate limit...). */
  apiError?: string;
}

export interface AgentAdapter {
  name: string;
  /** File in the workdir that the agent reads as project knowledge. */
  knowledgeFile: string;
  run(options: AgentRunOptions): Promise<AgentResult>;
}
