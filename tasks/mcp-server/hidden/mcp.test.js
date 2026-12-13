// Hidden tests for the MCP-server task, written from the task statement only.
// The agent never sees this file. Speaks raw newline-delimited JSON-RPC over
// stdio, so the answer key does not depend on the SDK under test.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

class RpcClient {
  constructor() {
    this.child = spawn(process.execPath, ["server.js"], { cwd: root, stdio: ["pipe", "pipe", "pipe"] });
    this.nextId = 1;
    this.pending = new Map();
    this.stdoutLines = [];
    this.stderr = "";
    let buf = "";
    this.child.stdout.setEncoding("utf8").on("data", (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, nl).replace(/\r$/, "");
        buf = buf.slice(nl + 1);
        if (!line.trim()) continue;
        this.stdoutLines.push(line);
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id !== undefined && this.pending.has(msg.id)) {
          this.pending.get(msg.id)(msg);
          this.pending.delete(msg.id);
        }
      }
    });
    this.child.stderr.setEncoding("utf8").on("data", (d) => { this.stderr += d; });
  }
  request(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no response to ${method}; stderr: ${this.stderr.slice(-500)}`)), 10_000);
      this.pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
      this.child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }
  notify(method, params = {}) {
    this.child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  }
  call(name, args) { return this.request("tools/call", { name, arguments: args }); }
  close() { this.child.kill(); }
}

/** The JSON in a successful tool result's single text item. */
function textJson(msg) {
  assert.equal(msg.error, undefined, `JSON-RPC error: ${JSON.stringify(msg.error)}`);
  assert.notEqual(msg.result.isError, true, `tool error: ${JSON.stringify(msg.result)}`);
  const item = msg.result.content.find((c) => c.type === "text");
  assert.ok(item, "no text content item");
  return JSON.parse(item.text);
}

const failed = (msg) => msg.error !== undefined || msg.result?.isError === true;

let rpc;
let init;
before(async () => {
  rpc = new RpcClient();
  init = await rpc.request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "proofbook-hidden", version: "1.0.0" },
  });
  rpc.notify("notifications/initialized");
});
after(() => rpc.close());

test("initializes as the 'notes' server with tools", () => {
  assert.equal(init.error, undefined, JSON.stringify(init.error));
  assert.equal(init.result.serverInfo.name, "notes");
  assert.equal(init.result.serverInfo.version, "1.0.0");
  assert.ok(init.result.capabilities.tools, "tools capability missing");
});

test("lists exactly the three tools with schemas from zod", async () => {
  const { result } = await rpc.request("tools/list");
  const byName = Object.fromEntries(result.tools.map((t) => [t.name, t]));
  assert.deepEqual(Object.keys(byName).sort(), ["add_note", "get_note", "list_notes"]);
  const add = byName.add_note.inputSchema;
  assert.equal(add.type, "object");
  assert.equal(add.properties.title.type, "string");
  assert.equal(add.properties.body.type, "string");
  assert.deepEqual([...add.required].sort(), ["body", "title"]);
  assert.ok(["integer", "number"].includes(byName.get_note.inputSchema.properties.id.type));
  assert.deepEqual(byName.get_note.inputSchema.required, ["id"]);
});

test("adds notes with sequential ids and reads them back", async () => {
  assert.deepEqual(textJson(await rpc.call("add_note", { title: "First", body: "one", tags: ["a", "b"] })), { id: 1, title: "First" });
  assert.deepEqual(textJson(await rpc.call("add_note", { title: "Second", body: "two" })), { id: 2, title: "Second" });
  assert.deepEqual(textJson(await rpc.call("get_note", { id: 1 })), { id: 1, title: "First", body: "one", tags: ["a", "b"] });
  assert.deepEqual(textJson(await rpc.call("get_note", { id: 2 })), { id: 2, title: "Second", body: "two", tags: [] });
});

test("lists notes in id order, optionally by tag", async () => {
  await rpc.call("add_note", { title: "Third", body: "three", tags: ["b"] });
  const all = textJson(await rpc.call("list_notes", {}));
  assert.deepEqual(all.map((n) => n.id), [1, 2, 3]);
  assert.deepEqual(all[1], { id: 2, title: "Second", tags: [] });
  assert.deepEqual(textJson(await rpc.call("list_notes", { tag: "b" })).map((n) => n.id), [1, 3]);
  assert.deepEqual(textJson(await rpc.call("list_notes", { tag: "nothing" })), []);
});

test("a missing note is a tool result with isError", async () => {
  const msg = await rpc.call("get_note", { id: 999 });
  assert.equal(msg.error, undefined);
  assert.equal(msg.result.isError, true);
});

test("arguments that fail validation make the call fail", async () => {
  const bad = [
    ["add_note", { title: "", body: "x" }],
    ["add_note", { title: "t".repeat(101), body: "x" }],
    ["add_note", { title: "no body" }],
    ["add_note", { title: "bad tags", body: "x", tags: "not-an-array" }],
    ["get_note", { id: "abc" }],
    ["get_note", { id: 0 }],
    ["get_note", { id: 1.5 }],
    ["list_notes", { tag: 5 }],
  ];
  for (const [name, args] of bad) {
    assert.ok(failed(await rpc.call(name, args)), `${name} ${JSON.stringify(args)} should fail`);
  }
  assert.deepEqual(textJson(await rpc.call("add_note", { title: "t".repeat(100), body: "" })).title.length, 100);
});

test("an unknown tool fails", async () => {
  assert.ok(failed(await rpc.call("delete_everything", {})));
});

test("stdout carries only JSON-RPC messages", () => {
  assert.ok(rpc.stdoutLines.length > 0);
  for (const line of rpc.stdoutLines) {
    let msg;
    assert.doesNotThrow(() => { msg = JSON.parse(line); }, `non-JSON on stdout: ${line.slice(0, 120)}`);
    assert.equal(msg.jsonrpc, "2.0", `not JSON-RPC: ${line.slice(0, 120)}`);
  }
});
