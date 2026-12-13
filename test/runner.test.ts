import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runPool } from "../src/runner/pool.ts";
import { runExperiment, interleave } from "../src/runner/run.ts";
import { resolveKnowledge, knowledgeSha } from "../src/knowledge/resolve.ts";
import { loadTaskPack } from "../src/tasks/pack.ts";
import type { AgentAdapter, AgentResult } from "../src/adapters/types.ts";
import { makeTree, removeTree, packFiles } from "./helpers.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("pool keeps order and never exceeds its limit", async () => {
  let running = 0;
  let peak = 0;
  const out = await runPool([5, 1, 4, 2, 3, 0], 2, async (n) => {
    running++; peak = Math.max(peak, running);
    await sleep(n * 5);
    running--;
    return n * 10;
  });
  assert.deepEqual(out, [50, 10, 40, 20, 30, 0]);
  assert.equal(peak, 2);
});

test("interleaves arms rep by rep", () => {
  assert.deepEqual(interleave(["a", "b"], 2), [
    { arm: "a", rep: 1 }, { arm: "b", rep: 1 }, { arm: "a", rep: 2 }, { arm: "b", rep: 2 },
  ]);
});

const hidden = `import { test } from "node:test";
import assert from "node:assert/strict";
import { add } from "../add.js";
test("adds", () => assert.equal(add(2, 3), 5));
`;

async function setupPack() {
  const dir = await makeTree(packFiles({}, {
    "hidden/add.test.js": hidden,
    "starter/package.json": JSON.stringify({ type: "module" }),
    "knowledge/rule.md": "Use the SECRET technique.",
  }));
  return { dir, pack: await loadTaskPack(dir) };
}

const baseResult: AgentResult = {
  ok: true, subtype: "success", timedOut: false, exitCode: 0, costUsd: 0.01, numTurns: 3,
  durationMs: 10, testRuns: 1, toolCalls: [], resultText: "done", stderr: "",
};

/** Fake agent: solves the task only if its knowledge file mentions SECRET. */
function fakeAdapter(seen: Array<{ knowledge: string | null; hiddenPresent: boolean }>): AgentAdapter {
  return {
    name: "fake",
    knowledgeFile: "CLAUDE.md",
    async run({ cwd, transcriptPath }) {
      const knowledge = await readFile(join(cwd, "CLAUDE.md"), "utf8").catch(() => null);
      const hiddenPresent = await access(join(cwd, "hidden")).then(() => true, () => false);
      seen.push({ knowledge, hiddenPresent });
      const body = knowledge?.includes("SECRET") ? "(a, b) => a + b" : "(a, b) => a - b";
      await writeFile(join(cwd, "add.js"), `export const add = ${body};\n`);
      if (transcriptPath) await writeFile(transcriptPath, "{}\n");
      await sleep(5);
      return baseResult;
    },
  };
}

async function withExperiment(fn: (ctx: { pack: Awaited<ReturnType<typeof setupPack>>["pack"]; out: string }) => Promise<void>) {
  const { dir, pack } = await setupPack();
  const out = await mkdtemp(join(tmpdir(), "proofbook-results-"));
  try { await fn({ pack, out }); } finally { await removeTree(dir); await rm(out, { recursive: true, force: true }); }
}

test("knowledge resolves from none, a pack name, or a file path", async () => {
  await withExperiment(async ({ pack, out }) => {
    assert.deepEqual(await resolveKnowledge("none", pack), { label: "none", text: null, sha: null });
    assert.deepEqual(await resolveKnowledge("rule", pack), { label: "rule", text: "Use the SECRET technique.", sha: knowledgeSha("Use the SECRET technique.") });
    const file = join(out, "MY.md");
    await writeFile(file, "hello");
    assert.deepEqual(await resolveKnowledge(file, pack), { label: "MY.md", text: "hello", sha: knowledgeSha("hello") });
    await assert.rejects(resolveKnowledge("nope", pack), /Unknown knowledge source "nope"/);
  });
});

