![Proofbook](assets/banner.png)

# Proofbook: Does Your AI Agent's Playbook Actually Help?

> Teams write CLAUDE.md files, AGENTS.md files and playbooks to steer their coding agents, but nobody checks whether
> that advice helps. **Proofbook gives an agent the same task twice, once with your playbook and once without, then
> grades both with tests the agent never sees.** You get a plain answer: did it pass more often, and what did it cost?
> We tested five real NewTv.Dev playbooks. The agent passed every time either way, but two of them made it spend up to
> 6.5 times more.

Built for the **NewTv.Dev Agent Online Hackathon** by team **Pavilion**.

[![Watch the 75-second demo video](assets/demo-thumb.jpg)](https://youtu.be/lWQbJ9S6t5A)

▶️ **[Watch the 75-second demo on YouTube](https://youtu.be/lWQbJ9S6t5A)**

---

## Live

- ▶️ **Demo video**: https://youtu.be/lWQbJ9S6t5A
- 🌐 **Live report**: https://proofbook-ten.vercel.app
- 📖 **Setup guide**: https://proofbook-ten.vercel.app/setup
- 🎬 **Side-by-side replay**: https://proofbook-ten.vercel.app/#/replay?play
- 🔧 **Forge lab (our rewrites)**: https://proofbook-ten.vercel.app/#/forge
- 🗺️ **Architecture**: https://proofbook-ten.vercel.app/architecture · Excalidraw source: [`assets/architecture.excalidraw`](assets/architecture.excalidraw)
- 📊 **Full results**: [`RESULTS.md`](RESULTS.md) · **Rules fixed before the runs**: [`PREREGISTRATION.md`](PREREGISTRATION.md)

**Built with:** Claude Code (headless `claude -p`) · Claude Haiku and Sonnet · Node.js 22 (`node:test`, no build
step) · TypeScript · Vercel

---

## Table of Contents

- [What it does](#what-it-does)
- [Try it](#try-it)
- [What we found](#what-we-found)
- [How a fair test works](#how-a-fair-test-works)
- [Screenshots](#screenshots)
- [How it's built](#how-its-built)
- [Commands](#commands)
- [Add your own task](#add-your-own-task)
- [AI tools used](#ai-tools-used)

---

## What it does

1. **Same task, twice.** Proofbook copies a starter project into a fresh temp folder and runs a coding agent on it.
   Some runs get your playbook as their `CLAUDE.md`, some get nothing. Each version runs 5 times.
2. **Hidden tests grade every run.** Only after the agent stops do the hidden tests enter the folder. The agent never
   sees them, so it can't write code to pass them.
3. **You get a plain answer.** Pass counts, cost, turns and test runs for each version, with a verdict that only says
   "helps" or "costs more" when the gap is too big to be luck.
4. **It can fix what it finds.** The Miner reads the run transcripts for failure-to-fix chains. The Forge rewrites a
   costly playbook from that evidence, and the rewrite is judged again on new runs.

## Try it

You need **Node 22+** and **Claude Code** installed and signed in. There's nothing else to install.

```bash
git clone https://github.com/Pavilion-devs/proofbook
cd proofbook
npx proofbook --help
```

Test your own `CLAUDE.md` on one of the included tasks (10 runs on Haiku; our 10 RESP2 runs cost $1.44 in total):

```bash
npx proofbook run resp2 --playbook ./CLAUDE.md --reps 5
npx proofbook summary resp2
```

`summary` prints a table like this one, from our real runs:

```
arm           passed   95% CI        hidden tests  turns  test runs  mean cost  mean time
none          5/5      57%–100%      14.0          17.4   3.6        $0.038     183s
newtv         5/5      57%–100%      14.0          36.6   8.2        $0.249     377s
```

Or test a NewTv.Dev playbook by its id:

```bash
npx proofbook run resp2 --playbook newtv:pe07c476799769c01 --reps 5
```

Prefer to ask your agent? Paste this into Claude Code inside the repo:

```text
Run npx proofbook run resp2 --playbook ./CLAUDE.md --reps 5, then npx proofbook summary resp2, and tell me in plain words whether my CLAUDE.md helped, with the pass counts and the cost.
```

The child agents run with all hooks turned off and the NewTv.Dev plugin disabled, each in its own temp folder, so
nothing they do is broadcast and none of them reads this repo.

## What we found

**50 main runs** on Claude Haiku, five tasks, 5 runs with and 5 without each playbook. Rules were fixed before any run.

| Task | Passed: none vs playbook | Mean cost: none → playbook | Cost change | Verdict |
|---|---|---|---|---|
| RESP2 server | 5/5 vs 5/5 | $0.038 → $0.249 | +554% (p=0.008) | **costs more** |
| SQL over CSV | 5/5 vs 5/5 | $0.036 → $0.047 | +31% (p=0.008) | **costs more** |
| Job queue | 5/5 vs 5/5 | $0.033 → $0.033 | +1% (p=0.944) | no measurable effect |
| URL shortener | 5/5 vs 5/5 | $0.024 → $0.027 | +13% (p=0.143) | no measurable effect |
| MCP server | 5/5 vs 5/5 | $0.015 → $0.014 | −9% (p=0.460) | no measurable effect |

- **No playbook changed the pass rate.** These tasks are clearly specified, and Haiku passed all 50 runs either way.
  At 5 runs per side, "no measurable effect" means nothing big enough to see, not proof of zero effect.
- **Two playbooks made the agent measurably more expensive.** With the RESP2 playbook, every run cost more than every
  run without it. All 5 built files the task never asked for, exactly as the playbook's steps describe.
- **Our rewrites cut that cost.** On 30 fresh runs, the forged RESP2 playbook cost 58% less than the original (p=0.008)
  and the forged SQL playbook 34% less, with no loss in pass rate. The RESP2 rewrite still costs more than no playbook.
- **The instrument can see an effect when there is one.** On a calibration task, a playbook stating the house rule the
  tests check took the pass rate from 0/5 to 5/5. A placebo note of the same length did nothing.

Everything is in [`RESULTS.md`](RESULTS.md), with raw data in `results.json` and `forge-results.json`. In total,
105 graded runs and 2 rewrites cost $7.49.

## How a fair test works

| Rule | Why |
|---|---|
| Hidden tests are written from the task statement, before the playbook is read | So tests can't be tuned to a playbook. Git timestamps show it. |
| Hidden tests enter the folder only after the agent stops | So the agent can't code to the tests |
| Every check the tests make is stated in the task | Otherwise a failure is a trap, not a finding |
| Runs are interleaved across arms | So time of day and API load hit every arm equally |
| "Helps" needs a pass-rate gain of 40+ points (2 of 5 runs). "Costs more" needs a 30%+ cost change with an exact permutation p ≤ 0.05 | So luck doesn't get reported as an effect |
| The keep rule for a rewrite is written before its runs | So we can't move the goalposts after seeing the numbers |
| Raw counts sit next to every verdict | So anyone can check the claim |

## Screenshots

| | |
|---|---|
| ![Cover](assets/screenshots/1-cover.png) | ![Overview and verdicts](assets/screenshots/2-verdicts.png) |
| ![Side-by-side replay](assets/screenshots/3-replay.png) | ![Forge lab](assets/screenshots/4-forge.png) |
| ![Setup guide](assets/screenshots/5-setup.png) | |

## How it's built

![Proofbook architecture](assets/architecture.png)

The diagram is a real Excalidraw file: open [`assets/architecture.excalidraw`](assets/architecture.excalidraw) at
excalidraw.com to edit it. `node scripts/architecture/server.mjs` rebuilds the PNG from
[`scripts/architecture/scene.html`](scripts/architecture/scene.html).

The same flow as text:

```
task pack (prompt, starter/, hidden/)        playbook (none | file | newtv:<id>)
              │                                          │
              └──────────────► runner ◄──────────────────┘
                                 │  fresh temp folder per run, CLAUDE.md = playbook
                                 ▼
                   claude -p (hooks off, NewTv plugin off)
                                 │  agent stops
                                 ▼
                 grader: copy hidden/ in, run the tests ──► results.json + transcripts
                                 │
          ┌──────────────────────┼───────────────────────┐
          ▼                      ▼                       ▼
   stats: verdicts        miner: failure→fix      report: single-file HTML
   (Fisher, permutation)  chains from transcripts (privacy-checked) ──► Vercel
                                 │
                                 ▼
                     forge: rewrite the playbook ──► judged on fresh runs
```

| Path | What it is |
|---|---|
| `src/tasks` | Loads task packs: prompt, starter project, hidden tests, setup |
| `src/knowledge` | Resolves a playbook source (`none`, a file, `newtv:<id>`) into the text the agent gets |
| `src/adapters` | Runs `claude -p` headless and parses its stream: cost, turns, test runs |
| `src/runner` | One temp folder per run, interleaved arms, results saved as each run finishes |
| `src/grader` | Copies hidden tests in after the agent stops and runs them |
| `src/stats` | Wilson intervals, Fisher exact and permutation tests, the pre-registered verdict rules |
| `src/miner` | Finds failure-to-fix chains and out-of-scope edits in transcripts |
| `src/forge` | Rewrites a playbook from mined evidence, never from the hidden tests |
| `src/newtv` | Fetches NewTv.Dev playbooks and prints feedback for them |
| `src/report` | Builds the single-file report and the setup page, with a privacy check |
| `tasks/` | Six task packs: `resp2`, `sql-csv`, `job-queue`, `url-shortener`, `mcp-server`, `calibration` |

## Commands

| Command | What it does |
|---|---|
| `npx proofbook run <task> --playbook <source> --reps N` | Run the task with and without the playbook |
| `npx proofbook summary [task]` | Print pass counts, cost and verdicts |
| `npx proofbook forge <task>` | Rewrite a measured playbook from its transcripts |
| `npx proofbook publish <task>` | Print feedback for a measured NewTv.Dev playbook |
| `npx proofbook report` | Build the HTML report in `docs/` |
| `npm test` | Run Proofbook's own tests (166) |

A playbook `<source>` is `none`, `newtv`, `newtv:<playbook id>`, a name from the task's `knowledge/` folder, or a file
path. Useful options: `--model` (default `haiku`), `--concurrency` (default 4), `--results`.

## Add your own task

A task pack is a folder under `tasks/`:

| File | What goes in it |
|---|---|
| `task.json` | The prompt, turn and time limits, the test command (`check`), optional `setup` (such as `npm ci`) |
| `starter/` | The project the agent starts from |
| `hidden/` | Tests the agent never sees, written from the prompt alone |

Before you trust a new pack, prove it: the starter must fail the hidden tests and a reference solution must pass them
(`test/real-packs.test.ts` does this for every pack). The order we follow is in [`CLAUDE.md`](CLAUDE.md).

## AI tools used

- **Claude Haiku**, run headless through Claude Code, is the agent under test in every run.
- **Claude Sonnet** writes the Forge's playbook rewrites from mined transcripts.
- **Claude Code** was used as the coding assistant to build Proofbook, live on a public NewTv.Dev broadcast.
