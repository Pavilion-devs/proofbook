// The /setup page: a short, conventional docs page with copyable commands.
// Same tokens as the report, so it reads as one site.
import { readFileSync } from "node:fs";

const CSS = readFileSync(new URL("./style.css", import.meta.url), "utf8");
const h = (s: unknown) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export interface SetupInput {
  /** Public repo URL, or null while the repo is not public (then no clone link is shown). */
  repoUrl: string | null;
  /** Real `proofbook summary` output, shown as the sample result. */
  sampleSummary: string;
  minCost: number;
  maxCost: number;
  tasks?: Array<{ id: string; title: string }>;
  /** Pixel size of the architecture PNG; the diagram is shown only when it exists. */
  arch?: ArchSize | null;
}

export interface ArchSize { width: number; height: number }

const ARCH_ALT = "Proofbook architecture: inputs (task pack, playbook, run settings) feed a runner that runs Claude Code headless in a fresh folder and grades it with hidden tests; an analysis layer turns run records into pre-registered verdicts, mines transcripts and forges rewrites; outputs are NewTv.Dev feedback, the report and the CLI.";

const navLinks = (active: "setup" | "architecture") =>
  `<a href="../#/verdicts">Results</a>` +
  (active === "setup" ? `<a href="#doc" aria-current="page">Setup</a>` : `<a href="../setup/">Setup</a>`) +
  (active === "architecture" ? `<a href="#doc" aria-current="page">Architecture</a>` : `<a href="../architecture/">Architecture</a>`);

const cmd = (text: string, prose = false) =>
  `<div class="cmd${prose ? " prose" : ""}"><code>${h(text)}</code><button class="chip-btn" type="button" data-copy="${h(text)}">Copy</button></div>`;

const SECTIONS: Array<[string, string]> = [
  ["how", "How it works"], ["need", "What you need"], ["get", "Get Proofbook"], ["run", "Test your playbook"], ["read", "Read the result"],
  ["newtv", "Use a NewTv.Dev playbook"], ["tasks", "Pick a task"], ["report", "Make a report and badge"],
  ["agent", "Ask your agent"], ["private", "What stays private"],
];

