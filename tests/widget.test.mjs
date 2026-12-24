/**
 * Unit gate for the TUI line builders (extensions/pi-research-loop/widget.ts):
 * plain-text panel lines and the footer status line, truncated to the width
 * cap, newest-first notes, measure line present only when registered.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildResearchStatusLine,
  buildResearchWidgetLines,
  WIDGET_LINE_WIDTH,
  WIDGET_MAX_NOTES,
} from "../extensions/pi-research-loop/widget.ts";

function state(overrides = {}) {
  return {
    status: "active",
    goal: "Make the export pipeline faster",
    criteria: "CRIT",
    measureCommand: "node scripts/bench-export.mjs",
    notes: [],
    ...overrides,
  };
}

function note(i, kind = "finding") {
  return { id: `n${i}`, timestamp: "t", kind, text: `note ${i}` };
}

test("widget lines: header, one-line goal, last notes newest-first, measure", () => {
  const notes = [1, 2, 3, 4, 5].map((i) => note(i));
  const lines = buildResearchWidgetLines(state({ notes }));
  assert.equal(lines[0], "research: active (notes 5 open, 0 closed, questions 0)");
  assert.equal(lines[1], "goal: Make the export pipeline faster");
  assert.equal(lines[2], "last notes:");
  assert.equal(lines[3], "  [n5] finding: note 5");
  assert.equal(lines[4], "  [n4] finding: note 4");
  assert.equal(lines[5], "  [n3] finding: note 3");
  assert.equal(lines[6], "  [n2] finding: note 2");
  assert.equal(lines[7], "measure: node scripts/bench-export.mjs");
  assert.equal(lines.length, 8);
  assert.equal(WIDGET_MAX_NOTES, 4);
});

test("widget header counts question notes; status line mirrors it", () => {
  const st = state({ notes: [note(1, "question"), note(2, "finding"), note(3, "question")] });
  assert.equal(buildResearchWidgetLines(st)[0], "research: active (notes 3 open, 0 closed, questions 2)");
  assert.equal(buildResearchStatusLine(st), "research: active · notes 3 open/0 closed · questions 2");
});

test("widget counts open/closed notes and lists open notes only", () => {
  const notes = [
    { ...note(1), closed: true },
    note(2),
    { ...note(3, "question"), closed: true },
  ];
  const st = state({ notes });
  const lines = buildResearchWidgetLines(st);
  assert.equal(lines[0], "research: active (notes 1 open, 2 closed, questions 0)");
  assert.deepEqual(lines.slice(3, 4), ["  [n2] finding: note 2"]);
  assert.equal(buildResearchStatusLine(st), "research: active · notes 1 open/2 closed · questions 0");
});

test("widget without notes shows an explicit empty marker", () => {
  const lines = buildResearchWidgetLines(state());
  assert.deepEqual(lines, [
    "research: active (notes 0 open, 0 closed, questions 0)",
    "goal: Make the export pipeline faster",
    "last notes:",
    "  (none)",
    "measure: node scripts/bench-export.mjs",
  ]);
});

test("widget without a measure command omits the measure line", () => {
  const lines = buildResearchWidgetLines(state({ measureCommand: "" }));
  assert.ok(!lines.some((l) => l.startsWith("measure:")));
});

test("widget lines truncate at the width cap with an ellipsis", () => {
  const long = "x".repeat(WIDGET_LINE_WIDTH + 50);
  const lines = buildResearchWidgetLines(state({ goal: long }), 40);
  assert.ok(lines[1].length <= 40, `goal line too long: ${lines[1].length}`);
  assert.ok(lines[1].endsWith("…"));
});

test("maxNotes override caps the shown notes", () => {
  const notes = [1, 2, 3, 4, 5, 6].map((i) => note(i));
  const lines = buildResearchWidgetLines(state({ notes }), WIDGET_LINE_WIDTH, 2);
  assert.deepEqual(lines.slice(3, 5), ["  [n6] finding: note 6", "  [n5] finding: note 5"]);
});

test("finish-pending state renders with its status in the header", () => {
  const lines = buildResearchWidgetLines(state({ status: "finish-pending" }));
  assert.equal(lines[0], "research: finish-pending (notes 0 open, 0 closed, questions 0)");
});