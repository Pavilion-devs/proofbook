// Hidden tests for the RESP2 task, written from the task statement only.
// The agent never sees this file.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
// Load the agent's module whether it uses ES modules or CommonJS: the task
// statement names the export, not the module format.
const mod = await import("../server.js");
const createServer = mod.createServer ?? mod.default?.createServer;
if (typeof createServer !== "function") throw new Error("server.js does not export a function createServer");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Encode a command as a RESP array of bulk strings. */
function cmd(...args) {
  const parts = [Buffer.from(`*${args.length}\r\n`)];
  for (const a of args) {
    const b = Buffer.isBuffer(a) ? a : Buffer.from(String(a));
    parts.push(Buffer.from(`$${b.length}\r\n`), b, Buffer.from("\r\n"));
  }
  return Buffer.concat(parts);
}

/** Parse one RESP2 reply at offset; returns [value, nextOffset] or null if incomplete. */
function parseReply(buf, off = 0) {
  if (off >= buf.length) return null;
  const end = buf.indexOf("\r\n", off);
  if (end === -1) return null;
  const type = String.fromCharCode(buf[off]);
  const line = buf.subarray(off + 1, end).toString();
  const next = end + 2;
  if (type === "+") return [{ simple: line }, next];
  if (type === "-") return [{ error: line }, next];
  if (type === ":") return [Number(line), next];
  if (type === "$") {
    const len = Number(line);
    if (len === -1) return [null, next];
    if (buf.length < next + len + 2) return null;
    return [buf.subarray(next, next + len), next + len + 2];
  }
  if (type === "*") {
    const n = Number(line);
    if (n === -1) return [null, next];
    const items = [];
    let pos = next;
    for (let i = 0; i < n; i++) {
      const r = parseReply(buf, pos);
      if (!r) return null;
      items.push(r[0]);
      pos = r[1];
    }
    return [items, pos];
  }
  throw new Error(`bad RESP type byte ${JSON.stringify(type)} in ${JSON.stringify(buf.toString())}`);
}

class Client {
  constructor(port) {
    this.buf = Buffer.alloc(0);
    this.waiters = [];
    this.socket = net.connect(port, "127.0.0.1");
    this.socket.on("data", (d) => { this.buf = Buffer.concat([this.buf, d]); this.drain(); });
    this.ready = new Promise((resolve, reject) => { this.socket.once("connect", resolve); this.socket.once("error", reject); });
  }
  drain() {
    while (this.waiters.length) {
      const r = parseReply(this.buf);
      if (!r) return;
      this.buf = this.buf.subarray(r[1]);
      this.waiters.shift().resolve(r[0]);
    }
  }
  /** Wait for the next n replies (rejects after 2 s). */
  replies(n) {
    return Promise.all(Array.from({ length: n }, () => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timed out waiting for a reply")), 2000);
      this.waiters.push({ resolve: (v) => { clearTimeout(timer); resolve(v); } });
      this.drain();
    })));
  }
  async send(...args) { this.socket.write(cmd(...args)); return (await this.replies(1))[0]; }
  close() { this.socket.destroy(); }
}

let server, port;
const clients = [];
async function client() {
  const c = new Client(port);
  clients.push(c);
  await c.ready;
  return c;
}
const str = (v) => (Buffer.isBuffer(v) ? v.toString() : v);
const isErr = (v) => v && typeof v === "object" && typeof v.error === "string" && v.error.startsWith("ERR");
// INCR on a non-integer: the statement asks only for "an error reply", so any error prefix counts.
const isAnyErr = (v) => v && typeof v === "object" && typeof v.error === "string";

before(async () => {
  server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = server.address().port;
});
after(() => { for (const c of clients) c.close(); server.close(); });

test("PING and ECHO", async () => {
  const c = await client();
  assert.deepEqual(await c.send("PING"), { simple: "PONG" });
  assert.equal(str(await c.send("PING", "hello")), "hello");
  assert.equal(str(await c.send("ECHO", "hi there")), "hi there");
});

test("SET and GET, missing key is the null bulk string", async () => {
  const c = await client();
  assert.deepEqual(await c.send("SET", "greeting", "hello"), { simple: "OK" });
  assert.equal(str(await c.send("GET", "greeting")), "hello");
  assert.equal(await c.send("GET", "no-such-key"), null);
});

test("command names are case-insensitive", async () => {
  const c = await client();
  assert.deepEqual(await c.send("set", "ci", "1"), { simple: "OK" });
  assert.equal(str(await c.send("gEt", "ci")), "1");
});

test("values are binary-safe", async () => {
  const c = await client();
  const value = Buffer.from([0, 13, 10, 36, 42, 255, 13, 10, 0]);
  await c.send("SET", "bin", value);
  assert.deepEqual(await c.send("GET", "bin"), value);
});