const DOCS_CSS = `
.docs-top{display:flex;align-items:center;justify-content:space-between;max-width:1200px;margin:0 auto;padding:var(--s4) var(--s5)}
.docs-top a{min-height:44px;display:inline-flex;align-items:center}
.docs{display:grid;grid-template-columns:220px minmax(0,1fr);gap:var(--s7);max-width:1200px;margin:0 auto;padding:var(--s5) var(--s5) var(--s8)}
.toc{position:sticky;top:var(--s5);align-self:start;display:flex;flex-direction:column;gap:2px;font-size:15px}
.toc a{display:flex;align-items:center;min-height:40px;padding:0 var(--s3);border-radius:var(--r-sm);color:var(--muted);text-decoration:none}
.toc a:hover{color:var(--text);background:var(--surface-2)}
.toc p{margin:0 0 var(--s2) var(--s3);font-weight:600;font-size:14px}
.doc-body{max-width:760px;min-width:0}
.doc-body h1{font-size:clamp(34px,4vw,46px);max-width:none}
.doc-body>p.intro{font-size:19px;color:var(--muted);margin:var(--s4) 0 0;max-width:60ch}
.doc-body section{padding-top:var(--s7)}
.doc-body h2{font-size:26px;margin-bottom:var(--s3)}
.doc-body p,.doc-body li{color:var(--muted);max-width:68ch}
.doc-body p strong,.doc-body li strong{color:var(--text);font-weight:600}
.doc-body ul{padding-left:20px}.doc-body li+li{margin-top:6px}
.doc-body .cmd{margin:var(--s3) 0}
.sample{margin:var(--s3) 0;padding:var(--s4);border-radius:var(--r-md);background:var(--term-bg);color:var(--term-text);font:12.5px/1.6 var(--mono);overflow-x:auto;white-space:pre}
.arch{margin:var(--s4) 0 0}
.arch img{display:block;width:100%;height:auto;border:1px solid var(--line);border-radius:var(--r-md);background:#fff}
.arch figcaption{margin-top:var(--s2);font-size:15px;color:var(--muted)}
.arch-page{max-width:1240px;margin:0 auto;padding:var(--s4) var(--s5) var(--s8)}
.arch-page h1{font-size:clamp(34px,4vw,46px);max-width:none}
.arch-page .intro{font-size:19px;color:var(--muted);margin:var(--s4) 0 0;max-width:64ch}
.arch-page h2{font-size:26px;margin:var(--s7) 0 var(--s3)}
.arch-page li{color:var(--muted);max-width:72ch}.arch-page li+li{margin-top:6px}.arch-page li strong{color:var(--text);font-weight:600}
.dl{display:flex;flex-wrap:wrap;gap:var(--s3);margin-top:var(--s4)}
.dl a{min-height:44px;display:inline-flex;align-items:center;padding:0 var(--s4);border:1px solid var(--line);border-radius:var(--r-md);background:var(--surface);color:var(--text);text-decoration:none;font-weight:500}
.dl a:hover{border-color:var(--text)}
@media (max-width:860px){.arch-page{padding:var(--s3) var(--s4) var(--s8)}}
.callout{margin:var(--s3) 0;padding:var(--s4);border:1px solid var(--line);border-radius:var(--r-md);background:var(--surface);color:var(--text)}
.doc-body table{font-size:15px}
.doc-body td code{white-space:nowrap}
.doc-foot{margin-top:var(--s8);color:var(--muted);font-size:14px}.doc-foot a{min-height:44px;display:inline-flex;align-items:center}
@media (max-width:860px){.docs{grid-template-columns:1fr;gap:var(--s4);padding:var(--s3) var(--s4) var(--s8)}.toc{position:static;flex-direction:row;flex-wrap:wrap;gap:4px}.toc p{width:100%}.toc a{min-height:44px;border:1px solid var(--line)}.docs-top{padding:var(--s3) var(--s4)}}
`;

const COPY_JS = `(function(){
  try{if(localStorage.getItem("proofbook-theme")==="dark")document.documentElement.dataset.theme="dark"}catch(e){}
  var t=document.getElementById("toast"),timer;
  document.addEventListener("click",function(e){
    var b=e.target.closest("[data-copy]");if(!b)return;
    var show=function(m){t.textContent=m;t.classList.add("show");clearTimeout(timer);timer=setTimeout(function(){t.classList.remove("show")},1600)};
    if(!navigator.clipboard){show("Copy is not available here: select the text instead");return}
    navigator.clipboard.writeText(b.getAttribute("data-copy")).then(function(){var w=b.textContent;b.textContent="Copied";show("Copied to the clipboard");setTimeout(function(){b.textContent=w},1400)},function(){show("Copy failed: select the text instead")});
  });
})();`;

const head = (title: string, description: string) => `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<meta name="description" content="${h(description)}">
<meta name="theme-color" content="#F9F8F4">
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#141413"/><path d="M9 17l5 5 9-12" fill="none" stroke="#F9F8F4" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>')}">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Newsreader:opsz,wght@6..72,500;6..72,600&family=IBM+Plex+Sans:wght@400;500;600&family=JetBrains+Mono:wght@400;500;600&display=swap">
<style>${CSS}${DOCS_CSS}</style>
</head>`;

