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