test("runs every arm and rep, grades them, and only the briefed arm passes", async () => {
  await withExperiment(async ({ pack, out }) => {
    const seen: Array<{ knowledge: string | null; hiddenPresent: boolean }> = [];
    const runs = await runExperiment({
      pack, adapter: fakeAdapter(seen), reps: 3, concurrency: 4,
      arms: [await resolveKnowledge("none", pack), await resolveKnowledge("rule", pack)],
      resultsPath: join(out, "results.json"), runsDir: join(out, "runs"),
    });
    assert.equal(runs.length, 6);
    assert.deepEqual(runs.filter((r) => r.arm === "rule").map((r) => r.grade.passed), [true, true, true]);
    assert.deepEqual(runs.filter((r) => r.arm === "none").map((r) => r.grade.passed), [false, false, false]);
    assert.ok(seen.every((s) => !s.hiddenPresent), "hidden tests were visible to the agent");
    assert.equal(seen.filter((s) => s.knowledge === null).length, 3, "none arm must get no CLAUDE.md");
  });
});

test("results.json holds every run and keeps earlier batches", async () => {
  await withExperiment(async ({ pack, out }) => {
    const resultsPath = join(out, "results.json");
    const opts = { pack, adapter: fakeAdapter([]), reps: 1, concurrency: 2, resultsPath, runsDir: join(out, "runs") };
    await runExperiment({ ...opts, arms: [await resolveKnowledge("none", pack)] });
    await runExperiment({ ...opts, arms: [await resolveKnowledge("rule", pack)] });
    const saved = JSON.parse(await readFile(resultsPath, "utf8"));
    assert.equal(saved.version, 1);
    assert.deepEqual(saved.runs.map((r: any) => r.arm).sort(), ["none", "rule"]);
    const run = saved.runs[0];
    for (const key of ["runId", "task", "arm", "rep", "adapter", "startedAt", "agent", "grade", "transcript"]) {
      assert.ok(key in run, `run record lacks ${key}`);
    }
    await access(run.transcript);
  });
});

test("an adapter error is recorded as a failed run, not thrown", async () => {
  await withExperiment(async ({ pack, out }) => {
    const broken: AgentAdapter = { name: "broken", knowledgeFile: "CLAUDE.md", run: async () => { throw new Error("rate limited"); } };
    const runs = await runExperiment({
      pack, adapter: broken, reps: 2, concurrency: 2, arms: [await resolveKnowledge("none", pack)],
      resultsPath: join(out, "results.json"), runsDir: join(out, "runs"),
    });
    assert.equal(runs.length, 2);
    for (const r of runs) {
      assert.equal(r.grade.passed, false);
      assert.match(r.error ?? "", /rate limited/);
    }
  });
});

test("each run records the hash of the knowledge it was given", async () => {
  await withExperiment(async ({ pack, out }) => {
    const arms = [await resolveKnowledge("none", pack), await resolveKnowledge("rule", pack)];
    const runs = await runExperiment({
      pack, adapter: fakeAdapter([]), reps: 1, concurrency: 2, arms,
      resultsPath: join(out, "results.json"), runsDir: join(out, "runs"),
    });
    assert.equal(runs.find((r) => r.arm === "none")!.knowledgeSha, null);
    assert.equal(runs.find((r) => r.arm === "rule")!.knowledgeSha, arms[1].sha);
  });
});

test("an agent that produced no result is an infrastructure error, not a failed attempt", async () => {
  await withExperiment(async ({ pack, out }) => {
    const authFailed: AgentAdapter = {
      name: "auth-failed", knowledgeFile: "CLAUDE.md",
      run: async () => ({ ...baseResult, ok: false, subtype: "no_result", exitCode: 1, costUsd: 0, stderr: "Failed to authenticate" }),
    };
    const [run] = await runExperiment({
      pack, adapter: authFailed, reps: 1, concurrency: 1, arms: [await resolveKnowledge("none", pack)],
      resultsPath: join(out, "results.json"), runsDir: join(out, "runs"),
    });
    assert.match(run.error ?? "", /no result.*Failed to authenticate/s);
    assert.equal(run.grade.total, 0, "the starter should not be graded");
  });
});

