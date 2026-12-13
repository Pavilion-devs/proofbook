#!/usr/bin/env node
// Stand-in for the `claude` binary in adapter tests. Records its argv and cwd
// to $FAKE_CLAUDE_LOG, then behaves according to $FAKE_CLAUDE_MODE:
//   ok (default)  print a canned stream-json run with two test runs
//   sleep         hang until killed (timeout path)
//   crash         print garbage to stderr and exit 2
import { writeFileSync } from "node:fs";

if (process.env.FAKE_CLAUDE_LOG) {
  writeFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }));
}

const mode = process.env.FAKE_CLAUDE_MODE ?? "ok";
if (mode === "sleep") setInterval(() => {}, 1000);
else if (mode === "crash") { process.stderr.write("boom\n"); process.exit(2); }
else {
  const tool = (id, name, input) => ({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });
  const events = [
    { type: "system", subtype: "init", session_id: "s1" },
    tool("t1", "Write", { file_path: "server.js", content: "..." }),
    tool("t2", "Bash", { command: "npm test" }),
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t2", content: "fail", is_error: true }] } },
    tool("t3", "Bash", { command: "node --test \"test/**/*.test.js\"" }),
    tool("t4", "Bash", { command: "ls -la" }),
    { type: "result", subtype: "success", is_error: false, num_turns: 5, total_cost_usd: 0.0123, duration_ms: 4567, session_id: "s1", result: "Done." },
    { type: "system", subtype: "task_summary" },
  ];
  for (const e of events) process.stdout.write(JSON.stringify(e) + "\n");
  process.stdout.write("not json, should be ignored\n");
}
