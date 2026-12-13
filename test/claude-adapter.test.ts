import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildClaudeArgs, parseStreamJson, isTestCommand, createClaudeAdapter, ISOLATION_SETTINGS,
} from "../src/adapters/claude.ts";

const fake = join(import.meta.dirname, "fixtures", "fake-claude.mjs");

test("args isolate the child from the NewTv hook", () => {
  const args = buildClaudeArgs({ prompt: "do it", model: "haiku", maxTurns: 7 });
  const settings = JSON.parse(args[args.indexOf("--settings") + 1]);
  assert.equal(settings.disableAllHooks, true);
  assert.equal(settings.enabledPlugins["newtv@newtv"], false);
  assert.deepEqual(settings, ISOLATION_SETTINGS);
  assert.ok(args.includes("--no-session-persistence"));
  assert.ok(!args.includes("--bare"), "--bare would need an API key");
});

test("args request stream-json, model and turn budget, prompt last", () => {
  const args = buildClaudeArgs({ prompt: "do it", model: "haiku", maxTurns: 7 });
  assert.deepEqual(args.slice(0, 2), ["-p", "--model"]);
  assert.equal(args[2], "haiku");
  assert.equal(args[args.indexOf("--output-format") + 1], "stream-json");
  assert.ok(args.includes("--verbose"));
  assert.equal(args[args.indexOf("--max-turns") + 1], "7");
  assert.equal(args.at(-1), "do it");
});

test("allowed tools use the = form so the prompt is not swallowed", () => {
  const args = buildClaudeArgs({ prompt: "p", model: "haiku", maxTurns: 1, allowedTools: ["Read", "Bash(node:*)"] });
  assert.ok(args.includes("--allowedTools=Read,Bash(node:*)"));
  assert.ok(!args.includes("--allowedTools"));
});

test("default tools are least-privilege", () => {
  const args = buildClaudeArgs({ prompt: "p", model: "haiku", maxTurns: 1 });
  const tools = args.find((a) => a.startsWith("--allowedTools="))!.split("=")[1].split(",");
  assert.ok(tools.includes("Edit") && tools.includes("Bash(npm:*)"));
  assert.ok(!tools.includes("Bash"), "unrestricted Bash is not allowed");
  assert.ok(!tools.some((t) => /curl|rm|WebFetch|WebSearch/.test(t)));
});

test("recognises test commands", () => {
  for (const c of ["npm test", "npm run test", "node --test", "node --test \"test/**/*.test.js\"", "npx vitest run", "cd app && npm test", "python3 -m unittest", "python -m unittest discover -s tests", "python3 -m pytest -q", "pytest"]) {
    assert.ok(isTestCommand(c), c);
  }
  for (const c of ["ls", "node server.js", "npm install", "cat test/basic.test.js", "python3 main.py", "python3 -c \"import unittest\""]) {
    assert.ok(!isTestCommand(c), c);
  }
});

test("parses a stream: result fields, tool calls, test runs", () => {
  const stream = [
    JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "a", name: "Bash", input: { command: "npm test" } }] } }),
    "garbage line",
    JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 3, total_cost_usd: 0.5, duration_ms: 1000, session_id: "x", result: "ok" }),
    JSON.stringify({ type: "system", subtype: "task_summary" }),
  ].join("\n");
  const s = parseStreamJson(stream);
  assert.equal(s.ok, true);
  assert.equal(s.subtype, "success");
  assert.equal(s.numTurns, 3);
  assert.equal(s.costUsd, 0.5);
  assert.equal(s.durationMs, 1000);
  assert.equal(s.resultText, "ok");
  assert.equal(s.testRuns, 1);
  assert.deepEqual(s.toolCalls, [{ name: "Bash", input: { command: "npm test" } }]);
});

test("a stream with no result event is not ok", () => {
  const s = parseStreamJson(JSON.stringify({ type: "system", subtype: "init" }));
  assert.equal(s.ok, false);
  assert.equal(s.subtype, "no_result");
  assert.equal(s.costUsd, 0);
});

test("hitting the turn budget is reported, not hidden", () => {
  const s = parseStreamJson(JSON.stringify({ type: "result", subtype: "error_max_turns", is_error: true, num_turns: 25, total_cost_usd: 0.1, duration_ms: 1 }));
  assert.equal(s.ok, false);
  assert.equal(s.subtype, "error_max_turns");
});

