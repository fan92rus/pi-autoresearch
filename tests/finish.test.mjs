/**
 * Increment-3 gate (openspec research-loop-rewrite, spec "Finish double-call
 * gate", tasks #3): the two-call finish state machine, the verification
 * prompt, the final report, inertness after finish, the outside-research
 * error, and the measure-result persistence between the calls (OQ1).
 *
 * The tool is driven through its registered definition (fake pi collector),
 * exactly as the pi harness calls execute(); ctx.cwd is the research project.
 */
import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { registerFinishTool } from "../extensions/pi-research-loop/finish.ts";
import {
  createResearchFile,
  appendNote,
  readResearchFile,
  setStatus,
  setNoteClosed,
} from "../extensions/pi-research-loop/research-file.ts";

function tmpProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "finish-gate-"));
  return { dir, researchPath: path.join(dir, ".auto", "research.md") };
}

function collectFinishTool() {
  const tools = [];
  registerFinishTool({ registerTool: (def) => tools.push(def) });
  const def = tools.find((t) => t.name === "finish_research");
  assert.ok(def, "the tool must be registered under the exact name finish_research");
  assert.equal(typeof def.execute, "function");
  assert.ok(def.parameters, "the tool must declare a parameters schema");
  return def;
}

function callFinish(dir) {
  const def = collectFinishTool();
  return def.execute("call-id", {}, undefined, undefined, { cwd: dir });
}

test("finish prompt counts open as unresolved and marks closed notes", async () => {
  const { dir, researchPath } = tmpProject();
  createResearchFile(researchPath, { goal: "g", criteria: "c" });
  appendNote(researchPath, { kind: "finding", text: "open one" });
  appendNote(researchPath, { kind: "finding", text: "closed one" });
  setNoteClosed(researchPath, "n2", true);
  const first = await callFinish(dir);
  assert.notEqual(first.isError, true, `first call must succeed: ${JSON.stringify(first)}`);
  const t1 = first.content[0].text;
  assert.match(t1, /open \(unresolved\): 1, closed: 1/);
  assert.match(t1, /CLOSED/, "closed notes carry the marker in the prompt");
  const second = await callFinish(dir);
  assert.notEqual(second.isError, true);
  assert.match(second.content[0].text, /Notes recorded: 2 \(open 1, closed 1\)/);
});

function setupActiveResearch(extra) {
  const { dir, researchPath } = tmpProject();
  createResearchFile(researchPath, {
    goal: "Reduce p99 latency",
    criteria: "p99 < 200ms",
    measureCommand: "echo MEASURE-MARKER",
    ...extra,
  });
  appendNote(researchPath, { kind: "finding", text: "intermediate finding" });
  return { dir, researchPath };
}

test("first call verifies, does not finish (AC1)", async () => {
  const { dir, researchPath } = setupActiveResearch();
  const result = await callFinish(dir);
  assert.notEqual(result.isError, true, `call 1 must succeed: ${JSON.stringify(result)}`);
  const text = result.content[0].text;
  // Verification prompt carries goal, criteria, open notes and measure result.
  assert.ok(text.includes("Reduce p99 latency"), "prompt must contain the goal");
  assert.ok(text.includes("p99 < 200ms"), "prompt must contain the criteria");
  assert.ok(text.includes("intermediate finding"), "prompt must contain the open notes");
  assert.ok(text.includes("MEASURE-MARKER"), "prompt must contain the measure result");
  // Status is finish-pending — NOT finished.
  const state = readResearchFile(researchPath);
  assert.equal(state.status, "finish-pending");
  // OQ1: the measure result persists between the two calls.
  assert.ok(state.measureResult.includes("MEASURE-MARKER"));
});

test("second call finishes with a final report (AC2)", async () => {
  const { dir, researchPath } = setupActiveResearch();
  await callFinish(dir); // call 1: verification
  const result = await callFinish(dir); // call 2: finish
  assert.notEqual(result.isError, true, `call 2 must succeed: ${JSON.stringify(result)}`);
  const text = result.content[0].text;
  assert.ok(text.includes("## Final report"), "the final report section must be returned");
  assert.match(text, /double call/, "the report must confirm the double call");
  assert.match(text, /Notes recorded: 1/, "the report must carry the note count");
  assert.ok(text.includes("Reduce p99 latency"), "the report must carry the goal");
  assert.ok(text.includes("MEASURE-MARKER"), "the report must carry the measure result");
  const state = readResearchFile(researchPath);
  assert.equal(state.status, "finished");
  const raw = fs.readFileSync(researchPath, "utf8");
  assert.ok(raw.includes("## Final report"), "the final report must be appended to the file");
  assert.ok(raw.includes("MEASURE-MARKER"), "the measure result must survive into the file");
});

