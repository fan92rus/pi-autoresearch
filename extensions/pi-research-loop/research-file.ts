/**
 * research-file.ts — model of `.auto/research.md` for the pi-research-loop
 * extension (openspec research-loop-rewrite, design.md "API research-file.ts").
 *
 * File format (invariant — expensive to change):
 *
 *   # Research Loop
 *   status: active
 *   ## Goal
 *   <text>
 *   ## Criteria
 *   <text>
 *   ## Measure command
 *   <command or empty>
 *   ## Notes
 *   - [n1] (2026-12-23T23:30:00Z) hypothesis: <text>
 *
 * Notes: `- [nN] (ISO ts) kind: text`, kinds:
 * hypothesis | finding | decision | question | result.
 * Status (active | finish-pending | finished) lives in the file — it survives
 * compaction and restart; there is no separate state file.
 */
import * as fs from "node:fs";
import * as path from "node:path";

export const RESEARCH_STATUSES = ["active", "finish-pending", "finished"] as const;
export type ResearchStatus = (typeof RESEARCH_STATUSES)[number];

export const NOTE_KINDS = ["hypothesis", "finding", "decision", "question", "result"] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

export interface Note {
  /** Note id: `n1`, `n2`, … (gaps are tolerated; the next id is max+1). */
  id: string;
  /** ISO 8601 timestamp. */
  timestamp: string;
  kind: NoteKind;
  /** Single-line note text. */
  text: string;
  /** Closure state (owner approval 2026-12-24): true = closed resolved
   *  vector; absent/false = open. Closed notes leave the card and the widget
   *  but stay in the file and in note search. */
  closed?: boolean;
}

export interface ResearchState {
  status: ResearchStatus;
  goal: string;
  criteria: string;
  measureCommand: string;
  notes: Note[];
  /**
   * Measurement result recorded by the finish gate (rendered as the
   * '## Measure result' section). Absent when no result was recorded; never
   * empty when set (setMeasureResult guards). Structural lines are refused,
   * so the serialize -> parse identity holds.
   */
  measureResult?: string;
}

// The optional ` closed` token carries the note closure state; lines without
// it stay open, so pre-closure files parse and round-trip unchanged.
const NOTE_LINE = /^- \[(n\d+)\] \(([^)]+)\) ([a-z]+)( closed)?: (.*)$/;

function noteLine(note: Note): string {
  const closure = note.closed ? " closed" : "";
  return `- [${note.id}] (${note.timestamp}) ${note.kind}${closure}: ${note.text}`;
}

/**
 * Lines the parser treats as structural markers: a section header (`## ...`)
 * or a status line (`status: ...`). Card fields (goal/criteria/measureCommand)
 * are written verbatim, so they must not contain such lines or the
 * serialize -> parse round-trip stops being the identity. Mirrors the
 * single-line guard appendNote applies to note text.
 */
