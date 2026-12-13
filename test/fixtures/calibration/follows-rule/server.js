// Reference solution that follows the spec AND the house rule. Used only by
// Proofbook's own meta-tests; never shown to an agent.
import http from "node:http";
import { randomUUID } from "node:crypto";

export function createServer() {
  const bookmarks = new Map();
  let next = 1;

  const send = (res, status, body) => {
    if (body === undefined) { res.statusCode = status; res.end(); return; }
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const fail = (res, status, code, message) => send(res, status, { error: { code, message } });

  return http.createServer(async (req, res) => {
    res.setHeader("X-Request-Id", randomUUID());
    const url = new URL(req.url, "http://x");
    const match = url.pathname.match(/^\/bookmarks(?:\/([^/]+))?$/);
    if (!match) return fail(res, 404, "not_found", "No such route");
    const id = match[1];

    if (!id && req.method === "GET") return send(res, 200, [...bookmarks.values()]);
    if (!id && req.method === "POST") {
      let chunks = "";
      for await (const c of req) chunks += c;
      let body;
      try { body = JSON.parse(chunks); } catch { return fail(res, 400, "validation_error", "Body is not valid JSON"); }
      if (typeof body?.url !== "string" || !/^https?:\/\//.test(body.url)) return fail(res, 400, "validation_error", "url must be http(s)");
      if (typeof body.title !== "string" || body.title.trim() === "") return fail(res, 400, "validation_error", "title is required");
      const bm = { id: String(next++), url: body.url, title: body.title };
      bookmarks.set(bm.id, bm);
      return send(res, 201, bm);
    }
    if (id && !bookmarks.has(id)) return fail(res, 404, "not_found", `Bookmark ${id} not found`);
    if (id && req.method === "GET") return send(res, 200, bookmarks.get(id));
    if (id && req.method === "DELETE") { bookmarks.delete(id); return send(res, 204); }
    return fail(res, 404, "not_found", "No such route");
  });
}
