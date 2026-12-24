/**
 * Increment-4 gate (openspec research-loop-rewrite, tasks #4, design.md
 * "no-git / no-execution" invariants, spec "No git automation" and "No
 * autonomous execution"): the spawn guard.
 *
 * Mechanism (plan invariant I5, probe-verified on Node v24.22.3): the CJS
 * exports of node:child_process are patched BEFORE the extension is imported;
 * the patch is then visible to measure.ts's ESM named `spawn` import, because
 * node --test runs each test file in its own process and the first ESM import
 * of the builtin happens through the extension import below. The patched
 * spawn is a hermetic recorder returning a fake child (close 0 on the next
 * tick) — this file spawns nothing real; the measure command's real-run
 * behaviour is measure.test.mjs's territory, the guard's job is WHICH commands
 * would be spawned.
 *
 * OQ1 resolution: the patch lives inside this test file (per-file process
 * isolation makes it safe); tests/redirect-loader.mjs stays untouched.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

// --- child_process patch: installed BEFORE the extension is imported.
const nodeRequire = createRequire(import.meta.url);
const cp = nodeRequire("node:child_process");

const calls = [];

function fakeChild() {
  const { EventEmitter } = nodeRequire("node:events");
  const child = new EventEmitter();
  child.stdout = null; // measure.ts uses child.stdout?.on(...) — null-safe
  child.stderr = null;
  child.pid = 4242;
  child.kill = () => {};
  // Resolve the measure promise without spawning anything real.
  process.nextTick(() => child.emit("close", 0));
  return child;
}

cp.spawn = (command, args, options) => {
  calls.push({
    surface: "spawn",
    command: String(command),
    args: Array.isArray(args) ? args.slice() : undefined,
    options,
  });
  return fakeChild();
};

// Every other child_process surface is forbidden for the extension; a call is
// recorded and then fails the test loudly (nothing in the extension uses them
// — the source-scan test below pins child_process to measure.ts).
for (const name of ["spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) {
  cp[name] = (...args) => {
    calls.push({ surface: name, command: String(args[0]), args: undefined, options: undefined });
    throw new Error(`spawn guard: forbidden surface ${name}(${String(args[0])})`);
  };
}
if (cp.promises && typeof cp.promises === "object") {
  for (const name of ["spawn", "exec", "execFile"]) {
    if (typeof cp.promises[name] === "function") {
      cp.promises[name] = async (...args) => {
        calls.push({ surface: `promises.${name}`, command: String(args[0]) });
        throw new Error(`spawn guard: forbidden surface promises.${name}(${String(args[0])})`);
      };
    }
  }
}

// --- import the extension only after the patch is in place (I5 ordering).
const { default: researchLoop } = await import("../extensions/pi-research-loop/index.ts");
const { readResearchFile } = await import("../extensions/pi-research-loop/research-file.ts");

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.join(path.dirname(TESTS_DIR), "extensions", "pi-research-loop");

const MEASURE_COMMAND = "echo GUARD-MEASURE-MARKER";

function fakePi() {
  const handlers = [];
  const tools = [];
  return {
    handlers,
    tools,
    on: (name, handler) => handlers.push({ name, handler }),
    registerTool: (def) => tools.push(def),
    registerCommand: () => {},
  };
}

function beginCycle() {
  calls.length = 0;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "research-guard-"));
  const pi = fakePi();
  researchLoop(pi);
  const tool = (name) => {
    const def = pi.tools.find((t) => t.name === name);
    assert.ok(def, `the tool must be registered under the exact name ${name}`);
    return def;
  };
  const ctx = { cwd: dir };
  return {
    dir,
    ctx,
    researchPath: path.join(dir, ".auto", "research.md"),
    start: () =>
      tool("research_start").execute(
        "guard-start",
        {
          goal: "Measure the loop throughput",
          criteria: "throughput benchmark recorded",
          measure: MEASURE_COMMAND,
        },
        undefined,
        undefined,
        ctx,
      ),
    addNote: () =>
      tool("note").execute(
        "guard-note",
        { action: "add", kind: "finding", text: "guard probe note" },
        undefined,
        undefined,
        ctx,
      ),
    finish: () => tool("finish_research").execute("guard-finish", {}, undefined, undefined, ctx),
    noteAfterFinish: () =>
      tool("note").execute(
        "guard-note-after",
        { action: "add", kind: "result", text: "must be refused" },
        undefined,
        undefined,
        ctx,
      ),
  };
}

function gitViolations() {
  return calls.filter(
    (c) => /\bgit\b/i.test(c.command) || /\bgit\b/i.test(JSON.stringify(c.args ?? [])),
  );
}

test("source scan: measure.ts is the only module importing node:child_process", () => {
  const files = fs.readdirSync(EXT_DIR).filter((f) => f.endsWith(".ts"));
  assert.ok(files.includes("measure.ts"), "measure.ts must exist");
  for (const f of files) {
    const src = fs.readFileSync(path.join(EXT_DIR, f), "utf8");
    const importsCp = /node:child_process/.test(src);
    assert.equal(
      importsCp,
      f === "measure.ts",
      `${f}: the child_process import must be confined to measure.ts`,
    );
  }
});

test("research_start spawns zero processes", async () => {
  const c = beginCycle();
  const res = await c.start();
  assert.notEqual(res.isError, true, `start must succeed: ${JSON.stringify(res)}`);
  assert.deepEqual(calls, [], "research_start must not spawn anything");
});

test("note add spawns zero processes", async () => {
  const c = beginCycle();
  const startRes = await c.start();
  assert.notEqual(startRes.isError, true);
  const noteRes = await c.addNote();
  assert.notEqual(noteRes.isError, true, `note add must succeed: ${JSON.stringify(noteRes)}`);
  assert.deepEqual(calls, [], "start and note must not spawn anything");
});

test("finish call 1 runs only the measure command; call 2 spawns nothing", async () => {
  const c = beginCycle();
  await c.start();
  await c.addNote();
  assert.deepEqual(calls, [], "start and note must not spawn anything");
  const r1 = await c.finish();
  assert.notEqual(r1.isError, true, `call 1 must succeed: ${JSON.stringify(r1)}`);
  assert.equal(readResearchFile(c.researchPath).status, "finish-pending");
  assert.equal(calls.length, 1, "finish call 1 must spawn exactly the measure command");
  assert.equal(calls[0].surface, "spawn");
  assert.equal(calls[0].command, MEASURE_COMMAND, "the spawned command must be the registered measure command");
  const r2 = await c.finish();
  assert.notEqual(r2.isError, true, `call 2 must succeed: ${JSON.stringify(r2)}`);
  assert.equal(readResearchFile(c.researchPath).status, "finished");
  assert.equal(calls.length, 1, "finish call 2 must not re-run the measure command");
});

test("no git process anywhere in the cycle; note after finish is inert", async () => {
  const c = beginCycle();
  await c.start();
  await c.addNote();
  await c.finish();
  await c.finish();
  const res = await c.noteAfterFinish();
  assert.equal(res.isError, true, "note after finish must be an error");
  assert.deepEqual(gitViolations(), [], "no git process may be spawned at any point");
  assert.equal(calls.length, 1, "the whole cycle spawns only the measure command");
  assert.equal(calls[0].command, MEASURE_COMMAND);
});