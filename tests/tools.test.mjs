/**
 * Increment-2 gate (openspec research-loop-rewrite, spec "research_start" and
 * "Note log", tasks #2): the research_start state machine (create / refine
 * while active / refuse while finish-pending / archive on restart after
 * finish) and the note tool (add / list / read / search).
 *
 * The tools are driven through their registered definitions (fake pi
 * collector), exactly as the pi harness calls execute(); ctx.cwd is the
 * research project. File state is asserted through the research-file.ts
 * contract API (I2) — the tools must not own the storage format.
 */
import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { registerLoopTools } from "../extensions/pi-research-loop/tools.ts";
import {
  createResearchFile,
  appendNote,
  readResearchFile,
  setStatus,
} from "../extensions/pi-research-loop/research-file.ts";

function tmpProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "loop-tools-"));
  return { dir, researchPath: path.join(dir, ".auto", "research.md") };
}

function collectTools() {
  const tools = [];
  registerLoopTools({ registerTool: (def) => tools.push(def) });
  return tools;
}

function findTool(name) {
  const def = collectTools().find((t) => t.name === name);
  assert.ok(def, `the tool must be registered under the exact name ${name}`);
  assert.equal(typeof def.execute, "function");
  assert.ok(def.parameters, "the tool must declare a parameters schema");
  return def;
}

function callStart(dir, params) {
  return findTool("research_start").execute("call-id", params, undefined, undefined, { cwd: dir });
}

// ---------------------------------------------------------------------------
// research_start (spec "research_start", AC1-AC3)
// ---------------------------------------------------------------------------

