/**
 * pi-research-loop TUI surfaces (owner approval 2026-12-24: footer status +
 * widget panel with the goal, the last notes and the measure command).
 *
 * Pure line builders, no pi-tui import: the panel is plain text, truncated to
 * a fixed line width (array-form setWidget wraps narrower terminals). The
 * builders take the research state and never touch the filesystem or pi —
 * index.ts re-reads .auto/research.md on each refresh, so the panel can never
 * go stale (the reuse pattern from the old autoresearch widget.ts: the widget
 * is a pure function of files).
 */
import type { Note, ResearchState } from "./research-file.ts";

/** Line width cap for widget lines (array form; terminals wrap below this). */
export const WIDGET_LINE_WIDTH = 100;

/** How many of the most recent notes the panel shows (owner default: 4). */
export const WIDGET_MAX_NOTES = 4;

/** Widget id shared by setWidget and setStatus. */
export const WIDGET_ID = "research-loop";

function truncateLine(text: string, width: number): string {
  if (width <= 0) return "";
  return text.length > width ? `${text.slice(0, width - 1)}…` : text;
}

function countQuestions(state: ResearchState): number {
  return state.notes.filter((n) => n.kind === "question" && !n.closed).length;
}

function noteCounts(state: ResearchState): { open: number; closed: number } {
  const closed = state.notes.filter((n) => n.closed === true).length;
  return { open: state.notes.length - closed, closed };
}

function shortNoteLine(note: Note): string {
  return `[${note.id}] ${note.kind}: ${note.text}`;
}

/** Panel lines: status header, one-line goal, last notes (newest first), measure. */
export function buildResearchWidgetLines(
  state: ResearchState,
  width: number = WIDGET_LINE_WIDTH,
  maxNotes: number = WIDGET_MAX_NOTES,
): string[] {
  const w = width > 0 ? width : WIDGET_LINE_WIDTH;
  const lines: string[] = [];
  const counts = noteCounts(state);
  lines.push(
    truncateLine(
      `research: ${state.status} (notes ${counts.open} open, ${counts.closed} closed, questions ${countQuestions(state)})`,
      w,
    ),
  );
  const goalFirst = state.goal.split("\n").find((l) => l.trim() !== "") ?? state.goal;
  lines.push(truncateLine(`goal: ${goalFirst}`, w));
  lines.push("last notes:");
  const openNotes = state.notes.filter((n) => !n.closed);
  const recent = openNotes.slice(-maxNotes).reverse();
  if (recent.length === 0) {
    lines.push(truncateLine("  (none)", w));
  } else {
    for (const note of recent) lines.push(truncateLine(`  ${shortNoteLine(note)}`, w));
  }
  if (state.measureCommand !== "") {
    lines.push(truncateLine(`measure: ${state.measureCommand}`, w));
  }
  return lines;
}

/** Footer status line (setStatus); the panel carries the detail. */
export function buildResearchStatusLine(state: ResearchState): string {
  const counts = noteCounts(state);
  return `research: ${state.status} · notes ${counts.open} open/${counts.closed} closed · questions ${countQuestions(state)}`;
}