/** The /architecture page: the Excalidraw diagram, how to read it, and its source file. */
export function renderArchitecture(size: ArchSize): string {
  return `${head("Proofbook architecture", "How Proofbook works: inputs, the headless runner, hidden-test grading, pre-registered verdicts, the Miner and the Forge.")}
<body>
<a class="skip" href="#doc">Skip to content</a>
<header class="docs-top"><a class="brand" href="../">Proofbook</a><nav class="top-links" aria-label="Site">${navLinks("architecture")}</nav></header>
<main class="arch-page" id="doc">
  <h1>Proofbook architecture</h1>
  <p class="intro">How one playbook gets tested: the same task runs with and without it, hidden tests grade every run, and fixed rules turn the numbers into a verdict.</p>
  <figure class="arch"><a href="../architecture/architecture.png"><img src="../architecture/architecture.png" width="${size.width}" height="${size.height}" alt="${h(ARCH_ALT)}"></a>
    <figcaption>Select the diagram to open it full size.</figcaption></figure>
  <h2>How to read it</h2>
  <ul>
    <li><strong>Inputs.</strong> A task pack (its prompt, a starter project and hidden tests written first), the playbook under test, and the run settings.</li>
    <li><strong>Runner.</strong> Each run gets a fresh temp folder and a headless Claude Code agent. The hidden tests go in only after the agent stops.</li>
    <li><strong>Analysis.</strong> Plain code, not a model, turns run records into verdicts by rules fixed before the runs. The Miner reads transcripts, and the Forge rewrites a costly playbook.</li>
    <li><strong>Outputs.</strong> Feedback for each NewTv.Dev playbook, this report, and the CLI anyone can run.</li>
  </ul>
  <div class="dl"><a href="../architecture/architecture.excalidraw" download>Download the Excalidraw file</a><a href="../architecture/architecture.png" download>Download the PNG</a></div>
  <p class="doc-foot"><a href="../setup/">Set up Proofbook</a></p>
</main>
<script>try{if(localStorage.getItem("proofbook-theme")==="dark")document.documentElement.dataset.theme="dark"}catch(e){}</script>
</body>
</html>
`;
}