test("research_start creates .auto/research.md with status active and the three fields (AC1)", async () => {
  const { dir, researchPath } = tmpProject();
  const result = await callStart(dir, {
    goal: "Reduce p99 latency",
    criteria: "p99 < 200ms under load",
    measure: "npm run bench",
  });
  assert.notEqual(result.isError, true, `start must succeed: ${JSON.stringify(result)}`);
  assert.ok(fs.existsSync(researchPath), ".auto/research.md must exist");
  const state = readResearchFile(researchPath);
  assert.equal(state.status, "active");
  assert.equal(state.goal, "Reduce p99 latency");
  assert.equal(state.criteria, "p99 < 200ms under load");
  assert.equal(state.measureCommand, "npm run bench");
  const raw = fs.readFileSync(researchPath, "utf8");
  assert.match(raw, /^# Research Loop\nstatus: active\n/, "the file must carry the pinned header and status");
});

test("research_start works without a measure command (optional param, Q-d)", async () => {
  const { dir, researchPath } = tmpProject();
  const result = await callStart(dir, { goal: "g", criteria: "c" });
  assert.notEqual(result.isError, true, `start without measure must succeed: ${JSON.stringify(result)}`);
  const state = readResearchFile(researchPath);
  assert.equal(state.status, "active");
  assert.equal(state.measureCommand, "");
});

test("research_start while active refines the formulation with an audit note (startup protocol)", async () => {
  const { dir, researchPath } = tmpProject();
  await callStart(dir, { goal: "first goal", criteria: "c1" });
  appendNote(researchPath, { kind: "finding", text: "keep me" });
  const result = await callStart(dir, { goal: "refined goal" });
  assert.notEqual(result.isError, true, `refinement must succeed: ${JSON.stringify(result)}`);
  assert.equal(result.details.refined, true);
  const state = readResearchFile(researchPath);
  assert.equal(state.status, "active");
  assert.equal(state.goal, "refined goal");
  assert.equal(state.criteria, "c1", "untouched fields stay");
  assert.equal(state.notes.length, 2);
  const audit = state.notes[1];
  assert.equal(audit.kind, "decision");
  assert.match(audit.text, /goal formulation refined/);
  assert.match(audit.text, /first goal/);
  assert.ok(result.content[0].text.includes(audit.id), "the result names the audit note");
});

test("research_start while active with nothing to refine errors and leaves the file unchanged", async () => {
  const { dir, researchPath } = tmpProject();
  await callStart(dir, { goal: "g", criteria: "c" });
  const before = fs.readFileSync(researchPath);
  const empty = await callStart(dir, {});
  assert.equal(empty.isError, true, "a no-fields refinement must error");
  const same = await callStart(dir, { goal: "g" });
  assert.equal(same.isError, true, "an unchanged-fields refinement must error");
  assert.deepEqual(before, fs.readFileSync(researchPath), "the file must be untouched");
});

test("research_start during finish-pending is refused, file unchanged (Q-a)", async () => {
  const { dir, researchPath } = tmpProject();
  await callStart(dir, { goal: "g", criteria: "c" });
  setStatus(researchPath, "finish-pending");
  const before = fs.readFileSync(researchPath);
  const result = await callStart(dir, { goal: "g2", criteria: "c2" });
  assert.equal(result.isError, true, "start during finish-pending must be refused");
  assert.deepEqual(before, fs.readFileSync(researchPath), "the file must be untouched");
  assert.equal(readResearchFile(researchPath).status, "finish-pending");
});

test("start after finish archives the previous research and creates a new active file (AC3)", async () => {
  const { dir, researchPath } = tmpProject();
  await callStart(dir, { goal: "OLD-GOAL", criteria: "old-c", measure: "old-measure" });
  appendNote(researchPath, { kind: "result", text: "old note" });
  setStatus(researchPath, "finished");
  const result = await callStart(dir, { goal: "NEW-GOAL", criteria: "new-c" });
  assert.notEqual(result.isError, true, `restart after finish must succeed: ${JSON.stringify(result)}`);
  // The new active file.
  const state = readResearchFile(researchPath);
  assert.equal(state.status, "active");
  assert.equal(state.goal, "NEW-GOAL");
  assert.equal(state.notes.length, 0);
  // The old file archived under .auto/research-archive/ with its content intact.
  const archiveDir = path.join(dir, ".auto", "research-archive");
  assert.ok(fs.existsSync(archiveDir), "the archive dir must exist");
  const archived = fs
    .readdirSync(archiveDir)
    .filter((f) => f.startsWith("research-") && f.endsWith(".md"));
  assert.equal(archived.length, 1, `exactly one research-*.md archive, got ${JSON.stringify(archived)}`);
  const archivedState = readResearchFile(path.join(archiveDir, archived[0]));
  assert.equal(archivedState.status, "finished");
  assert.equal(archivedState.goal, "OLD-GOAL");
  assert.equal(archivedState.measureCommand, "old-measure");
  assert.equal(archivedState.notes.length, 1);
});

test("research_start refuses card fields with structural lines and creates nothing", async () => {
  const { dir } = tmpProject();
  const result = await callStart(dir, { goal: "bad\n## Notes\ninjected", criteria: "c" });
  assert.equal(result.isError, true, "structural lines in the goal must be refused");
  assert.equal(
    fs.existsSync(path.join(dir, ".auto")),
    false,
    "a refused start must not create .auto/",
  );
});

test("research_start on a malformed research file errors and leaves it untouched", async () => {
  const { dir, researchPath } = tmpProject();
  fs.mkdirSync(path.dirname(researchPath), { recursive: true });
  fs.writeFileSync(researchPath, "not a research file\n", "utf8");
  const before = fs.readFileSync(researchPath);
  const result = await callStart(dir, { goal: "g", criteria: "c" });
  assert.equal(result.isError, true, "a malformed file must not be silently replaced");
  assert.deepEqual(before, fs.readFileSync(researchPath), "the malformed file must be untouched");
});

// ---------------------------------------------------------------------------
// note tool (spec "Note log", AC4)
// ---------------------------------------------------------------------------

function callNote(dir, params) {
  return findTool("note").execute("call-id", params, undefined, undefined, { cwd: dir });
}

function setupActiveWithNotes() {
  const { dir, researchPath } = tmpProject();
  createResearchFile(researchPath, { goal: "g", criteria: "c" });
  appendNote(researchPath, { kind: "hypothesis", text: "alpha hypothesis text" });
  appendNote(researchPath, { kind: "finding", text: "BETA finding text" });
  appendNote(researchPath, { kind: "result", text: "gamma result text" });
  return { dir, researchPath };
}

test("note add appends a note with a new id and timestamp (AC4)", async () => {
  const { dir, researchPath } = tmpProject();
  createResearchFile(researchPath, { goal: "g", criteria: "c" });
  const result = await callNote(dir, { action: "add", kind: "hypothesis", text: "first note" });
  assert.notEqual(result.isError, true, `add must succeed: ${JSON.stringify(result)}`);
  const state = readResearchFile(researchPath);
  assert.equal(state.notes.length, 1);
  assert.equal(state.notes[0].id, "n1");
  assert.equal(state.notes[0].kind, "hypothesis");
  assert.equal(state.notes[0].text, "first note");
  assert.match(state.notes[0].timestamp, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, "ISO timestamp");
  // A second add gets the next id.
  const second = await callNote(dir, { action: "add", kind: "finding", text: "second note" });
  assert.notEqual(second.isError, true);
  assert.equal(readResearchFile(researchPath).notes.length, 2);
  assert.equal(readResearchFile(researchPath).notes[1].id, "n2");
});

test("note add refuses unknown kinds and multi-line text", async () => {
  const { dir, researchPath } = tmpProject();
  createResearchFile(researchPath, { goal: "g", criteria: "c" });
  const badKind = await callNote(dir, { action: "add", kind: "speculation", text: "x" });
  assert.equal(badKind.isError, true, "an unknown kind must be refused");
  const multiLine = await callNote(dir, { action: "add", kind: "finding", text: "line1\nline2" });
  assert.equal(multiLine.isError, true, "multi-line text must be refused");
  const missingText = await callNote(dir, { action: "add", kind: "finding" });
  assert.equal(missingText.isError, true, "missing text must be refused");
  assert.equal(readResearchFile(researchPath).notes.length, 0, "refused adds must not append");
});

test("note list shows the compact view: id, kind, timestamp, truncated text (AC4)", async () => {
  const { dir, researchPath } = tmpProject();
  createResearchFile(researchPath, { goal: "g", criteria: "c" });
  const longText = "L".repeat(100) + "TAIL-MARKER" + "R".repeat(50);
  appendNote(researchPath, { kind: "finding", text: longText });
  appendNote(researchPath, { kind: "decision", text: "short note" });
  const result = await callNote(dir, { action: "list" });
  assert.notEqual(result.isError, true);
  const text = result.content[0].text;
  assert.match(text, /n1 \(\d{4}-\d{2}-\d{2}T[\d:.]+Z\) finding: /, "list line: id, timestamp, kind");
  assert.ok(text.includes("L".repeat(80) + "..."), "long text must be truncated at 80 chars");
  assert.ok(!text.includes("TAIL-MARKER"), "the truncated tail (past char 80) must not appear");
  assert.ok(text.includes("short note"), "short text stays whole");
  assert.match(text, /n2 .* decision: short note/);
});

test("note read returns one full note; a missing id is an error (AC4, Q-c)", async () => {
  const { dir } = setupActiveWithNotes();
  const longText = "X".repeat(300);
  await callNote(dir, { action: "add", kind: "result", text: longText });
  const result = await callNote(dir, { action: "read", id: "n4" });
  assert.notEqual(result.isError, true, `read must succeed: ${JSON.stringify(result)}`);
  const text = result.content[0].text;
  assert.ok(text.includes(longText), "read returns the FULL text, not the truncated one");
  assert.match(text, /^n4 \(\d{4}-\d{2}-\d{2}T[\d:.]+Z\) result: /);
  const missing = await callNote(dir, { action: "read", id: "n99" });
  assert.equal(missing.isError, true, "reading a missing id must be an error");
  const noId = await callNote(dir, { action: "read" });
  assert.equal(noId.isError, true, "read without an id must be an error");
});

test("note search returns matching notes with ids and timestamps, case-insensitive (AC4, Q-b)", async () => {
  const { dir } = setupActiveWithNotes(); // alpha hypothesis / BETA finding / gamma result
  const byText = await callNote(dir, { action: "search", query: "ALPHA" });
  assert.notEqual(byText.isError, true);
  assert.match(byText.content[0].text, /n1 \(\d{4}-\d{2}-\d{2}T[\d:.]+Z\) hypothesis: alpha hypothesis text/);
  assert.ok(!byText.content[0].text.includes("BETA"), "non-matching notes must not be returned");
  const byKind = await callNote(dir, { action: "search", query: "finding" });
  assert.match(byKind.content[0].text, /n2 /, "search also matches the kind");
  const none = await callNote(dir, { action: "search", query: "zzz-no-such-string" });
  assert.notEqual(none.isError, true, "an empty search result is a success");
  const emptyQuery = await callNote(dir, { action: "search", query: "" });
  assert.notEqual(emptyQuery.isError, true, "an empty query is an empty success (Q-c)");
});

test("note close/reopen: transitions, list filters, search covers closed (closure)", async () => {
  const { dir, researchPath } = setupActiveWithNotes(); // n1 hypothesis / n2 finding / n3 result
  const closed = await callNote(dir, { action: "close", id: "n1", reason: "hypothesis refuted by probe" });
  assert.notEqual(closed.isError, true, `close must succeed: ${JSON.stringify(closed)}`);
  assert.match(
    closed.content[0].text,
    /^Closed n1 \(\d{4}-\d{2}-\d{2}T[\d:.]+Z\) hypothesis CLOSED: alpha hypothesis text\./,
  );
  assert.match(closed.content[0].text, /Verdict note n4 appended/, "reason appends a decision note");
  const after = readResearchFile(researchPath);
  assert.equal(after.notes[0].closed, true);
  assert.equal(after.notes[3].kind, "decision");
  assert.match(after.notes[3].text, /closure of n1: hypothesis refuted by probe/);
  const listOpen = await callNote(dir, { action: "list" });
  assert.ok(!listOpen.content[0].text.includes("n1 ("), "list defaults to open notes");
  const listClosed = await callNote(dir, { action: "list", status: "closed" });
  assert.match(
    listClosed.content[0].text,
    /n1 \(\d{4}-\d{2}-\d{2}T[\d:.]+Z\) hypothesis CLOSED: alpha hypothesis text/,
  );
  const search = await callNote(dir, { action: "search", query: "alpha" });
  assert.match(
    search.content[0].text,
    /n1 \(\d{4}-\d{2}-\d{2}T[\d:.]+Z\) hypothesis CLOSED: alpha hypothesis text/,
    "search covers closed notes by default",
  );
  const searchOpen = await callNote(dir, { action: "search", query: "alpha", status: "open" });
  assert.ok(!searchOpen.content[0].text.includes("alpha hypothesis"), "status=open hides closed");
  const again = await callNote(dir, { action: "close", id: "n1" });
  assert.equal(again.isError, true, "double close errors");
  const reopened = await callNote(dir, { action: "reopen", id: "n1" });
  assert.match(reopened.content[0].text, /Reopened note n1/);
  assert.equal(readResearchFile(researchPath).notes[0].closed, undefined);
  const badFilter = await callNote(dir, { action: "list", status: "bogus" });
  assert.equal(badFilter.isError, true, "an invalid status filter errors");
  const noId = await callNote(dir, { action: "close" });
  assert.equal(noId.isError, true, "close without an id errors");
});

test("note close rejects line terminators in reason before any write (blocker fix)", async () => {
  const { dir, researchPath } = setupActiveWithNotes();
  const before = fs.readFileSync(researchPath);
  for (const reason of ["cr\rinside", "ls\u2028inside", "ps\u2029inside"]) {
    const res = await callNote(dir, { action: "close", id: "n1", reason });
    assert.equal(res.isError, true, `reason with ${JSON.stringify(reason)} must error`);
    assert.deepEqual(
      fs.readFileSync(researchPath),
      before,
      "a rejected reason must leave the file untouched",
    );
  }
});

test("note list status=all shows open and closed; finish-pending stays mutable", async () => {
  const { dir, researchPath } = setupActiveWithNotes();
  await callNote(dir, { action: "close", id: "n1" });
  const all = await callNote(dir, { action: "list", status: "all" });
  assert.match(all.content[0].text, /n1 \(\d{4}-\d{2}-\d{2}T[\d:.]+Z\) hypothesis CLOSED: alpha hypothesis text/);
  assert.match(all.content[0].text, /n2 \(\d{4}-\d{2}-\d{2}T[\d:.]+Z\) finding: BETA finding text/);
  setStatus(researchPath, "finish-pending");
  const reopen = await callNote(dir, { action: "reopen", id: "n1" });
  assert.notEqual(reopen.isError, true, "finish-pending stays mutable (setNoteClosed contract)");
});

test("note close/reopen on finished are inert; blank search query with invalid status errors", async () => {
  const { dir, researchPath } = setupActiveWithNotes();
  const blankBadStatus = await callNote(dir, { action: "search", query: "   ", status: "bogus" });
  assert.equal(blankBadStatus.isError, true, "invalid status errors even on an empty query");
  setStatus(researchPath, "finished");
  const before = fs.readFileSync(researchPath);
  const closed = await callNote(dir, { action: "close", id: "n1" });
  const reopened = await callNote(dir, { action: "reopen", id: "n1" });
  assert.equal(closed.isError, true, "close on finished must be inert");
  assert.equal(reopened.isError, true, "reopen on finished must be inert");
  assert.deepEqual(fs.readFileSync(researchPath), before, "inert calls must not mutate");
});

test("note refuses parameters the action does not accept and whitespace-only reason", async () => {
  const { dir, researchPath } = setupActiveWithNotes();
  const before = fs.readFileSync(researchPath);
  const refusals = [
    { action: "list", status: "open", kind: "finding" },
    { action: "close", id: "n1", reason: "ok", status: "open" },
    { action: "reopen", id: "n1", reason: "x" },
    { action: "search", query: "alpha", kind: "finding" },
    { action: "add", kind: "finding", text: "x", status: "open" },
  ];
  for (const params of refusals) {
    const res = await callNote(dir, params);
    assert.equal(res.isError, true, `${JSON.stringify(params)} must error`);
  }
  const ws = await callNote(dir, { action: "close", id: "n1", reason: "   " });
  assert.equal(ws.isError, true, "whitespace-only reason must error");
  // Prototype-chain keys must not leak through the whitelist lookup:
  // clean "Unknown action" error, not a TypeError (review minor fix).
  for (const action of ["constructor", "__proto__", "toString"]) {
    const res = await callNote(dir, { action });
    assert.equal(res.isError, true, `action ${action} must error`);
    assert.match(res.content[0].text, /Unknown action/);
  }
  assert.deepEqual(fs.readFileSync(researchPath), before, "refusals leave the file untouched");
});

test("note on a finished research is inert: error, file unchanged (spec inert scenario)", async () => {
  const { dir, researchPath } = setupActiveWithNotes();
  setStatus(researchPath, "finished");
  const before = fs.readFileSync(researchPath);
  for (const params of [
    { action: "add", kind: "finding", text: "late note" },
    { action: "list" },
    { action: "read", id: "n1" },
    { action: "search", query: "alpha" },
  ]) {
    const result = await callNote(dir, params);
    assert.equal(result.isError, true, `note ${params.action} after finish must error`);
  }
  assert.deepEqual(before, fs.readFileSync(researchPath), "an inert note call must not touch the file");
});

test("note during finish-pending still works (appendNote contract)", async () => {
  const { dir, researchPath } = setupActiveWithNotes();
  setStatus(researchPath, "finish-pending");
  const result = await callNote(dir, { action: "add", kind: "result", text: "between calls" });
  assert.notEqual(result.isError, true, `add during finish-pending must succeed: ${JSON.stringify(result)}`);
  assert.equal(readResearchFile(researchPath).notes.length, 4);
  const list = await callNote(dir, { action: "list" });
  assert.notEqual(list.isError, true);
});

test("note without a research file errors and creates nothing", async () => {
  const { dir } = tmpProject(); // empty dir: no .auto at all
  const result = await callNote(dir, { action: "list" });
  assert.equal(result.isError, true, "note without research must be an error");
  assert.equal(fs.existsSync(path.join(dir, ".auto")), false, "a failed note must not create .auto/");
});

test("note refuses a missing or unknown action", async () => {
  const { dir } = setupActiveWithNotes();
  const noAction = await callNote(dir, {});
  assert.equal(noAction.isError, true, "note without an action must be an error");
  const badAction = await callNote(dir, { action: "delete" });
  assert.equal(badAction.isError, true, "an unknown action must be an error");
  assert.equal(readResearchFile(dir + "/.auto/research.md").notes.length, 3, "refused actions must not mutate");
});

// ---------------------------------------------------------------------------
// ask_owner (blocking question to the owner: select options or free input)
// ---------------------------------------------------------------------------

function fakeCtx(overrides = {}) {
  return {
    hasUI: true,
    ui: {
      select: async () => undefined,
      input: async () => undefined,
      ...overrides,
    },
  };
}

function callAsk(ctx, params) {
  return findTool("ask_owner").execute("call-id", params, undefined, undefined, ctx);
}

test("ask_owner reports no-ui when there is no interactive UI (headless fallback)", async () => {
  const result = await callAsk({ hasUI: false, ui: { select: async () => "x", input: async () => "y" } }, {
    question: "which database?",
  });
  assert.notEqual(result.isError, true, `no-ui must be a soft report, not an error: ${JSON.stringify(result)}`);
  assert.equal(result.details.asked, false);
  assert.equal(result.details.reason, "no-ui");
});

test("ask_owner with options uses select and returns the picked answer", async () => {
  let seenTitle = null;
  let seenOptions = null;
  const ctx = fakeCtx({ select: async (title, options) => {
    seenTitle = title;
    seenOptions = options;
    return "beta";
  } });
  const result = await callAsk(ctx, { question: "pick one", options: ["alpha", "beta"] });
  assert.notEqual(result.isError, true);
  assert.equal(seenTitle, "pick one");
  assert.deepEqual(seenOptions, ["alpha", "beta"]);
  assert.equal(result.details.mode, "select");
  assert.equal(result.details.answer, "beta");
  assert.match(result.content[0].text, /select.*beta/);
});

test("ask_owner without options uses input and returns the typed text", async () => {
  let calledSelect = false;
  let seenPlaceholder = null;
  const ctx = fakeCtx({
    select: async () => {
      calledSelect = true;
      return "should-not-happen";
    },
    input: async (_title, placeholder) => {
      seenPlaceholder = placeholder;
      return "typed answer";
    },
  });
  const result = await callAsk(ctx, { question: "free text?", placeholder: "hint" });
  assert.notEqual(result.isError, true);
  assert.equal(calledSelect, false, "input mode must not call select");
  assert.equal(seenPlaceholder, "hint");
  assert.equal(result.details.mode, "input");
  assert.equal(result.details.answer, "typed answer");
});

test("ask_owner reports cancellation when the owner dismisses the dialog", async () => {
  const ctx = fakeCtx({ select: async () => undefined });
  const result = await callAsk(ctx, { question: "pick", options: ["a", "b"] });
  assert.notEqual(result.isError, true);
  assert.equal(result.details.asked, true);
  assert.equal(result.details.cancelled, true);
});

test("ask_owner refuses an empty question", async () => {
  const result = await callAsk(fakeCtx(), { question: "   " });
  assert.equal(result.isError, true, "an empty question must be an error");
});

test("ask_owner treats an empty options array as free text (input path)", async () => {
  let calledSelect = false;
  const ctx = fakeCtx({
    select: async () => {
      calledSelect = true;
      return "should-not-happen";
    },
    input: async () => "typed",
  });
  const result = await callAsk(ctx, { question: "q", options: [] });
  assert.notEqual(result.isError, true);
  assert.equal(calledSelect, false, "empty options must fall to the input path");
  assert.equal(result.details.mode, "input");
});

test("ask_owner reports cancellation in input mode too", async () => {
  const ctx = fakeCtx({ input: async () => undefined });
  const result = await callAsk(ctx, { question: "free?" });
  assert.notEqual(result.isError, true);
  assert.equal(result.details.cancelled, true);
  assert.equal(result.details.mode, "input");
});

test("ask_owner refuses a missing question", async () => {
  const result = await callAsk(fakeCtx(), {});
  assert.equal(result.isError, true, "a missing question must be an error");
});