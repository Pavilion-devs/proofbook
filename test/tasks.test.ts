import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadTaskPack, TaskPackError } from "../src/tasks/pack.ts";
import { makeTree, removeTree, packFiles } from "./helpers.ts";

async function withPack(files: Record<string, string>, fn: (dir: string) => Promise<void>) {
  const dir = await makeTree(files);
  try { await fn(dir); } finally { await removeTree(dir); }
}

test("loads a valid pack and fills defaults", async () => {
  await withPack(packFiles(), async (dir) => {
    const pack = await loadTaskPack(dir);
    assert.equal(pack.id, "demo");
    assert.equal(pack.title, "Demo task");
    assert.equal(pack.prompt, "Write add.js exporting add(a, b).");
    assert.equal(pack.maxTurns, 30);
    assert.equal(pack.timeoutSec, 600);
    assert.equal(pack.check, "node --test --test-reporter=tap \"hidden/**/*.test.js\"");
    assert.equal(pack.starterDir, join(dir, "starter"));
    assert.equal(pack.hiddenDir, join(dir, "hidden"));
    assert.deepEqual(pack.knowledge, {});
  });
});

test("keeps an explicit turn budget and timeout", async () => {
  await withPack(packFiles({ maxTurns: 12, timeoutSec: 120 }), async (dir) => {
    const pack = await loadTaskPack(dir);
    assert.equal(pack.maxTurns, 12);
    assert.equal(pack.timeoutSec, 120);
  });
});

test("lists knowledge files by name", async () => {
  const files = packFiles({}, { "knowledge/rule.md": "# rule\n", "knowledge/placebo.md": "# placebo\n" });
  await withPack(files, async (dir) => {
    const pack = await loadTaskPack(dir);
    assert.deepEqual(pack.knowledge, {
      placebo: join(dir, "knowledge", "placebo.md"),
      rule: join(dir, "knowledge", "rule.md"),
    });
  });
});

test("defaults for the optional fields", async () => {
  await withPack(packFiles(), async (dir) => {
    const pack = await loadTaskPack(dir);
    assert.equal(pack.newtvPlaybook, undefined);
    assert.deepEqual(pack.extraTools, []);
    assert.equal(pack.reporter, "tap");
  });
});

test("reads newtvPlaybook, extraTools and reporter", async () => {
  const files = packFiles({ newtvPlaybook: "pb2a2b4a73917a4d0", extraTools: ["Bash(python3:*)"], reporter: "unittest" });
  await withPack(files, async (dir) => {
    const pack = await loadTaskPack(dir);
    assert.equal(pack.newtvPlaybook, "pb2a2b4a73917a4d0");
    assert.deepEqual(pack.extraTools, ["Bash(python3:*)"]);
    assert.equal(pack.reporter, "unittest");
  });
});

const bad: Array<[string, Record<string, string>, RegExp]> = [
  ["unknown reporter", packFiles({ reporter: "junit" }), /reporter/],
  ["non-string extra tool", packFiles({ extraTools: [3] }), /extraTools/],
  ["unrestricted Bash as an extra tool", packFiles({ extraTools: ["Bash"] }), /extraTools/],
  ["bad playbook id", packFiles({ newtvPlaybook: "../etc" }), /newtvPlaybook/],
  ["missing task.json", { "starter/a": "", "hidden/b": "" }, /task\.json/],
  ["invalid JSON", { ...packFiles(), "task.json": "{nope" }, /not valid JSON/],
  ["empty prompt", packFiles({ prompt: "  " }), /prompt/],
  ["bad id", packFiles({ id: "Has Spaces" }), /id/],
  ["missing check", packFiles({ check: undefined }), /check/],
  ["turn budget out of range", packFiles({ maxTurns: 0 }), /maxTurns/],
  ["non-integer timeout", packFiles({ timeoutSec: 1.5 }), /timeoutSec/],
];

for (const [name, files, message] of bad) {
  test(`rejects a pack with ${name}`, async () => {
    await withPack(files, async (dir) => {
      await assert.rejects(loadTaskPack(dir), (err: unknown) => {
        assert.ok(err instanceof TaskPackError);
        assert.match(err.message, message);
        return true;
      });
    });
  });
}

test("rejects a pack with no starter folder", async () => {
  const { "starter/README.md": _drop, ...files } = packFiles();
  await withPack(files, async (dir) => {
    await assert.rejects(loadTaskPack(dir), /starter/);
  });
});

test("rejects a pack whose hidden folder is empty", async () => {
  const { "hidden/add.test.js": _drop, ...files } = packFiles();
  await withPack({ ...files, "hidden/": "" }, async (dir) => {
    await assert.rejects(loadTaskPack(dir), /hidden/);
  });
});

test("rejects a starter that already contains the hidden tests", async () => {
  await withPack(packFiles({}, { "starter/hidden/add.test.js": "// leaked\n" }), async (dir) => {
    await assert.rejects(loadTaskPack(dir), /must not contain a hidden/);
  });
});

test("reads an optional setup command and its timeout", async () => {
  await withPack(packFiles(), async (dir) => {
    const pack = await loadTaskPack(dir);
    assert.equal(pack.setup, undefined);
    assert.equal(pack.setupTimeoutSec, 300);
  });
  await withPack(packFiles({ setup: "npm ci", setupTimeoutSec: 120 }), async (dir) => {
    const pack = await loadTaskPack(dir);
    assert.equal(pack.setup, "npm ci");
    assert.equal(pack.setupTimeoutSec, 120);
  });
  await withPack(packFiles({ setup: "" }), async (dir) => {
    await assert.rejects(loadTaskPack(dir), /setup/);
  });
});
