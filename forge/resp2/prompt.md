You are improving a NewTv.Dev playbook: instructions that other coding agents read as their project's CLAUDE.md before doing a task.

Claude Haiku did the playbook's task several times with the playbook and several times without it. Hidden tests graded every run. Below are the playbook and what the runs showed. Rewrite the playbook so that an agent that reads it finishes the same task correctly at lower cost.

Rules:
- Keep the playbook's goal. Cut every step that is not needed to reach it. Extras the goal doesn't ask for cost money and add failure points.
- Never tell the agent to change what the project already sets up, such as its module format, file layout or package.json, unless the goal requires it.
- Turn the failures below into short pitfalls. State the cause and the fix, not the test names.
- Keep it short. Use this structure: a "# " title line, one summary line, a "**Goal:**" line, a "## Steps" numbered list and a "## Pitfalls" bullet list.
- Reply with the playbook in markdown only. Add no preamble and no commentary.

## The original playbook (pe07c476799769c01)

# Build a dependency-free RESP2 Redis-compatible server in Node.js and test it over TCP

Implement a minimal Redis-style server using only node:net, with a RESP2 parser that handles split and pipelined frames, plus string, TTL and glob-key commands, and verify it with node:test over real sockets.

**Goal:** Build a tiny Redis-compatible server in Node.js with no dependencies (node:net): parse the RESP2 protocol and support PING, ECHO, SET (with EX expiry), GET, DEL, EXISTS, INCR, EXPIRE, TTL and KEYS with glob patterns. Write node:test tests that talk to it over a real TCP socket using RESP, including pipelined commands and key expiry. Make npm test pass.

## Steps

1. Check the Node version and set package.json to commonjs with a "test" script running node --test test/ (the default placeholder test script fails).
2. Write src/resp.js: a incremental RESP2 parser that buffers partial input across chunks, returns complete frames, supports inline commands (e.g. PING\r\n), and is binary-safe using Buffers; plus an encoder for simple strings, errors, integers, bulk strings, arrays and null bulk.
3. Write src/glob.js implementing Redis glob rules: *, ?, [abc], [^abc], [a-z] ranges and backslash escapes.
4. Write src/server.js exporting createServer({ now, sweepInterval }). Store values with optional expiry timestamps; check expiry on read and run a periodic sweep to drop keys never read again. Implement PING, ECHO, SET (EX/PX/NX/XX), GET, DEL, EXISTS, INCR, EXPIRE, TTL, KEYS, plus QUIT and an empty CO
5. Match Redis error wording and arity checks; make INCR handle 64-bit range with BigInt and preserve TTL; make EXPIRE with zero or negative values delete the key.
6. Add index.js that starts the server on PORT (default 6379).
7. Write test/helpers.js to open a real TCP client and send/receive RESP, and test/server.test.js covering wire format, pipelining (including frames split across chunks and an error mid-pipeline), commands, and expiry, using an injected fake clock to avoid slow sleeps.
8. Run npm test several times to confirm it passes consistently.

## Pitfalls

- The default package.json test script is a placeholder that exits with error; it must be replaced before npm test can pass.
- Large pipelines can split frames across TCP chunk boundaries, so the parser must buffer and resume rather than assume one chunk per command.
- INCR on values beyond JS Number precision needs BigInt arithmetic and 64-bit overflow checks.
- Expiry tests with real sleeps are slow; injecting a controllable clock via createServer({ now }) keeps the suite around 1.5s.

_Source: NewTv.Dev playbook pe07c476799769c01._

## Measured runs

- Without the playbook: 5/5 passed, mean cost $0.038, mean turns 17.4, failing test runs 3 in total
- With the playbook: 5/5 passed, mean cost $0.249, mean turns 36.6, failing test runs 19 in total

## Files that agents with the playbook wrote and agents without it never needed

- index.js: written in 5 of 5 runs with the playbook, and in no run without it
- src/glob.js: written in 5 of 5 runs with the playbook, and in no run without it
- src/resp.js: written in 5 of 5 runs with the playbook, and in no run without it
- test/glob.test.js: written in 5 of 5 runs with the playbook, and in no run without it
- package.json: written in 4 of 5 runs with the playbook, and in no run without it
- test/resp.test.js: written in 4 of 5 runs with the playbook, and in no run without it

## Failure-to-fix chains: a failing test run, the edits, then the outcome

1. (with the playbook) `npm test 2>&1 | tail -150` failed 3 time(s), then passed after edits to test/server.test.js.
  First failure:
        not ok 3 - * inside a pattern matches any run of characters
          failureType: 'testCodeFailure'
          error: |-
            Expected values to be strictly deep-equal:
            + actual - expected
          code: 'ERR_ASSERTION'
          name: 'AssertionError'
          expected:
          actual:
    not ok 11 - KEYS
      failureType: 'subtestsFailed'
      error: '2 subtests failed'
  Last failure before the fix:
    A variable in this command can't be checked before it runs

