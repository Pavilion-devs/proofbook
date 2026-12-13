// Meta-tests: prove the calibration instrument measures what it claims, before
// any agent runs. The hidden tests must reject the starter, accept a solution
// that follows the house rule, and reject one that only misses the house rule.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { loadTaskPack } from "../src/tasks/pack.ts";

const packDir = join(import.meta.dirname, "..", "tasks", "calibration");
const fixtures = join(import.meta.dirname, "fixtures", "calibration");

/** Copy starter, then an optional solution, then hidden/; run the check. */
async function runHidden(solution?: string) {
  const pack = await loadTaskPack(packDir);
  const work = await mkdtemp(join(tmpdir(), "proofbook-cal-"));
  try {
    await cp(pack.starterDir, work, { recursive: true });
    if (solution) await cp(join(fixtures, solution), work, { recursive: true });
    await cp(pack.hiddenDir, join(work, "hidden"), { recursive: true });
    // Strip NODE_TEST_CONTEXT: node:test sets it for children, and a nested
    // `node --test` that inherits it reports to us and always exits 0.
    const { NODE_TEST_CONTEXT: _ctx, ...env } = process.env;
    const r = spawnSync(pack.check, { cwd: work, encoding: "utf8", timeout: 60_000, shell: true, env });
    return { status: r.status, output: r.stdout + r.stderr };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

test("calibration pack loads with both knowledge arms", async () => {
  const pack = await loadTaskPack(packDir);
  assert.equal(pack.id, "calibration");
  assert.deepEqual(Object.keys(pack.knowledge).sort(), ["placebo", "rule"]);
});

test("hidden tests fail on the untouched starter", async () => {
  assert.notEqual((await runHidden()).status, 0);
});

test("hidden tests pass on a solution that follows the house rule", async () => {
  const r = await runHidden("follows-rule");
  assert.equal(r.status, 0, r.output);
});

test("hidden tests fail on a solution that only misses the house rule", async () => {
  const r = await runHidden("ignores-rule");
  assert.notEqual(r.status, 0);
  // ...and the failures are the house-rule tests, not the spec tests.
  assert.match(r.output, /not ok \d+ - house rule/);
  assert.doesNotMatch(r.output, /not ok \d+ - spec/);
});

test("the placebo never mentions the house rule", async () => {
  const placebo = (await readFile(join(packDir, "knowledge", "placebo.md"), "utf8")).toLowerCase();
  for (const word of ["x-request-id", "request id", "error envelope", "validation_error", "not_found", "randomuuid"]) {
    assert.ok(!placebo.includes(word), `placebo mentions "${word}"`);
  }
});

test("the prompt and starter never mention the house rule", async () => {
  const pack = await loadTaskPack(packDir);
  const visible = [
    pack.prompt,
    await readFile(join(pack.starterDir, "README.md"), "utf8"),
    await readFile(join(pack.starterDir, "server.js"), "utf8"),
    await readFile(join(pack.starterDir, "test", "basic.test.js"), "utf8"),
  ].join("\n").toLowerCase();
  for (const word of ["x-request-id", "validation_error", "not_found", "error envelope"]) {
    assert.ok(!visible.includes(word), `visible files mention "${word}"`);
  }
});
