/**
 * measure.ts — execution of the registered measurement command for the
 * pi-research-loop extension (openspec research-loop-rewrite, design.md
 * "measure.ts", invariant I6).
 *
 * This is the ONLY spawn in the extension. The command is the one registered
 * via the research file's measure command; nothing else is ever executed and
 * git is never invoked. The command runs through the platform shell
 * (`shell: true`: cmd.exe on Windows, /bin/sh elsewhere — verified to survive
 * commands containing quotes, which the raw argv form does not) and is killed
 * at the timeout together with its whole process tree:
 *
 *   - Windows: `taskkill /T /F /PID <pid>` reaps cmd.exe plus all descendants
 *     (probe-verified: a descendant's heartbeat file freezes after the kill).
 *   - POSIX: the child is spawned detached (its own process group), so
 *     `kill(-pid, SIGKILL)` reaps the shell and its descendants.
 *
 * Output produced before the kill is captured (per-stream byte cap); the
 * result object records the timeout flag, exit code and the partial streams.
 */
import { spawn } from "node:child_process";

/** Production timeout for the measure command (spec: 120 seconds). */
export const MEASURE_TIMEOUT_MS = 120_000;

/** Per-stream capture cap: keeps a chatty command from growing memory without
 *  bound while the pipe is still drained (so the child can never block on a
 *  full pipe and outlive its timeout). */
const MAX_STREAM_CAPTURE_BYTES = 256 * 1024;

/** Safety net: after a kill, force-resolve if 'close' never fires (a stray
 *  grandchild holding the stdio pipes would otherwise hang the finish gate). */
const KILL_SETTLE_MS = 5_000;

export interface MeasureResult {
  /** The command string that was executed. */
  command: string;
  /** True when the timeout fired and the process tree was killed. */
  timedOut: boolean;
  /** Process exit code; null when killed by signal or spawn failed. */
  exitCode: number | null;
  /** stdout captured up to the cap (partial when killed). */
  stdout: string;
  /** stderr captured up to the cap (partial when killed). */
  stderr: string;
  /** True when stdout hit the capture cap; further output was dropped. */
  stdoutTruncated: boolean;
  /** True when stderr hit the capture cap; further output was dropped. */
  stderrTruncated: boolean;
  /** Wall-clock duration of the run in milliseconds. */
  durationMs: number;
  /** Spawn-level failure (shell missing, etc.); command failures surface via
   *  exitCode instead. */
  error?: string;
}

export interface RunMeasureOptions {
  /** Test override; production default is MEASURE_TIMEOUT_MS (120 s). */
  timeoutMs?: number;
}

interface Capture {
  text: string;
  bytes: number;
  truncated: boolean;
}

function newCapture(): Capture {
  return { text: "", bytes: 0, truncated: false };
}

/** Drain a chunk into the capture, dropping (not buffering) past the cap. */
function feedCapture(cap: Capture, chunk: Buffer): void {
  if (cap.truncated) return;
  const remaining = MAX_STREAM_CAPTURE_BYTES - cap.bytes;
  if (chunk.length <= remaining) {
    cap.text += chunk.toString("utf8");
    cap.bytes += chunk.length;
  } else {
    cap.text += chunk.subarray(0, remaining).toString("utf8");
    cap.bytes += chunk.length;
    cap.truncated = true;
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Kill the child and its whole process tree (I6). */
function killProcessTree(child: { pid: number; kill(signal?: NodeJS.Signals | number): void }): void {
  if (process.platform === "win32") {
    const killer = spawn("taskkill", ["/T", "/F", "/PID", String(child.pid)], {
      stdio: "ignore",
      windowsHide: true,
    });
    killer.on("error", () => {
      try {
        child.kill("SIGKILL");
      } catch {
        // already gone
      }
    });
    return;
  }
  // POSIX: the child owns a process group (detached spawn); killing the group
  // reaps the shell plus every descendant that stayed in it.
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    // group already gone
  }
  try {
    child.kill("SIGKILL");
  } catch {
    // already gone
  }
}

/**
 * Run the measure command through the platform shell with a timeout.
 * Never throws: spawn-level failures come back as `error` on the result.
 */
export function runMeasureCommand(
  command: string,
  options: RunMeasureOptions = {},
): Promise<MeasureResult> {
  const timeoutMs = options.timeoutMs ?? MEASURE_TIMEOUT_MS;
  const startedAt = Date.now();
  const out = newCapture();
  const errStream = newCapture();

  return new Promise<MeasureResult>((resolve) => {
    let settled = false;
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = (result: Omit<MeasureResult, "command" | "durationMs">): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      if (settleTimer !== undefined) clearTimeout(settleTimer);
      resolve({ command, durationMs: Date.now() - startedAt, ...result });
    };

    let child;
    try {
      child = spawn(command, {
        shell: true,
        windowsHide: true,
        // POSIX: own process group so kill(-pid) reaps the tree; Windows
        // reaps via taskkill /T instead and must not detach.
        detached: process.platform !== "win32",
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      finish({
        timedOut: false,
        exitCode: null,
        stdout: "",
        stderr: "",
        stdoutTruncated: false,
        stderrTruncated: false,
        error: errorMessage(err),
      });
      return;
    }

    child.stdout?.on("data", (chunk: Buffer) => feedCapture(out, chunk));
    child.stderr?.on("data", (chunk: Buffer) => feedCapture(errStream, chunk));

    timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
      settleTimer = setTimeout(() => {
        finish({
          timedOut: true,
          exitCode: null,
          stdout: out.text,
          stderr: errStream.text,
          stdoutTruncated: out.truncated,
          stderrTruncated: errStream.truncated,
        });
      }, KILL_SETTLE_MS);
    }, timeoutMs);

    child.on("error", (err: Error) => {
      finish({
        timedOut,
        exitCode: null,
        stdout: out.text,
        stderr: errStream.text,
        stdoutTruncated: out.truncated,
        stderrTruncated: errStream.truncated,
        error: errorMessage(err),
      });
    });

    child.on("close", (code: number | null) => {
      finish({
        timedOut,
        exitCode: code,
        stdout: out.text,
        stderr: errStream.text,
        stdoutTruncated: out.truncated,
        stderrTruncated: errStream.truncated,
      });
    });
  });
}