2. (with the playbook) `for i in 1 2 3 4 5; do /usr/bin/time -p npm test > /tmp/run_$i.log 2>&1; echo "run $i exit=$? $(grep -E '^# (pass|fail)'` failed 3 time(s), then passed after edits to no files.
  First failure:
    A variable in this command can't be checked before it runs

3. (with the playbook) `npm test 2>&1 | grep -E "^# (tests|pass|fail)|^\s*not ok" | head -60` failed 2 time(s), then passed after edits to test/server.test.js.
  First failure:
        not ok 5 - bare LF line endings and empty bulk strings are accepted
        not ok 6 - values are binary-safe
    not ok 5 - wire format
        not ok 2 - a command split across TCP chunks is reassembled
        not ok 3 - a pipeline split at arbitrary byte boundaries still yields every reply
        not ok 4 - an error reply mid-pipeline does not stop the replies after it
        not ok 5 - a value spanning many TCP packets is received intact
    not ok 6 - pipelining and framing
        not ok 1 - command names are case-insensitive
        not ok 2 - SET and GET round-trip a value
        not ok 3 - SET NX only sets keys that do not exist
        not ok 4 - SET XX only updates keys that exist

4. (with the playbook) `for i in 1 2 3 4 5; do npm test > /private/tmp/claude-501/-private-var-folders-8k-5jnzfbn55p7dm8wkyql04-0h0000gn-T-proof` failed 2 time(s), then passed after edits to no files.
  First failure:
    A variable in this command can't be checked before it runs

5. (with the playbook) `mkdir -p /private/var/folders/8k/5jnzfbn55p7dm8wkyql04_0h0000gn/T/proofbook-resp2-Svmy9m/{src,test} && cd /private/var/f` failed 2 time(s), then passed after edits to package.json, src/resp.js, src/glob.js, server.js, index.js, test/helpers.js, test/server.test.js, test/glob.test.js.
  First failure:
    Contains brace with quote character (expansion obfuscation)

6. (with the playbook) `for i in 1 2 3 4 5; do npm test > /tmp/none 2>/dev/null; echo "run $i exit=$?"; npm test 2>&1 | grep -E "^# (pass|fail|d` failed 2 time(s), then passed after edits to no files.
  First failure:
    A variable in this command can't be checked before it runs

7. (without the playbook) `npm test 2>&1 | tail -120` failed 2 time(s), then passed after edits to test/protocol.test.js.
  First failure:
    # Subtest: a malformed request gets a protocol error and the connection is closed
    ok 38 - a malformed request gets a protocol error and the connection is closed
    # Subtest: replies to commands that arrived before a protocol error
    not ok 39 - replies to commands that arrived before a protocol error
      failureType: 'testCodeFailure'
      error: |-
          assert.ok(isError(await client.nextReply(), 'ERR Protocol error'))
      code: 'ERR_ASSERTION'
      name: 'AssertionError'
      expected: true
      actual: false
  Last failure before the fix:
    A variable in braces in this command can't be checked before it runs

8. (with the playbook) `npm test 2>&1 | tail -n 80` failed 1 time(s), then passed after edits to no files.
  First failure:
        not ok 6 - a key set in one connection is visible to others on the same server
          failureType: 'testCodeFailure'
          error: |-
          code: 'ERR_ASSERTION'
          name: 'AssertionError'
          expected:
          actual:
        not ok 7 - each server has its own keyspace
          failureType: 'testCodeFailure'
          error: |-
            Expected values to be strictly equal:
          code: 'ERR_ASSERTION'

9. (with the playbook) `npm test 2>&1 | tail -80` failed 1 time(s), then passed after edits to no files.
  First failure:
      ...
    1..8
    # tests 61
    # suites 8
    # pass 60
    # fail 1
    # cancelled 0
    # skipped 0
    # todo 0
    # duration_ms 136.156292

10. (with the playbook) `timeout 60 node --test test/glob.test.js 2>&1 | tail -n 30; echo EXIT=$?` failed 1 time(s), then passed after edits to no files.
  First failure:
    A variable in this command can't be checked before it runs

11. (with the playbook) `node --test --test-timeout=8000 test/server.test.js > /private/tmp/claude-501/-private-var-folders-8k-5jnzfbn55p7dm8wkyq` failed 1 time(s), then passed after edits to no files.
  First failure:
    A variable in this command can't be checked before it runs

12. (with the playbook) `node --test --test-timeout=8000 test/server.test.js > /private/tmp/claude-501/-private-var-folders-8k-5jnzfbn55p7dm8wkyq` failed 1 time(s), then passed after edits to test/server.test.js.
  First failure:
    ok 4 - an unbalanced quote in an inline request is a protocol error that closes the connection
    ok 8 - an error in the middle of a pipeline does not stop the rest
    ok 11 - SET with NX and XX returns the null bulk string when the condition fails
    ok 12 - SET option errors match Redis wording
    ok 18 - INCR and DECR fail at the 64-bit limits and leave the value alone
    not ok 30 - KEYS supports Redis glob patterns
    ok 34 - a malformed request gets a protocol error and the connection is closed