async function withWorkdir(fn: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "proofbook-adapter-"));
  try { await fn(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}

test("runs the binary in the workdir and saves the transcript", async () => {
  await withWorkdir(async (dir) => {
    const log = join(dir, "..", `fake-log-${process.pid}.json`);
    const adapter = createClaudeAdapter({ command: process.execPath, commandArgs: [fake], env: { FAKE_CLAUDE_LOG: log } });
    assert.equal(adapter.knowledgeFile, "CLAUDE.md");
    const transcript = join(dir, "..", `transcript-${process.pid}.jsonl`);
    const r = await adapter.run({ cwd: dir, prompt: "build it", maxTurns: 5, timeoutSec: 30, transcriptPath: transcript });
    assert.equal(r.ok, true);
    assert.equal(r.timedOut, false);
    assert.equal(r.testRuns, 2);
    assert.equal(r.costUsd, 0.0123);
    const seen = JSON.parse(await readFile(log, "utf8"));
    assert.equal(await realpath(seen.cwd), await realpath(dir));
    assert.equal(seen.argv.at(-1), "build it");
    assert.match(await readFile(transcript, "utf8"), /"type":"result"/);
    await rm(log); await rm(transcript);
  });
});

test("kills a run that exceeds its timeout", async () => {
  await withWorkdir(async (dir) => {
    const adapter = createClaudeAdapter({ command: process.execPath, commandArgs: [fake], env: { FAKE_CLAUDE_MODE: "sleep" } });
    const started = Date.now();
    const r = await adapter.run({ cwd: dir, prompt: "p", maxTurns: 1, timeoutSec: 1 });
    assert.equal(r.timedOut, true);
    assert.equal(r.ok, false);
    assert.ok(Date.now() - started < 8000);
  });
});

test("a crashing binary yields a failed result with stderr", async () => {
  await withWorkdir(async (dir) => {
    const adapter = createClaudeAdapter({ command: process.execPath, commandArgs: [fake], env: { FAKE_CLAUDE_MODE: "crash" } });
    const r = await adapter.run({ cwd: dir, prompt: "p", maxTurns: 1, timeoutSec: 10 });
    assert.equal(r.ok, false);
    assert.equal(r.exitCode, 2);
    assert.match(r.stderr, /boom/);
  });
});

test("a run's extra tools are added to the defaults", async () => {
  await withWorkdir(async (dir) => {
    const log = join(dir, "..", `fake-log-extra-${process.pid}.json`);
    const adapter = createClaudeAdapter({ command: process.execPath, commandArgs: [fake], env: { FAKE_CLAUDE_LOG: log } });
    await adapter.run({ cwd: dir, prompt: "p", maxTurns: 1, timeoutSec: 10, extraTools: ["Bash(python3:*)"] });
    const { argv } = JSON.parse(await readFile(log, "utf8"));
    const tools = argv.find((a: string) => a.startsWith("--allowedTools=")).split("=")[1].split(",");
    assert.ok(tools.includes("Bash(python3:*)"));
    assert.ok(tools.includes("Edit"));
    await rm(log);
  });
});

test("an API error status in the result is surfaced", () => {
  const s = parseStreamJson(JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, api_error_status: 529, num_turns: 1, total_cost_usd: 0, duration_ms: 1 }));
  assert.equal(s.apiError, "529");
  assert.equal(parseStreamJson(JSON.stringify({ type: "result", subtype: "success", is_error: false, api_error_status: null })).apiError, undefined);
});

test("a follow-up turn after a background task: turns and time add up, cost is cumulative", () => {
  // Seen in a real run: the agent's background test command stopped after its
  // answer, Claude Code woke it for one more turn, and a second result followed.
  const stream = [
    { type: "result", subtype: "success", is_error: false, num_turns: 20, duration_ms: 232_660, total_cost_usd: 0.0271, result: "Done: npm test passes." },
    { type: "system", subtype: "task_notification", status: "stopped" },
    { type: "result", subtype: "success", is_error: false, num_turns: 1, duration_ms: 4_142, total_cost_usd: 0.0282, result: "That background run was stopped." },
  ].map((e) => JSON.stringify(e)).join("\n");
  const s = parseStreamJson(stream);
  assert.equal(s.numTurns, 21);
  assert.equal(s.durationMs, 236_802);
  assert.equal(s.costUsd, 0.0282);
  assert.equal(s.ok, true);
  assert.equal(s.resultText, "Done: npm test passes.");
});

test("with several results, any failed one makes the run not ok", () => {
  const stream = [
    { type: "result", subtype: "error_max_turns", is_error: true, num_turns: 40, duration_ms: 10, total_cost_usd: 0.2 },
    { type: "result", subtype: "success", is_error: false, num_turns: 1, duration_ms: 5, total_cost_usd: 0.21 },
  ].map((e) => JSON.stringify(e)).join("\n");
  const s = parseStreamJson(stream);
  assert.equal(s.ok, false);
  assert.equal(s.subtype, "error_max_turns");
});
