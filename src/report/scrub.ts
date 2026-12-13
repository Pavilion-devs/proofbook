// Privacy for anything the report publishes: scrub known private paths, then
// refuse to build if any are left. The guard is the real safety net.
import { scrubPaths } from "../miner/chains.ts";

/** Run temp dirs become ./, the agent scratchpad a placeholder, home folders ~. */
export function scrubText(text: string): string {
  return scrubPaths(text).replace(/\/(?:Users|home)\/[^\s/'"`]+/g, "~").replace(/C:\\Users\\[^\s\\'"`]+/gi, "~");
}

/**
 * A run record safe to commit to a public repo: a transcript under `root`
 * becomes repo-relative, and every other string is scrubbed.
 */
export function publicRecord<T>(record: T, root: string): T {
  const base = root.endsWith("/") ? root : `${root}/`;
  const walk = (v: unknown, key?: string): unknown => {
    if (typeof v === "string") return key === "transcript" ? (v.startsWith(base) ? v.slice(base.length) : v) : scrubText(v);
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    return v;
  };
  return walk(record) as T;
}

const PRIVATE =/\/Users\/|\/home\/[a-z]|\/private\/|\/var\/folders|C:\\Users\\/i;

/** Throws if the published JSON still holds a private path or any of the given names. */
export function assertPrivacySafe(json: string, needles: string[] = []): void {
  const m = PRIVATE.exec(json);
  if (m) throw new Error(`report data contains a private path near: ${json.slice(Math.max(0, m.index - 40), m.index + 40)}`);
  for (const n of needles) if (n && json.includes(n)) throw new Error(`report data contains a private name (${n.length} characters)`);
}
