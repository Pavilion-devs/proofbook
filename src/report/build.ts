// Report I/O: read the committed result files, forge outputs and local
// transcripts, build the data, check privacy, and write one HTML file.
import { readFile, writeFile, mkdir, readdir, copyFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { homedir, userInfo } from "node:os";
import { buildReportData, assertPrivacySafe, type ReportInputs } from "./data.ts";
import { renderReport } from "./html.ts";
import { renderSetup, renderArchitecture, type ArchSize } from "./setup.ts";

/** Width and height of a PNG from its IHDR chunk, or null if the file is missing. */
async function pngSize(path: string): Promise<ArchSize | null> {
  if (!existsSync(path)) return null;
  const buf = await readFile(path);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

/** The original playbook is quoted in the forge prompt, between its heading and "## Measured runs". */
export function extractOriginalPlaybook(prompt: string): string {
  const m = /^## The original playbook[^\n]*\n([\s\S]*?)\n## Measured runs/m.exec(prompt);
  if (!m) throw new Error("forge prompt has no original playbook section");
  return m[1].trim();
}

/** The RESULTS.md bullet that explains the forged arm's tokens, as plain text. */
function tokenNote(results: string): string {
  const m = /^- \*\*Why forged RESP2 runs cost more[\s\S]*?(?=\n- \*\*|\n\n)/m.exec(results);
  return m ? m[0].replace(/^- /, "").replace(/\*\*/g, "").replace(/\s*\n\s*/g, " ").trim() : "";
}

const readJson = async (p: string) => JSON.parse(await readFile(p, "utf8"));

export async function loadReportInputs(root: string): Promise<ReportInputs> {
  const main = (await readJson(join(root, "results.json"))).runs;
  const forgeFile = join(root, "forge-results.json");
  const incidentFile = join(root, "results-resp2-esm-incident.json");
  const publishedFile = join(root, "published.json");

  const taskIds = [...new Set<string>(main.map((r: any) => r.task))];
  const tasks = [];
  for (const id of taskIds) {
    const p = join(root, "tasks", id, "task.json");
    if (!existsSync(p)) continue;
    const t = await readJson(p);
    tasks.push({ id: t.id, title: t.title, newtvPlaybook: t.newtvPlaybook });
  }
  // Main tasks first in the order of RESULTS.md (first run first), calibration kept for its own view.
  tasks.sort((a, b) => taskIds.indexOf(a.id) - taskIds.indexOf(b.id));

  const forged = [];
  const forgeDir = join(root, "forge");
  for (const task of existsSync(forgeDir) ? await readdir(forgeDir) : []) {
    const dir = join(forgeDir, task);
    if (!existsSync(join(dir, "forge.json"))) continue;
    const meta = await readJson(join(dir, "forge.json"));
    forged.push({
      task,
      meta: { costUsd: meta.costUsd, sourceSha: meta.sourceSha, forgedSha: meta.forgedSha, model: meta.model, createdAt: meta.createdAt },
      original: extractOriginalPlaybook(await readFile(join(dir, "prompt.md"), "utf8")),
      forged: (await readFile(join(dir, "forged.md"), "utf8")).trim(),
    });
  }

  const knowledgeDir = join(root, "tasks", "calibration", "knowledge");
  const calibrationKnowledge: Record<string, string> = {};
  for (const f of existsSync(knowledgeDir) ? await readdir(knowledgeDir) : []) {
    if (f.endsWith(".md")) calibrationKnowledge[f.replace(/\.md$/, "")] = (await readFile(join(knowledgeDir, f), "utf8")).trim();
  }

  // Transcripts are gitignored; look where the record says, then in this checkout's runs/.
  const readTranscript = (p: string) => {
    for (const c of [isAbsolute(p) ? p : join(root, p), join(root, "runs", basename(p)), join(root, "runs", basename(dirname(p)), basename(p))]) {
      if (c && existsSync(c)) return readFileSync(c, "utf8");
    }
    return null;
  };

  const user = userInfo().username;
  return {
    main,
    forge: existsSync(forgeFile) ? (await readJson(forgeFile)).runs : [],
    incident: existsSync(incidentFile) ? await readJson(incidentFile) : null,
    tasks, forged, calibrationKnowledge,
    published: existsSync(publishedFile) ? await readJson(publishedFile) : null,
    preregistration: await readFile(join(root, "PREREGISTRATION.md"), "utf8"),
    tokenNote: tokenNote(await readFile(join(root, "RESULTS.md"), "utf8")),
    readTranscript,
    generatedAt: new Date().toISOString(),
    privateNeedles: [user, basename(homedir())].filter((s) => s.length >= 3),
  };
}

/** Build the report and write it; refuses to write if anything private is left. */
export async function writeReport(root: string, out: string): Promise<{ bytes: number; replaySteps: number }> {
  const inputs = await loadReportInputs(root);
  const data = buildReportData(inputs);
  const html = renderReport(data);
  assertPrivacySafe(html, inputs.privateNeedles);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, html);

  // The /setup page sits next to the report, so it is served at <site>/setup/.
  const { formatSummary } = await import("../cli.ts");
  const { summarizeTask } = await import("../stats/stats.ts");
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  const repo = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
  const costs = [...inputs.main, ...inputs.forge].map((r) => r.agent.costUsd).filter((c) => c > 0);
  const arch = await pngSize(join(root, "assets", "architecture.png"));
  const setup = renderSetup({
    repoUrl: repo ? String(repo).replace(/^git\+/, "").replace(/\.git$/, "") : null,
    sampleSummary: formatSummary(summarizeTask("resp2", inputs.main.filter((r) => r.task === "resp2"))),
    minCost: Math.min(...costs), maxCost: Math.max(...costs),
    tasks: inputs.tasks.filter((t) => t.id !== "calibration"), // calibration checks Proofbook itself
    arch,
  });
  assertPrivacySafe(setup, inputs.privateNeedles);
  await mkdir(join(dirname(out), "setup"), { recursive: true });
  await writeFile(join(dirname(out), "setup", "index.html"), setup);

  // /architecture: the Excalidraw diagram (assets/, made by scripts/architecture) and its page.
  if (arch) {
    const dir = join(dirname(out), "architecture");
    await mkdir(dir, { recursive: true });
    for (const f of ["architecture.png", "architecture.excalidraw"]) await copyFile(join(root, "assets", f), join(dir, f));
    const page = renderArchitecture(arch);
    assertPrivacySafe(page, inputs.privateNeedles);
    await writeFile(join(dir, "index.html"), page);
  }
  return { bytes: Buffer.byteLength(html), replaySteps: [...data.replays.resp2, ...data.replays.calibration].reduce((s, r) => s + r.steps.length, 0) };
}
