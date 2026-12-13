import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";

/** Create a temp folder holding the given files (path -> contents). */
export async function makeTree(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "proofbook-test-"));
  for (const [path, contents] of Object.entries(files)) {
    const full = join(root, path);
    await mkdir(dirname(full), { recursive: true });
    if (path.endsWith("/")) await mkdir(full, { recursive: true });
    else await writeFile(full, contents);
  }
  return root;
}

export async function removeTree(root: string): Promise<void> {
  await rm(root, { recursive: true, force: true });
}

/** A minimal valid task pack, with overrides for task.json. */
export function packFiles(task: Record<string, unknown> = {}, extra: Record<string, string> = {}) {
  return {
    "task.json": JSON.stringify({
      id: "demo",
      title: "Demo task",
      prompt: "Write add.js exporting add(a, b).",
      check: "node --test --test-reporter=tap \"hidden/**/*.test.js\"",
      ...task,
    }),
    "starter/README.md": "# demo\n",
    "hidden/add.test.js": "// hidden test\n",
    ...extra,
  };
}
