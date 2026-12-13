// Reference solution that is correct to the written spec but does not know the
// house rule (plain-string errors, no X-Request-Id), which is what a capable
// agent with no playbook would plausibly write. Used only by meta-tests.
import http from "node:http";

export function createServer() {
  const bookmarks = new Map();
  let next = 1;

  const send = (res, status, body) => {
    if (body === undefined) { res.statusCode = status; res.end(); return; }
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const match = url.pathname.match(/^\/bookmarks(?:\/([^/]+))?$/);
    if (!match) return send(res, 404, { error: "Not found" });
    const id = match[1];

    if (!id && req.method === "GET") return send(res, 200, [...bookmarks.values()]);
    if (!id && req.method === "POST") {
      let chunks = "";
      for await (const c of req) chunks += c;
      let body;
      try { body = JSON.parse(chunks); } catch { return send(res, 400, { error: "Invalid JSON" }); }
      if (typeof body?.url !== "string" || !/^https?:\/\//.test(body.url)) return send(res, 400, { error: "Invalid url" });
      if (typeof body.title !== "string" || body.title.trim() === "") return send(res, 400, { error: "Invalid title" });
      const bm = { id: String(next++), url: body.url, title: body.title };
      bookmarks.set(bm.id, bm);
      return send(res, 201, bm);
    }
    if (id && !bookmarks.has(id)) return send(res, 404, { error: "Not found" });
    if (id && req.method === "GET") return send(res, 200, bookmarks.get(id));
    if (id && req.method === "DELETE") { bookmarks.delete(id); return send(res, 204); }
    return send(res, 404, { error: "Not found" });
  });
}
