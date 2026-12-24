/**
 * Increment-3 gate, slice 1 (openspec research-loop-rewrite, design.md
 * "measure.ts" + invariant I6 + AC4): the measure command runs through a
 * shell, is killed at the timeout together with its whole process tree, and
 * the partial output captured up to the kill is recorded.
 *
 * The production timeout (MEASURE_TIMEOUT_MS === 120_000) is pinned as a
 * constant; the kill behaviour is proven with an injected short timeout so
 * the suite never waits 120 s of wall clock.
 */
import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { runMeasureCommand, MEASURE_TIMEOUT_MS } from "../extensions/pi-research-loop/measure.ts";

test("MEASURE_TIMEOUT_MS is the pinned 120 s production timeout", () => {
  assert.equal(MEASURE_TIMEOUT_MS, 120_000);
});

test("captures stdout, stderr and the exit code of a finished command", async () => {
  // Same echo/redirection syntax works under cmd.exe and /bin/sh; the cmd
  // quirk (echo appends the "1" of 1>&2 to the text) is tolerated by includes().
  const command =
    process.platform === "win32"
      ? "echo OUT-MARK & echo ERR-MARK 1>&2"
      : "echo OUT-MARK; echo ERR-MARK 1>&2";
  const result = await runMeasureCommand(command, { timeoutMs: 15_000 });
  assert.equal(result.timedOut, false);
  assert.equal(result.exitCode, 0);
  assert.ok(result.stdout.includes("OUT-MARK"), `stdout: ${JSON.stringify(result.stdout)}`);
  assert.ok(result.stderr.includes("ERR-MARK"), `stderr: ${JSON.stringify(result.stderr)}`);
  assert.equal(result.stdoutTruncated, false);
  assert.equal(result.stderrTruncated, false);
  assert.equal(result.error, undefined);
  assert.ok(result.durationMs >= 0);
});

test("the command is killed at the timeout and the partial result is recorded", async () => {
  // Prints a marker, then sleeps far past the injected timeout.
  const command = `node -e "console.log('PARTIAL-MARK'); setTimeout(function () {}, 60000)"`;
  const started = Date.now();
  const result = await runMeasureCommand(command, { timeoutMs: 500 });
  const elapsed = Date.now() - started;
  assert.equal(result.timedOut, true);
  assert.ok(result.stdout.includes("PARTIAL-MARK"), `partial stdout lost: ${JSON.stringify(result.stdout)}`);
  assert.ok(elapsed < 10_000, `kill did not fire promptly (elapsed ${elapsed}ms)`);
  // The result must record the wall-clock duration of the timed-out run.
  assert.ok(result.durationMs > 0, `duration not recorded on the timeout path: ${result.durationMs}`);
});

test("the capture cap bounds a chatty command (partial capture stays within the cap)", async () => {
  // 300 KB of stdout (past the 256 KB per-stream cap), then sleep past the
  // injected timeout. The capture must stop at the cap and flag truncation.
  const command = `node -e "console.log('x'.repeat(300 * 1024)); setTimeout(function () {}, 60000)"`;
  const result = await runMeasureCommand(command, { timeoutMs: 1000 });
  assert.equal(result.timedOut, true);
  assert.equal(result.stdoutTruncated, true, "a 300 KB stream must hit the 256 KB capture cap");
  assert.ok(
    Buffer.byteLength(result.stdout, "utf8") <= 256 * 1024,
    `capture exceeded the cap: ${Buffer.byteLength(result.stdout, "utf8")} bytes`,
  );
});

test("the kill reaps the whole process tree (descendants die with the command)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "measure-tree-"));
  try {
    const childScript = path.join(dir, "heartbeat-child.mjs");
    const parentScript = path.join(dir, "measure-parent.mjs");
    const heartbeat = path.join(dir, "heartbeat.txt");
    // Write once immediately: on a loaded parallel test run the child may
    // start late, and the tree-kill assertion needs the file to exist.
    fs.writeFileSync(
      childScript,
      "import * as fs from 'node:fs';\n" +
        "const f = process.argv[2];\n" +
        "fs.writeFileSync(f, String(Date.now()));\n" +
        "setInterval(() => fs.writeFileSync(f, String(Date.now())), 100);\n",
    );
    fs.writeFileSync(
      parentScript,
      "import { spawn } from 'node:child_process';\n" +
        `spawn(process.execPath, [${JSON.stringify(childScript)}, process.argv[2]], { stdio: 'ignore' });\n` +
        "setTimeout(function () {}, 60000);\n",
    );
    // Quoted paths: proves the shell spawn survives quoting (probe-verified).
    const command = `node "${parentScript}" "${heartbeat}"`;
    const result = await runMeasureCommand(command, { timeoutMs: 2000 });
    assert.equal(result.timedOut, true);
    assert.ok(fs.existsSync(heartbeat), "descendant must have been running before the kill");
    // Settle: the kill must have fully propagated, then the heartbeat must freeze.
    await new Promise((r) => setTimeout(r, 700));
    const m1 = fs.statSync(heartbeat).mtimeMs;
    await new Promise((r) => setTimeout(r, 700));
    const m2 = fs.statSync(heartbeat).mtimeMs;
    assert.equal(m1, m2, "descendant process survived the tree kill (heartbeat still ticking)");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});