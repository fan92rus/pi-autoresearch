/**
 * Increment-2 contract gate (openspec research-loop-rewrite, design.md
 * "API research-file.ts" + Q5): self-contained round-trip of the research-file
 * module — no pi-stub dependency, so the gate covers the contract module.
 */
import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  readResearchFile,
  parseResearchFile,
  serializeResearchFile,
  createResearchFile,
  appendNote,
  setStatus,
  setMeasureResult,
  archiveResearchFile,
  buildInjection,
  refineResearchFile,
  setNoteClosed,
  closeNote,
} from "../extensions/pi-research-loop/research-file.ts";

function tmpProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "research-loop-"));
  return { dir, researchPath: path.join(dir, ".auto", "research.md") };
}

test("contract API: the design.md functions are exported", () => {
  const fns = {
    readResearchFile,
    parseResearchFile,
    serializeResearchFile,
    createResearchFile,
    appendNote,
    setStatus,
    archiveResearchFile,
    buildInjection,
    refineResearchFile,
    setNoteClosed,
    closeNote,
  };
  assert.equal(Object.keys(fns).length, 11);
  for (const [name, fn] of Object.entries(fns)) {
    assert.equal(typeof fn, "function", `${name} must be a function`);
  }
});

test("Q5 round-trip: create -> append -> setStatus -> parse -> serialize -> archive -> buildInjection", () => {
  const { dir, researchPath } = tmpProject();
  const state = createResearchFile(researchPath, {
    goal: "Reduce p99 latency of the export path",
    criteria: "p99 < 200ms on the benchmark suite",
    measureCommand: "npm run bench",
  });
  assert.equal(state.status, "active");
  assert.ok(fs.existsSync(researchPath));

  const id1 = appendNote(researchPath, { kind: "hypothesis", text: "caching the manifest helps" });
  const id2 = appendNote(researchPath, { kind: "finding", text: "p99 dropped 12 percent" });
  assert.equal(id1, "n1");
  assert.equal(id2, "n2");

  setStatus(researchPath, "finish-pending");
  const parsed = readResearchFile(researchPath);
  assert.equal(parsed.status, "finish-pending");
  assert.equal(parsed.goal, "Reduce p99 latency of the export path");
  assert.equal(parsed.criteria, "p99 < 200ms on the benchmark suite");
  assert.equal(parsed.measureCommand, "npm run bench");
  assert.equal(parsed.notes.length, 2);
  assert.equal(parsed.notes[0].kind, "hypothesis");
  assert.equal(parsed.notes[1].kind, "finding");
  assert.match(parsed.notes[0].timestamp, /^\d{4}-\d{2}-\d{2}T/);

  // serialize -> parse is the identity on the state
  const text = serializeResearchFile(parsed);
  assert.deepEqual(parseResearchFile(text), parsed);

  // archive moves the file out of .auto/
  const archiveDir = path.join(dir, ".auto", "research-archive");
  const archived = archiveResearchFile(researchPath, archiveDir);
  assert.equal(fs.existsSync(researchPath), false);
  assert.ok(fs.existsSync(archived));
  assert.match(path.basename(archived), /^research-\d{8}T\d{6}Z(-\d+)?\.md$/);

  // injection: full goal card + notes within budget
  const injected = buildInjection(parsed, 16 * 1024);
  assert.ok(injected.includes("Reduce p99 latency of the export path"));
  assert.ok(injected.includes("caching the manifest helps"));
  assert.ok(Buffer.byteLength(injected, "utf8") <= 16 * 1024);
});

test("status enum: invalid status is refused on parse and on setStatus", () => {
  assert.throws(() => parseResearchFile("# Research Loop\nstatus: bogus\n"), /invalid status/);
  const { researchPath } = tmpProject();
  createResearchFile(researchPath, { goal: "g", criteria: "c" });
  assert.throws(() => setStatus(researchPath, "done"), /invalid status/);
});

test("note kinds: all five kinds parse; unknown kind is refused", () => {
  const { researchPath } = tmpProject();
  createResearchFile(researchPath, { goal: "g", criteria: "c" });
  for (const kind of ["hypothesis", "finding", "decision", "question", "result"]) {
    appendNote(researchPath, { kind, text: `kind ${kind}` });
  }
  const parsed = readResearchFile(researchPath);
  assert.deepEqual(
    parsed.notes.map((n) => n.kind),
    ["hypothesis", "finding", "decision", "question", "result"],
  );
  assert.throws(() => appendNote(researchPath, { kind: "vibes", text: "x" }), /unknown note kind/);
});

