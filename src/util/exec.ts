import { spawn } from "node:child_process";

export interface ExecOptions {
  cwd: string;
  timeoutMs: number;
  env?: Record<string, string | undefined>;
  /** Run `command` through a shell (for task check commands). */
  shell?: boolean;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  elapsedMs: number;
}

const KILL_GRACE_MS = 3000;

/** Environment for child processes: ours, minus node:test's context marker. */
export function childEnv(extra: Record<string, string> = {}): Record<string, string | undefined> {
  // A nested `node --test` that inherits NODE_TEST_CONTEXT reports to the
  // parent runner and always exits 0, which would fake every pass.
  const { NODE_TEST_CONTEXT: _ctx, ...env } = process.env;
  return { ...env, ...extra };
}

/**
 * Run a process in its own process group. On timeout the whole group gets
 * SIGTERM, then SIGKILL, so servers it started don't outlive it.
 */
export function execGroup(command: string, args: string[], o: ExecOptions): Promise<ExecResult> {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(command, args, {
      cwd: o.cwd, env: o.env ?? childEnv(), shell: o.shell ?? false,
      stdio: ["ignore", "pipe", "pipe"], detached: true,
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    child.stdout.setEncoding("utf8").on("data", (d: string) => { stdout += d; });
    child.stderr.setEncoding("utf8").on("data", (d: string) => { stderr += d; });

    const killGroup = (signal: NodeJS.Signals) => {
      try { process.kill(-child.pid!, signal); } catch { /* already gone */ }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup("SIGTERM");
      setTimeout(() => killGroup("SIGKILL"), KILL_GRACE_MS).unref();
    }, o.timeoutMs);

    // 'error' and 'close' can both fire; settle once.
    const settle = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ stdout, stderr, exitCode, timedOut, elapsedMs: Date.now() - started });
    };
    child.on("error", (err) => { stderr += String(err); settle(null); });
    child.on("close", (code) => settle(code));
  });
}