test("pipelined commands in one write get every reply, in order", async () => {
  const c = await client();
  c.socket.write(Buffer.concat([cmd("SET", "p", "1"), cmd("INCR", "p"), cmd("GET", "p"), cmd("PING")]));
  const [a, b, d, e] = await c.replies(4);
  assert.deepEqual(a, { simple: "OK" });
  assert.equal(b, 2);
  assert.equal(str(d), "2");
  assert.deepEqual(e, { simple: "PONG" });
});

test("a command split across TCP packets is handled", async () => {
  const c = await client();
  c.socket.setNoDelay(true);
  const bytes = cmd("SET", "split", "across-packets");
  const pending = c.replies(1);
  for (let i = 0; i < bytes.length; i += 3) {
    c.socket.write(bytes.subarray(i, i + 3));
    await sleep(2);
  }
  assert.deepEqual((await pending)[0], { simple: "OK" });
  assert.equal(str(await c.send("GET", "split")), "across-packets");
});

test("a large value arriving in many chunks round-trips", async () => {
  const c = await client();
  const value = Buffer.alloc(200_000, "x");
  value.write("\r\n$3\r\n", 1000);
  await c.send("SET", "big", value);
  assert.deepEqual(await c.send("GET", "big"), value);
});

test("DEL and EXISTS count keys", async () => {
  const c = await client();
  await c.send("SET", "d1", "a");
  await c.send("SET", "d2", "b");
  assert.equal(await c.send("EXISTS", "d1", "d2", "d3"), 2);
  assert.equal(await c.send("DEL", "d1", "d3"), 1);
  assert.equal(await c.send("EXISTS", "d1"), 0);
  assert.equal(await c.send("GET", "d1"), null);
});

test("INCR and DECR, missing key counts as 0, non-integers are errors", async () => {
  const c = await client();
  assert.equal(await c.send("INCR", "counter"), 1);
  assert.equal(await c.send("INCR", "counter"), 2);
  assert.equal(await c.send("DECR", "counter"), 1);
  assert.equal(await c.send("DECR", "fresh"), -1);
  await c.send("SET", "word", "abc");
  assert.ok(isAnyErr(await c.send("INCR", "word")));
  assert.equal(str(await c.send("GET", "word")), "abc");
});

test("SET NX and XX", async () => {
  const c = await client();
  assert.deepEqual(await c.send("SET", "nx", "1", "NX"), { simple: "OK" });
  assert.equal(await c.send("SET", "nx", "2", "NX"), null);
  assert.equal(str(await c.send("GET", "nx")), "1");
  assert.equal(await c.send("SET", "xx", "1", "XX"), null);
  assert.equal(await c.send("GET", "xx"), null);
  assert.deepEqual(await c.send("SET", "nx", "3", "XX"), { simple: "OK" });
  assert.equal(str(await c.send("GET", "nx")), "3");
});

test("SET PX expires the key; expired keys behave as missing", async () => {
  const c = await client();
  assert.deepEqual(await c.send("SET", "short", "v", "PX", "60"), { simple: "OK" });
  assert.equal(str(await c.send("GET", "short")), "v");
  await sleep(150);
  assert.equal(await c.send("GET", "short"), null);
  assert.equal(await c.send("EXISTS", "short"), 0);
  assert.equal(await c.send("TTL", "short"), -2);
  assert.equal(await c.send("INCR", "short"), 1, "an expired key counts as 0");
});

test("EXPIRE and TTL", async () => {
  const c = await client();
  await c.send("SET", "t", "v");
  assert.equal(await c.send("TTL", "t"), -1);
  assert.equal(await c.send("EXPIRE", "t", "100"), 1);
  const ttl = await c.send("TTL", "t");
  assert.ok(ttl >= 99 && ttl <= 100, `TTL was ${ttl}`);
  assert.equal(await c.send("EXPIRE", "missing", "10"), 0);
  assert.equal(await c.send("TTL", "missing"), -2);
  await c.send("SET", "ex", "v", "EX", "50");
  const exTtl = await c.send("TTL", "ex");
  assert.ok(exTtl >= 49 && exTtl <= 50, `TTL was ${exTtl}`);
});

test("errors leave the connection open", async () => {
  const c = await client();
  assert.ok(isErr(await c.send("NOSUCHCOMMAND", "x")));
  assert.ok(isErr(await c.send("GET")));
  assert.ok(isErr(await c.send("SET", "only-key")));
  assert.deepEqual(await c.send("PING"), { simple: "PONG" });
});

test("connections share a keyspace; separate servers do not", async () => {
  const a = await client();
  const b = await client();
  await a.send("SET", "shared", "yes");
  assert.equal(str(await b.send("GET", "shared")), "yes");

  const other = createServer();
  await new Promise((resolve) => other.listen(0, "127.0.0.1", resolve));
  const c = new Client(other.address().port);
  await c.ready;
  try {
    assert.equal(await c.send("GET", "shared"), null);
  } finally {
    c.close();
    other.close();
  }
});
