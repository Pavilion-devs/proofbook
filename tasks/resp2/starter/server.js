import net from "node:net";

// TODO: implement the RESP2 server.
export function createServer() {
  return net.createServer((socket) => {
    socket.end();
  });
}
