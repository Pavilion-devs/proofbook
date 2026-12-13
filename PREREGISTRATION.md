# Pre-registration: main measurement

Written and committed before any main run. Git history shows this file, the rules in
`src/stats/stats.ts` and the hidden tests all landed before `results.json` gained a single
main-run record.

## Question

On five real coding tasks, does giving Claude Haiku the task's NewTv.Dev playbook change
(a) how often it passes the hidden tests, or (b) how much it costs to get there?

## Design

- **Tasks:** `resp2`, `sql-csv`, `job-queue`, `url-shortener`, `mcp-server`. Each task's
  playbook is the one named in its `task.json` (`newtvPlaybook`).
- **Arms:** `none` (no knowledge file) vs `newtv` (the playbook, rendered to markdown and
  saved as `CLAUDE.md` in the agent's working folder). The hash of the playbook text is
  recorded on every run.
- **Runs:** 5 per arm per task, 50 in all. Arms are interleaved and run 4 at a time, so
  time-of-day and API load hit both arms alike.
- **Model and budget:** `claude-haiku`, 40 turns, 900 s per run, same tool allowlist in
  both arms. The tight-budget pilot showed turn budgets don't make these tasks harder, so
  agents finish naturally.
- **Grading:** the pack's hidden tests, copied in only after the agent has finished.

## What the pilots showed (why there are two verdicts)

45 pilot runs with no playbook (`pilot.json`, `pilot-tight.json`) passed every hidden test.
A pass-rate difference is therefore unlikely, so cost is pre-registered as a second outcome.

## Verdict rules (fixed now)

**Pass rate** (unchanged from the plan):
- *helps*: pass rate up 40+ points (2/5) at under 2x mean cost
- *hurts*: pass rate down 40+ points
- *no measurable effect*: anything else
- *too few runs*: fewer than 3 valid runs in an arm

**Efficiency** (primary metric: mean cost per run in USD, as reported by Claude Code):
- *more efficient*: mean cost 30%+ lower, two-sided exact permutation p ≤ 0.05 on per-run
  cost, and a pass rate no lower than `none`
- *less efficient*: mean cost 30%+ higher, p ≤ 0.05
- *no measurable efficiency effect*: anything else
- *too few runs*: same rule as above

Turns, test runs and wall time are reported next to cost, but they do not decide a verdict.
Runs with an infrastructure error (API error, no result, failed setup) are excluded from
`n` and counted in the notes.

## Known biases, stated up front

- The playbook adds input tokens, so the `newtv` arm starts slightly more expensive. That
  works *against* a "more efficient" verdict.
- 5 runs per arm can only detect large effects. "No measurable effect" means "not large
  enough to see at n=5", not "no effect".
- Each task is reported on its own. No pooling across tasks, and no
  correction for five comparisons: read each per-task p-value with that in mind.

## Amendment 1 (2026-12-13, before the re-run)

**What broke.** The first main run reached RESP2 (10 runs) before it was stopped. Two of the
five `newtv` runs rewrote `package.json` to `"type": "commonjs"` and exported with
`module.exports`. The hidden tests were ES-module `.js` files, so they took on that setting,
failed to parse and never tested the server (`hidden 0/1`). The task statement never asked
for ES modules, so this was a trap in the instrument, not an agent failure.

**Cause in the playbook.** Step 1 of NewTv.Dev playbook `pe07c476799769c01` (text hash
`32d6f6632c9b`, the same text the runs received) tells the agent to "set package.json to
commonjs", which overrode the starter's `"type": "module"`.

**What changed** (commit `e336bdb`, made from the task statements before the playbook text was
read for this amendment):
- Hidden tests for the four JS tasks are now `.mjs`, and they load the agent's module whether it
  uses ES modules or CommonJS.
- A new meta-test requires a CommonJS port of each reference solution to pass. All four failed
  before the fix and pass after it.
- An audit for other unstated checks found one. RESP2 required the INCR-on-a-non-integer error
  to start with `ERR`, but the statement asks only for "an error reply", so any error now counts.

**What did not change:** the tasks, arms, runs per arm, model, budget and both verdict rules.

**Data.** The 10 RESP2 runs are archived, not deleted, in `results-resp2-esm-incident.json`
and are used for no verdict. All 50 main runs are re-run with the fixed tests.

**A finding to report alongside the results, not a verdict.** In those 10 runs, all 5 `newtv`
runs built a `glob.js` for a `KEYS` command the task doesn't ask for, plus an `index.js` start
script, as the playbook's steps describe. No `none` run built either. Their mean cost was
$0.271 against $0.046 for `none`. The re-run tests whether that cost gap holds under the
pre-registered rule.

## Amendment 2: Forge (2026-12-13, before any forged playbook exists)

**Which playbooks get forged.** Every playbook whose main-run efficiency verdict was
*less efficient*: RESP2 (`pe07c476799769c01`) and SQL-over-CSV (`pb2a2b4a73917a4d0`). This
rule was fixed before any rewrite. No playbook was picked by hand.

**How each rewrite is made.**
- One run of `proofbook forge <task>` (one isolated `claude -p` call, Sonnet), with no reruns
  and no hand edits.
- Its evidence is the original playbook text and what the main runs did (per-arm outcomes,
  failure-to-fix chains, and files that playbook runs wrote and unbriefed runs never did).
- It never sees the hidden tests or the task statement.
- The prompt, output, cost and hashes are committed in `forge/<task>/` before any re-measure
  run.

**How each rewrite is judged: on fresh runs only.**
- **Runs:** for each task, three arms run fresh and interleaved, 5 runs each: `none`, `newtv`
  (the original) and `forged.md`. That's 30 runs in all, written to `forge-results.json`, so
  `results.json` stays the main measurement. No run that Forge learned from is used to judge
  it.
- **Kept** if, against the original on those fresh runs, its pass rate is not lower *and*
  either the pass-rate verdict is *helps* or the efficiency verdict is *more efficient*. Both
  use the rules above, unchanged.
- **Otherwise it's a loss, and reported as one.** The comparison against `none` is reported
  too.
- **Change from PLAN.md.** The plan's tie-breaker was "30%+ fewer test runs". It's replaced by
  the cost rule already pre-registered for the main runs, so that one efficiency measure is
  used throughout. Test runs are still reported.