test("note text must be a single line", () => {
  const { researchPath } = tmpProject();
  createResearchFile(researchPath, { goal: "g", criteria: "c" });
  assert.throws(() => appendNote(researchPath, { kind: "finding", text: "line1\nline2" }), /single line/);
});

test("note ids survive gaps (n7 -> n8)", () => {
  const { researchPath } = tmpProject();
  createResearchFile(researchPath, { goal: "g", criteria: "c" });
  const text = [
    "# Research Loop",
    "status: active",
    "## Goal",
    "g",
    "## Criteria",
    "c",
    "## Measure command",
    "",
    "## Notes",
    "- [n1] (2026-12-23T00:00:00Z) hypothesis: first",
    "- [n7] (2026-12-23T00:01:00Z) finding: seventh",
    "",
  ].join("\n");
  fs.writeFileSync(researchPath, text, "utf8");
  assert.equal(appendNote(researchPath, { kind: "result", text: "eighth" }), "n8");
});

test("finished research refuses new notes; missing file is null / refusing", () => {
  const { researchPath } = tmpProject();
  createResearchFile(researchPath, { goal: "g", criteria: "c" });
  setStatus(researchPath, "finished");
  assert.throws(() => appendNote(researchPath, { kind: "finding", text: "x" }), /finished/);
  const missing = path.join(path.dirname(researchPath), "nope.md");
  assert.equal(readResearchFile(missing), null);
  assert.throws(() => appendNote(missing, { kind: "finding", text: "x" }), /not found/);
});

test("injection budget: goal card stays complete, notes are dropped when over budget", () => {
  const { researchPath } = tmpProject();
  createResearchFile(researchPath, {
    goal: "GOAL-CARD",
    criteria: "CRITERIA",
    measureCommand: "CMD",
  });
  appendNote(researchPath, { kind: "finding", text: "x".repeat(5000) });
  const state = readResearchFile(researchPath);
  const tight = buildInjection(state, 200);
  assert.ok(tight.includes("GOAL-CARD"));
  assert.ok(!tight.includes("xxxxx"), "oversized note must not fit a 200-byte budget");
  const roomy = buildInjection(state, 1024 * 1024);
  assert.ok(roomy.includes("xxxxx"));
});

test("injection budget partial fit: full goal card + latest notes, older dropped (AC2)", () => {
  const { researchPath } = tmpProject();
  createResearchFile(researchPath, {
    goal: "GOAL-CARD",
    criteria: "CRITERIA",
    measureCommand: "CMD",
  });
  appendNote(researchPath, { kind: "finding", text: "OLDEST-NOTE" });
  appendNote(researchPath, { kind: "finding", text: "MIDDLE-NOTE" });
  appendNote(researchPath, { kind: "finding", text: "LATEST-NOTE" });
  const state = readResearchFile(researchPath);
  // Budget arithmetic in the stored line shape (I4): card + the '\n## Notes\n'
  // header + the two newest note lines fit; the oldest note does not.
  const cardBytes = Buffer.byteLength(buildInjection(state, 0), "utf8");
  const lineBytes = (n) =>
    Buffer.byteLength(`- [${n.id}] (${n.timestamp}) ${n.kind}: ${n.text}\n`, "utf8");
  const budget =
    cardBytes +
    Buffer.byteLength("\n## Notes\n", "utf8") +
    lineBytes(state.notes[2]) +
    lineBytes(state.notes[1]);
  const injected = buildInjection(state, budget);
  // The full goal card survives any oversize.
  assert.ok(injected.includes("GOAL-CARD"));
  assert.ok(injected.includes("CRITERIA"));
  assert.ok(injected.includes("CMD"));
  // The newest notes are kept ...
  assert.ok(injected.includes("LATEST-NOTE"), "the latest note must be injected");
  assert.ok(injected.includes("MIDDLE-NOTE"), "the middle note fits the budget and must be injected");
  // ... while the older one is dropped (it stays reachable via note read).
  assert.ok(!injected.includes("OLDEST-NOTE"), "the oldest note must not fit the budget");
  // Kept notes stay in chronological order and the whole injection is within
  // the byte budget.
  assert.ok(injected.indexOf("MIDDLE-NOTE") < injected.indexOf("LATEST-NOTE"));
  assert.ok(Buffer.byteLength(injected, "utf8") <= budget);
});

