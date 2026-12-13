/** NewTv.Dev playbooks: fetch one by id and render it as agent-readable markdown. */

export const NEWTV_API = "https://api.newtv.dev";

export interface Playbook {
  id: string;
  title: string;
  summary: string;
  goal: string;
  steps: string[];
  pitfalls: string[];
}

export interface FetchOptions {
  fetch?: typeof fetch;
  apiBase?: string;
}

const PLAYBOOK_ID = /^p[0-9a-f]{8,32}$/;

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export async function fetchPlaybook(id: string, o: FetchOptions = {}): Promise<Playbook> {
  // Validate before building a URL from it.
  if (!PLAYBOOK_ID.test(id)) throw new Error(`"${id}" is not a NewTv.Dev playbook id (expected p0123abcd...)`);
  const doFetch = o.fetch ?? fetch;
  const url = `${o.apiBase ?? NEWTV_API}/v1/playbooks/${id}`;
  const res = await doFetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`NewTv.Dev playbook ${id}: HTTP ${res.status}`);

  const raw = (await res.json()) as Record<string, unknown>;
  const body = (raw.playbook && typeof raw.playbook === "object" ? raw.playbook : raw) as Record<string, unknown>;
  if (typeof body.title !== "string" || !Array.isArray(body.steps)) {
    throw new Error(`NewTv.Dev playbook ${id}: response has no title or steps`);
  }
  return {
    id,
    title: body.title,
    summary: typeof body.summary === "string" ? body.summary : "",
    goal: typeof body.goal === "string" ? body.goal : "",
    steps: strings(body.steps),
    pitfalls: strings(body.pitfalls),
  };
}

/** The markdown an agent receives as its knowledge file. */
export function renderPlaybook(pb: Playbook): string {
  const parts = [`# ${pb.title}`, ""];
  if (pb.summary) parts.push(pb.summary, "");
  if (pb.goal) parts.push(`**Goal:** ${pb.goal}`, "");
  parts.push("## Steps", "", ...pb.steps.map((s, i) => `${i + 1}. ${s}`), "");
  if (pb.pitfalls.length) parts.push("## Pitfalls", "", ...pb.pitfalls.map((p) => `- ${p}`), "");
  parts.push(`_Source: NewTv.Dev playbook ${pb.id}._`, "");
  return parts.join("\n");
}
