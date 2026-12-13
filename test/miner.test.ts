import { test } from "node:test";
import assert from "node:assert/strict";
import { mineTranscript, scrubPaths, summarizeChains } from "../src/miner/chains.ts";

let id = 0;
const use = (name: string, input: Record<string, unknown>) => {
  const toolId = `t${++id}`;
  return { toolId, event: { type: "assistant", message: { content: [{ type: "tool_use", id: toolId, name, input }] } } };
};
const result = (toolId: string, content: string, isError = false) => ({
  type: "user", message: { content: [{ type: "tool_result", tool_use_id: toolId, content, is_error: isError }] },
});
const stream = (...events: unknown[]) => events.map((e) => JSON.stringify(e)).join("\n");

function testRun(output: string, isError: boolean) {
  const u = use("Bash", { command: "npm test" });
  return [u.event, result(u.toolId, output, isError)];
}
function edit(file: string) {
  const u = use("Edit", { file_path: `/private/var/folders/8k/x/T/proofbook-resp2-AbC123/${file}`, old_string: "a", new_string: "b" });
  return [u.event, result(u.toolId, "ok")];
}

test("a failing test run, edits, then a passing run make one resolved chain", () => {
  const chains = mineTranscript(stream(
    ...edit("server.js"),
    ...testRun("not ok 3 - pipelining\n  error: 'Expected values to be strictly equal'\n# fail 1", true),
    ...edit("server.js"),
    ...edit("test/a.test.js"),
    ...testRun("# pass 12\n# fail 0", false),
  ));
  assert.equal(chains.length, 1);
  const [c] = chains;
  assert.equal(c.resolved, true);
  assert.equal(c.attempts, 1);
  assert.deepEqual(c.filesEdited, ["server.js", "test/a.test.js"]);
  assert.match(c.error, /not ok 3 - pipelining/);
  assert.equal(c.command, "npm test");
});

test("repeated failures before a pass are one chain with several attempts", () => {
  const chains = mineTranscript(stream(
    ...testRun("Error: Cannot find module './resp.js'", true),
    ...edit("server.js"),
    ...testRun("not ok 1 - ttl\n# fail 1", true),
    ...edit("server.js"),
    ...testRun("# fail 0", false),
  ));
  assert.equal(chains.length, 1);
  assert.equal(chains[0].attempts, 2);
  assert.match(chains[0].error, /Cannot find module/);
  assert.match(chains[0].lastError, /not ok 1 - ttl/);
});

test("a failure never followed by a pass is an unresolved chain", () => {
  const chains = mineTranscript(stream(...testRun("# fail 2", true), ...edit("queue.js")));
  assert.equal(chains.length, 1);
  assert.equal(chains[0].resolved, false);
});

test("failures are spotted in output even without is_error (TAP and unittest)", () => {
  assert.equal(mineTranscript(stream(...testRun("# tests 3\n# fail 1", false), ...testRun("# fail 0", false))).length, 1);
  assert.equal(mineTranscript(stream(...testRun("Ran 4 tests\nFAILED (failures=1)", false), ...testRun("Ran 4 tests\nOK", false))).length, 1);
});

test("non-test commands and refused commands are not chains", () => {
  const ls = use("Bash", { command: "ls -la" });
  assert.deepEqual(mineTranscript(stream(ls.event, result(ls.toolId, "No such file", true), ...testRun("# fail 0", false))), []);
});

test("temp-dir paths are scrubbed to ./", () => {
  assert.equal(
    scrubPaths("at /private/var/folders/8k/5jn/T/proofbook-resp2-HDLrPj/server.js:4 and /tmp/proofbook-meta-x-1/a.js"),
    "at ./server.js:4 and ./a.js",
  );
});

test("error excerpts are capped", () => {
  const chains = mineTranscript(stream(...testRun("x".repeat(5000) + "\n# fail 1", true), ...testRun("# fail 0", false)));
  assert.ok(chains[0].error.length <= 800);
});

test("summarizeChains counts chains and attempts per arm", () => {
  const s = summarizeChains([
    { arm: "none", chains: mineTranscript(stream(...testRun("# fail 1", true), ...testRun("# fail 0", false))) },
    { arm: "none", chains: [] },
    { arm: "newtv", chains: mineTranscript(stream(...testRun("# fail 1", true), ...testRun("# fail 2", true), ...testRun("# fail 0", false))) },
  ]);
  assert.deepEqual(s.none, { runs: 2, chains: 1, failedTestRuns: 1, unresolved: 0 });
  assert.deepEqual(s.newtv, { runs: 1, chains: 1, failedTestRuns: 2, unresolved: 0 });
});

test("a test command refused by the permission check is not a failure", () => {
  const chains = mineTranscript(stream(
    ...testRun("This Bash command contains multiple operations. The following part requires approval: timeout 90 npm test", true),
    ...testRun("Output redirection to './.gitignore' needs approval.", true),
    ...testRun("# fail 0", false),
  ));
  assert.deepEqual(chains, []);
});

test("scrubs the child's scratchpad and bare run directories too", () => {
  assert.equal(
    scrubPaths("/private/tmp/claude-501/-private-var-folders-8k-5jn-T-proofbook-job-queue-1UUTBu/da77fdb3-a008-4051-bf5f-a387b198c53b/scratchpad/broken/q.js"),
    "<agent-scratchpad>/broken/q.js",
  );
  assert.equal(scrubPaths("dirs for this session ('/private/var/folders/8k/5jn/T/proofbook-mcp-server-urrE5b')"), "dirs for this session ('.')");
});

test("the chain's command is path-scrubbed too", () => {
  const u = use("Bash", { command: "npm test > /private/tmp/claude-501/-x-proofbook-resp2-AbC123/da77fdb3-a008-4051-bf5f-a387b198c53b/scratchpad/out.txt" });
  const chains = mineTranscript(stream(u.event, result(u.toolId, "# fail 1", true), ...testRun("# fail 0", false)));
  assert.equal(chains[0].command, "npm test > <agent-scratchpad>/out.txt");
});
