import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchPlaybook, renderPlaybook, type Playbook } from "../src/newtv/playbooks.ts";
import { resolveKnowledge, knowledgeSha } from "../src/knowledge/resolve.ts";
import { loadTaskPack } from "../src/tasks/pack.ts";
import { makeTree, removeTree, packFiles } from "./helpers.ts";

const sample: Playbook = {
  id: "pabc12345678",
  title: "Build a thing",
  summary: "How to build the thing.",
  goal: "A working thing.",
  steps: ["Write it", "Test it"],
  pitfalls: ["Don't forget the edge case"],
};

/** A fetch stand-in that records URLs and answers from a table. */
function fakeFetch(answers: Record<string, { status: number; body: unknown }>, seen: string[] = []) {
  return (async (url: string | URL) => {
    seen.push(String(url));
    const a = answers[String(url)] ?? { status: 404, body: { error: "not found" } };
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

const url = (id: string) => `https://api.newtv.dev/v1/playbooks/${id}`;

test("fetches a playbook by id from the API", async () => {
  const seen: string[] = [];
  const pb = await fetchPlaybook("pabc12345678", { fetch: fakeFetch({ [url("pabc12345678")]: { status: 200, body: { ...sample, score: 1, uses: 2 } } }, seen) });
  assert.deepEqual(seen, [url("pabc12345678")]);
  assert.deepEqual(pb, sample);
});

test("refuses malformed ids before any request", async () => {
  const seen: string[] = [];
  await assert.rejects(fetchPlaybook("../../etc", { fetch: fakeFetch({}, seen) }), /playbook id/);
  assert.equal(seen.length, 0);
});

test("reports HTTP errors and malformed playbooks clearly", async () => {
  await assert.rejects(fetchPlaybook("pdeadbeef00", { fetch: fakeFetch({}) }), /404/);
  const noSteps = fakeFetch({ [url("pabc12345678")]: { status: 200, body: { id: "pabc12345678", title: "x" } } });
  await assert.rejects(fetchPlaybook("pabc12345678", { fetch: noSteps }), /steps/);
});

test("renders a playbook as markdown an agent can read", () => {
  const md = renderPlaybook(sample);
  assert.match(md, /^# Build a thing\n/);
  assert.match(md, /How to build the thing\./);
  assert.match(md, /## Steps\n\n1\. Write it\n2\. Test it/);
  assert.match(md, /## Pitfalls\n\n- Don't forget the edge case/);
  assert.match(md, /NewTv\.Dev playbook pabc12345678/);
});

test("renders a playbook with no pitfalls without an empty section", () => {
  assert.doesNotMatch(renderPlaybook({ ...sample, pitfalls: [] }), /Pitfalls/);
});

test("resolves 'newtv' to the pack's playbook and 'newtv:<id>' to any playbook", async () => {
  const dir = await makeTree(packFiles({ newtvPlaybook: "pabc12345678" }));
  try {
    const pack = await loadTaskPack(dir);
    const f = fakeFetch({
      [url("pabc12345678")]: { status: 200, body: sample },
      [url("pfeed00000001")]: { status: 200, body: { ...sample, id: "pfeed00000001", title: "Other" } },
    });
    const own = await resolveKnowledge("newtv", pack, { fetch: f });
    assert.equal(own.label, "newtv");
    assert.equal(own.text, renderPlaybook(sample));
    assert.equal(own.sha, knowledgeSha(own.text));
    const other = await resolveKnowledge("newtv:pfeed00000001", pack, { fetch: f });
    assert.equal(other.label, "newtv:pfeed00000001");
    assert.match(other.text ?? "", /^# Other/);
  } finally { await removeTree(dir); }
});

test("'newtv' on a pack without a playbook id is a clear error", async () => {
  const dir = await makeTree(packFiles());
  try {
    await assert.rejects(resolveKnowledge("newtv", await loadTaskPack(dir)), /no newtvPlaybook/);
  } finally { await removeTree(dir); }
});

test("knowledge hashes identify the exact text; none has no hash", async () => {
  const dir = await makeTree(packFiles({}, { "knowledge/rule.md": "Rule text." }));
  try {
    const pack = await loadTaskPack(dir);
    assert.equal((await resolveKnowledge("none", pack)).sha, null);
    const rule = await resolveKnowledge("rule", pack);
    assert.match(rule.sha ?? "", /^[0-9a-f]{12}$/);
    assert.equal(rule.sha, knowledgeSha("Rule text."));
    assert.notEqual(knowledgeSha("Rule text."), knowledgeSha("Rule text!"));
  } finally { await removeTree(dir); }
});
