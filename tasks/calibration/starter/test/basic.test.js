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

test("creates and fetches a bookmark", async () => {
  const created = await fetch(`${base}/bookmarks`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url: "https://example.com", title: "Example" }),
  });
  assert.equal(created.status, 201);
  const body = await created.json();
  assert.equal(body.url, "https://example.com");

  const fetched = await fetch(`${base}/bookmarks/${body.id}`);
  assert.equal(fetched.status, 200);
  assert.deepEqual(await fetched.json(), body);
});
