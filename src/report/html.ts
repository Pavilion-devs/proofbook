// Render the report as one self-contained HTML file. Every view is static
// markup built here; client.js only routes, expands rows, copies and replays.
import { readFileSync } from "node:fs";
import type { ReportData, ArmView, Cmp, TaskView, ForgeView, RunRow } from "./data.ts";

const CSS = readFileSync(new URL("./style.css", import.meta.url), "utf8");
const CLIENT = readFileSync(new URL("./client.js", import.meta.url), "utf8");

const h = (s: unknown) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const usd = (x: number) => `$${x.toFixed(3)}`;
const pct = (c: number | null) => (c === null ? "n/a" : `${c > 0 ? "+" : c < 0 ? "−" : ""}${Math.abs(Math.round(c * 100))}%`);
const p3 = (p: number) => p.toFixed(3);
/** A p-value in plain words. It says how often luck alone makes a gap this big, not the chance the result is wrong. */
export function luck(p: number): string {
  if (p < 0.01) return "a gap this big would happen by luck less than 1% of the time";
  if (p <= 0.05) return `a gap this big would happen by luck about ${Math.round(p * 100)}% of the time`;
  return `gaps this big happen by luck ${Math.round(p * 100)}% of the time, so this is not a real difference`;
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const k = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

const NAMES: Record<string, string> = { resp2: "RESP2 server", "sql-csv": "SQL over CSV", "job-queue": "Job queue", "url-shortener": "URL shortener", "mcp-server": "MCP server" };
export const ARM: Record<string, string> = { none: "No playbook", newtv: "Original NewTv playbook", "forged.md": "Forged v2", placebo: "Placebo note", rule: "House rule" };
const ARM_ORDER = ["none", "placebo", "rule", "newtv", "forged.md"];
const name = (id: string) => NAMES[id] ?? id;
const efficiencyWord = (c: Cmp) => (c.efficiency === "less efficient" ? "Costs more" : c.efficiency === "more efficient" ? "Costs less" : "No measurable effect");

const ICON = {
  arrow: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4"/></svg>`,
  play: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5v9l7-4.5z" fill="currentColor" stroke="none"/></svg>`,
  chevron: `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4 2l4 4-4 4"/></svg>`,
  check: `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6.5l2.5 2.5L10 3.5"/></svg>`,
  dot: (cls: string) => `<svg viewBox="0 0 10 10" aria-hidden="true"><circle class="${cls}" cx="5" cy="5" r="4"/></svg>`,
};

// Dot plots on a log cost axis; PAD keeps the $0.01 tick and its dots inside the frame.
interface DotRow { label?: string; costs: number[]; cls: "d-none" | "d-pb" | "d-hurt" | "d-win" }
function dotPlot(rows: DotRow[], hiCost: number, o: { width?: number; labelW?: number; caption: string }): string {
  const W = o.width ?? 320, PAD = 22, LW = o.labelW ?? 0, rowH = LW ? 24 : 18, top = 10;
  const lo = Math.log(0.01), hi = Math.log(hiCost);
  const x = (c: number) => LW + PAD + ((Math.log(Math.max(c, 0.01)) - lo) / (hi - lo)) * (W - LW - 2 * PAD);
  const H = top + rows.length * rowH + 16;
  const ticks = [0.01, 0.03, 0.1, 0.3].filter((v) => v <= hiCost).map((v) =>
    `<line class="tick" x1="${x(v).toFixed(1)}" x2="${x(v).toFixed(1)}" y1="2" y2="${H - 16}"/><text class="tick-l" x="${x(v).toFixed(1)}" y="${H - 3}">$${v}</text>`).join("");
  const body = rows.map((r, ri) => {
    const y = top + ri * rowH + rowH / 2 - 2;
    const label = r.label ? `<text class="row-l" x="0" y="${y + 4}">${h(r.label)}</text>` : "";
    const sorted = [...r.costs].sort((a, b) => a - b);
    return label + sorted.map((c, i) => `<circle class="${r.cls}" cx="${x(c).toFixed(1)}" cy="${y + (i % 2 ? 3 : -3)}" r="4.5"><title>${usd(c)}</title></circle>`).join("");
  }).join("");
  return `<svg class="dots" viewBox="0 0 ${W} ${H}" width="${W}" role="img" aria-label="${h(o.caption)}">${ticks}${body}</svg>`;
}
const caption = (rows: Array<{ name: string; costs: number[] }>) => `Cost per run, ${rows.map((r) => `${r.name}: ${r.costs.map(usd).join(", ")}`).join("; ")}`;

function cover(d: ReportData, hiCost: number): string {
  const resp2 = d.tasks.find((t) => t.id === "resp2");
  const fresh = d.forge.find((f) => f.task === "resp2");
  const costlier = d.tasks.filter((t) => t.comparison.efficiency === "less efficient");
  const maxRatio = Math.max(...d.tasks.map((t) => t.arms.newtv.meanCost / t.arms.none.meanCost));
  const words = ["no", "one", "two", "three", "four", "five"];
  const allPassed = d.totals.mainPassed === d.totals.mainRuns;
  const rule = d.calibration.arms.find((a) => a.arm === "rule"), none = d.calibration.arms.find((a) => a.arm === "none"), placebo = d.calibration.arms.find((a) => a.arm === "placebo");
  const ruleCmp = d.calibration.vsNone.find((c) => c.treatment === "rule");
  const teaserRows = fresh ? [
    { label: "No playbook", costs: fresh.arms.none.costs, cls: "d-none" as const },
    { label: "Original playbook", costs: fresh.arms.newtv.costs, cls: "d-hurt" as const },
    { label: "Our rewrite", costs: fresh.arms["forged.md"].costs, cls: "d-win" as const },
  ] : [];
  const allSame = allPassed ? "The agent passed every time either way" : `The agent passed ${d.totals.mainPassed} of ${d.totals.mainRuns} runs`;
  return `<div class="cover view" id="cover" data-view="cover">
  <header class="cover-top"><a class="brand" href="#/">Proofbook</a><nav class="top-links" aria-label="Site"><a href="#/verdicts">Results</a><a href="setup/">Setup</a><a href="architecture/">Architecture</a></nav></header>
  <main id="main-cover">
  <section class="hero" aria-labelledby="h-cover">
    <h1 id="h-cover"><span>Does your AI agent's playbook actually help?</span> <span class="cont">Proofbook checks.</span></h1>
    <p class="lede">It gives a coding agent the same task twice: once with your playbook (a CLAUDE.md, an AGENTS.md or a NewTv.Dev playbook) and once without. Then it grades both with tests the agent never sees. You find out if the playbook helped, and what it cost.</p>
    <ol class="how">
      <li><strong>Same task, twice.</strong> Five runs with your playbook, five without.</li>
      <li><strong>Hidden tests grade every run.</strong> The agent never sees them, so it can't game them.</li>
      <li><strong>You get a plain answer.</strong> Helps, hurts or makes no difference, and what it cost.</li>
    </ol>
    <div class="ctas">
      <a class="btn primary" href="setup/">Test your own playbook ${ICON.arrow}</a>
      <a class="btn" href="#/replay?play">${ICON.play} Watch RESP2 Replay</a>
    </div>
  </section>
  <section class="result" aria-labelledby="h-result">
    <h2 id="h-result"><span>We tested ${d.tasks.length === 5 ? "five" : d.tasks.length} NewTv.Dev playbooks.</span> <span class="cont">${allSame}, but ${words[costlier.length] ?? costlier.length} of them made it spend up to ${maxRatio.toFixed(1)} times more.</span></h2>
    <dl class="stats">
      <div><dt>Runs that passed, with or without a playbook</dt><dd><span class="big num" data-count="${d.totals.mainPassed}" data-format="ratio" data-den="${d.totals.mainRuns}">${d.totals.mainPassed}/${d.totals.mainRuns}</span></dd><dd class="note">Same result either way. Claude Haiku, ${d.totals.tasks} tasks.</dd></div>
      ${resp2 ? `<div><dt>Extra cost with the RESP2 playbook</dt><dd><span class="big num hurt" data-count="${Math.round((resp2.comparison.costChange ?? 0) * 100)}" data-format="pct">${pct(resp2.comparison.costChange)}</span></dd><dd class="note"><span class="num">${usd(resp2.arms.newtv.meanCost)}</span> a run instead of <span class="num">${usd(resp2.arms.none.meanCost)}</span>. ${cap(luck(resp2.comparison.costP))} (p = <span class="num">${p3(resp2.comparison.costP)}</span>).</dd></div>` : ""}
      ${fresh ? `<div><dt>Cost cut by our rewrite of that playbook</dt><dd><span class="big num win" data-count="${Math.round((fresh.vsOriginal.costChange ?? 0) * 100)}" data-format="pct">${pct(fresh.vsOriginal.costChange)}</span></dd><dd class="note"><span class="num">${usd(fresh.arms["forged.md"].meanCost)}</span> a run instead of <span class="num">${usd(fresh.arms.newtv.meanCost)}</span>, on new runs (p = <span class="num">${p3(fresh.vsOriginal.costP)}</span>).</dd></div>` : ""}
    </dl>
    ${fresh ? `<div class="teaser">
      <p><strong>Each dot is one run of the same task.</strong> All ${fresh.arms.none.n + fresh.arms.newtv.n + fresh.arms["forged.md"].n} passed. Our rewrite brought the cost down, but not all the way to no playbook.</p>
      ${dotPlot(teaserRows, hiCost, { width: 460, labelW: 128, caption: caption(teaserRows.map((r) => ({ name: r.label, costs: r.costs }))) })}
    </div>` : ""}
    ${none && rule && placebo && ruleCmp ? `<p class="lede small">Can Proofbook tell when a playbook does help? We checked on a task with a known answer first. A note telling the agent the rule the hidden tests check took it from <span class="num">${none.passes}/${none.n}</span> passes to <span class="num">${rule.passes}/${rule.n}</span>. A note of the same length with nothing useful in it stayed at <span class="num">${placebo.passes}/${placebo.n}</span>.</p>` : ""}
    <div class="ctas"><a class="btn" href="#/verdicts">Open Lab Workbench ${ICON.arrow}</a></div>
  </section>
  </main>
  <footer class="cover-foot">Team Pavilion, NewTv.Dev Agent Online Hackathon. Built ${h(d.generatedAt.slice(0, 10))} from the committed result files. The workbench shows every run behind these numbers.</footer>
</div>`;
}

const sidebar = (d: ReportData) => `<aside class="side" id="side">
  <div class="side-head"><a class="brand" href="#/">Proofbook</a><button class="chip-btn menu-btn" type="button" id="menuBtn" aria-expanded="false" aria-controls="sideNav">Menu</button></div>
  <a class="back" href="#/">← Cover</a>
  <nav id="sideNav" aria-label="Workbench">
    <a href="#/verdicts" data-nav="verdicts">Overview and verdicts</a>
    <a href="#/replay" data-nav="replay">Side-by-side replay</a>
    <a href="#/forge" data-nav="forge">Forge lab</a>
    <a href="#/calibration" data-nav="calibration">Calibration</a>
    <a href="#/method" data-nav="method">CLI, badge and method</a>
    <a href="setup/">Setup guide</a>
    <a href="architecture/">Architecture</a>
  </nav>
  <div class="side-foot">
    <button class="chip-btn" type="button" id="themeBtn" aria-pressed="false">Dark theme</button>
    <span>${d.totals.allRuns} graded runs and ${d.totals.rewrites} rewrites cost <span class="num">$${d.totals.spendUsd.toFixed(2)}</span>, pilots not counted.</span>
  </div>
</aside>`;

function runsTable(rows: RunRow[]): string {
  return `<div class="mini"><table><thead><tr><th scope="col">Arm</th><th scope="col">Run</th><th scope="col" class="r">Hidden tests</th><th scope="col" class="r">Cost</th><th scope="col" class="r">Turns</th><th scope="col" class="r">Test runs</th><th scope="col" class="r">Time</th></tr></thead><tbody>${
    [...rows].sort((a, b) => ARM_ORDER.indexOf(a.arm) - ARM_ORDER.indexOf(b.arm) || a.rep - b.rep).map((r) => `<tr id="run-${h(r.id)}"><td>${h(ARM[r.arm] ?? r.arm)}</td><td class="num">#${r.rep}</td><td class="r num ${r.passed ? "pass-y" : "pass-n"}">${h(r.hidden)}${r.passed ? "" : " failed"}</td><td class="r num">${usd(r.cost)}</td><td class="r num">${r.turns}</td><td class="r num">${r.testRuns}</td><td class="r num">${r.durationS}s</td></tr>`).join("")
  }</tbody></table></div>`;
}

function tokensTable(arms: ArmView[]): string {
  return `<div class="mini"><table><thead><tr><th scope="col">Mean per run</th>${arms.map((a) => `<th scope="col" class="r">${h(ARM[a.arm] ?? a.arm)}</th>`).join("")}</tr></thead><tbody>${
    ([["Output tokens", "output"], ["of which thinking", "thinking"], ["Cache writes", "cacheWrite"], ["Cache reads", "cacheRead"]] as const)
      .map(([label, key]) => `<tr><th scope="row">${label}</th>${arms.map((a) => `<td class="r num">${a.tokenRuns ? k(a.tokens[key]) : "n/a"}</td>`).join("")}</tr>`).join("")
  }<tr><th scope="row">Cost</th>${arms.map((a) => `<td class="r num">${usd(a.meanCost)}</td>`).join("")}</tr></tbody></table></div>`;
}

function verdicts(d: ReportData, hiCost: number): string {
  const fb = new Map((d.feedback?.feedback ?? []).map((f) => [f.id, f]));
  const rows = d.tasks.map((t) => {
    const c = t.comparison, hurt = c.efficiency === "less efficient";
    const plot = dotPlot([{ costs: t.arms.none.costs, cls: "d-none" }, { costs: t.arms.newtv.costs, cls: hurt ? "d-hurt" : "d-pb" }], hiCost,
      { width: 300, caption: caption([{ name: "no playbook", costs: t.arms.none.costs }, { name: "playbook", costs: t.arms.newtv.costs }]) });
    const f = t.playbook ? fb.get(t.playbook) : undefined;
    return `<tr class="row" data-task="${h(t.id)}">
      <th scope="row"><button class="row-toggle" type="button" aria-expanded="false" aria-controls="detail-${h(t.id)}">${ICON.chevron}${h(name(t.id))}</button><span class="pb">${h(t.playbook ?? "")}</span></th>
      <td class="r num">${t.arms.none.passes}/${t.arms.none.n} <span class="muted">vs</span> ${t.arms.newtv.passes}/${t.arms.newtv.n}</td>
      <td>${plot}</td>
      <td class="r num ${hurt ? "hurt" : ""}">${pct(c.costChange)}<span class="p">p = ${p3(c.costP)}</span></td>
      <td class="r num">${t.arms.none.meanTurns} → ${t.arms.newtv.meanTurns}</td>
      <td><span class="verdict-word ${hurt ? "hurt" : ""}">${efficiencyWord(c)}</span><span class="p">pass rate: ${h(c.verdict)}</span></td>
    </tr>
    <tr class="detail" id="detail-${h(t.id)}" hidden><td colspan="6"><div class="detail-grid">
      <div><h4>${h(t.title)}</h4>${runsTable(t.runs)}</div>
      <div class="stack">
        <div><h4>Where the cost went</h4>${tokensTable([t.arms.none, t.arms.newtv])}</div>
        <div><h4>Playbook ${h(t.playbook ?? "")}</h4>
          ${t.leaks.length ? `<p class="muted" style="margin:0 0 6px;font-size:14px">Files written in most playbook runs and in no run without it:</p><ul class="files">${t.leaks.map((l) => `<li>${h(l.file)} <span class="muted">(${l.treatmentRuns}/${l.of} runs)</span></li>`).join("")}</ul>` : `<p class="muted" style="margin:0;font-size:14px">No files outside the task's scope.</p>`}
          ${f ? `<p style="margin:12px 0 0;font-size:14px"><span class="muted">Rated on NewTv.Dev as ${f.worked ? "worked" : "did not work"}:</span> ${h(f.note)}</p>` : ""}
        </div>
      </div>
    </div></td></tr>`;
  }).join("");
  return `<section class="view" data-view="verdicts" aria-labelledby="h-verdicts">
  <div class="view-head"><h2 id="h-verdicts">Overview and verdicts</h2><p>Each row is one NewTv.Dev playbook. We ran the agent 5 times with it and 5 times without, on the same task. All ${d.totals.mainRuns} runs passed, so what changed was the cost. Select a row to see its runs.</p><p class="small">The rule, fixed before the runs: a cost change counts if it is 30% or more and p is 0.05 or less. p is how often luck alone would make a gap that big.</p></div>
  <div class="legend" aria-hidden="true"><span>${ICON.dot("d-none")} No playbook</span><span>${ICON.dot("d-pb")} With the NewTv playbook</span><span>${ICON.dot("d-hurt")} With the playbook, costs more</span><span class="mono">Cost axis is logarithmic</span></div>
  <div class="table-wrap"><table class="verdicts"><thead><tr><th scope="col">Task and playbook</th><th scope="col" class="r">Passed<br>none vs playbook</th><th scope="col">Cost per run</th><th scope="col" class="r">Cost change</th><th scope="col" class="r">Turns</th><th scope="col">Verdict</th></tr></thead><tbody>${rows}</tbody></table></div>
</section>`;
}

const replayView = () => `<section class="view" data-view="replay" aria-labelledby="h-replay">
  <div class="view-head"><h2 id="h-replay">Side-by-side replay</h2><p id="replayLede">Three real runs of the same task, side by side. Each mark is one thing the agent did. Green means its tests passed, red means they failed, amber means it worked on files the task never asked for.</p></div>
  <div class="deck">
    <div class="deck-bar">
      <div class="seg" role="group" aria-label="Experiment"><button class="chip-btn" type="button" data-set="resp2" aria-pressed="true">RESP2</button><button class="chip-btn" type="button" data-set="calibration" aria-pressed="false">Calibration</button></div>
      <div class="transport" role="group" aria-label="Replay controls">
        <button type="button" id="rStart" aria-label="Back to start"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3h1.6v10H3zM13 3 6 8l7 5z"/></svg></button>
        <button type="button" id="rBack" aria-label="One turn back"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M11 3 5 8l6 5z"/></svg></button>
        <button type="button" id="rPlay" class="play" aria-label="Play"><svg viewBox="0 0 16 16" aria-hidden="true"><path id="rPlayIcon" d="M5 3v10l8-5z"/></svg></button>
        <button type="button" id="rFwd" aria-label="One turn forward"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m5 3 6 5-6 5z"/></svg></button>
        <button type="button" id="rSpeed" class="chip-btn" aria-label="Playback speed">1×</button>
        <label class="scrub"><span class="sr">Turn</span><input id="rScrub" type="range" min="0" value="0" step="1"></label>
        <output id="turnOut" for="rScrub">turn 0</output>
      </div>
    </div>
    <div class="lanes" id="lanes"></div>
    <p class="deck-note">Cost so far is the run's final cost split by its token use up to that turn. <span class="k k-test-ok"><i></i>test run passed</span><span class="k k-test-fail"><i></i>test run failed</span><span class="k k-leak"><i></i>file outside the task's scope</span><span class="k k-edit"><i></i>edit</span><span class="k k-other"><i></i>read or command</span><span class="k k-test-fail"><b></b>failure starts</span><span class="k k-test-ok"><b></b>fixed</span></p>
  </div>
</section>`;

function forgeView(d: ReportData, hiCost: number): string {
  const card = (f: ForgeView) => {
    const rows = [
      { label: "No playbook", costs: f.arms.none.costs, cls: "d-none" as const },
      { label: "Original playbook", costs: f.arms.newtv.costs, cls: "d-hurt" as const },
      { label: "Forged v2", costs: f.arms["forged.md"].costs, cls: "d-win" as const },
    ];
    const stillCostlier = f.vsNone.efficiency === "less efficient";
    return `<article class="card forge-card" aria-labelledby="h-forge-${h(f.task)}">
      <div class="forge-top">
        <div>
          <h3 id="h-forge-${h(f.task)}">${h(name(f.task))}</h3>
          <p class="muted" style="margin:6px 0 0;font-size:15px">Playbook <span class="mono">${h(f.playbook ?? "")}</span>, rewritten once by ${h(f.meta.model)} for <span class="num">${usd(f.meta.costUsd)}</span> from the mined failure-to-fix chains. Sha <span class="mono">${h(f.meta.sourceSha)}</span> → <span class="mono">${h(f.meta.forgedSha)}</span>.</p>
          <dl class="figures">
            <div><dt>Forged vs original</dt><dd class="win">${pct(f.vsOriginal.costChange)}</dd><dd class="p">p = ${p3(f.vsOriginal.costP)}, ${h(f.vsOriginal.efficiency)}</dd></div>
            <div><dt>Forged vs no playbook</dt><dd class="${stillCostlier ? "hurt" : ""}">${pct(f.vsNone.costChange)}</dd><dd class="p">p = ${p3(f.vsNone.costP)}, ${h(f.vsNone.efficiency)}</dd></div>
          </dl>
          <p style="margin:16px 0 0">${f.kept ? `<span class="kept">${ICON.check}Kept under the pre-registered rule</span>` : `<span class="hurt">Not kept under the pre-registered rule</span>`}<span class="muted" style="font-size:14px"> ${f.arms["forged.md"].passes}/${f.arms["forged.md"].n} passed vs ${f.arms.newtv.passes}/${f.arms.newtv.n} for the original. ${stillCostlier ? "It still costs more than no playbook at all." : "It costs about the same as no playbook."}</span></p>
        </div>
        <div>${dotPlot(rows, hiCost, { width: 460, labelW: 128, caption: caption(rows.map((r) => ({ name: r.label, costs: r.costs }))) })}
          <p class="muted" style="font-size:13px;margin:6px 0 0">Fresh, interleaved runs, 5 per arm. Mean ${usd(f.arms.none.meanCost)} / ${usd(f.arms.newtv.meanCost)} / ${usd(f.arms["forged.md"].meanCost)}.</p></div>
      </div>
      <details${f.task === "resp2" ? " open" : ""}><summary>Original vs forged playbook, line by line</summary>
        <div class="diff" role="region" aria-label="Playbook diff for ${h(name(f.task))}" tabindex="0">${f.diff.map((l) => `<div class="${l.op}" data-g="${l.op === "del" ? "−" : l.op === "add" ? "+" : ""}">${h(l.text) || " "}</div>`).join("")}</div>
        <div class="diff-legend"><span class="l-del">removed from the original</span><span class="l-add">added or reworded in the rewrite</span></div>
      </details>
      ${f.task === "resp2" ? `<details><summary>Where the cost went, in tokens</summary>${tokensTable([f.arms.none, f.arms.newtv, f.arms["forged.md"]])}<p class="muted" style="font-size:14px;max-width:72ch">${h(d.tokenNote)}</p></details>` : ""}
    </article>`;
  };
  const inc = d.incident;
  return `<section class="view" data-view="forge" aria-labelledby="h-forge">
  <div class="view-head"><h2 id="h-forge">Forge lab</h2><p>We rewrote the two playbooks that cost more, using what went wrong in their own runs (never the hidden tests), then tested each rewrite again on new runs. The rule for keeping a rewrite was written down before those runs.</p></div>
  ${d.forge.map(card).join("")}
  ${inc ? `<div class="block"><h3>The archived incident</h3><p>${h(inc.note)}</p>${runsTable(inc.runs)}</div>` : ""}
</section>`;
}

function calibrationView(d: ReportData): string {
  const c = d.calibration;
  const cmpFor = (arm: string) => c.vsNone.find((x) => x.treatment === arm);
  return `<section class="view" data-view="calibration" aria-labelledby="h-cal">
  <div class="view-head"><h2 id="h-cal">Calibration</h2><p>Before trusting the results, we checked Proofbook on a case with a known answer. The hidden tests check a rule the task never mentions. A note that states the rule should help; a note of the same length with nothing useful in it should not.</p></div>
  <div class="cal">${c.arms.map((a) => {
    const x = cmpFor(a.arm);
    return `<div><h3>${h(ARM[a.arm] ?? a.arm)}</h3><span class="big num ${a.passes === a.n ? "win" : ""}">${a.passes}/${a.n}</span><p class="note" style="margin:8px 0 0">${x ? `vs none: p = <span class="num">${p3(x.pValue)}</span>, ${h(x.verdict)}` : "the baseline"}</p>
      <div class="squares" role="img" aria-label="Hidden tests passed per run: ${a.hiddenPassed.map((p) => `${p} of ${a.hiddenTotal}`).join(", ")}">${a.hiddenPassed.map((p) => `<span class="sq ${p === a.hiddenTotal ? "full" : ""}">${p}/${a.hiddenTotal}</span>`).join("")}</div></div>`;
  }).join("")}</div>
  <div class="block"><h3>What each arm was told</h3><p>The two notes are the same length. Only one says what the hidden tests check.</p>
    <div class="texts">${["placebo", "rule"].filter((a) => c.knowledge[a]).map((a) => `<div><p class="paper-title">${h(ARM[a])}</p><pre class="paper">${h(c.knowledge[a])}</pre></div>`).join("")}</div></div>
</section>`;
}

/** Just enough markdown for PREREGISTRATION.md: headings, lists, paragraphs, code and bold. */
function markdown(src: string): string {
  const inline = (s: string) => h(s).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
  const out: string[] = [];
  let list: "ul" | "ol" | null = null, para: string[] = [];
  const flush = () => { if (para.length) out.push(`<p>${inline(para.join(" "))}</p>`); para = []; };
  const close = () => { if (list) out.push(`</${list}>`); list = null; };
  for (const line of src.split("\n")) {
    const hd = /^(#{1,4})\s+(.*)$/.exec(line), li = /^\s*(?:[-*]|(\d+)\.)\s+(.*)$/.exec(line);
    if (hd) { flush(); close(); const lvl = Math.min(hd[1].length + 1, 4); out.push(`<h${lvl}>${inline(hd[2])}</h${lvl}>`); }
    else if (li) { flush(); const want = li[1] ? "ol" : "ul"; if (list !== want) { close(); out.push(`<${want}>`); list = want; } out.push(`<li>${inline(li[2])}</li>`); }
    else if (!line.trim()) { flush(); close(); }
    else if (list && /^\s+/.test(line)) out[out.length - 1] = out[out.length - 1].replace(/<\/li>$/, ` ${inline(line.trim())}</li>`);
    else { close(); para.push(line.trim()); }
  }
  flush(); close();
  return out.join("\n");
}

function methodView(d: ReportData): string {
  const amendments = [...d.preregistration.matchAll(/^##\s+(Amendment[^\n]*)$/gm)].map((m) => m[1]);
  const cmd = (text: string, prose = false) => `<div class="cmd${prose ? " prose" : ""}"><code>${h(text)}</code><button class="chip-btn" type="button" data-copy="${h(text)}">Copy</button></div>`;
  return `<section class="view" data-view="method" aria-labelledby="h-method">
  <div class="view-head"><h2 id="h-method">CLI, badge and method</h2><p>The commands, the badges, and the rules we fixed before running. For step-by-step setup, see the <a href="setup/">setup page</a>.</p></div>
  <div class="block" style="margin-top:0"><h3>Measure your own playbook</h3><p>From a clone of the Proofbook repo, with Node 22 or later and a signed-in Claude Code CLI. Any CLAUDE.md, AGENTS.md or NewTv.Dev playbook id works as the source.</p>
    ${cmd("npx proofbook run resp2 --playbook ./CLAUDE.md --reps 5")}
    ${cmd("npx proofbook summary resp2")}
    ${cmd("npx proofbook report --out docs/index.html")}
  </div>
  <div class="block"><h3>Tell your agent</h3><p>Paste this into Claude Code inside the repo.</p>
    ${cmd("Measure my CLAUDE.md with Proofbook: run npx proofbook run resp2 --playbook ./CLAUDE.md --reps 5, then tell me the pass rate and mean cost with and without it, with the p-values and raw counts.", true)}
  </div>
  <div class="block"><h3>Badges</h3><p>One per measured playbook, for a README. Copy the SVG and save it next to the playbook.</p>
    <div class="card badges">${d.tasks.map((t) => `<div class="badge-row"><span>${t.badge.svg}</span><span class="mono">${h(name(t.id))}, ${h(t.playbook ?? "")}</span><button class="chip-btn" type="button" data-copy="${h(t.badge.svg)}">Copy SVG</button></div>`).join("")}</div>
  </div>
  ${d.feedback ? `<div class="block"><h3>Feedback sent to NewTv.Dev</h3><p>Posted ${h(d.feedback.postedAt)} via ${h(d.feedback.via)}. Counts are the playbook's totals right after posting.</p>
    <div class="table-wrap"><table><thead><tr><th scope="col">Playbook</th><th scope="col">Rated</th><th scope="col">Note sent</th><th scope="col" class="r">Totals after</th></tr></thead><tbody>${d.feedback.feedback.map((f) => `<tr><td class="num">${h(f.id)}</td><td>${f.worked ? `<span class="win">worked</span>` : `<span class="hurt">did not work</span>`}</td><td style="font-size:14px">${h(f.note)}</td><td class="r num">${f.countsAfterPosting ? `${f.countsAfterPosting.worked} worked, ${f.countsAfterPosting.failed} not` : ""}</td></tr>`).join("")}</tbody></table></div></div>` : ""}
  <div class="block"><h3>Rules written before the runs</h3><p>The verdict rules, the main design and both amendments were committed before the runs they govern, with dates.</p>
    ${amendments.length ? `<ul class="amends">${amendments.map((a) => `<li>${h(a)}</li>`).join("")}</ul>` : ""}
    <details><summary>Read the full pre-registration</summary><div class="card doc">${markdown(d.preregistration)}</div></details>
  </div>
</section>`;
}

const notFound = () => `<section class="view notfound" data-view="404" aria-labelledby="h-404"><h2 id="h-404">There's no page at this address.</h2><p class="muted">The report has a cover and five workbench views.</p><p><a class="btn primary" href="#/verdicts">Go to the verdicts ${ICON.arrow}</a></p></section>`;

const FAVICON = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#141413"/><path d="M9 17l5 5 9-12" fill="none" stroke="#F9F8F4" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`)}`;

/** JSON inside a script element: escape < so no text can close the element. */
const LS = new RegExp(String.fromCharCode(0x2028), "g"), PS = new RegExp(String.fromCharCode(0x2029), "g");
const embed = (d: ReportData) => JSON.stringify(d).replace(/</g, "\\u003c").replace(LS, "\\u2028").replace(PS, "\\u2029");

export function renderReport(d: ReportData): string {
  const costs = [...d.tasks.flatMap((t) => [...t.arms.none.costs, ...t.arms.newtv.costs]), ...d.forge.flatMap((f) => Object.values(f.arms).flatMap((a) => a.costs))];
  const hiCost = Math.max(0.4, Math.max(0, ...costs) * 1.15);
  const description = `Proofbook measured ${d.tasks.length} NewTv.Dev playbooks against hidden tests: ${d.totals.mainPassed}/${d.totals.mainRuns} runs passed either way, and the cost per run is the difference.`;
  return `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Proofbook: does your AI agent's playbook actually help?</title>
<meta name="description" content="${h(description)}">
<meta property="og:title" content="Proofbook: does your AI agent's playbook actually help?">
<meta property="og:description" content="${h(description)}">
<meta name="theme-color" content="#F9F8F4" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0B0C0E" media="(prefers-color-scheme: dark)">
<link rel="icon" href="${FAVICON}">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Newsreader:opsz,wght@6..72,500;6..72,600&family=IBM+Plex+Sans:wght@400;500;600&family=JetBrains+Mono:wght@400;500;600&display=swap">
<style>${CSS}</style>
<script>try{if(localStorage.getItem("proofbook-theme")==="dark")document.documentElement.dataset.theme="dark"}catch(e){}</script>
</head>
<body>
<a class="skip" href="#content">Skip to content</a>
${cover(d, hiCost)}
<div class="bench" id="bench" hidden>
${sidebar(d)}
<main class="content" id="content" tabindex="-1">
${verdicts(d, hiCost)}
${replayView()}
${forgeView(d, hiCost)}
${calibrationView(d)}
${methodView(d)}
${notFound()}
</main>
</div>
<div class="toast" id="toast" role="status" aria-live="polite"></div>
<script id="data" type="application/json">${embed(d)}</script>
<script>${CLIENT}</script>
</body>
</html>
`;
}
