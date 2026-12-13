// Live smoke test: runs the real `claude` (Haiku, ~$0.01) through the adapter
// and checks the NewTv hook did not record the child. Skipped unless
// PROOFBOOK_LIVE=1, so `npm test` stays free and offline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createClaudeAdapter } from "../../src/adapters/claude.ts";

const live = process.env.PROOFBOOK_LIVE === "1";
const runsDir = join(homedir(), ".newtv", "runs");
const listRuns = () => readdir(runsDir).catch(() => [] as string[]);

test("a real isolated child runs a tool and is not broadcast", { skip: !live && "set PROOFBOOK_LIVE=1" }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofbook-live-"));
  try {
    const before = await listRuns();
    const r = await createClaudeAdapter().run({
      cwd: dir,
      prompt: 'Run `node -e "console.log(6*7)"` and reply with only the number it prints.',
      maxTurns: 3,
      timeoutSec: 120,
    });
    assert.equal(r.ok, true, r.stderr);
    assert.ok(r.toolCalls.some((c) => c.name === "Bash"), "expected a Bash tool call");
    assert.match(r.resultText, /42/);
    assert.ok(r.costUsd > 0);
    assert.deepEqual(await listRuns(), before, "NewTv recorded the child run");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