const STRUCTURAL_LINE = /^(?:##|status:)/;

function assertCardFieldSafe(field: string, name: string): void {
  for (const line of field.split("\n")) {
    if (STRUCTURAL_LINE.test(line)) {
      throw new Error(
        `research field '${name}' must not contain structural lines ('##' or 'status:'): ${JSON.stringify(line)}`,
      );
    }
  }
}

/** Parse the research-file text into a state object. Throws on malformed input. */
export function parseResearchFile(text: string): ResearchState {
  const lines = text.split("\n");
  // A trailing newline yields one empty final segment; drop it so section
  // bodies (notably the last one, '## Measure result') round-trip exactly.
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  if (lines[0]?.trim() !== "# Research Loop") {
    throw new Error("research file: missing '# Research Loop' header");
  }
  let status: ResearchStatus | null = null;
  let section: "goal" | "criteria" | "measure" | "notes" | "measure-result" | null = null;
  // The status line is structural only in the header region (before the first
  // '## ' section header). Inside a section, 'status:'/'##' text is literal
  // content, so goal/criteria/measure lines can never flip the status or
  // re-route sections; the create-side guard also rejects such lines.
  let inHeaderRegion = true;
  const goal: string[] = [];
  const criteria: string[] = [];
  const measure: string[] = [];
  const measureResultLines: string[] = [];
  const notes: Note[] = [];
  for (const line of lines.slice(1)) {
    const header = /^##\s+(.+)$/.exec(line);
    if (header) {
      inHeaderRegion = false;
      const name = header[1].trim().toLowerCase();
      if (name === "goal") section = "goal";
      else if (name === "criteria") section = "criteria";
      else if (name === "measure command") section = "measure";
      else if (name === "measure result") section = "measure-result";
      else if (name === "notes") section = "notes";
      else section = null; // unknown section (e.g. Final report) — ignored
      continue;
    }
    if (inHeaderRegion) {
      const statusMatch = /^status:\s*(\S+)\s*$/.exec(line);
      if (statusMatch) {
        const value = statusMatch[1] as ResearchStatus;
        if (!(RESEARCH_STATUSES as readonly string[]).includes(value)) {
          throw new Error(`research file: invalid status '${value}'`);
        }
        status = value;
      }
      continue; // any other header-region line is ignored
    }
    if (section === "goal") goal.push(line);
    else if (section === "criteria") criteria.push(line);
    else if (section === "measure") measure.push(line);
    else if (section === "measure-result") measureResultLines.push(line);
    else if (section === "notes") {
      if (line.trim() === "") continue;
      const m = NOTE_LINE.exec(line);
      if (!m) throw new Error(`research file: malformed note line: ${line}`);
      const [, id, timestamp, kind, closure, text] = m;
      if (!(NOTE_KINDS as readonly string[]).includes(kind)) {
        throw new Error(`research file: unknown note kind '${kind}'`);
      }
      const note: Note = { id, timestamp, kind: kind as NoteKind, text };
      if (closure) note.closed = true;
      notes.push(note);
    }
  }
  if (status === null) throw new Error("research file: missing 'status:' line");
  const state: ResearchState = {
    status,
    goal: goal.join("\n"),
    criteria: criteria.join("\n"),
    measureCommand: measure.join("\n"),
    notes,
  };
  const measureResult = measureResultLines.join("\n");
  if (measureResult !== "") state.measureResult = measureResult;
  return state;
}

/** Serialize a state object back into the research-file text. */
export function serializeResearchFile(state: ResearchState): string {
  const lines: string[] = [
    "# Research Loop",
    `status: ${state.status}`,
    "## Goal",
    state.goal,
    "## Criteria",
    state.criteria,
    "## Measure command",
    state.measureCommand,
    "## Notes",
  ];
  for (const note of state.notes) {
    lines.push(noteLine(note));
  }
  if (state.measureResult !== undefined && state.measureResult !== "") {
    lines.push("## Measure result", state.measureResult);
  }
  return lines.join("\n") + "\n";
}

/** Create `.auto/research.md` with status active. Returns the created state. */
export function createResearchFile(
  researchPath: string,
  input: { goal: string; criteria: string; measureCommand?: string },
): ResearchState {
  const measureCommand = input.measureCommand ?? "";
  // Structural guard (mirrors appendNote): card fields must not contain lines
  // the parser reads as section headers or a status line, so the
  // serialize -> parse round-trip stays the identity.
  assertCardFieldSafe(input.goal, "goal");
  assertCardFieldSafe(input.criteria, "criteria");
  assertCardFieldSafe(measureCommand, "measureCommand");
  const state: ResearchState = {
    status: "active",
    goal: input.goal,
    criteria: input.criteria,
    measureCommand,
    notes: [],
  };
  fs.mkdirSync(path.dirname(researchPath), { recursive: true });
  fs.writeFileSync(researchPath, serializeResearchFile(state), "utf8");
  return state;
}

/** Read and parse the research file; null when the file does not exist. */
export function readResearchFile(researchPath: string): ResearchState | null {
  if (!fs.existsSync(researchPath)) return null;
  return parseResearchFile(fs.readFileSync(researchPath, "utf8"));
}

/** Append a note to an active research; returns the new note id. */
export function appendNote(
  researchPath: string,
  input: { kind: NoteKind; text: string },
): string {
  const state = readResearchFile(researchPath);
  if (!state) throw new Error(`research file not found: ${researchPath}`);
  if (state.status === "finished") {
    throw new Error("research is finished; notes are inert");
  }
  if (!(NOTE_KINDS as readonly string[]).includes(input.kind)) {
    throw new Error(`unknown note kind '${input.kind}'`);
  }
  // Reject every line terminator, not just \n: a lone \r / U+2028 / U+2029
  // would pass the NOTE_LINE regex (`.` excludes them) and corrupt the file
  // (review blocker, 2026-12-24).
  if (/[\r\n\u2028\u2029]/.test(input.text)) {
    throw new Error("note text must be a single line");
  }
  let maxId = 0;
  for (const note of state.notes) {
    const m = /^n(\d+)$/.exec(note.id);
    if (m) maxId = Math.max(maxId, Number(m[1]));
  }
  const id = `n${maxId + 1}`;
  state.notes.push({ id, timestamp: new Date().toISOString(), kind: input.kind, text: input.text });
  fs.writeFileSync(researchPath, serializeResearchFile(state), "utf8");
  return id;
}

/**
 * Close or reopen one note (owner approval 2026-12-24: note closure). Closed
 * notes leave the goal card and the widget but stay in the file and in note
 * search. Only finished refuses (same rule as appendNote; finish-pending stays
 * mutable); unknown ids and no-op transitions throw so a mistaken call is
 * visible, not silent.
 */
export function setNoteClosed(researchPath: string, id: string, closed: boolean): void {
  const state = readResearchFile(researchPath);
  if (!state) throw new Error(`research file not found: ${researchPath}`);
  if (state.status === "finished") {
    throw new Error("research is finished; notes are inert");
  }
  const note = state.notes.find((n) => n.id === id);
  if (!note) throw new Error(`note '${id}' not found`);
  if ((note.closed === true) === closed) {
    throw new Error(`note '${id}' is already ${closed ? "closed" : "open"}`);
  }
  if (closed) note.closed = true;
  else delete note.closed;
  fs.writeFileSync(researchPath, serializeResearchFile(state), "utf8");
}

/**
 * Atomic close with an optional verdict note (review minor 2026-12-24): one
 * read-modify-write cycle, so a failure can never leave a closed note without
 * its verdict. Reason rules: single line (every terminator) and not
 * whitespace-only when provided. Returns the verdict note id, or null.
 */
export function closeNote(researchPath: string, id: string, reason?: string): string | null {
  const state = readResearchFile(researchPath);
  if (!state) throw new Error(`research file not found: ${researchPath}`);
  if (state.status === "finished") {
    throw new Error("research is finished; notes are inert");
  }
  const note = state.notes.find((n) => n.id === id);
  if (!note) throw new Error(`note '${id}' not found`);
  if (reason !== undefined) {
    if (/[\r\n\u2028\u2029]/.test(reason)) {
      throw new Error("reason must be a single line");
    }
    if (reason.trim() === "") {
      throw new Error("reason must not be whitespace-only");
    }
  }
  if (note.closed) throw new Error(`note '${id}' is already closed`);
  note.closed = true;
  let verdictId: string | null = null;
  if (reason !== undefined && reason.trim() !== "") {
    let maxId = 0;
    for (const n of state.notes) {
      const m = /^n(\d+)$/.exec(n.id);
      if (m) maxId = Math.max(maxId, Number(m[1]));
    }
    verdictId = `n${maxId + 1}`;
    state.notes.push({
      id: verdictId,
      timestamp: new Date().toISOString(),
      kind: "decision",
      text: `closure of ${id}: ${reason.trim()}`,
    });
  }
  fs.writeFileSync(researchPath, serializeResearchFile(state), "utf8");
  return verdictId;
}

/**
 * Refine the goal formulation of an ACTIVE research (startup protocol): update
 * the provided card fields and append a decision audit note so the formulation
 * evolution stays visible at the finish gate. finish-pending/finished refuse.
 */
export function refineResearchFile(
  researchPath: string,
  input: { goal?: string; criteria?: string; measureCommand?: string },
): { state: ResearchState; noteId: string } {
  const state = readResearchFile(researchPath);
  if (!state) throw new Error(`research file not found: ${researchPath}`);
  if (state.status !== "active") {
    throw new Error(
      `cannot refine a ${state.status} research; only an active research accepts refinements`,
    );
  }
  const changes: string[] = [];
  if (input.goal !== undefined && input.goal !== state.goal) {
    assertCardFieldSafe(input.goal, "goal");
    changes.push(`goal: ${JSON.stringify(state.goal)} -> ${JSON.stringify(input.goal)}`);
    state.goal = input.goal;
  }
  if (input.criteria !== undefined && input.criteria !== state.criteria) {
    assertCardFieldSafe(input.criteria, "criteria");
    changes.push(
      `criteria: ${JSON.stringify(state.criteria)} -> ${JSON.stringify(input.criteria)}`,
    );
    state.criteria = input.criteria;
  }
  if (input.measureCommand !== undefined && input.measureCommand !== state.measureCommand) {
    assertCardFieldSafe(input.measureCommand, "measureCommand");
    changes.push(
      `measure: ${JSON.stringify(state.measureCommand)} -> ${JSON.stringify(input.measureCommand)}`,
    );
    state.measureCommand = input.measureCommand;
  }
  if (changes.length === 0) {
    throw new Error("nothing to refine: every provided field is unchanged");
  }
  fs.writeFileSync(researchPath, serializeResearchFile(state), "utf8");
  const noteId = appendNote(researchPath, {
    kind: "decision",
    text: `goal formulation refined (${changes.join("; ").replace(/\n/g, " ")})`,
  });
  return { state, noteId };
}

/** Set the research status (validates the enum; refuses a missing file). */
export function setStatus(researchPath: string, status: ResearchStatus): void {
  if (!(RESEARCH_STATUSES as readonly string[]).includes(status)) {
    throw new Error(`invalid status '${status}'`);
  }
  const state = readResearchFile(researchPath);
  if (!state) throw new Error(`research file not found: ${researchPath}`);
  state.status = status;
  fs.writeFileSync(researchPath, serializeResearchFile(state), "utf8");
}

/**
 * Record the measurement result for the finish gate (the '## Measure result'
 * section). The result is part of the state, so it survives the
 * read-modify-write cycles of appendNote and setStatus between the two
 * finish_research calls. Structural lines are refused (they would re-route
 * the parser); callers storing command output must neutralize such lines.
 */
export function setMeasureResult(researchPath: string, text: string): void {
  if (text === "") {
    throw new Error("measure result must not be empty");
  }
  assertCardFieldSafe(text, "measureResult");
  const state = readResearchFile(researchPath);
  if (!state) throw new Error(`research file not found: ${researchPath}`);
  state.measureResult = text;
  fs.writeFileSync(researchPath, serializeResearchFile(state), "utf8");
}

/** Move the research file into the archive dir; returns the archive path. */
export function archiveResearchFile(researchPath: string, archiveDir: string): string {
  if (!fs.existsSync(researchPath)) {
    throw new Error(`research file not found: ${researchPath}`);
  }
  fs.mkdirSync(archiveDir, { recursive: true });
  // Compact ISO stamp (no dashes/colons/dots/millis — Windows-safe, sortable).
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  let archivePath = path.join(archiveDir, `research-${stamp}.md`);
  let counter = 1;
  while (fs.existsSync(archivePath)) {
    archivePath = path.join(archiveDir, `research-${stamp}-${counter}.md`);
    counter += 1;
  }
  fs.renameSync(researchPath, archivePath);
  return archivePath;
}

/**
 * Build the per-turn injection: the goal card is always complete; the most
 * recent notes are appended newest-first while they fit the byte budget.
 */
export function buildInjection(state: ResearchState, budgetBytes: number): string {
  const card = [
    "# Research Loop",
    `status: ${state.status}`,
    "## Goal",
    state.goal,
    "## Criteria",
    state.criteria,
    "## Measure command",
    state.measureCommand,
    "## Startup protocol (first turn)",
    "1. Formulate the goal completely: what/why, in/out of scope, measurable criteria, measure command, constraints, definition of done. Mark every unknown explicitly — those are the candidate questions.",
    "2. Before asking anything, close every point you can verify yourself: environment details, repo/code artifacts, prior work, docs, runs. Keep the sweep scoped (the repo, the workspace, project docs, known dirs) — never scan filesystem roots or whole drives (`find /`, `find C:`); no whole-disk scans. Record each closure as a finding or decision note and refine the formulation (research_start) with the discovered facts. Never ask the owner about something you can verify yourself. Reserve the question note kind for owner questions and headless assumptions; internal clarifications are finding or decision notes.",
    "3. Only then ask the owner what remains via ask_owner — provide options for a blocking select dialog, omit them for a blocking free-text input; keep rounds until the formulation is complete (no cap; record each round's questions and answers as notes). No interactive UI (headless) — ask_owner reports no-ui; record each assumption as a question note and proceed.",
    "4. Fix the complete formulation: research_start again (refines the active file, audit note appended). Never rewrite .auto/research.md by hand: formulation changes go through research_start refinement (audit note) and notes through note add, so the formulation history stays intact.",
    "## Note lifecycle",
    "When a vector is resolved (hypothesis confirmed or refuted): record the verdict as a result or decision note referencing the id, then close the note — note(action=close, id, reason?) appends the verdict when a reason is given. Closed notes leave this card and the widget but stay searchable (note search covers them by default; note list status=closed shows them; note action=reopen reverses a closure).",
    "## Finish discipline",
    "Run the measure command through your own shell for diagnostics. finish_research's first call is the completion gate (it re-runs the measure once as part of finishing), NOT a measure runner — never call finish_research to test or debug the measure script.",
    "Do not finish while hypotheses or vectors remain open. Keep exploring solution paths until every vector has a verdict (result/decision note) and is closed. Finish only when the DoD is met (no open hypotheses), or when all vectors are exhausted with verdicts and evidence. An unanswered owner question is not a reason to finish: record it as a question note and keep working the remaining vectors.",
  ].join("\n");
  let used = Buffer.byteLength(card, "utf8");
  const openNotes = state.notes.filter((n) => !n.closed);
  const selected: Note[] = [];
  for (let i = openNotes.length - 1; i >= 0; i -= 1) {
    const note = openNotes[i];
    const headerCost = selected.length === 0 ? Buffer.byteLength("\n## Notes\n", "utf8") : 0;
    const cost = headerCost + Buffer.byteLength(`${noteLine(note)}\n`, "utf8");
    if (used + cost > budgetBytes) break;
    selected.push(note);
    used += cost;
  }
  let out = card;
  if (selected.length > 0) {
    out += "\n## Notes\n" + selected.reverse().map(noteLine).join("\n") + "\n";
  }
  return out;
}