test("injection boundary: an oversized goal card is injected in full (card completeness wins over the budget)", () => {
  // Adversarial edge (adversarial-review-finish-gate, axis 3): the budget
  // bounds the NOTES selection; the goal card is the invariant floor and is
  // injected in full even when it alone exceeds the budget. This documents
  // the boundary — the spec requirement wording ('injection MUST stay within
  // the budget' + 'card MUST always be complete') is unsatisfiable for a
  // card > 16 KB; completeness is the chosen resolution (living-spec note).
  const { researchPath } = tmpProject();
  const hugeGoal = "G".repeat(20 * 1024);
  createResearchFile(researchPath, { goal: hugeGoal, criteria: "c" });
  const state = readResearchFile(researchPath);
  const injected = buildInjection(state, 16 * 1024);
  assert.ok(injected.includes(hugeGoal), "the full goal card must be injected");
  assert.ok(
    Buffer.byteLength(injected, "utf8") > 16 * 1024,
    "documented boundary: a card larger than the budget is injected in full",
  );
});

test("createResearchFile rejects card fields containing structural marker lines (round-trip guard)", () => {
  const { researchPath } = tmpProject();
  // A 'status:' line inside goal must be refused (it would flip the status).
  assert.throws(
    () => createResearchFile(researchPath, { goal: "watch\nstatus: finished\nend", criteria: "c" }),
    /structural lines/,
  );
  // A '## ' line inside criteria must be refused (it re-routes sections).
  assert.throws(
    () => createResearchFile(researchPath, { goal: "g", criteria: "all of\n## Measure command\nx" }),
    /structural lines/,
  );
  // A '## ' line inside measureCommand must be refused too.
  assert.throws(
    () => createResearchFile(researchPath, { goal: "g", criteria: "c", measureCommand: "## Notes" }),
    /structural lines/,
  );
  // Refused input writes nothing.
  assert.equal(fs.existsSync(researchPath), false);
});

test("parseResearchFile scopes status to the header region (status text in goal does not flip it)", () => {
  const text = [
    "# Research Loop",
    "status: active",
    "## Goal",
    "watch",
    "status: finished",
    "end",
    "## Criteria",
    "c",
    "## Measure command",
    "",
    "## Notes",
    "",
  ].join("\n");
  const state = parseResearchFile(text);
  assert.equal(state.status, "active"); // NOT flipped to finished
  assert.equal(state.goal, "watch\nstatus: finished\nend"); // preserved as content
  // serialize -> parse identity still holds for this shape
  assert.deepEqual(parseResearchFile(serializeResearchFile(state)), state);
});

test("measureResult: setMeasureResult persists and round-trips through parse/serialize", () => {
  const { researchPath } = tmpProject();
  createResearchFile(researchPath, { goal: "g", criteria: "c", measureCommand: "npm run bench" });
  setMeasureResult(researchPath, "exit 0\np99 = 180ms");
  const raw = fs.readFileSync(researchPath, "utf8");
  assert.ok(raw.includes("## Measure result"), "measure result section must be written");
  const state = readResearchFile(researchPath);
  assert.equal(state.measureResult, "exit 0\np99 = 180ms");
  // I1: the measure-result persistence keeps the serialize -> parse identity.
  assert.deepEqual(parseResearchFile(serializeResearchFile(state)), state);
});

test("measureResult survives appendNote and setStatus between the two finish calls", () => {
  const { researchPath } = tmpProject();
  createResearchFile(researchPath, { goal: "g", criteria: "c" });
  setMeasureResult(researchPath, "MEASURE-RESULT-BODY");
  // The agent adds a note after the first finish call; the read-modify-write
  // cycles of appendNote and setStatus must not drop the recorded result.
  appendNote(researchPath, { kind: "finding", text: "note between calls" });
  setStatus(researchPath, "finish-pending");
  const state = readResearchFile(researchPath);
  assert.equal(state.measureResult, "MEASURE-RESULT-BODY");
  assert.equal(state.status, "finish-pending");
  assert.equal(state.notes.length, 1);
  assert.deepEqual(parseResearchFile(serializeResearchFile(state)), state);
});

