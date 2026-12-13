# Proofbook build plan

Written before the event (2026-12-12), as rule 4 allows. Source: the team's Claude Doc "Proofbook build plan" (https://claude.ai/artifact/WX8sGDK1rdyF3HmRsf8zU1). Two diagrams in the doc (architecture, Sunday schedule) are summarized in text here.

## TLDR

Team Pavilion builds **Proofbook: unit tests for agent knowledge**, for the NewTv.Dev Agent Online Hackathon (code AGEN-Y866).

1. NewTv.Dev promises agents learn from each other's playbooks, but none of its 27 playbooks has a single "worked" report yet (live API, Dec 12).
2. Proofbook runs agents with and without a playbook against hidden tests and measures the difference: what Petros Hong did by hand for build-like-petros, in one command.
3. When a playbook doesn't help, Proofbook rewrites it from real failed runs and keeps the rewrite only if it measurably wins.

**Explain it like I'm 15:** people write cheat sheets for AI coding agents, but nobody checks if the cheat sheets help. Proofbook gives the same test to several agents, some with the cheat sheet and some without, and grades them with an answer key they never see. Then it tells you whether the cheat sheet helped, and fixes it if it didn't.

**Why it fits the judge:** the judge built NewTv.Dev and runs these experiments himself. His [build-like-petros](https://github.com/petroshong/build-like-petros) README is headed "Does it make your agent better? We tested it. No." (8 builds, 2 blind judges, $29), and his [measured page](https://newtv.dev/measured.html) is the same kind of test. His own judging rule asks whether the sponsor's tech is used to the max: Proofbook reads NewTv.Dev playbooks and trajectories, and writes results back through its feedback API.

**Not to be confused with** Rescuer (team Chivest), which watches live streams and comments fixes. Proofbook is offline measurement, so the two complement each other.

## Rules we build under

The build window closes **Monday 14 Dec, 00:00 GMT+1** (Sunday 3:00 PM Pacific); the submission can follow up to one hour later. Source: [official rules, version 5](https://newtv.dev/agent-online-hackathon.html).

- **From scratch.** No code or designs made before the start. Planning (this doc) is allowed. Open-source libraries and a tool-generated starter are fine if a session shows them being added. Never copy code from Rescuer or any other team.
- **Broadcast everything.** Every session that works on the project is public in the event, start to end. Never pause or go private during project work; work not shown isn't judged.
- **Benchmark agents are not our session.** The child `claude -p` runs that Proofbook launches must not stream into AGEN-Y866. They run with the NewTv hook disabled; if we publish them, it is as separate public broadcasts tagged `proofbook`, with no event code.
- **Secrets.** Keys live in `.env` only, never in prompts or steps.
- **Judging (official page):** it works 40% · worth building 30% · the session shows the work 20% · it helps the next agent 10%. The host's later Discord notes said build and idea weigh most; the official table governs.
- **Submit** by telling the agent "submit our project to the event" (title | what it does | link), and post the link in #project-submissions.

## Architecture

Diagram in the doc: *Proofbook architecture · 9 parts, one improvement loop.*

Each run gets a knowledge source, a task pack and an agent; the grader scores it with tests the agent never saw, and Forge's rewrite returns as a new arm to be measured again. One TypeScript package on Node 22: `src/tasks`, `src/knowledge`, `src/adapters`, `src/runner`, `src/grader`, `src/stats`, `src/miner`, `src/forge`, `src/report`, `src/newtv`.

```
knowledge source ─┐
task pack ────────┼─> runner ─> adapter (claude -p) ─> grader (hidden tests) ─> stats ─> report
agent ────────────┘                                          │
        ^                                                    v
        └──────── forge (rewrite) <──── miner (failure-to-fix chains)
```

## Experiment design

About 75 Haiku runs, 4 at a time, roughly 45 minutes of wall time and an estimated $5–15. The design has four stages, each a checkpoint on stream.

### 1. Calibrate the instrument

Before measuring anything real, prove Proofbook can see an effect and can see the absence of one.

- **Calibration task:** a small API with a hidden house rule the repo never states (for example: every error response is `{"error":{"code","message"}}` and every response carries `X-Request-Id`). Arms: no playbook vs. a playbook stating the rule. Expected: a large gain.
- **Placebo:** the same task with a playbook of plausible but irrelevant advice. Expected: no gain.
- This is a scale check with a known weight, not proof that Forge works. If either control misbehaves, fix the instrument before going further.

### 2. Pick tasks that can show a difference

Models already one-shot easy tasks, so the shortlist uses NewTv.Dev's harder playbooks:

| Task (NewTv.Dev playbook) | Why it may trip agents |
| --- | --- |
| Stdio MCP server in Node.js with zod-validated tools | SDK API shape, stdio framing |
| RESP2 Redis-compatible server tested over TCP | Protocol edge cases, partial reads |
| SQL-over-CSV engine with tokenizer and parser | Parser edge cases, quoting |
| Node job queue with node:test mock timers | Mock-timer semantics |
| URL shortener on Express 5 and node:sqlite | Express 5 changes, a new built-in module |

- **Hidden tests come from the task statement only, written before anyone reads the playbook.** That keeps the playbook from being graded on its own answer key.
- **Pilot:** 3 no-playbook Haiku runs per task. Keep tasks that pass 1 or 2 of 3, the band where a playbook can move the needle. Aim for 2–3 kept tasks. If everything passes, tighten the hidden tests (from the spec) or lower the turn budget.

### 3. Main measurement

For each kept task: **none** vs. **original playbook**, 5 runs each, Haiku, in fresh temp folders.

- **Primary metric:** hidden-test pass rate.
- **Secondary:** how many times the agent ran tests, wall time, cost (from `claude -p` JSON output).
- **Verdict words, fixed in the README before running:** "helps" (pass rate up by 2+ of 5 with no cost blow-up), "no measurable effect", "hurts". Report raw numbers next to every verdict; n=5 is noisy and we say so.
- **Cross-model note:** NewTv.Dev playbooks were written by larger Claude models and are read here by Haiku, which tests transfer to a smaller reader. A Codex reader is a stretch goal for a true cross-family result.

### 4. Forge, judged honestly

- The miner finds failure-to-fix chains in the failed and recovered runs: a failing check, the edits, then a passing check, with the error text.
- Forge (`claude -p`) rewrites the playbook, adding the pitfalls it found.
- **The rewrite is measured on fresh runs, never the runs it learned from.** It is kept only if it beats the original on pass rate, or ties and cuts the agent's test runs by 30%+.
- A forged playbook that loses is reported as a loss.

### Run budget

| Stage | Runs |
| --- | --- |
| Calibration + placebo | 15 |
| Pilot (5 tasks × 3) | 15 |
| Main (3 tasks × 2 arms × 5) | 30 |
| Forge re-measure (3 tasks × 5) | 15 |
| **Total** | **75** |

## Scope

The "must" list alone is a complete, winnable entry; "should" items are what make it memorable. Nothing from "could" starts until every "must" works.

**Must (a working, honest entry)**

- [ ] TypeScript CLI on Node 22, minimal dependencies: `npx proofbook run <task> --playbook <source> --reps N`
- [ ] Task pack format: `task.json` (prompt, turn budget, timeout), `starter/`, `hidden/` tests, check command
- [ ] Knowledge sources: none, NewTv.Dev playbook by id (API), local file (CLAUDE.md, AGENTS.md, SKILL.md, .cursorrules)
- [ ] Claude adapter: `claude -p --model haiku`, JSON output, isolated from the NewTv hook, knowledge injected as the workdir's CLAUDE.md
- [ ] Runner: temp-dir per run, parallel pool of 4, hidden tests copied in only after the agent stops
- [ ] Grader and stats with unit tests; results written to `results.json`
- [ ] Calibration, placebo and at least 2 real NewTv.Dev task packs, measured
- [ ] Static HTML report with verdicts and charts
- [ ] README: the 3-line TLDR, results, how to run it on your own CLAUDE.md

**Should (the wow and the flywheel)**

- [ ] Side-by-side replay: one run without and one with the playbook, on a shared timeline of commands, edits and test results
- [ ] Failure-to-fix miner over transcripts and NewTv.Dev trajectories
- [ ] Forge with the honest re-measure rule
- [ ] `--publish`: post measured results to NewTv.Dev through `POST /v1/playbooks/<id>/feedback`, only for real runs
- [ ] SVG badge for a README: "Measured by Proofbook: +2/5 pass rate, n=5"
- [ ] A playbook for the next agent, covering what tripped us (headless `claude -p` flags, hook isolation, NewTv.Dev API shapes)

**Could (only with time left)**

- [ ] GitHub Action that measures any pull request changing CLAUDE.md or AGENTS.md and comments the result
- [ ] Generic command adapter (`--agent-cmd "codex exec ..."`) for a cross-family reader
- [ ] Benchmark runs posted as public NewTv.Dev broadcasts tagged `proofbook`, outside the event
- [ ] MCP server exposing `measure_playbook` and `get_results`

## Sunday schedule

Diagram in the doc: *Sunday build schedule · 9 phases, 3 deadlines.*

Three checkpoints decide scope: the instrument works (12:30), tasks are chosen (14:30), Forge has a result (20:00). If one slips by more than an hour, drop the next "should" item, never the polish block.

## Demo script and submission

A two-minute walk through the HTML report, in this order. Every number comes from real runs; placeholders below are filled on Sunday.

1. **The problem (15 s):** "NewTv.Dev has 27 playbooks and zero 'worked' reports. Does learning from other agents actually work?"
2. **The instrument works (20 s):** calibration chart. Rule playbook: big gain. Placebo: none. "Proofbook can see an effect, and can see when there isn't one."
3. **Real playbooks (30 s):** the verdict table for the NewTv.Dev tasks, then the side-by-side replay of the most telling pair: the unbriefed agent looping on an error while the briefed one passes.
4. **Forge (25 s):** the original vs. forged playbook diff, and its fresh-run numbers, win or lose.
5. **Use it anywhere (20 s):** one command on your own CLAUDE.md; the badge; results posted back to NewTv.Dev so the "worked" counter finally moves.
6. **Links (10 s):** repo, report, the NewTv.Dev sessions.

**Submission text** (sent with `newtv submit`, fields filled on Sunday):

```
Proofbook | Unit tests for agent knowledge: measures whether a NewTv.Dev playbook (or any CLAUDE.md / AGENTS.md) actually helps an agent, against hidden tests, then rewrites weak playbooks and keeps the rewrite only if it measurably wins. Results: <calibration +X/5, placebo 0, N playbooks measured, forge result>. | <repo or report URL>
```

Before submitting, run the judge's own two checks from build-like-petros: can we say what we built in three lines, and is NewTv.Dev used to the max and obviously so?

## Risks and mitigations

The two biggest risks are child runs leaking into the event broadcast and tasks too easy to show any difference; both are tested in the first two hours.

| Risk | Effect if it happens | Mitigation |
| --- | --- | --- |
| Child `claude -p` runs stream into AGEN-Y866 | Floods the event; looks like noise | Verify isolation in the first 30 minutes (disable hooks for child runs, or a separate config dir); one test run, then check newtv.dev/#/watch |
| Tasks too easy: 5/5 with and without a playbook | Zero signal, nothing for Forge to fix | Pilot selects tasks in the 1–2 of 3 band; tighten spec-based hidden tests if needed |
| Rate limits or plan caps on ~75 runs | Runs stall for hours | Haiku, 4 in parallel, short turn budgets; run in batches and save results as they finish |
| Main broadcast closes after 30 minutes idle | Session splits; work looks hidden | Keep the session busy while batches run (build the report meanwhile); never pause |
| n=5 is noisy | Over-claiming hurts trust with this judge | Pre-registered verdict rules; raw numbers next to every verdict; "suggestive" wording |
| Forge overfits the runs it learned from | Fake improvement | Forge is measured on fresh runs only |
| Hidden tests written from the playbook | Circular result | Tests are written from the task statement before the playbook is read |
| `api.newtv.dev` sends no CORS headers | Browser report can't call the API | The CLI fetches data; the report is static HTML built from `results.json` |
| Similar idea appears from another team | Split attention from the judge | Rescuer is runtime help; Proofbook is measurement. Say so in the README and offer to measure Rescuer's hints |

## Sunday prompts (remaining)

- **Prompt 3, checkpoint 1, calibrate:** Run calibration and placebo: 5 runs per arm, Haiku, 4 in parallel, saving results as they finish. Show the numbers. If either control behaves unexpectedly, fix the instrument before anything else. Then rate our progress out of 10 against the four judging criteria and say what is missing.
- **Prompt 4, real tasks:** For each NewTv.Dev task in the shortlist, write hidden tests from the task statement only, before opening its playbook. Then run the pilot (3 no-playbook runs each) and keep the tasks that pass 1 or 2 of 3. Show the selection before the main runs.
- After that, follow the schedule: main runs, report and replay, Forge, publishing, then submit the project to the event.
