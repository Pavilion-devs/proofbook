import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { filesWritten, scopeLeakage, buildForgePrompt, runForge, type ForgeEvidence } from "../src/forge/forge.ts";
import type { AgentAdapter, AgentResult } from "../src/adapters/types.ts";

const write = (file: string) =>
  JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: file, name: "Write", input: { file_path: `/private/var/folders/8k/x/T/proofbook-resp2-AbC123/${file}`, content: "x" } }] } });

test("filesWritten lists workdir files the agent wrote, scrubbed, without scratchpad files", () => {
  const t = [write("server.js"), write("src/glob.js"), write("server.js"),
    JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "s", name: "Write", input: { file_path: "/private/tmp/claude-501/-x-proofbook-resp2-AbC123/da77fdb3-a008-4051-bf5f-a387b198c53b/scratchpad/try.js" } }] } }),
  ].join("\n");
  assert.deepEqual(filesWritten(t), ["server.js", "src/glob.js"]);
});

test("scopeLeakage: files most treatment runs wrote and no baseline run did", () => {
  const treatment = [["server.js", "glob.js", "index.js"], ["server.js", "glob.js", "index.js"], ["server.js", "glob.js"], ["server.js", "index.js"], ["server.js"]];
  const baseline = [["server.js", "index.js"], ["server.js"], ["server.js"]];
  assert.deepEqual(scopeLeakage(treatment, baseline), [{ file: "glob.js", treatmentRuns: 3, of: 5 }]);
});

const evidence: ForgeEvidence = {
  playbookId: "pe07c476799769c01",
  playbookText: "# Build a RESP2 server\n\n## Steps\n\n1. Set package.json to commonjs.\n",
  arms: [
    { arm: "none", runs: 5, passed: 5, meanCostUsd: 0.038, meanTurns: 17.4, failedTestRuns: 3 },
    { arm: "newtv", runs: 5, passed: 5, meanCostUsd: 0.249, meanTurns: 36.6, failedTestRuns: 19 },
  ],
  leakage: [{ file: "glob.js", treatmentRuns: 5, of: 5 }],
  chains: [{ arm: "newtv", command: "npm test", error: "not ok 3 - pipelining", lastError: "not ok 3 - pipelining", attempts: 2, filesEdited: ["src/resp.js"], resolved: true, failedAtCall: 9, resolvedAtCall: 14 }],
};

test("the forge prompt carries the playbook, the measured evidence and the rules", () => {
  const p = buildForgePrompt(evidence);
  assert.match(p, /Set package\.json to commonjs/);
  assert.match(p, /\$0\.249/);
  assert.match(p, /glob\.js.*5 of 5/);
  assert.match(p, /not ok 3 - pipelining/);
  assert.match(p, /src\/resp\.js/);
  assert.match(p, /markdown only/i);
});

test("the forge prompt caps how many chains it includes", () => {
  const many = { ...evidence, chains: Array.from({ length: 40 }, (_, i) => ({ ...evidence.chains[0], error: `err-${i}` })) };
  const p = buildForgePrompt(many);
  assert.ok((p.match(/err-\d+/g) ?? []).length <= 24);
});

function fakeAdapter(text: string): AgentAdapter & { prompts: string[] } {
  const prompts: string[] = [];
  return {
    name: "fake", knowledgeFile: "CLAUDE.md", prompts,
    async run(o) {
      prompts.push(o.prompt);
      return { ok: true, subtype: "success", timedOut: false, exitCode: 0, costUsd: 0.05, numTurns: 1, durationMs: 1000, testRuns: 0, toolCalls: [], resultText: text, stderr: "" } satisfies AgentResult;
    },
  };
}

test("runForge saves the forged playbook, the prompt and an audit record", async () => {
  const out = await mkdtemp(join(tmpdir(), "proofbook-forge-test-"));
  try {
    const adapter = fakeAdapter("```markdown\n# Build a RESP2 server (forged)\n\n## Steps\n\n1. Keep the starter's module format.\n```");
    const rec = await runForge({ task: "resp2", evidence, adapter, outDir: out, model: "sonnet" });
    const forged = await readFile(join(out, "forged.md"), "utf8");
    assert.match(forged, /^# Build a RESP2 server \(forged\)/);
    assert.doesNotMatch(forged, /```/);
    assert.match(await readFile(join(out, "prompt.md"), "utf8"), /pe07c476799769c01/);
    const audit = JSON.parse(await readFile(join(out, "forge.json"), "utf8"));
    assert.equal(audit.task, "resp2");
    assert.equal(audit.model, "sonnet");
    assert.equal(audit.costUsd, 0.05);
    assert.match(audit.sourceSha, /^[0-9a-f]{12}$/);
    assert.equal(audit.forgedSha, rec.forgedSha);
    assert.equal(adapter.prompts.length, 1);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

test("runForge refuses an empty or failed rewrite", async () => {
  const out = await mkdtemp(join(tmpdir(), "proofbook-forge-test-"));
  try {
    await assert.rejects(runForge({ task: "resp2", evidence, adapter: fakeAdapter("   "), outDir: out, model: "sonnet" }), /empty/);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
