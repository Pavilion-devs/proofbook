// Reference job queue, written to the task statement. Used only by
// Proofbook's meta-tests to prove the hidden tests are passable.
export function createQueue(options = {}) {
  const defaults = { concurrency: 1, retries: 0, backoffMs: 0, timeoutMs: 0, ...options };
  const ready = [];
  let running = 0;
  let pending = 0; // jobs not yet settled (waiting, delayed, backing off or running)
  let idleWaiters = [];

  const checkIdle = () => {
    if (pending === 0) { for (const resolve of idleWaiters) resolve(); idleWaiters = []; }
  };

  function pump() {
    while (running < defaults.concurrency && ready.length) start(ready.shift());
  }

  function start(job) {
    running++;
    job.attempt++;
    let finished = false;
    let timer;
    const finish = (ok, value) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      running--;
      if (ok) { pending--; job.resolve(value); }
      else if (job.attempt <= job.retries) {
        const wait = job.backoffMs * 2 ** (job.attempt - 1);
        setTimeout(() => { ready.push(job); pump(); }, wait);
      } else { pending--; job.reject(value); }
      pump();
      checkIdle();
    };
    if (job.timeoutMs > 0) {
      timer = setTimeout(() => finish(false, new Error(`job timed out after ${job.timeoutMs} ms`)), job.timeoutMs);
    }
    try {
      Promise.resolve(job.fn(job.attempt)).then((v) => finish(true, v), (e) => finish(false, e));
    } catch (e) {
      finish(false, e);
    }
  }

  return {
    add(fn, jobOptions = {}) {
      const o = { ...defaults, delayMs: 0, ...jobOptions };
      return new Promise((resolve, reject) => {
        const job = { fn, attempt: 0, retries: o.retries, backoffMs: o.backoffMs, timeoutMs: o.timeoutMs, resolve, reject };
        pending++;
        if (o.delayMs > 0) setTimeout(() => { ready.push(job); pump(); }, o.delayMs);
        else { ready.push(job); pump(); }
      });
    },
    get size() { return ready.length; },
    get running() { return running; },
    onIdle() {
      return new Promise((resolve) => { idleWaiters.push(resolve); checkIdle(); });
    },
  };
}
