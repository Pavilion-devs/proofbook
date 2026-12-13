import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectEvidence } from "../src/forge/evidence.ts";
import { knowledgeSha } from "../src/knowledge/resolve.ts";
import type { RunRecord } from "../src/runner/run.ts";

const ev = (o: unknown) => JSON.stringify(o);
const write = (id: string, file: string) => ev({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Write", input: { file_path: `/tmp/proofbook-t-AbC123/${file}`, content: "x" } }] } });
const bash = (id: string) => ev({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Bash", input: { command: "npm test" } }] } });
const res = (id: string, out: string, err: boolean) => ev({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: out, is_error: err }] } });

const playbook = "# A playbook\n";

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "proofbook-evidence-"));
  const runs: RunRecord[] = [];
  for (let i = 1; i <= 3; i++) {
    for (const arm of ["none", "newtv"]) {
      const lines = [write(`w${i}`, "server.js")];
      if (arm === "newtv") lines.push(write(`g${i}`, "glob.js"), bash(`b${i}`), res(`b${i}`, "not ok 1 - x\n# fail 1", true), bash(`c${i}`), res(`c${i}`, "# fail 0", false));
      const transcript = join(dir, `${arm}-${i}.jsonl`);
      await writeFile(transcript, lines.join("\n"));
      runs.push({
        runId: `${arm}-${i}`, task: "t", arm, rep: i, adapter: "fake", startedAt: "", transcript,
        knowledgeSha: arm === "none" ? null : knowledgeSha(playbook), maxTurns: 40, timeoutSec: 900,
        agent: { ok: true, subtype: "success", timedOut: false, exitCode: 0, costUsd: arm === "none" ? 0.01 : 0.03, numTurns: 10, durationMs: 1, testRuns: 1 },
        grade: { passed: true, total: 3, passedTests: 3, failedTests: 0, exitCode: 0, timedOut: false, outputTail: "" },
      } as unknown as RunRecord);
    }
  }
  return { dir, runs };
}

test("collectEvidence gathers arm stats, chains and scope leakage", async () => {
  const { dir, runs } = await fixture();
  try {
    const e = await collectEvidence({ task: "t", runs, playbookId: "pabc12345", playbookText: playbook, treatment: "newtv" });
    assert.deepEqual(e.arms.map((a) => [a.arm, a.runs, a.passed, a.failedTestRuns]), [["none", 3, 3, 0], ["newtv", 3, 3, 3]]);
    assert.equal(e.arms[1].meanCostUsd, 0.03);
    assert.deepEqual(e.leakage, [{ file: "glob.js", treatmentRuns: 3, of: 3 }]);
    assert.equal(e.chains.length, 3);
    assert.equal(e.chains[0].arm, "newtv");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("collectEvidence refuses a playbook text the measured runs didn't receive", async () => {
  const { dir, runs } = await fixture();
  try {
    await assert.rejects(
      collectEvidence({ task: "t", runs, playbookId: "pabc12345", playbookText: "# Edited since\n", treatment: "newtv" }),
      /changed since it was measured/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("collectEvidence needs runs in both arms", async () => {
  await assert.rejects(collectEvidence({ task: "t", runs: [], playbookId: "p1", playbookText: playbook, treatment: "newtv" }), /no measured runs/);
});
