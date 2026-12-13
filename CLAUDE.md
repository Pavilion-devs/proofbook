# Proofbook: working rules

Proofbook measures whether agent knowledge (a NewTv.Dev playbook, CLAUDE.md, AGENTS.md...) helps an agent pass hidden tests. Team Pavilion, NewTv.Dev Agent Online Hackathon (AGEN-Y866). The full plan, scope and experiment design are in [PLAN.md](PLAN.md): read it before starting work, and follow its Must → Should → Could order.

## Event rules (non-negotiable)

- **Broadcast.** Every session on this project is public in the event, start to end. Never pause or go private.
- **From scratch.** Write all code here, on stream. Open-source libraries are fine when added on stream. Never copy code from other teams (for example Rescuer).
- **Secrets.** Keys go in `.env` only (gitignored). Never put them in code, prompts, logs, test fixtures or commit messages. Commit `.env.example` with placeholder names only.

## Current phase: Miner → Forge → publish → report

The engine is done, and the 50 main runs are measured (see [RESULTS.md](RESULTS.md)). The order now, decided 2026-12-13 after the main runs:

1. Miner: failure-to-fix chains from transcripts.
2. Forge: a rewritten playbook, judged only on fresh runs, with its keep rule pre-registered before those runs.
3. `--publish` feedback to NewTv.Dev, for real runs only.
4. A deployed interactive HTML report with side-by-side transcript replay.

Engine fixes still come first whenever a run exposes a flaw in the instrument.

## How we work

- **Tests first.** For each piece, write the failing tests, then the code, then run the tests.
- **One commit per piece**, in the order PLAN.md gives. Commit only when its tests pass.
- **Explain design choices.** Give viewers one line saying why for each design choice.
- **Honest numbers.** Report raw counts next to every verdict. Never fake a result or tune hidden tests to a playbook. Write hidden tests from the task statement only, before reading the playbook.

## Adding a task pack (in this order)

1. Take only the NewTv.Dev playbook's id and title. Don't read its steps or pitfalls yet.
2. Write the task statement (`prompt`) from the title. Spell out every behaviour the hidden tests check; if a test checks something the prompt doesn't state, it's a trap, not a fair test.
3. Write the hidden tests, plus a reference solution in `test/fixtures/<id>/` (never inside the pack).
4. Prove the instrument with `test/real-packs.test.ts`: the starter fails and the reference passes. Then mutation-check a few plausible bugs; each must be caught or explained.
5. Commit, so git shows the hidden tests landed before the playbook was read. Only then fetch the playbook.
6. Pilot (3 `none` runs into `pilot.json`, never `results.json`). Keep tasks that pass 1 or 2 of 3.

Packs that need npm dependencies ship a `package-lock.json` and use `"setup": "npm ci ..."`, so every run gets identical versions.

## Stack

- TypeScript on **Node 22+** (we need built-ins such as `node:test` and `node:sqlite`). Use minimal dependencies.
- Layout: `src/tasks`, `src/knowledge`, `src/adapters`, `src/runner`, `src/grader`, `src/stats`, `src/miner`, `src/forge`, `src/report`, `src/newtv`.
- CLI: `npx proofbook run <task> --playbook <source> --reps N`.

## Child agents must never stream into the event

Every `claude -p` that Proofbook launches must run with the NewTv hook disabled. This is verified: a test run made no NewTv run record and wasn't broadcast.

```bash
claude -p --model haiku \
  --settings '{"disableAllHooks":true,"enabledPlugins":{"newtv@newtv":false}}' \
  --no-session-persistence --output-format json "<prompt>" < /dev/null
```

- `--settings` applies to that one process only and outranks the user's settings.
- `< /dev/null` avoids a 3-second wait for input.
- Don't use `--bare`: it only accepts `ANTHROPIC_API_KEY`, and this machine signs in with OAuth.
- Run each child in its own temp dir. Never run one in this repo, where it would read this file.

## Pitfalls we hit (don't repeat them)

- `--allowedTools` takes several values, so a prompt placed after it is swallowed as a tool name. Write `--allowedTools=A,B`.
- In `--output-format stream-json --verbose`, the `result` event is not always the last line. Find it by `type: "result"`.
- On Node 22, `node --test hidden/` tries to import the folder and always fails. Use a glob: `node --test "hidden/**/*.test.js"`.
- `node:test` sets `NODE_TEST_CONTEXT` in child processes. A nested `node --test` that inherits it always exits 0. Strip it from the env of every check command.
- Your shell may default to an older Node. This repo pins 22 in `.nvmrc`.
- A stream can hold several `result` events. If the agent's background task ends after its answer, Claude Code wakes it for a follow-up turn. `total_cost_usd` is cumulative (take the last), but `num_turns` and `duration_ms` cover one result only (add them up). Parsing only the last result once recorded a 21-turn run as 1 turn in 4 s.
- `--max-turns` still isn't an exact cut-off by `num_turns`: after the multi-result fix, one tight-pilot run still reported 15 turns under a 12-turn budget and finished normally.
- The safety check can refuse a command it can't parse, such as `${...}` inside an inline `node -e` script. Put scripts and commit messages in files.
