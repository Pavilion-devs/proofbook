// Shared meta-test harness: grade a pack's starter (optionally overlaid with a
// reference solution) using the production grader, in a throwaway workdir.
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadTaskPack } from "../src/tasks/pack.ts";
import { grade, type GradeResult } from "../src/grader/grade.ts";
import { execGroup } from "../src/util/exec.ts";

export const repoRoot = join(import.meta.dirname, "..");
export const packDir = (id: string) => join(repoRoot, "tasks", id);
export const fixtureDir = (id: string, ...sub: string[]) => join(repoRoot, "test", "fixtures", id, ...sub);

export async function gradeWith(packId: string, solutionDir?: string): Promise<GradeResult> {
  const pack = await loadTaskPack(packDir(packId));
  const work = await mkdtemp(join(tmpdir(), `proofbook-meta-${packId}-`));
  try {
    await cp(pack.starterDir, work, { recursive: true });
    if (pack.setup) {
      const s = await execGroup(pack.setup, [], { cwd: work, shell: true, timeoutMs: pack.setupTimeoutSec * 1000 });
      if (s.exitCode !== 0) throw new Error(`setup failed for ${packId}: ${s.stderr.slice(-500)}`);
    }
    if (solutionDir) await cp(solutionDir, work, { recursive: true });
    return await grade(pack, work, { timeoutSec: 120 });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
