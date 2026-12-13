// Meta-tests for the real task packs: each loads, its hidden tests reject the
// untouched starter, and they accept a reference solution, so a low pass rate
// means a hard task, never a broken test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadTaskPack } from "../src/tasks/pack.ts";
import { gradeWith, packDir, fixtureDir } from "./pack-harness.ts";

const packs: Array<{ id: string; minHidden: number }> = [
  { id: "resp2", minHidden: 10 },
  { id: "sql-csv", minHidden: 12 },
  { id: "job-queue", minHidden: 12 },
  { id: "url-shortener", minHidden: 10 },
  { id: "mcp-server", minHidden: 8 },
];

for (const { id, minHidden } of packs) {
  test(`${id}: pack loads and names its NewTv playbook`, async () => {
    const pack = await loadTaskPack(packDir(id));
    assert.equal(pack.id, id);
    assert.match(pack.newtvPlaybook ?? "", /^p[0-9a-f]+$/);
  });

  test(`${id}: hidden tests fail on the untouched starter`, async () => {
    const g = await gradeWith(id);
    assert.equal(g.passed, false);
  });

  test(`${id}: hidden tests pass on the reference solution`, async () => {
    const g = await gradeWith(id, fixtureDir(id));
    assert.equal(g.passed, true, g.outputTail);
    assert.ok(g.total >= minHidden, `only ${g.total} hidden tests`);
  });
}
