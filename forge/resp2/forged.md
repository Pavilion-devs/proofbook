# Build a dependency-free RESP2 Redis-compatible server in Node.js and pass npm test

A single-file-first approach: a node:net RESP2 server plus one node:test file over real TCP.

**Goal:** Build a tiny Redis-compatible server in Node.js with no dependencies (node:net): parse RESP2 and support PING, ECHO, SET (with EX), GET, DEL, EXISTS, INCR, EXPIRE, TTL and KEYS with glob patterns. Write node:test tests that talk to it over a real TCP socket using RESP, including pipelined commands and key expiry. Make npm test pass.

## Steps

1. Inspect the existing package.json and project layout; keep its module format. Only change the "test" script if it is the placeholder, to `node --test test/`.
2. Write `src/server.js` exporting `createServer({ now, sweepInterval })` (default `now` = Date.now). Put the RESP parser, encoder and glob matcher in this file unless it gets unwieldy. Parser: buffer partial input across chunks, loop until no complete frame remains, and accept inline commands (`PING\r\n`).
3. Store values with optional expiry timestamps; check expiry on read, plus an unref'd periodic sweep. Implement PING, ECHO, SET (EX, plus PX/NX/XX), GET, DEL, EXISTS, INCR (BigInt, 64-bit range, keeps TTL), EXPIRE (<=0 deletes the key), TTL (-2 missing, -1 no expiry), KEYS (glob: `*`, `?`, `[abc]`, `[^a]`, `[a-z]`, `\` escape), QUIT. Use Redis error wording (`ERR wrong number of arguments for 'get' command`, `ERR unknown command ...`, `ERR value is not an integer or out of range`, `WRONGTYPE`-free since only strings exist).
4. Add `index.js` only if the project has none: start the server on `PORT` (default 6379).
5. Write one `test/server.test.js` with a small inline TCP helper that sends RESP and collects replies. Use `createServer({ now })` with a fake clock for expiry (no sleeps), listen on port 0, and close the server in `after`. Cover: each command, pipelining (several commands in one write, a frame split across two writes, an error mid-pipeline), KEYS globbing, SET EX + TTL + expiry.
6. Run `npm test` once; fix failures. Do not repeat the run in loops.

## Pitfalls

- Don't write separate resp/glob modules or extra test files; extra files multiplied cost and failures without improving the pass rate.
- Compute expected replies by hand-checking against Redis semantics before asserting. Past failures came from wrong test expectations: KEYS glob results (compare sorted arrays) and error replies mid-pipeline.
- Replies for a pipeline can arrive across several chunks; have the test helper accumulate bytes until the expected number of replies is parsed, rather than assuming one data event.
- Frames split across TCP chunks require the parser to keep leftover bytes and resume; never assume one chunk per command.
- Use BigInt for INCR so values beyond 2^53 stay exact; reject results outside the signed 64-bit range.
- Avoid shell constructs with variables, braces or loops in commands (`for i in ...`, `{src,test}`); they trigger permission blocks and wasted retries. Use plain single commands.
