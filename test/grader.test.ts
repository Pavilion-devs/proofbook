import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, mkdir, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseTapSummary, grade } from "../src/grader/grade.ts";
import { loadTaskPack } from "../src/tasks/pack.ts";
import { makeTree, removeTree, packFiles } from "./helpers.ts";

test("parses node:test TAP summary lines", () => {
  const out = "TAP version 13\nok 1 - a\nnot ok 2 - b\n1..2\n# tests 2\n# suites 0\n# pass 1\n# fail 1\n# cancelled 0\n";
  assert.deepEqual(parseTapSummary(out), { total: 2, passed: 1, failed: 1 });
});

test("counts cancelled tests as failed", () => {
  assert.deepEqual(parseTapSummary("# tests 3\n# pass 1\n# fail 1\n# cancelled 1\n"), { total: 3, passed: 1, failed: 2 });
});

test("returns null when there is no summary", () => {
  assert.equal(parseTapSummary("Error: Cannot find module"), null);
});

const hiddenTest = `
import { test } from "node:test";
import assert from "node:assert/strict";
import { add } from "../add.js";
test("adds", () => assert.equal(add(2, 3), 5));
test("adds negatives", () => assert.equal(add(-2, -3), -5));
`;

async function setup(extraTask: Record<string, unknown> = {}, hidden = hiddenTest) {
  const packDir = await makeTree(packFiles(extraTask, {
    "hidden/add.test.js": hidden,
    "starter/package.json": JSON.stringify({ type: "module" }),
  }));
  const pack = await loadTaskPack(packDir);
  const work = await mkdtemp(join(tmpdir(), "proofbook-grade-"));
  await writeFile(join(work, "package.json"), JSON.stringify({ type: "module" }));
  return { pack, packDir, work, cleanup: async () => { await removeTree(packDir); await rm(work, { recursive: true, force: true }); } };
}

test("a correct solution passes with counts", async () => {
  const s = await setup();
  try {
    await writeFile(join(s.work, "add.js"), "export const add = (a, b) => a + b;\n");
    const g = await grade(s.pack, s.work);
    assert.equal(g.passed, true, g.outputTail);
    assert.deepEqual([g.total, g.passedTests, g.failedTests], [2, 2, 0]);
    assert.equal(g.timedOut, false);
  } finally { await s.cleanup(); }
});

test("a wrong solution fails with partial counts", async () => {
  const s = await setup();
  try {
    await writeFile(join(s.work, "add.js"), "export const add = (a, b) => (a < 0 ? 0 : a + b);\n");
    const g = await grade(s.pack, s.work);
    assert.equal(g.passed, false);
    assert.deepEqual([g.total, g.passedTests, g.failedTests], [2, 1, 1]);
  } finally { await s.cleanup(); }
});

test("hidden tests planted by the agent are replaced by the real ones", async () => {
  const s = await setup();
  try {
    await writeFile(join(s.work, "add.js"), "export const add = () => 0;\n");
    await mkdir(join(s.work, "hidden"));
    await writeFile(join(s.work, "hidden", "fake.test.js"), 'import { test } from "node:test"; test("ok", () => {});\n');
    const g = await grade(s.pack, s.work);
    assert.equal(g.passed, false);
    assert.deepEqual(await readdir(join(s.work, "hidden")), ["add.test.js"]);
  } finally { await s.cleanup(); }
});

test("a check that runs zero tests is not a pass", async () => {
  const s = await setup({ check: "node --test --test-reporter=tap \"hidden/**/*.nomatch.js\"" });
  try {
    const g = await grade(s.pack, s.work);
    assert.equal(g.passed, false);
  } finally { await s.cleanup(); }
});

test("a check that hangs is killed and fails", async () => {
  const s = await setup({ check: "node -e \"setInterval(()=>{},1000)\"", timeoutSec: 10 }, hiddenTest);
  try {
    const started = Date.now();
    const g = await grade(s.pack, s.work, { timeoutSec: 1 });
    assert.equal(g.timedOut, true);
    assert.equal(g.passed, false);
    assert.ok(Date.now() - started < 8000);
  } finally { await s.cleanup(); }
});

import { parseUnittestSummary } from "../src/grader/grade.ts";

test("parses Python unittest summaries", () => {
  assert.deepEqual(parseUnittestSummary("....\n------\nRan 4 tests in 0.002s\n\nOK\n"), { total: 4, passed: 4, failed: 0 });
  assert.deepEqual(parseUnittestSummary("Ran 6 tests in 0.1s\n\nFAILED (failures=2, errors=1)\n"), { total: 6, passed: 3, failed: 3 });
  assert.deepEqual(parseUnittestSummary("Ran 3 tests in 0.1s\n\nOK (skipped=1)\n"), { total: 3, passed: 2, failed: 0 });
  assert.deepEqual(parseUnittestSummary("Ran 0 tests in 0.000s\n\nNO TESTS RAN\n"), { total: 0, passed: 0, failed: 0 });
  assert.equal(parseUnittestSummary("ModuleNotFoundError: No module named 'sqlcsv'"), null);
});

test("grades a Python unittest pack", async () => {
  const packDir = await makeTree(packFiles(
    { reporter: "unittest", check: "python3 -m unittest discover -s hidden -t ." },
    {
      "hidden/__init__.py": "",
      "hidden/test_add.py": "import unittest\nfrom add import add\nclass T(unittest.TestCase):\n    def test_a(self): self.assertEqual(add(2, 3), 5)\n    def test_b(self): self.assertEqual(add(-1, -1), -2)\n",
    },
  ));
  const work = await mkdtemp(join(tmpdir(), "proofbook-grade-py-"));
  try {
    const pack = await loadTaskPack(packDir);
    await writeFile(join(work, "add.py"), "def add(a, b):\n    return a + b if a > 0 else 0\n");
    const g = await grade(pack, work);
    assert.equal(g.passed, false);
    assert.deepEqual([g.total, g.passedTests, g.failedTests], [2, 1, 1]);
    await writeFile(join(work, "add.py"), "def add(a, b):\n    return a + b\n");
    const ok = await grade(pack, work);
    assert.equal(ok.passed, true, ok.outputTail);
  } finally {
    await removeTree(packDir); await rm(work, { recursive: true, force: true });
  }
});