test("an API error reported by the agent is an infrastructure error", async () => {
  await withExperiment(async ({ pack, out }) => {
    const overloaded: AgentAdapter = {
      name: "overloaded", knowledgeFile: "CLAUDE.md",
      run: async () => ({ ...baseResult, ok: false, subtype: "error_during_execution", apiError: "529" }),
    };
    const [run] = await runExperiment({
      pack, adapter: overloaded, reps: 1, concurrency: 1, arms: [await resolveKnowledge("none", pack)],
      resultsPath: join(out, "results.json"), runsDir: join(out, "runs"),
    });
    assert.match(run.error ?? "", /API error 529/);
  });
});

test("a timeout or an exhausted turn budget is still the agent's failure", async () => {
  await withExperiment(async ({ pack, out }) => {
    for (const subtype of ["timeout", "error_max_turns"]) {
      const stopped: AgentAdapter = {
        name: subtype, knowledgeFile: "CLAUDE.md",
        run: async () => ({ ...baseResult, ok: false, subtype, timedOut: subtype === "timeout" }),
      };
      const [run] = await runExperiment({
        pack, adapter: stopped, reps: 1, concurrency: 1, arms: [await resolveKnowledge("none", pack)],
        resultsPath: join(out, `${subtype}.json`), runsDir: join(out, "runs"),
      });
      assert.equal(run.error, undefined, subtype);
      assert.equal(run.grade.total, 1, `${subtype}: the workdir is still graded`);
    }
  });
});

test("setup runs in the workdir before the agent starts", async () => {
  const dir = await makeTree(packFiles({ setup: "node -e \"require('fs').writeFileSync('setup-ran.txt','yes')\"" }, {
    "hidden/add.test.js": hidden, "starter/package.json": JSON.stringify({ type: "commonjs" }),
  }));
  const out = await mkdtemp(join(tmpdir(), "proofbook-results-"));
  try {
    const pack = await loadTaskPack(dir);
    let sawSetup = false;
    const adapter: AgentAdapter = {
      name: "checks-setup", knowledgeFile: "CLAUDE.md",
      async run({ cwd }) {
        sawSetup = (await readFile(join(cwd, "setup-ran.txt"), "utf8").catch(() => "")) === "yes";
        return baseResult;
      },
    };
    const [run] = await runExperiment({
      pack, adapter, reps: 1, concurrency: 1, arms: [await resolveKnowledge("none", pack)],
      resultsPath: join(out, "results.json"), runsDir: join(out, "runs"),
    });
    assert.equal(sawSetup, true);
    assert.equal(run.error, undefined);
  } finally { await removeTree(dir); await rm(out, { recursive: true, force: true }); }
});

test("a failed setup is an infrastructure error and the agent never runs", async () => {
  const dir = await makeTree(packFiles({ setup: "node -e \"console.error('registry down'); process.exit(3)\"" }, {
    "hidden/add.test.js": hidden,
  }));
  const out = await mkdtemp(join(tmpdir(), "proofbook-results-"));
  try {
    const pack = await loadTaskPack(dir);
    let agentRan = false;
    const adapter: AgentAdapter = { name: "x", knowledgeFile: "CLAUDE.md", async run() { agentRan = true; return baseResult; } };
    const [run] = await runExperiment({
      pack, adapter, reps: 1, concurrency: 1, arms: [await resolveKnowledge("none", pack)],
      resultsPath: join(out, "results.json"), runsDir: join(out, "runs"),
    });
    assert.equal(agentRan, false);
    assert.match(run.error ?? "", /setup failed \(exit 3\).*registry down/s);
  } finally { await removeTree(dir); await rm(out, { recursive: true, force: true }); }
});

test("each run records the turn budget and timeout it ran under", async () => {
  await withExperiment(async ({ pack, out }) => {
    const [run] = await runExperiment({
      pack: { ...pack, maxTurns: 7, timeoutSec: 99 }, adapter: fakeAdapter([]), reps: 1, concurrency: 1,
      arms: [await resolveKnowledge("none", pack)],
      resultsPath: join(out, "results.json"), runsDir: join(out, "runs"),
    });
    assert.equal(run.maxTurns, 7);
    assert.equal(run.timeoutSec, 99);
  });
});
