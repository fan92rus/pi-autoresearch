/**
 * RPC behavior test (openspec install-extension-into-pi-rpc-behavior-test).
 *
 * Drives a fixture-driven RPC session over the JSONL protocol against
 * tests/fake-rpc-pi.mjs (scenario `research-loop`), which loads the REAL
 * pi-research-loop extension against a minimal pi-API shim. The session host
 * patches node:child_process BEFORE importing the extension (the proven
 * spawn-guard pattern, plan invariant I5) and reports every spawn attempt, so
 * the zero-git / measure-only invariant is observable from the client.
 *
 * Everything the session drives and every value it asserts comes from the
 * fixture payload (tests/fixtures/research-loop-rpc.json, adapted from the
 * pi-agile RPC fixtures); no payload literals are duplicated inline here.
 * The fixture is fail-closed: a missing/malformed payload fails the test with a
 * diagnostic naming the path.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

// Owner rule (2026-12-24): fixtures must not launch inside the test gate.
// This file drives a fixture-driven RPC session (spawns a session host), so
// it is skipped unless explicitly requested: PI_RUN_FIXTURE_TESTS=1.
if (process.env.PI_RUN_FIXTURE_TESTS !== "1") {
  console.log("rpc-behavior: fixture-driven RPC tests skipped (set PI_RUN_FIXTURE_TESTS=1 to run)");
  process.exit(0);
}
import { fileURLToPath } from "node:url";

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.dirname(TESTS_DIR);
const FIXTURE_PATH = path.join(TESTS_DIR, "fixtures", "research-loop-rpc.json");
const HOST_PATH = path.join(TESTS_DIR, "fake-rpc-pi.mjs");
const LOADER_PATH = path.join(TESTS_DIR, "redirect-loader.mjs");
const ENV_FILE = path.join(TESTS_DIR, "test.env");

// The host subprocess is spawned with cwd=REPO_ROOT and must use the same
// relative-path invocation as the npm test script (package.json): an absolute
// --experimental-loader path makes Node's ESM loader fail with
// ERR_UNSUPPORTED_ESM_URL_SCHEME, and a bare "tests/..." entry is parsed as a
// package specifier, so every path carries a leading "./".
const rel = (p) => `./${path.relative(REPO_ROOT, p).split(path.sep).join("/")}`;

/** Load the fixture payload; fail closed naming the path on missing/bad JSON. */
function loadFixture(fixturePath = FIXTURE_PATH) {
  let raw;
  try {
    raw = fs.readFileSync(fixturePath, "utf8");
  } catch (err) {
    throw new Error(
      `RPC behavior fixture missing or unreadable: ${fixturePath} (${err instanceof Error ? err.message : String(err)})`,
    );
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `RPC behavior fixture is not valid JSON: ${fixturePath} (${err instanceof Error ? err.message : String(err)})`,
    );
  }
}

function tmpProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "research-rpc-"));
}

/** Spawn the RPC session host and expose a small JSONL client. */
function startHost(cwd) {
  const child = spawn(
    process.execPath,
    [
      "--experimental-strip-types",
      `--env-file=${rel(ENV_FILE)}`,
      "--experimental-loader",
      rel(LOADER_PATH),
      rel(HOST_PATH),
    ],
    {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        FAKE_RPC_SCENARIO: "research-loop",
        FAKE_RPC_CWD: cwd,
        FAKE_RPC_FIXTURE: FIXTURE_PATH,
      },
      stdio: ["pipe", "pipe", "pipe"],
    },
  );

  const events = [];
  const waiters = [];
  let buffer = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      if (!line.trim()) continue;
      let rec;
      try {
        rec = JSON.parse(line);
      } catch {
        continue;
      }
      events.push(rec);
      for (const w of waiters) {
        if (!w.done && w.predicate(rec)) {
          w.done = true;
          w.resolve(rec);
        }
      }
    }
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });

  const waitFor = (predicate, label, timeoutMs = 20000) =>
    new Promise((resolve, reject) => {
      const existing = events.find(predicate);
      if (existing) return resolve(existing);
      const waiter = { predicate, resolve, done: false };
      waiters.push(waiter);
      const timer = setTimeout(() => {
        if (!waiter.done) {
          waiter.done = true;
          reject(new Error(`timeout waiting for ${label}; host stderr tail: ${stderr.slice(-500)}`));
        }
      }, timeoutMs);
      timer.unref?.();
    });
  const send = (rec) => child.stdin.write(`${JSON.stringify(rec)}\n`);
  const close = () =>
    new Promise((resolve) => {
      // The child may already have exited (e.g. a host startup error); in that
      // case the "close" event already fired and attaching a listener would hang.
      if (child.exitCode !== null || child.signalCode !== null) return resolve();
      child.once("close", resolve);
      child.stdin.end();
    });
  return { child, events, waitFor, send, close };
}

