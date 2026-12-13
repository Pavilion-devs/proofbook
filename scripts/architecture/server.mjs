// Serves scene.html and saves what it exports into assets/.
// Run: node scripts/architecture/server.mjs, then open http://localhost:4178
import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";

const here = new URL("./", import.meta.url);
const assets = new URL("../../assets/", import.meta.url);
const OUT = { png: "architecture.png", svg: "architecture.svg", excalidraw: "architecture.excalidraw" };

createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/scene.html")) {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(readFileSync(new URL("scene.html", here)));
  }
  const kind = url.searchParams.get("kind");
  if (req.method === "POST" && url.pathname === "/save" && kind in OUT) {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const data = kind === "png" ? Buffer.from(body.replace(/^data:image\/png;base64,/, ""), "base64") : body;
      writeFileSync(new URL(OUT[kind], assets), data);
      console.log(`saved assets/${OUT[kind]} (${data.length} bytes)`);
      res.writeHead(200).end("ok");
    });
    return;
  }
  res.writeHead(404).end();
}).listen(4178, () => console.log("http://localhost:4178"));
