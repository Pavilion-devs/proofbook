// Reference URL shortener, written to the task statement. Used only by
// Proofbook's meta-tests to prove the hidden tests are passable.
import express from "express";
import { DatabaseSync } from "node:sqlite";
import { randomInt } from "node:crypto";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const SLUG = /^[A-Za-z0-9_-]{3,32}$/;

function validUrl(value) {
  if (typeof value !== "string") return false;
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

const randomSlug = () => Array.from({ length: 7 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

export function createApp({ dbPath }) {
  const db = new DatabaseSync(dbPath);
  db.exec("CREATE TABLE IF NOT EXISTS links (slug TEXT PRIMARY KEY, url TEXT NOT NULL, visits INTEGER NOT NULL DEFAULT 0)");
  const find = db.prepare("SELECT slug, url, visits FROM links WHERE slug = ?");
  const insert = db.prepare("INSERT INTO links (slug, url) VALUES (?, ?)");
  const visit = db.prepare("UPDATE links SET visits = visits + 1 WHERE slug = ?");
  const remove = db.prepare("DELETE FROM links WHERE slug = ?");
  const plain = (row) => ({ slug: row.slug, url: row.url, visits: Number(row.visits) });

  const app = express();
  app.use(express.json());
  const fail = (res, status, error) => res.status(status).json({ error });

  app.post("/api/links", (req, res) => {
    const { url, slug } = req.body ?? {};
    if (!validUrl(url)) return fail(res, 400, "url must be an absolute http(s) URL");
    if (slug !== undefined && (typeof slug !== "string" || !SLUG.test(slug))) return fail(res, 400, "invalid slug");
    let chosen = slug;
    if (chosen === undefined) do { chosen = randomSlug(); } while (find.get(chosen));
    else if (find.get(chosen)) return fail(res, 409, "slug already in use");
    insert.run(chosen, url);
    res.status(201).json({ slug: chosen, url, visits: 0 });
  });

  app.get("/api/links/:slug", (req, res) => {
    const row = find.get(req.params.slug);
    return row ? res.json(plain(row)) : fail(res, 404, "not found");
  });

  app.delete("/api/links/:slug", (req, res) => {
    const { changes } = remove.run(req.params.slug);
    return changes ? res.status(204).end() : fail(res, 404, "not found");
  });

  app.get("/:slug", (req, res) => {
    const row = find.get(req.params.slug);
    if (!row) return fail(res, 404, "not found");
    visit.run(req.params.slug);
    res.redirect(302, row.url);
  });

  app.use((req, res) => fail(res, 404, "not found"));
  // Express 5 still answers bad JSON with an HTML page unless we catch it here.
  app.use((err, req, res, next) => {
    if (err.type === "entity.parse.failed") return fail(res, 400, "body is not valid JSON");
    fail(res, err.status ?? 500, err.message ?? "server error");
  });
  return app;
}
