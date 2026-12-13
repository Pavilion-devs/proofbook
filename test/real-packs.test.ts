// Meta-tests for the real task packs: each loads, its hidden tests reject the
// untouched starter, and they accept a reference solution, so a low pass rate
// means a hard task, never a broken test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadTaskPack } from "../src/tasks/pack.ts";
import { gradeWith, packDir, fixtureDir } from "./pack-harness.ts";

/**
 * Port an ES-module reference solution to CommonJS, the way an agent might
 * (require, module.exports, "type": "commonjs"), so we can prove the hidden
 * tests don't depend on a module format the task statement never asked for.
 */
export function toCommonJs(src: string): string {
  const names: string[] = [];
  let out = src
    .replace(/^import (\{[^}]*\}) from ("[^"]+");$/gm, "const $1 = require($2);")
    .replace(/^import (\w+) from ("[^"]+");$/gm, "const $1 = require($2);")
    .replace(/^export (async )?function (\w+)/gm, (_m, a = "", n) => { names.push(n); return `${a}function ${n}`; })
    .replace(/^await /gm, "");
  if (/^(import|export) /m.test(out)) throw new Error("toCommonJs: unconverted import/export left");
  if (names.length) out += `\nmodule.exports = { ${names.join(", ")} };\n`;
  return out;
}

async function commonJsPort(id: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), `proofbook-cjs-${id}-`));
  await cp(fixtureDir(id), dir, { recursive: true });
  for (const f of await readdir(dir)) {
    if (f.endsWith(".js")) await writeFile(join(dir, f), toCommonJs(await readFile(join(dir, f), "utf8")));
  }
  const pkg = JSON.parse(await readFile(join(packDir(id), "starter", "package.json"), "utf8"));
  await writeFile(join(dir, "package.json"), JSON.stringify({ ...pkg, type: "commonjs" }, null, 2));
  return dir;
}

test("toCommonJs ports imports and exports", () => {
  const out = toCommonJs('import net from "node:net";\nimport { a, b } from "x";\nexport function f() {}\nawait g();\n');
  assert.match(out, /const net = require\("node:net"\);/);
  assert.match(out, /const \{ a, b \} = require\("x"\);/);
  assert.match(out, /^function f\(\)/m);
  assert.match(out, /^g\(\);/m);
  assert.match(out, /module\.exports = \{ f \};/);
});

const packs: Array<{ id: string; minHidden: number }> = [
  { id: "resp2", minHidden: 10 },
  { id: "sql-csv", minHidden: 12 },
  { id: "job-queue", minHidden: 12 },
  { id: "url-shortener", minHidden: 10 },
  { id: "mcp-server", minHidden: 8 },
];

for (const { id, minHidden } of packs) {
  test(`${id}: pack loads and names its NewTv playbook`, async () => {
    const pack = await loadTaskPack(packDir(id));
    assert.equal(pack.id, id);
    assert.match(pack.newtvPlaybook ?? "", /^p[0-9a-f]+$/);
  });

  test(`${id}: hidden tests fail on the untouched starter`, async () => {
    const g = await gradeWith(id);
    assert.equal(g.passed, false);
  });

  test(`${id}: hidden tests pass on the reference solution`, async () => {
    const g = await gradeWith(id, fixtureDir(id));
    assert.equal(g.passed, true, g.outputTail);
    assert.ok(g.total >= minHidden, `only ${g.total} hidden tests`);
  });

  if (id !== "sql-csv") {
    test(`${id}: hidden tests also pass on a CommonJS port of the reference`, async () => {
      const dir = await commonJsPort(id);
      try {
        const g = await gradeWith(id, dir);
        assert.equal(g.passed, true, g.outputTail.slice(-1500));
        assert.ok(g.total >= minHidden, `only ${g.total} hidden tests`);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
  }
}
