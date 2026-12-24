/**
 * Increment-4 gate (openspec research-loop-rewrite, tasks #4, design.md
 * "e2e smoke"): the full research cycle through the pi entry —
 * research_start -> note add -> per-turn injection -> finish_research call 1
 * (verification, finish-pending) -> call 2 (finished, final report) ->
 * injection stops -> note inert.
 *
 * The extension is loaded through its default export against a fake pi api
 * (the same collector pattern as index-wiring.test.mjs); every tool is driven
 * through its registered definition exactly as the pi harness calls execute(),
 * with ctx.cwd as the research project. The research file is asserted through
 * the research-file.ts contract API (I2) and the path through details
 * (I3: ctx.cwd + .auto/research.md).
 *
 * OQ2 resolution: the cycle registers a measure command, so the spec scenario
 * "Measurement result is recorded" is exercised end-to-end through the real
 * entry. The measure command is the only process the cycle spawns (spec
 * "No autonomous execution"); the spawn guard lives in spawn-guard.test.mjs.
 */
import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import researchLoop from "../extensions/pi-research-loop/index.ts";
import { readResearchFile } from "../extensions/pi-research-loop/research-file.ts";

const BUDGET_BYTES = 16 * 1024;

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

function tmpProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "research-e2e-"));
}

function setupCycle() {
  const dir = tmpProject();
  const pi = fakePi();
  researchLoop(pi);
  const hook = pi.handlers.find((h) => h.name === "before_agent_start");
  assert.ok(hook, "before_agent_start handler must be registered");
  const tool = (name) => {
    const def = pi.tools.find((t) => t.name === name);
    assert.ok(def, `the tool must be registered under the exact name ${name}`);
    return def;
  };
  return {
    dir,
    ctx: { cwd: dir },
    researchPath: path.join(dir, ".auto", "research.md"),
    runHook: () => hook.handler({ systemPrompt: "BASE" }, { cwd: dir }),
    start: tool("research_start"),
    note: tool("note"),
    finish: tool("finish_research"),
  };
}

test("entry registers the full tool surface (research_start, note, finish_research)", () => {
  const pi = fakePi();
  researchLoop(pi);
  const names = pi.tools.map((t) => t.name).sort();
  assert.deepEqual(names, ["finish_research", "note", "research_start"]);
  for (const def of pi.tools) {
    assert.equal(typeof def.execute, "function");
    assert.ok(def.parameters, `${def.name} must declare a parameters schema`);
  }
});

test("e2e smoke: start -> note -> inject -> finish x2 -> no injection -> inert note", async () => {
  const { dir, ctx, researchPath, runHook, start, note, finish } = setupCycle();

  // 1. research_start creates the active research file (I3 path pinned).
  const startRes = await start.execute(
    "call-start",
    {
      goal: "Measure the export pipeline throughput",
      criteria: "throughput benchmark recorded",
      measure: "echo E2E-MEASURE-MARKER",
    },
    undefined,
    undefined,
    ctx,
  );
  assert.notEqual(startRes.isError, true, `start must succeed: ${JSON.stringify(startRes)}`);
  assert.equal(startRes.details.status, "active");
  assert.equal(startRes.details.researchPath, researchPath);
  assert.ok(fs.existsSync(researchPath), "the research file must exist at ctx.cwd/.auto/research.md");
  let state = readResearchFile(researchPath);
  assert.equal(state.status, "active");
  assert.equal(state.goal, "Measure the export pipeline throughput");
  assert.equal(state.criteria, "throughput benchmark recorded");
  assert.equal(state.measureCommand, "echo E2E-MEASURE-MARKER");

  // 2. note add appends the first note through the tool.
  const noteRes = await note.execute(
    "call-note",
    { action: "add", kind: "finding", text: "baseline captured on the reference branch" },
    undefined,
    undefined,
    ctx,
  );
  assert.notEqual(noteRes.isError, true, `note add must succeed: ${JSON.stringify(noteRes)}`);
  assert.equal(noteRes.details.id, "n1");
  state = readResearchFile(researchPath);
  assert.equal(state.notes.length, 1);
  assert.equal(state.notes[0].text, "baseline captured on the reference branch");

  // 3. The turn injection carries the goal card and the note, within budget.
  const inject1 = await runHook();
  assert.ok(inject1, "an active research must inject every turn");
  assert.ok(inject1.systemPrompt.startsWith("BASE"));
  const body1 = inject1.systemPrompt.slice("BASE\n\n".length);
  assert.ok(body1.includes("Measure the export pipeline throughput"));
  assert.ok(body1.includes("baseline captured on the reference branch"));
  assert.ok(Buffer.byteLength(body1, "utf8") <= BUDGET_BYTES);

  // 4. finish_research call 1: verification prompt, status finish-pending,
  //    measure result recorded (the spec scenario runs through the real entry).
  const finish1 = await finish.execute("call-finish-1", {}, undefined, undefined, ctx);
  assert.notEqual(finish1.isError, true, `call 1 must succeed: ${JSON.stringify(finish1)}`);
  assert.equal(finish1.details.status, "finish-pending");
  const prompt = finish1.content[0].text;
  assert.match(prompt, /Finish verification/, "call 1 must return the verification prompt");
  assert.ok(prompt.includes("Measure the export pipeline throughput"), "prompt carries the goal");
  assert.ok(prompt.includes("throughput benchmark recorded"), "prompt carries the criteria");
  assert.ok(prompt.includes("baseline captured on the reference branch"), "prompt carries the open notes");
  assert.ok(prompt.includes("E2E-MEASURE-MARKER"), "prompt carries the measure result");
  state = readResearchFile(researchPath);
  assert.equal(state.status, "finish-pending", "call 1 must NOT finish the research");
  assert.ok(state.measureResult.includes("E2E-MEASURE-MARKER"), "measure result must be recorded");

  // 5. finish_research call 2: finished + final report appended to the file.
  const finish2 = await finish.execute("call-finish-2", {}, undefined, undefined, ctx);
  assert.notEqual(finish2.isError, true, `call 2 must succeed: ${JSON.stringify(finish2)}`);
  assert.equal(finish2.details.status, "finished");
  const report = finish2.content[0].text;
  assert.ok(report.includes("## Final report"), "call 2 must return the final report");
  assert.match(report, /double call/, "the report must confirm the double call");
  assert.ok(report.includes("Measure the export pipeline throughput"));
  assert.ok(report.includes("E2E-MEASURE-MARKER"), "the report must carry the measure result");
  state = readResearchFile(researchPath);
  assert.equal(state.status, "finished");
  const raw = fs.readFileSync(researchPath, "utf8");
  assert.ok(raw.includes("## Final report"), "the final report must be appended to the file");

  // 6. After finish the hook injects nothing (spec: not injected when finished).
  const inject2 = await runHook();
  assert.equal(inject2, undefined, "a finished research must not inject");

  // 7. After finish the note tool is inert and the file is unchanged.
  const before = fs.readFileSync(researchPath);
  const noteAfter = await note.execute(
    "call-note-after",
    { action: "add", kind: "result", text: "must be refused" },
    undefined,
    undefined,
    ctx,
  );
  assert.equal(noteAfter.isError, true, "note after finish must be an error");
  const after = fs.readFileSync(researchPath);
  assert.deepEqual(before, after, "the research file must be unchanged by the inert call");
  assert.equal(readResearchFile(researchPath).status, "finished");
});