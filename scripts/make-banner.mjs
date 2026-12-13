// npm-free: node scripts/make-banner.mjs, then render assets/banner.html at 1280x640 (2x) to assets/banner.png.
// Build assets/banner.html from real fresh RESP2 runs; Chrome renders it to banner.png.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const root = new URL("../", import.meta.url).pathname;
const { runs } = JSON.parse(readFileSync(root + "forge-results.json", "utf8"));
const arm = (a) => runs.filter((r) => r.task === "resp2" && r.arm === a).map((r) => r.agent.costUsd);
const rows = [["No playbook", arm("none"), "#8C877C"], ["Original playbook", arm("newtv"), "#C93B2B"], ["Our rewrite", arm("forged.md"), "#157A4C"]];
const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
const ratio = mean(arm("newtv")) / mean(arm("none"));
const cut = 1 - mean(arm("forged.md")) / mean(arm("newtv"));
const passed = runs.filter((r) => r.task === "resp2").filter((r) => r.grade.passed).length;

const W = 470, LW = 150, PAD = 24, lo = Math.log(0.01), hi = Math.log(0.5);
const x = (c) => LW + PAD + ((Math.log(c) - lo) / (hi - lo)) * (W - LW - 2 * PAD);
const rowH = 58, top = 28, H = top + rows.length * rowH + 30;
const ticks = [0.01, 0.03, 0.1, 0.3].map((v) => `<line x1="${x(v)}" x2="${x(v)}" y1="8" y2="${H - 30}" stroke="#E4E0D8"/><text x="${x(v)}" y="${H - 8}" text-anchor="middle" font-family="JetBrains Mono" font-size="14" fill="#5C5A55">$${v}</text>`).join("");
const dots = rows.map(([label, cs, color], i) => {
  const y = top + i * rowH + rowH / 2 - 10;
  return `<text x="0" y="${y + 5}" font-family="IBM Plex Sans" font-size="17" fill="#141413">${label}</text>` +
    [...cs].sort((a, b) => a - b).map((c, j) => `<circle cx="${x(c).toFixed(1)}" cy="${y + (j % 2 ? 5 : -5)}" r="8" fill="${color}" stroke="#fff" stroke-width="2"/>`).join("");
}).join("");

const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Newsreader:opsz,wght@6..72,500;6..72,600&family=IBM+Plex+Sans:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=block">
<style>
*{box-sizing:border-box}html,body{margin:0}
body{width:1280px;height:640px;background:#F9F8F4;color:#141413;font-family:"IBM Plex Sans",sans-serif;display:grid;grid-template-columns:1fr 520px;gap:56px;align-items:center;padding:64px 72px}
.mark{display:flex;align-items:center;gap:12px;font:600 28px "Newsreader",serif;letter-spacing:-.01em}
.mark i{width:34px;height:34px;border-radius:8px;background:#141413;display:grid;place-items:center}
h1{font:500 56px/1.06 "Newsreader",serif;letter-spacing:-.02em;margin:36px 0 0}
h1 span{color:#5C5A55}
p{font-size:20px;line-height:1.45;color:#5C5A55;margin:24px 0 0;max-width:30ch}
.card{background:#fff;border:1px solid #E4E0D8;border-radius:14px;padding:28px 26px 22px}
.card h2{font:600 16px "IBM Plex Sans";margin:0 0 6px;color:#141413}
.card .sub{font-size:14px;color:#5C5A55;margin:0 0 6px;max-width:none}
.foot{margin-top:14px;font:500 15px/1.45 "JetBrains Mono",monospace;color:#141413}
.foot b{color:#B3261E;font-weight:500}.foot em{color:#157A4C;font-style:normal}
</style></head><body>
<div>
  <div class="mark"><i><svg width="20" height="20" viewBox="0 0 32 32"><path d="M6 17l6 6 14-15" fill="none" stroke="#F9F8F4" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg></i>Proofbook</div>
  <h1>Does your AI agent's playbook actually help? <span>Proofbook checks.</span></h1>
  <p>Same task, with and without the playbook. Hidden tests grade both.</p>
</div>
<div class="card">
  <h2>One task, ${rows.reduce((s, r) => s + r[1].length, 0)} real runs</h2>
  <p class="sub">Each dot is one run's cost. All ${passed} passed the hidden tests.</p>
  <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${ticks}${dots}</svg>
  <div class="foot">Playbook: <b>${ratio.toFixed(1)}× the cost</b>. Our rewrite: <em>${Math.round(cut * 100)}% cheaper</em>.</div>
</div>
</body></html>`;
mkdirSync(root + "assets", { recursive: true });
writeFileSync(root + "assets/banner.html", html);
console.log("ratio", ratio.toFixed(2), "cut", cut.toFixed(3), "passed", passed);