export function renderSetup(i: SetupInput): string {
  const lo = Math.max(0.001, i.minCost), hi = i.maxCost;
  const tasks = i.tasks ?? [];
  const get = i.repoUrl
    ? `${cmd(`git clone ${i.repoUrl}`)}${cmd("cd proofbook")}<p>There is no install step: Proofbook has no runtime dependencies. Check it works:</p>${cmd("npx proofbook --help")}`
    : `<p class="callout">The public repo link will be added here soon. Once you have the code, open its folder:</p>${cmd("cd proofbook")}<p>There is no install step: Proofbook has no runtime dependencies. Check it works:</p>${cmd("npx proofbook --help")}`;

  return `${head("Set up Proofbook", "Test whether a playbook helps your AI coding agent: what you need, the commands to run, and how to read the result.")}
<body>
<a class="skip" href="#doc">Skip to content</a>
<header class="docs-top"><a class="brand" href="../">Proofbook</a><nav class="top-links" aria-label="Site">${navLinks("setup")}</nav></header>
<div class="docs">
  <nav class="toc" aria-label="On this page"><p>On this page</p>${SECTIONS.map(([id, t]) => `<a href="#${id}">${t}</a>`).join("")}</nav>
  <main class="doc-body" id="doc">
    <h1>Set up Proofbook</h1>
    <p class="intro">Find out whether a playbook helps your AI coding agent. Proofbook runs on your own machine with your own Claude Code login, and a first test takes a few commands.</p>

    <section id="how" aria-labelledby="h-how"><h2 id="h-how">How it works</h2>
      <p>The same task runs with your playbook and without it. Hidden tests grade every run, and fixed rules decide the verdict.</p>
      ${i.arch ? `<figure class="arch"><a href="../architecture/"><img src="../architecture/architecture.png" width="${i.arch.width}" height="${i.arch.height}" alt="${h(ARCH_ALT)}" loading="lazy"></a>
        <figcaption>Select it to open the <a href="../architecture/">full architecture page</a>.</figcaption></figure>` : `<p><a href="../architecture/">See the architecture</a></p>`}
    </section>

    <section id="need" aria-labelledby="h-need"><h2 id="h-need">What you need</h2>
      <ul>
        <li><strong>Node.js 22.18 or later.</strong> Check with <code>node --version</code>.</li>
        <li><strong>Claude Code, signed in.</strong> Run <code>claude</code> once and sign in. Proofbook uses that login, so it needs no API key.</li>
        <li><strong>A few dollars of usage.</strong> Each run is one Claude Code session on Haiku. In our tests one run cost between $${lo.toFixed(3)} and $${hi.toFixed(3)}.</li>
      </ul>
    </section>

    <section id="get" aria-labelledby="h-get"><h2 id="h-get">Get Proofbook</h2>${get}</section>

    <section id="run" aria-labelledby="h-run"><h2 id="h-run">Test your playbook</h2>
      <p>Point <code>--playbook</code> at your file. This runs the same task 5 times with it and 5 times without it:</p>
      ${cmd("npx proofbook run resp2 --playbook ./CLAUDE.md --reps 5")}
      <p>Any text file works: a CLAUDE.md, an AGENTS.md, a skill or a rules file. Runs go 4 at a time and each one gets its own temporary folder. Results are added to <code>results.json</code>.</p>
    </section>

    <section id="read" aria-labelledby="h-read"><h2 id="h-read">Read the result</h2>
      ${cmd("npx proofbook summary resp2")}
      <p>This is real output from our runs with the RESP2 playbook:</p>
      <pre class="sample" tabindex="0">${h(i.sampleSummary)}</pre>
      <ul>
        <li><strong>passed</strong> is how many runs passed the hidden tests.</li>
        <li><strong>mean cost</strong> is the average cost of one run.</li>
        <li><strong>The verdict lines</strong> say whether the playbook helps, hurts or makes no measurable difference, first for passing and then for cost.</li>
        <li><strong>p</strong> is how often luck alone would make a gap that big. 0.05 or less counts as real.</li>
      </ul>
    </section>

    <section id="newtv" aria-labelledby="h-newtv"><h2 id="h-newtv">Use a NewTv.Dev playbook</h2>
      <p>Put <code>newtv:</code> before any playbook id from NewTv.Dev:</p>
      ${cmd("npx proofbook run resp2 --playbook newtv:pe07c476799769c01 --reps 5")}
    </section>

    <section id="tasks" aria-labelledby="h-tasks"><h2 id="h-tasks">Pick a task</h2>
      <p>The task is what the agent builds. Each one has hidden tests the agent never sees. Pick the one closest to what your playbook is about.</p>
      ${tasks.length ? `<div class="table-wrap"><table><thead><tr><th scope="col">Task</th><th scope="col">What the agent builds</th></tr></thead><tbody>${tasks.map((t) => `<tr><td><code>${h(t.id)}</code></td><td>${h(t.title)}</td></tr>`).join("")}</tbody></table></div>` : ""}
    </section>

    <section id="report" aria-labelledby="h-report"><h2 id="h-report">Make a report and badge</h2>
      ${cmd("npx proofbook report")}
      <p>This writes a website like this one to <code>docs/</code>, ready for Vercel or GitHub Pages. Each measured playbook gets a badge on its Method page. The build stops if it finds a home-folder path or your username in the data.</p>
    </section>

    <section id="agent" aria-labelledby="h-agent"><h2 id="h-agent">Ask your agent</h2>
      <p>Or paste this into Claude Code inside the Proofbook folder:</p>
      ${cmd("Run npx proofbook run resp2 --playbook ./CLAUDE.md --reps 5, then npx proofbook summary resp2, and tell me in plain words whether my CLAUDE.md helped, with the pass counts and the cost.", true)}
    </section>

    <section id="private" aria-labelledby="h-private"><h2 id="h-private">What stays private</h2>
      <ul>
        <li>Every agent run happens in its own temporary folder, never inside your project.</li>
        <li>The agents run with all hooks turned off and the NewTv.Dev plugin disabled, so nothing they do is broadcast.</li>
        <li>Nothing is posted anywhere. <code>proofbook publish</code> only prints feedback for you to read.</li>
      </ul>
    </section>
    <p class="doc-foot"><a href="../">Back to our results</a></p>
  </main>
</div>
<div class="toast" id="toast" role="status" aria-live="polite"></div>
<script>${COPY_JS}</script>
</body>
</html>
`;
}
