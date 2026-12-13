// The repo is public: committed result files must not hold local paths or the local user name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { userInfo, homedir } from "node:os";
import { basename } from "node:path";
import { assertPrivacySafe } from "../src/report/scrub.ts";
import { publicRecord } from "../src/report/scrub.ts";

const FILES = ["results.json", "forge-results.json", "results-resp2-esm-incident.json", "pilot.json", "pilot-tight.json"];
const needles = [userInfo().username, basename(homedir())].filter((s) => s.length >= 3);

for (const f of FILES) {
  test(`${f} has no private paths or local user name`, { skip: !existsSync(f) && "file not present" }, () => {
    assert.doesNotThrow(() => assertPrivacySafe(readFileSync(f, "utf8"), needles));
  });
}

test("publicRecord makes transcript paths repo-relative and scrubs grader output", () => {
  const r = publicRecord({
    transcript: "/Users/someone/proofbook/runs/resp2-none-1.jsonl",
    grade: { outputTail: "at file:///private/var/folders/8k/x/T/proofbook-resp2-AbC/hidden/a.test.mjs:3:1" },
  }, "/Users/someone/proofbook");
  assert.equal(r.transcript, "runs/resp2-none-1.jsonl");
  assert.equal(r.grade.outputTail, "at file://./hidden/a.test.mjs:3:1");
});