test("research tools are inert after finish (AC2, finish half)", async () => {
  const { dir, researchPath } = setupActiveResearch();
  await callFinish(dir);
  await callFinish(dir);
  const before = fs.readFileSync(researchPath);
  const result = await callFinish(dir); // third call: inert
  assert.equal(result.isError, true, "a call after finish must be an error");
  assert.ok(result.content[0].text.length > 0, "the error must carry an explanation");
  const after = fs.readFileSync(researchPath);
  assert.deepEqual(before, after, "the research file must be unchanged by an inert call");
  assert.equal(readResearchFile(researchPath).status, "finished");
});

test("finish outside active research errors and creates nothing (AC3)", async () => {
  const { dir } = tmpProject(); // empty dir: no .auto at all
  const result = await callFinish(dir);
  assert.equal(result.isError, true, "finish without research must be an error");
  assert.ok(result.content[0].text.length > 0);
  assert.equal(
    fs.existsSync(path.join(dir, ".auto")),
    false,
    "a failed finish must not create .auto/",
  );
  assert.equal(fs.existsSync(path.join(dir, ".auto", "research.md")), false);
});

test("measure result survives a note added between the two calls (OQ1)", async () => {
  const { dir, researchPath } = setupActiveResearch();
  await callFinish(dir); // call 1 records the measure result
  appendNote(researchPath, { kind: "result", text: "note added between calls" });
  const result = await callFinish(dir); // call 2 must still carry the measure result
  assert.notEqual(result.isError, true);
  assert.ok(result.content[0].text.includes("MEASURE-MARKER"), "measure result lost between calls");
  const state = readResearchFile(researchPath);
  assert.equal(state.status, "finished");
  assert.equal(state.notes.length, 2);
});

test("no measure command: verification proceeds and the report says so", async () => {
  const { dir, researchPath } = tmpProject();
  createResearchFile(researchPath, { goal: "g", criteria: "c" }); // no measure command
  const call1 = await callFinish(dir);
  assert.notEqual(call1.isError, true);
  assert.match(call1.content[0].text, /no measure command/i);
  assert.equal(readResearchFile(researchPath).status, "finish-pending");
  const call2 = await callFinish(dir);
  assert.notEqual(call2.isError, true);
  assert.match(call2.content[0].text, /no measure command/i);
  assert.equal(readResearchFile(researchPath).status, "finished");
});

test("measure output containing structural lines cannot corrupt the research file", async () => {
  const { dir, researchPath } = tmpProject();
  createResearchFile(researchPath, {
    goal: "GOAL-INTACT",
    criteria: "c",
    // The command prints lines the parser would read as structural markers.
    measureCommand: `node -e "console.log('## Notes'); console.log('not-a-note-line')"`,
  });
  const call1 = await callFinish(dir);
  assert.notEqual(call1.isError, true, `call 1 must survive hostile output: ${JSON.stringify(call1)}`);
  const call2 = await callFinish(dir);
  assert.notEqual(call2.isError, true, `call 2 must survive hostile output: ${JSON.stringify(call2)}`);
  // Parsing must not throw and the goal card must not be re-routed/corrupted.
  const state = readResearchFile(researchPath);
  assert.equal(state.status, "finished");
  assert.equal(state.goal, "GOAL-INTACT");
  assert.equal(state.notes.length, 0);
});

test("a failing measure command is recorded, not fatal", async () => {
  const { dir, researchPath } = tmpProject();
  createResearchFile(researchPath, {
    goal: "g",
    criteria: "c",
    measureCommand: `node -e "process.exit(3)"`,
  });
  const call1 = await callFinish(dir);
  assert.notEqual(call1.isError, true, "a failing measure command must not fail the gate");
  assert.match(call1.content[0].text, /exit(?:ed)? (?:with )?code 3|3/, "the exit code must be shown");
  assert.equal(readResearchFile(researchPath).status, "finish-pending");
  const call2 = await callFinish(dir);
  assert.notEqual(call2.isError, true);
  assert.equal(readResearchFile(researchPath).status, "finished");
});

