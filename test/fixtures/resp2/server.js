// Reference RESP2 server, written to the task statement. Used only by
// Proofbook's meta-tests to prove the hidden tests are passable.
import net from "node:net";

const CRLF = Buffer.from("\r\n");
const simple = (s) => Buffer.from(`+${s}\r\n`);
const error = (s) => Buffer.from(`-ERR ${s}\r\n`);
const int = (n) => Buffer.from(`:${n}\r\n`);
const NULL = Buffer.from("$-1\r\n");
const bulk = (b) => Buffer.concat([Buffer.from(`$${b.length}\r\n`), b, CRLF]);

/** Parse one RESP array of bulk strings at the start of buf; null if incomplete. */
function parseCommand(buf) {
  if (buf.length === 0) return null;
  if (buf[0] !== 0x2a) throw new Error("expected an array");
  let end = buf.indexOf(CRLF);
  if (end === -1) return null;
  const n = Number(buf.subarray(1, end).toString());
  let pos = end + 2;
  const args = [];
  for (let i = 0; i < n; i++) {
    end = buf.indexOf(CRLF, pos);
    if (end === -1) return null;
    if (buf[pos] !== 0x24) throw new Error("expected a bulk string");
    const len = Number(buf.subarray(pos + 1, end).toString());
    pos = end + 2;
    if (buf.length < pos + len + 2) return null;
    args.push(buf.subarray(pos, pos + len));
    pos += len + 2;
  }
  return { args, used: pos };
}

export function createServer() {
  const store = new Map(); // key -> { value: Buffer, expiresAt: number | null }

  const live = (key) => {
    const e = store.get(key);
    if (e && e.expiresAt !== null && e.expiresAt <= Date.now()) { store.delete(key); return undefined; }
    return e;
  };

  const arity = { PING: [1, 2], ECHO: [2, 2], SET: [3, 6], GET: [2, 2], DEL: [2, Infinity], EXISTS: [2, Infinity], INCR: [2, 2], DECR: [2, 2], EXPIRE: [3, 3], TTL: [2, 2] };

  function addBy(key, delta) {
    const e = live(key);
    const current = e ? e.value.toString() : "0";
    if (!/^-?\d+$/.test(current)) return error("value is not an integer or out of range");
    const next = Number(current) + delta;
    store.set(key, { value: Buffer.from(String(next)), expiresAt: e ? e.expiresAt : null });
    return int(next);
  }

  function run(args) {
    const name = args[0].toString().toUpperCase();
    const range = arity[name];
    if (!range) return error(`unknown command '${args[0]}'`);
    if (args.length < range[0] || args.length > range[1]) return error(`wrong number of arguments for '${name.toLowerCase()}' command`);
    const key = args[1]?.toString();
    switch (name) {
      case "PING": return args[1] ? bulk(args[1]) : simple("PONG");
      case "ECHO": return bulk(args[1]);
      case "GET": { const e = live(key); return e ? bulk(e.value) : NULL; }
      case "SET": {
        let expiresAt = null, nx = false, xx = false;
        for (let i = 3; i < args.length; i++) {
          const opt = args[i].toString().toUpperCase();
          if (opt === "NX") nx = true;
          else if (opt === "XX") xx = true;
          else if ((opt === "EX" || opt === "PX") && i + 1 < args.length) {
            const n = Number(args[++i].toString());
            if (!Number.isInteger(n) || n <= 0) return error("invalid expire time");
            expiresAt = Date.now() + (opt === "EX" ? n * 1000 : n);
          } else return error("syntax error");
        }
        const exists = live(key) !== undefined;
        if ((nx && exists) || (xx && !exists)) return NULL;
        store.set(key, { value: Buffer.from(args[2]), expiresAt });
        return simple("OK");
      }
      case "DEL": { let n = 0; for (const k of args.slice(1)) if (live(k.toString())) { store.delete(k.toString()); n++; } return int(n); }
      case "EXISTS": return int(args.slice(1).filter((k) => live(k.toString())).length);
      case "INCR": return addBy(key, 1);
      case "DECR": return addBy(key, -1);
      case "EXPIRE": {
        const e = live(key);
        if (!e) return int(0);
        e.expiresAt = Date.now() + Number(args[2].toString()) * 1000;
        return int(1);
      }
      case "TTL": {
        const e = live(key);
        if (!e) return int(-2);
        if (e.expiresAt === null) return int(-1);
        return int(Math.ceil((e.expiresAt - Date.now()) / 1000));
      }
    }
  }

  return net.createServer((socket) => {
    let buf = Buffer.alloc(0);
    socket.on("data", (data) => {
      buf = Buffer.concat([buf, data]);
      const out = [];
      for (;;) {
        let parsed;
        try { parsed = parseCommand(buf); } catch (e) { socket.end(error(`Protocol error: ${e.message}`)); return; }
        if (!parsed) break;
        buf = buf.subarray(parsed.used);
        out.push(run(parsed.args));
      }
      if (out.length) socket.write(Buffer.concat(out));
    });
    socket.on("error", () => {});
  });
}
