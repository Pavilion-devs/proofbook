// Replay: turn a stream-json transcript into the steps the report plays back.
// One step per tool call, so step N lines up with the miner's call ordinals
// and its failure-to-fix chains can be marked on the timeline.
import { isTestCommand } from "../adapters/claude.ts";
import { mineTranscript } from "../miner/chains.ts";
import { scrubText } from "./scrub.ts";

export type StepKind = "test" | "run" | "edit" | "read";

export interface Step {
  kind: StepKind;
  tool: string;
  /** Command's first line, or the file or pattern the tool touched (scrubbed). */
  label: string;
  /** Turn of this call, counted the way Claude Code counts num_turns: one per tool round trip. */
  turn: number;
  /** Test runs so far, this one included. */
  testRuns: number;
  /** Cost so far: the final cost apportioned by token usage up to this turn. */
  cost: number;
  /** Tool outcome: false for an error or a failing test run, null if no result came back. */
  ok: boolean | null;
  /** First failing test run of a failure-to-fix chain, or the run that fixed it. */
  mark: "fail" | "fix" | null;
}

export interface Tokens { input: number; output: number; thinking: number; cacheWrite: number; cacheRead: number }

const EDIT = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const FAILED = /^# fail [1-9]|^FAILED \(/m;

function events(text: string): any[] {
  const out: any[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* partial line */ }
  }
  return out;
}

const outputText = (c: unknown): string =>
  typeof c === "string" ? c : Array.isArray(c) ? c.map((b: any) => (typeof b?.text === "string" ? b.text : "")).join("\n") : "";

/** Relative price weights for input, cache write, cache read and output tokens (Haiku-like ratios). */
const weight = (u: any) =>
  (u?.input_tokens ?? 0) + 1.25 * (u?.cache_creation_input_tokens ?? 0) + 0.1 * (u?.cache_read_input_tokens ?? 0) + 5 * (u?.output_tokens ?? 0);

export function replaySteps(text: string, finalCost: number): Step[] {
  const ev = events(text);
  // Streamed messages repeat their id once per content block; count each message once.
  const total = (() => {
    const seen = new Set<string>(); let w = 0;
    for (const e of ev) if (e.type === "assistant" && e.message?.usage && !seen.has(e.message.id)) { seen.add(e.message.id); w += weight(e.message.usage); }
    return w;
  })();

  const chains = mineTranscript(text);
  const fails = new Set(chains.map((c) => c.failedAtCall));
  const fixes = new Set(chains.flatMap((c) => (c.resolvedAtCall === null ? [] : [c.resolvedAtCall])));

  const seen = new Set<string>();
  const pending = new Map<string, Step>();
  const steps: Step[] = [];
  let acc = 0, testRuns = 0;
  for (const e of ev) {
    if (e.type === "assistant" && e.message?.usage && !seen.has(e.message.id)) { seen.add(e.message.id); acc += weight(e.message.usage); }
    const content = e.message?.content;
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (e.type === "assistant" && b?.type === "tool_use") {
        const cmd = typeof b.input?.command === "string" ? b.input.command : "";
        const isTest = b.name === "Bash" && isTestCommand(cmd);
        if (isTest) testRuns++;
        const target = b.name === "Bash" ? cmd.split("\n")[0] : String(b.input?.file_path ?? b.input?.pattern ?? b.input?.url ?? "");
        const label = scrubText(target).replace(/^\.\//, "").slice(0, 96);
        const kind: StepKind = isTest ? "test" : EDIT.has(b.name) ? "edit" : b.name === "Bash" && !/^\s*(cat|ls|head|tail|grep|find|wc)\b/.test(cmd) ? "run" : "read";
        const call = steps.length + 1;
        const step: Step = {
          kind, tool: b.name, label, turn: call, testRuns,
          cost: total > 0 ? +(finalCost * (acc / total)).toFixed(4) : 0,
          ok: null, mark: fails.has(call) ? "fail" : fixes.has(call) ? "fix" : null,
        };
        steps.push(step);
        pending.set(b.id, step);
      } else if (e.type === "user" && b?.type === "tool_result" && pending.has(b.tool_use_id)) {
        const s = pending.get(b.tool_use_id)!;
        s.ok = !(b.is_error === true || (s.kind === "test" && FAILED.test(outputText(b.content))));
      }
    }
  }
  if (steps.length) steps[steps.length - 1].cost = +finalCost.toFixed(4);
  return steps;
}

/** Token totals for a run, summed over its result events (each covers its own turn). */
export function runTokens(text: string): Tokens {
  const t: Tokens = { input: 0, output: 0, thinking: 0, cacheWrite: 0, cacheRead: 0 };
  for (const e of events(text)) {
    if (e.type !== "result") continue;
    for (const m of Object.values<any>(e.modelUsage ?? {})) {
      t.input += m.inputTokens ?? 0; t.output += m.outputTokens ?? 0; t.thinking += m.thinkingTokens ?? 0;
      t.cacheWrite += m.cacheCreationInputTokens ?? 0; t.cacheRead += m.cacheReadInputTokens ?? 0;
    }
  }
  return t;
}