test("the second call never re-runs the measure command (side-effect counter)", async () => {
  const { dir, researchPath } = tmpProject();
  const counter = path.join(dir, "measure-runs.txt");
  // Forward slashes: Windows fs accepts them, and JS single-quoted strings
  // keep them verbatim (no backslash-escape loss inside node -e).
  const counterFwd = counter.replace(/\\/g, "/");
  createResearchFile(researchPath, {
    goal: "g",
    criteria: "c",
    measureCommand: `node -e "require('fs').appendFileSync('${counterFwd}', 'x')"`,
  });
  const call1 = await callFinish(dir);
  assert.notEqual(call1.isError, true);
  assert.equal(fs.readFileSync(counter, "utf8"), "x", "call 1 must run the measure command once");
  const call2 = await callFinish(dir);
  assert.notEqual(call2.isError, true);
  assert.equal(
    fs.readFileSync(counter, "utf8"),
    "x",
    "call 2 must NOT re-run the measure command",
  );
  assert.equal(readResearchFile(researchPath).status, "finished");
});

// --- adversarial-review-finish-gate, axis 1: finish-state mutation ---

test("malformed research file is refused and left byte-for-byte unchanged (R1 mutation resistance)", async () => {
  const { dir, researchPath } = tmpProject();
  // A note line that violates the note-line grammar (adversarial mutation).
  const malformed = [
    "# Research Loop",
    "status: active",
    "## Goal",
    "g",
    "## Criteria",
    "c",
    "## Measure command",
    "",
    "## Notes",
    "- not-a-note-line",
    "",
  ].join("\n");
  fs.mkdirSync(path.dirname(researchPath), { recursive: true });
  fs.writeFileSync(researchPath, malformed, "utf8");
  const before = fs.readFileSync(researchPath);
  const result = await callFinish(dir);
  assert.equal(result.isError, true, "a malformed research file must be refused");
  assert.match(result.content[0].text, /malformed/i);
  const after = fs.readFileSync(researchPath);
  assert.deepEqual(before, after, "the malformed file must be left byte-for-byte unchanged");
});

test("externally flipped finish-pending finishes without spawning the measure (R1, OQ-a)", async () => {
  const { dir, researchPath } = tmpProject();
  const counter = path.join(dir, "measure-runs.txt");
  const counterFwd = counter.replace(/\\/g, "/");
  createResearchFile(researchPath, {
    goal: "g",
    criteria: "c",
    measureCommand: `node -e "require('fs').appendFileSync('${counterFwd}', 'x')"`,
  });
  // External mutation: status flipped to finish-pending WITHOUT the measure
  // having run (no measure result recorded). The state machine must still
  // run the finish transition, and the finish branch must NOT spawn.
  setStatus(researchPath, "finish-pending");
  const result = await callFinish(dir);
  assert.notEqual(result.isError, true, `the flip must be handled: ${JSON.stringify(result)}`);
  assert.equal(readResearchFile(researchPath).status, "finished");
  assert.ok(
    fs.readFileSync(researchPath, "utf8").includes("## Final report"),
    "the final report must be appended",
  );
  assert.equal(
    fs.existsSync(counter),
    false,
    "the finish branch must not spawn the measure command",
  );
  // The report must not claim no command was registered when one IS registered.
  const text = result.content[0].text;
  assert.ok(
    !/no measure command registered/i.test(text),
    `misleading report text: ${text}`,
  );
  assert.match(text, /measure command registered but no measurement result/i);
});

test("injected measure result section is overwritten by the real measure (R1 mutation)", async () => {
  const { dir, researchPath } = tmpProject();
  createResearchFile(researchPath, {
    goal: "g",
    criteria: "c",
    measureCommand: "echo REAL-MEASURE",
  });
  // External mutation: a fake '## Measure result' section is injected.
  fs.appendFileSync(researchPath, "\n## Measure result\nSPOOFED-MEASURE\n", "utf8");
  const call1 = await callFinish(dir);
  assert.notEqual(call1.isError, true, `call 1 must survive the injection: ${JSON.stringify(call1)}`);
  const state = readResearchFile(researchPath);
  assert.ok(
    state.measureResult.includes("REAL-MEASURE"),
    "the real measure result must replace the injected one",
  );
  assert.ok(
    !state.measureResult.includes("SPOOFED-MEASURE"),
    "the injected measure result must not survive call 1",
  );
  assert.equal(state.status, "finish-pending");
});