test("measureResult guards: empty text, structural lines and missing file are refused", () => {
  const { researchPath } = tmpProject();
  createResearchFile(researchPath, { goal: "g", criteria: "c" });
  assert.throws(() => setMeasureResult(researchPath, ""), /empty/);
  assert.throws(() => setMeasureResult(researchPath, "ok\n## Notes\nbad"), /structural lines/);
  const missing = path.join(path.dirname(researchPath), "nope.md");
  assert.throws(() => setMeasureResult(missing, "x"), /not found/);
});

test("buildInjection does not leak the measure result (goal card + notes only)", () => {
  const { researchPath } = tmpProject();
  createResearchFile(researchPath, { goal: "GOAL-CARD", criteria: "CRITERIA" });
  setMeasureResult(researchPath, "SECRET-MEASURE-BODY");
  const state = readResearchFile(researchPath);
  const injected = buildInjection(state, 1024 * 1024);
  assert.ok(injected.includes("GOAL-CARD"));
  assert.ok(!injected.includes("SECRET-MEASURE-BODY"), "measure result is finish-gate material, not per-turn injection");
});

test("refineResearchFile updates fields and appends a decision audit note", () => {
  const { researchPath } = tmpProject();
  createResearchFile(researchPath, { goal: "g0", criteria: "c0" });
  appendNote(researchPath, { kind: "finding", text: "keep" });
  const { noteId } = refineResearchFile(researchPath, { goal: "g1", measureCommand: "npm run bench" });
  const state = readResearchFile(researchPath);
  assert.equal(state.goal, "g1");
  assert.equal(state.criteria, "c0", "untouched fields stay");
  assert.equal(state.measureCommand, "npm run bench");
  assert.equal(state.notes.length, 2);
  const audit = state.notes[1];
  assert.equal(audit.kind, "decision");
  assert.equal(audit.id, noteId);
  assert.match(audit.text, /goal formulation refined/);
});

test("refineResearchFile guards: no-change, finish-pending, finished, missing file", () => {
  const { researchPath } = tmpProject();
  createResearchFile(researchPath, { goal: "g", criteria: "c" });
  assert.throws(() => refineResearchFile(researchPath, { goal: "g" }), /unchanged/);
  assert.throws(() => refineResearchFile(researchPath, {}), /unchanged/);
  setStatus(researchPath, "finish-pending");
  assert.throws(() => refineResearchFile(researchPath, { goal: "g2" }), /finish-pending/);
  setStatus(researchPath, "finished");
  assert.throws(() => refineResearchFile(researchPath, { goal: "g3" }), /finished/);
  const missing = path.join(path.dirname(researchPath), "nope.md");
  assert.throws(() => refineResearchFile(missing, { goal: "g" }), /not found/);
});

test("appendNote rejects every line terminator (CR, U+2028, U+2029), file unchanged", () => {
  const { researchPath } = tmpProject();
  createResearchFile(researchPath, { goal: "g", criteria: "c" });
  assert.throws(
    () => appendNote(researchPath, { kind: "finding", text: "cr\rinside" }),
    /single line/,
  );
  assert.throws(
    () => appendNote(researchPath, { kind: "finding", text: "ls\u2028inside" }),
    /single line/,
  );
  assert.throws(
    () => appendNote(researchPath, { kind: "finding", text: "ps\u2029inside" }),
    /single line/,
  );
  assert.equal(readResearchFile(researchPath).notes.length, 0, "refused adds must not append");
});

