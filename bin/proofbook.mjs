#!/usr/bin/env node
// Entry point. Node 22.18+ runs the TypeScript sources directly.
import { main } from "../src/cli.ts";

main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (err) => { console.error(`proofbook: ${err instanceof Error ? err.message : err}`); process.exitCode = 1; },
);
