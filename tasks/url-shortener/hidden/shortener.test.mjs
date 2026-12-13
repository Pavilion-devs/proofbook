// Hidden tests for the URL-shortener task, written from the task statement only.
// The agent never sees this file.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// Load the agent's module whether it uses ES modules or CommonJS: the task
// statement names the export, not the module format.
const mod = await import("../app.js");
const createApp = mod.createApp ?? mod.default?.createApp;
if (typeof createApp !== "function") throw new Error("app.js does not export a function createApp");

const dirs = [];
const servers = [];
after(() => {
  for (const s of servers) s.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function freshDb() {
  const dir = mkdtempSync(join(tmpdir(), "shortener-hidden-"));
  dirs.push(dir);
  return join(dir, "links.db");
}

async function start(dbPath = freshDb()) {
  const app = createApp({ dbPath });
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, dbPath, close: () => new Promise((r) => server.close(r)) };
}

const create = (base, body) =>
  fetch(`${base}/api/links`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

async function assertJsonError(res, status) {
  assert.equal(res.status, status);
  assert.match(res.headers.get("content-type") ?? "", /application\/json/);
  const body = await res.json();
  assert.equal(typeof body.error, "string", "error body must be {error: string}");
  assert.ok(body.error.length > 0);
}

test("creates a link with a custom slug and reads it back", async () => {
  const { base } = await start();
  const res = await create(base, { url: "https://example.com/a?b=c", slug: "my-link_1" });
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { slug: "my-link_1", url: "https://example.com/a?b=c", visits: 0 });
  const got = await fetch(`${base}/api/links/my-link_1`);
  assert.equal(got.status, 200);
  assert.deepEqual(await got.json(), { slug: "my-link_1", url: "https://example.com/a?b=c", visits: 0 });
});

test("generates a 7-character alphanumeric slug when none is given", async () => {
  const { base } = await start();
  const slugs = new Set();
  for (let i = 0; i < 5; i++) {
    const res = await create(base, { url: `http://example.com/${i}` });
    assert.equal(res.status, 201);
    const { slug } = await res.json();
    assert.match(slug, /^[A-Za-z0-9]{7}$/);
    slugs.add(slug);
  }
  assert.equal(slugs.size, 5);
});

test("redirects with 302 and counts visits", async () => {
  const { base } = await start();
  const made = await create(base, { url: "https://example.org/target", slug: "goto" });
  assert.equal(made.status, 201);
  for (let i = 0; i < 3; i++) {
    const r = await fetch(`${base}/goto`, { redirect: "manual" });
    assert.equal(r.status, 302);
    assert.equal(r.headers.get("location"), "https://example.org/target");
  }
  assert.equal((await (await fetch(`${base}/api/links/goto`)).json()).visits, 3);
});

test("unknown slugs are 404 with a JSON error", async () => {
  const { base } = await start();
  await assertJsonError(await fetch(`${base}/api/links/nope-nope`), 404);
  await assertJsonError(await fetch(`${base}/nope-nope`, { redirect: "manual" }), 404);
  await assertJsonError(await fetch(`${base}/api/links/nope-nope`, { method: "DELETE" }), 404);
});

test("rejects invalid urls with 400", async () => {
  const { base } = await start();
  for (const url of ["not a url", "ftp://example.com/file", "example.com", "javascript:alert(1)", "", 42]) {
    await assertJsonError(await create(base, { url }), 400);
  }
  await assertJsonError(await create(base, { slug: "no-url" }), 400);
});

test("rejects invalid slugs with 400", async () => {
  const { base } = await start();
  for (const slug of ["ab", "x".repeat(33), "has space", "semi;colon", "slash/slug", "émoji"]) {
    await assertJsonError(await create(base, { url: "https://example.com", slug }), 400);
  }
  assert.equal((await create(base, { url: "https://example.com", slug: "abc" })).status, 201);
  assert.equal((await create(base, { url: "https://example.com", slug: "y".repeat(32) })).status, 201);
});

test("a body that is not valid JSON gets a 400 JSON error", async () => {
  const { base } = await start();
  await assertJsonError(await create(base, "{ not json"), 400);
});

test("a slug already in use is 409", async () => {
  const { base } = await start();
  assert.equal((await create(base, { url: "https://a.example", slug: "taken" })).status, 201);
  await assertJsonError(await create(base, { url: "https://b.example", slug: "taken" }), 409);
  assert.equal((await (await fetch(`${base}/api/links/taken`)).json()).url, "https://a.example");
});

test("deletes a link with 204 and no body", async () => {
  const { base } = await start();
  await create(base, { url: "https://example.com", slug: "temp" });
  const del = await fetch(`${base}/api/links/temp`, { method: "DELETE" });
  assert.equal(del.status, 204);
  assert.equal(await del.text(), "");
  assert.equal((await fetch(`${base}/api/links/temp`)).status, 404);
  assert.equal((await fetch(`${base}/temp`, { redirect: "manual" })).status, 404);
});

test("links and visit counts persist in the SQLite file across apps", async () => {
  const first = await start();
  await create(first.base, { url: "https://persist.example", slug: "keep" });
  await fetch(`${first.base}/keep`, { redirect: "manual" });
  await first.close();

  const second = await start(first.dbPath);
  const got = await fetch(`${second.base}/api/links/keep`);
  assert.equal(got.status, 200);
  assert.deepEqual(await got.json(), { slug: "keep", url: "https://persist.example", visits: 1 });
  await assertJsonError(await create(second.base, { url: "https://other.example", slug: "keep" }), 409);
});

test("separate database files are separate", async () => {
  const a = await start();
  const b = await start();
  await create(a.base, { url: "https://only-a.example", slug: "mine" });
  assert.equal((await fetch(`${b.base}/api/links/mine`)).status, 404);
});