test("closeNote is atomic: closure + verdict in one write; guards refuse before mutation", () => {
  const { researchPath } = tmpProject();
  createResearchFile(researchPath, { goal: "g", criteria: "c" });
  appendNote(researchPath, { kind: "hypothesis", text: "h1" });
  const verdictId = closeNote(researchPath, "n1", "refuted");
  assert.equal(verdictId, "n2");
  const state = readResearchFile(researchPath);
  assert.equal(state.notes[0].closed, true);
  assert.equal(state.notes[1].kind, "decision");
  assert.match(state.notes[1].text, /closure of n1: refuted/);
  assert.throws(() => closeNote(researchPath, "n9", "x"), /not found/);
  assert.throws(() => closeNote(researchPath, "n1", "   "), /whitespace-only/);
  assert.throws(() => closeNote(researchPath, "n1", "a\rb"), /single line/);
  assert.throws(() => closeNote(researchPath, "n1", "again"), /already closed/);
  assert.equal(closeNote(researchPath, "n2"), null, "no-reason close succeeds with null verdict id");
  appendNote(researchPath, { kind: "finding", text: "h2" });
  setStatus(researchPath, "finished");
  assert.throws(() => closeNote(researchPath, "n3", "x"), /inert/);
});

test("note closure: the closed token round-trips; legacy lines parse as open", () => {
  const { researchPath } = tmpProject();
  createResearchFile(researchPath, { goal: "g", criteria: "c" });
  appendNote(researchPath, { kind: "hypothesis", text: "open one" });
  appendNote(researchPath, { kind: "finding", text: "closed one" });
  setNoteClosed(researchPath, "n2", true);
  const raw = fs.readFileSync(researchPath, "utf8");
  assert.match(raw, /- \[n2\] \(\d{4}-\d{2}-\d{2}T[\d:.]+Z\) finding closed: closed one/);
  const state = readResearchFile(researchPath);
  assert.equal(state.notes[0].closed, undefined);
  assert.equal(state.notes[1].closed, true);
  assert.deepEqual(parseResearchFile(serializeResearchFile(state)), state);
  // A legacy line without the token stays open.
  const legacy = parseResearchFile(
    [
      "# Research Loop",
      "status: active",
      "## Goal",
      "g",
      "## Criteria",
      "c",
      "## Measure command",
      "",
      "## Notes",
      "- [n1] (2026-12-23T00:00:00Z) finding: legacy",
      "",
    ].join("\n"),
  );
  assert.equal(legacy.notes[0].closed, undefined);
});

test("setNoteClosed guards: unknown id, no-op transitions, finished", () => {
  const { researchPath } = tmpProject();
  createResearchFile(researchPath, { goal: "g", criteria: "c" });
  appendNote(researchPath, { kind: "finding", text: "x" });
  assert.throws(() => setNoteClosed(researchPath, "n9", true), /not found/);
  setNoteClosed(researchPath, "n1", true);
  assert.throws(() => setNoteClosed(researchPath, "n1", true), /already closed/);
  setNoteClosed(researchPath, "n1", false);
  assert.throws(() => setNoteClosed(researchPath, "n1", false), /already open/);
  setNoteClosed(researchPath, "n1", true);
  setStatus(researchPath, "finished");
  assert.throws(() => setNoteClosed(researchPath, "n1", false), /finished/);
});

test("buildInjection lists open notes only and carries the lifecycle protocol", () => {
  const { researchPath } = tmpProject();
  createResearchFile(researchPath, { goal: "g", criteria: "c" });
  appendNote(researchPath, { kind: "finding", text: "OPEN-NOTE" });
  appendNote(researchPath, { kind: "finding", text: "CLOSED-NOTE" });
  setNoteClosed(researchPath, "n2", true);
  const card = buildInjection(readResearchFile(researchPath), 1024 * 1024);
  assert.ok(card.includes("OPEN-NOTE"));
  assert.ok(!card.includes("CLOSED-NOTE"), "closed notes leave the card");
  assert.ok(card.includes("Note lifecycle"), "card carries the closure protocol");
});

test("goal card carries the startup protocol", () => {
  const { researchPath } = tmpProject();
  createResearchFile(researchPath, { goal: "GOAL-CARD", criteria: "CRITERIA" });
  const card = buildInjection(readResearchFile(researchPath), 1024 * 1024);
  assert.ok(card.includes("Startup protocol"));
  assert.ok(card.includes("Formulate the goal completely"));
  // Order is pinned: self-verification (step 2) precedes owner questions (step 3).
  assert.ok(card.includes("Before asking anything, close every point you can verify yourself"));
  assert.ok(
    card.indexOf("Before asking anything") < card.indexOf("Only then ask the owner"),
    "self-verification step must precede the owner-questions step",
  );
  assert.ok(card.includes("rounds until the formulation is complete"));
});
