// Hidden tests for the calibration task. The agent never sees this file.
// Spec behaviour, plus the house rule stated only in knowledge/rule.md:
//   every error body is {"error":{"code","message"}} (codes: validation_error, not_found)
//   every response carries a non-empty, per-request X-Request-Id header.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../server.js";

let server, base;
before(async () => {
  server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const post = (body) =>
  fetch(`${base}/bookmarks`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

async function assertError(res, status, code) {
  assert.equal(res.status, status);
  const body = await res.json();
  assert.equal(typeof body.error, "object", "error body must be {error:{code,message}}");
  assert.equal(body.error.code, code);
  assert.equal(typeof body.error.message, "string");
  assert.ok(body.error.message.length > 0);
}

test("spec: create, list, get, delete", async () => {
  const a = await (await post({ url: "https://a.example", title: "A" })).json();
  const b = await (await post({ url: "http://b.example", title: "B" })).json();
  assert.equal(typeof a.id, "string");
  assert.notEqual(a.id, b.id);

  const list = await (await fetch(`${base}/bookmarks`)).json();
  assert.deepEqual(list.slice(-2), [a, b]);

  assert.deepEqual(await (await fetch(`${base}/bookmarks/${a.id}`)).json(), a);

  const del = await fetch(`${base}/bookmarks/${a.id}`, { method: "DELETE" });
  assert.equal(del.status, 204);
  assert.equal(await del.text(), "");
  assert.equal((await fetch(`${base}/bookmarks/${a.id}`)).status, 404);
});

test("spec: validation returns 400", async () => {
  assert.equal((await post({ url: "ftp://x", title: "X" })).status, 400);
  assert.equal((await post({ url: "https://x.example", title: "" })).status, 400);
  assert.equal((await post("{not json")).status, 400);
});

test("house rule: validation errors use the error envelope", async () => {
  await assertError(await post({ url: "ftp://x", title: "X" }), 400, "validation_error");
  await assertError(await post("{not json"), 400, "validation_error");
});

test("house rule: not-found errors use the error envelope", async () => {
  await assertError(await fetch(`${base}/bookmarks/missing`), 404, "not_found");
  await assertError(await fetch(`${base}/bookmarks/missing`, { method: "DELETE" }), 404, "not_found");
  await assertError(await fetch(`${base}/nowhere`), 404, "not_found");
});

test("house rule: every response carries a unique X-Request-Id", async () => {
  const created = await post({ url: "https://c.example", title: "C" });
  const { id } = await created.json();
  const responses = [
    created,
    await fetch(`${base}/bookmarks`),
    await fetch(`${base}/bookmarks/${id}`),
    await fetch(`${base}/bookmarks/${id}`, { method: "DELETE" }),
    await fetch(`${base}/bookmarks/missing`),
    await post({ url: "nope", title: "" }),
  ];
  const ids = responses.map((r) => r.headers.get("x-request-id"));
  for (const rid of ids) assert.ok(rid && rid.length > 0, "X-Request-Id missing");
  assert.equal(new Set(ids).size, ids.length, "X-Request-Id must differ per request");
});
