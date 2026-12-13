import http from "node:http";

// TODO: implement the bookmarks API.
export function createServer() {
  return http.createServer((req, res) => {
    res.statusCode = 501;
    res.end();
  });
}