test("fixture is fail-closed: missing or malformed payload names the path", () => {
  // The real fixture loads and carries the session script.
  const fixture = loadFixture();
  assert.ok(Array.isArray(fixture.session?.steps) && fixture.session.steps.length > 0);

  // A missing fixture fails with a diagnostic naming the path.
  const missing = path.join(TESTS_DIR, "fixtures", "definitely-missing-fixture.json");
  assert.throws(() => loadFixture(missing), (err) => {
    assert.ok(err instanceof Error);
    assert.match(err.message, /definitely-missing-fixture\.json/);
    return true;
  });

  // Malformed JSON fails closed, also naming the path.
  const bad = path.join(os.tmpdir(), `research-rpc-bad-${process.pid}.json`);
  fs.writeFileSync(bad, "{ this is not json", "utf8");
  try {
    assert.throws(() => loadFixture(bad), (err) => {
      assert.match(err.message, /not valid JSON/);
      assert.ok(err.message.includes(bad));
      return true;
    });
  } finally {
    fs.rmSync(bad, { force: true });
  }
});

test("fixture-driven RPC session demonstrates the full behavior contract", async () => {
  const fixture = loadFixture();
  const steps = fixture.session.steps;
  const base = fixture.session.baseSystemPrompt;
  const budget = fixture.expectations.nudgeBudgetBytes;
  const dir = tmpProject();
  const researchPath = path.join(dir, ".auto", "research.md");
  const host = startHost(dir);

  try {
    let callSeq = 0;
    let turnSeq = 0;

    for (const step of steps) {
      if (step.kind === "tool") {
        callSeq += 1;
        const callId = `rpc-call-${callSeq}`;
        // Snapshot the research file right before the call so the inert-note
        // scenario can prove the file is left unchanged.
        const fileBefore = fs.existsSync(researchPath) ? fs.readFileSync(researchPath) : null;
        host.send({ id: `req-${callSeq}`, type: "tool_call", callId, tool: step.tool, args: step.args });
        const end = await host.waitFor(
          (r) => r.type === "tool_execution_end" && r.toolCallId === callId,
          `tool_execution_end for ${step.tool}`,
        );
        const result = end.result ?? {};
        const text = result.content?.[0]?.text ?? "";
        const exp = step.expect ?? {};
        assert.equal(
          result.isError === true,
          exp.isError === true,
          `${step.tool}: isError mismatch (got ${JSON.stringify(result)})`,
        );
        if (exp.status !== undefined) {
          assert.equal(result.details?.status, exp.status, `${step.tool}: details.status`);
        }
        if (exp.id !== undefined) assert.equal(result.details?.id, exp.id, `${step.tool}: details.id`);
        if (exp.kind !== undefined) assert.equal(result.details?.kind, exp.kind, `${step.tool}: details.kind`);
        if (exp.count !== undefined) assert.equal(result.details?.count, exp.count, `${step.tool}: details.count`);
        for (const needle of exp.contains ?? []) {
          assert.ok(text.includes(needle), `${step.tool}: expected text to contain ${JSON.stringify(needle)}; got ${JSON.stringify(text.slice(0, 200))}`);
        }
        // The inert note (error after finish) must leave the research file byte-identical.
        if (exp.isError === true && step.tool === "note" && fixture.expectations.researchFileUnchangedByInertNote) {
          const fileAfter = fs.readFileSync(researchPath);
          assert.deepEqual(fileAfter, fileBefore, "the inert note call must leave the research file unchanged");
        }
      } else if (step.kind === "prompt") {
        turnSeq += 1;
        host.send({ id: `req-prompt-${turnSeq}`, type: "prompt", message: step.message });
        const nud = await host.waitFor(
          (r) => r.type === "nudge_observed" && r.turn === turnSeq,
          `nudge_observed for turn ${turnSeq}`,
        );
        const exp = step.expect ?? {};
        assert.equal(nud.nudged, exp.nudged === true, `turn ${turnSeq}: nudged flag`);
        if (exp.nudged === true) {
          assert.equal(typeof nud.message, "string", `turn ${turnSeq}: nudge message must be a string`);
          for (const needle of exp.contains ?? []) {
            assert.ok(nud.message.includes(needle), `turn ${turnSeq}: nudge must contain ${JSON.stringify(needle)}`);
          }
          assert.ok(
            Buffer.byteLength(nud.message, "utf8") <= budget + 512,
            `turn ${turnSeq}: nudge must stay near the ${budget}-byte budget`,
          );
        }
      } else {
        assert.fail(`unknown session step kind: ${JSON.stringify(step)}`);
      }
    }

    // Spawn report: the session host records every child-process attempt.
    host.send({ id: "req-report", type: "session_report" });
    const report = await host.waitFor((r) => r.type === "spawn_report", "spawn_report");
    const spawns = report.spawns ?? [];
    const expSpawn = fixture.expectations.spawnReport;
    assert.equal(spawns.length, expSpawn.count, `expected exactly ${expSpawn.count} spawn(s), got ${spawns.length}`);
    const forbidden = new RegExp(expSpawn.forbiddenCommandPattern);
    for (const s of spawns) {
      const haystack = `${s.command} ${JSON.stringify(s.args ?? [])}`;
      assert.ok(!forbidden.test(haystack), `forbidden spawn detected (git): ${JSON.stringify(s)}`);
    }
    assert.equal(spawns[0]?.command, expSpawn.onlyCommand, "the only spawned command must be the registered measure command");
  } finally {
    await host.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});