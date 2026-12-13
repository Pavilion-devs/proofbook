// Hidden tests for the job-queue task, written from the task statement only.
// The agent never sees this file. Time is driven by node:test mock timers.
import { test, mock, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
// Load the agent's module whether it uses ES modules or CommonJS: the task
// statement names the export, not the module format.
const mod = await import("../queue.js");
const createQueue = mod.createQueue ?? mod.default?.createQueue;
if (typeof createQueue !== "function") throw new Error("queue.js does not export a function createQueue");

// setImmediate is not mocked, so it lets every pending promise callback run.
const flush = () => new Promise((resolve) => setImmediate(resolve));

/** Move mocked time forward 1 ms at a time, settling promises after each step. */
async function advance(ms) {
  await flush();
  for (let i = 0; i < ms; i++) {
    mock.timers.tick(1);
    await flush();
  }
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const settle = (p) => p.then((value) => ({ value }), (error) => ({ error }));

beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(() => mock.timers.reset());

test("resolves with the job's result and calls fn with attempt 1", async () => {
  const q = createQueue();
  const p = q.add(async (attempt) => `attempt ${attempt}`);
  await advance(0);
  assert.equal(await p, "attempt 1");
});

test("never runs more than `concurrency` attempts at once, first in first out", async () => {
  const q = createQueue({ concurrency: 2 });
  const started = [];
  const gates = [0, 1, 2, 3].map(() => deferred());
  const done = gates.map((g, i) => q.add(() => { started.push(i); return g.promise; }));
  await flush();
  assert.deepEqual(started, [0, 1]);
  assert.equal(q.running, 2);
  assert.equal(q.size, 2);
  gates[1].resolve("b");
  await flush();
  assert.deepEqual(started, [0, 1, 2]);
  gates[0].resolve("a");
  await flush();
  assert.deepEqual(started, [0, 1, 2, 3]);
  assert.equal(q.size, 0);
  gates[2].resolve("c");
  gates[3].resolve("d");
  assert.deepEqual(await Promise.all(done), ["a", "b", "c", "d"]);
});

test("a delayed job starts after delayMs and is not counted in size meanwhile", async () => {
  const q = createQueue();
  let started = false;
  const p = q.add(() => { started = true; return 1; }, { delayMs: 100 });
  await advance(99);
  assert.equal(started, false);
  assert.equal(q.size, 0);
  await advance(1);
  assert.equal(started, true);
  assert.equal(await p, 1);
});

test("a delayed job joins the line when it becomes ready, not when it was added", async () => {
  const q = createQueue({ concurrency: 1 });
  const started = [];
  const a = deferred();
  q.add(() => { started.push("A"); return a.promise; });
  q.add(() => { started.push("B"); }, { delayMs: 50 });
  q.add(() => { started.push("C"); });
  await advance(60);
  assert.deepEqual(started, ["A"]);
  a.resolve();
  await advance(1);
  assert.deepEqual(started, ["A", "C", "B"]);
});

test("retries with exponential backoff: backoffMs, then 2x, then 4x", async () => {
  const q = createQueue({ retries: 3, backoffMs: 100 });
  const attempts = [];
  const p = q.add((attempt) => {
    attempts.push(attempt);
    if (attempt < 4) throw new Error(`fail ${attempt}`);
    return "ok";
  });
  await advance(0);
  assert.deepEqual(attempts, [1]);
  await advance(99);
  assert.deepEqual(attempts, [1]);
  await advance(1);
  assert.deepEqual(attempts, [1, 2]);
  await advance(199);
  assert.deepEqual(attempts, [1, 2]);
  await advance(1);
  assert.deepEqual(attempts, [1, 2, 3]);
  await advance(399);
  assert.deepEqual(attempts, [1, 2, 3]);
  await advance(1);
  assert.deepEqual(attempts, [1, 2, 3, 4]);
  assert.equal(await p, "ok");
});

test("rejects with the last error after retries + 1 attempts", async () => {
  const q = createQueue({ retries: 2, backoffMs: 10 });
  const attempts = [];
  const result = settle(q.add(async (attempt) => { attempts.push(attempt); throw new Error(`fail ${attempt}`); }));
  await advance(200);
  assert.deepEqual(attempts, [1, 2, 3]);
  const { error } = await result;
  assert.ok(error instanceof Error);
  assert.equal(error.message, "fail 3");
});

test("a synchronous throw counts as a failed attempt", async () => {
  const q = createQueue({ retries: 1, backoffMs: 10 });
  const p = q.add((attempt) => { if (attempt === 1) throw new Error("sync"); return "recovered"; });
  await advance(10);
  assert.equal(await p, "recovered");
});

test("a timed-out attempt fails with 'timed out' and frees its slot at once", async () => {
  const q = createQueue({ concurrency: 1, timeoutMs: 100 });
  let bStarted = false;
  const a = settle(q.add(() => new Promise(() => {})));
  q.add(() => { bStarted = true; });
  await advance(99);
  assert.equal(bStarted, false);
  await advance(1);
  assert.equal(bStarted, true);
  const { error } = await a;
  assert.match(String(error?.message), /timed out/);
});

test("a timed-out attempt can be retried", async () => {
  const q = createQueue({ retries: 1, backoffMs: 10, timeoutMs: 50 });
  const p = q.add((attempt) => (attempt === 1 ? new Promise(() => {}) : "second time"));
  await advance(60);
  assert.equal(await p, "second time");
});

test("a job backing off holds no slot, and rejoins at the back of the line", async () => {
  const q = createQueue({ concurrency: 1, retries: 1, backoffMs: 10 });
  const started = [];
  const b = deferred();
  q.add((attempt) => { started.push(`A${attempt}`); if (attempt === 1) throw new Error("x"); });
  q.add(() => { started.push("B"); return b.promise; });
  await advance(0);
  assert.deepEqual(started, ["A1", "B"]);
  await advance(5);
  q.add(() => { started.push("C"); });
  await advance(10);
  assert.deepEqual(started, ["A1", "B"]);
  b.resolve();
  await advance(1);
  assert.deepEqual(started, ["A1", "B", "C", "A2"]);
});

test("per-job options override the queue's", async () => {
  const q = createQueue({ retries: 5, backoffMs: 10 });
  let attempts = 0;
  const result = settle(q.add(() => { attempts++; throw new Error("no retries for me"); }, { retries: 0 }));
  await advance(500);
  assert.equal(attempts, 1);
  assert.equal((await result).error.message, "no retries for me");

  const slow = createQueue({ timeoutMs: 0 });
  const timed = settle(slow.add(() => new Promise(() => {}), { timeoutMs: 20 }));
  await advance(20);
  assert.match(String((await timed).error?.message), /timed out/);
});

test("onIdle resolves at once when idle, and waits for delayed and backing-off jobs", async () => {
  const q = createQueue({ retries: 1, backoffMs: 100 });
  let idle = false;
  q.onIdle().then(() => { idle = true; });
  await flush();
  assert.equal(idle, true);

  idle = false;
  q.add((attempt) => { if (attempt === 1) throw new Error("once"); });
  q.add(() => {}, { delayMs: 300 });
  q.onIdle().then(() => { idle = true; });
  await advance(150);
  assert.equal(idle, false, "a delayed job is still pending");
  await advance(149);
  assert.equal(idle, false);
  await advance(1);
  assert.equal(idle, true);
});

test("size counts only jobs waiting to start", async () => {
  const q = createQueue({ concurrency: 1 });
  const a = deferred();
  q.add(() => a.promise);
  q.add(() => {});
  q.add(() => {});
  q.add(() => {}, { delayMs: 1000 });
  await flush();
  assert.equal(q.running, 1);
  assert.equal(q.size, 2);
  a.resolve();
  await advance(1);
  assert.equal(q.running, 0);
  assert.equal(q.size, 0);
});
