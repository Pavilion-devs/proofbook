# Results: main measurement (2026-12-13)

Claude Haiku, 5 runs per arm, 40 turns, 900 s per run. Rules fixed beforehand in
[PREREGISTRATION.md](PREREGISTRATION.md), including Amendment 1. Raw data: `results.json`.
The numbers below come from `npx proofbook summary <task>`.

## Calibration: the instrument can see an effect

| Arm | Passed | Verdict vs `none` |
|---|---|---|
| `none` | 0/5 | |
| placebo (irrelevant advice of the same length) | 0/5 | no measurable effect (p=1.0) |
| rule (the house rule the hidden tests check) | 5/5 | **helps** (+100 points, p=0.008) |

## Five NewTv.Dev playbooks, each against no playbook

| Task | Playbook | none passed | newtv passed | Pass-rate verdict | Mean cost none → newtv | Cost change (p) | Efficiency verdict | Mean turns none → newtv |
|---|---|---|---|---|---|---|---|---|
| resp2 | `pe07c476799769c01` | 5/5 | 5/5 | no measurable effect | $0.038 → $0.249 | +554% (p=0.008) | **less efficient** | 17.4 → 36.6 |
| sql-csv | `pb2a2b4a73917a4d0` | 5/5 | 5/5 | no measurable effect | $0.036 → $0.047 | +31% (p=0.008) | **less efficient** (borderline size) | 7.8 → 18.4 |
| job-queue | `pc717a007ffe5b29a` | 5/5 | 5/5 | no measurable effect | $0.033 → $0.033 | +1% (p=0.944) | no measurable efficiency effect | 14.0 → 18.0 |
| url-shortener | `p881806d1d1c7c0e7` | 5/5 | 5/5 | no measurable effect | $0.024 → $0.027 | +13% (p=0.143) | no measurable efficiency effect | 15.6 → 19.2 |
| mcp-server | `pe823f4fcc3ae378d` | 5/5 | 5/5 | no measurable effect | $0.015 → $0.014 | −9% (p=0.460) | no measurable efficiency effect | 11.2 → 8.6 |

Each arm received exactly one playbook text. The hashes are `32d6f6632c9b`, `0d4559acfc2b`,
`cccdbd5b7587`, `b63fd6358190` and `45026b01984e`, in table order. The main runs cost
$2.58 in total.

## What this says

- **No playbook changed the pass rate.** On clearly specified tasks, Haiku passed all 50
  runs, with or without a playbook. "No measurable effect" means nothing large enough to see
  at n=5, so it doesn't prove there is no effect.
- **Two playbooks made the agent measurably more expensive. None made it cheaper.**
  - RESP2's playbook raised mean cost 6.5x, with every playbook run costing more than every
    run without it.
  - In the runs archived under Amendment 1, all 5 RESP2 playbook runs built a `glob.js` (for a
    `KEYS` command the task doesn't ask for) and an `index.js` start script, as the
    playbook's steps describe. No run without the playbook built either.
  - The playbook's step 1 also tells the agent to switch the project to CommonJS.
  - A playbook carries the scope of the project it was written from.
- **Five comparisons, no correction for multiple tests.** The two "less efficient" results
  have the smallest p-value possible at 5 vs 5 (0.008), so they would survive a
  Bonferroni correction (0.05 / 5 = 0.01).

## Instrument issues found and fixed during the run (all in git)

1. **The hidden tests depended on the module format** (Amendment 1, commit `e336bdb`).
   ES-module `.js` hidden tests broke on valid CommonJS solutions. The 10 affected runs are
   archived in `results-resp2-esm-incident.json`.
2. **Several `result` events in one run** (commit `04776ab`). A follow-up turn after a
   background task made one run look like 1 turn and 4 s. Its turns and time are corrected
   from its transcript and marked with a `correction` note. Its cost, and every verdict,
   were already right.
