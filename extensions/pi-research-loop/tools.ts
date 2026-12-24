/**
 * tools.ts — the research_start and note tools for the pi-research-loop
 * extension (openspec research-loop-rewrite, design.md "Layout": tools.ts —
 * research_start и note, registerLoopTools).
 *
 * research_start registers the goal, criteria and optional measure command
 * and creates .auto/research.md (status active). A second start while the
 * research is active or finish-pending is refused (file untouched); a start
 * after finish archives the finished file under .auto/research-archive/
 * before creating the new active file.
 *
 * note works the notes log: add / list / read / search.
 *
 * ask_owner asks the owner a blocking question: options -> select dialog, no
 * options -> free-text input dialog; without an interactive UI it reports that
 * and the agent falls back to recording an assumption as a question note.
 *
 * Invariants: all file mutations go through the research-file.ts contract
 * API (I2 — this module never writes the research file directly); the path
 * is path.join(ctx.cwd, ".auto", "research.md"), identical to the index.ts
 * hook and finish.ts (I3); the tools are fs-only — no child processes (I7).
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "@sinclair/typebox";
import * as fs from "node:fs";
import * as path from "node:path";

import type { Note, ResearchState } from "./research-file.ts";
import {
  NOTE_KINDS,
  appendNote,
  archiveResearchFile,
  closeNote,
  createResearchFile,
  readResearchFile,
  refineResearchFile,
  setNoteClosed,
} from "./research-file.ts";

/** Truncation width for the compact note list view (plan Q-b). */
const LIST_TEXT_WIDTH = 80;

/** Parameters each note action accepts; extras are refused, not ignored
 * (review minor 2026-12-24). Unknown actions fall through to the switch. */
const NOTE_ACTION_PARAMS: Record<string, string[]> = {
  add: ["action", "kind", "text"],
  list: ["action", "status"],
  read: ["action", "id"],
  search: ["action", "query", "status"],
  close: ["action", "id", "reason"],
  reopen: ["action", "id"],
};

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function errorResult(
  text: string,
  details: Record<string, unknown> = {},
): { content: [{ type: "text"; text: string }]; details: Record<string, unknown>; isError: true } {
  return { content: [{ type: "text", text }], details, isError: true };
}

function textResult(text: string, details: Record<string, unknown> = {}) {
  return { content: [{ type: "text", text }], details };
}

/** One note rendered as `n1 (timestamp) kind: text` (the stored line shape
 *  without the leading '- ' bullet). */
function notePrefix(note: Note): string {
  return `${note.id} (${note.timestamp}) ${note.kind}${note.closed ? " CLOSED" : ""}`;
}

function noteLine(note: Note): string {
  return `${notePrefix(note)}: ${note.text}`;
}

function truncate(text: string, width: number): string {
  return text.length > width ? `${text.slice(0, width)}...` : text;
}

/** Validate an optional status filter; null means an invalid value. */
function noteStatusFilter(
  raw: unknown,
  fallback: "open" | "all",
): "open" | "closed" | "all" | null {
  if (raw === undefined) return fallback;
  if (typeof raw !== "string") return null;
  const value = raw.toLowerCase();
  return value === "open" || value === "closed" || value === "all" ? value : null;
}

function noteMatchesStatus(note: Note, filter: "open" | "closed" | "all"): boolean {
  if (filter === "all") return true;
  return filter === "closed" ? note.closed === true : note.closed !== true;
}

/** Register the research_start and note tools (names pinned by spec and README). */
export function registerLoopTools(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "research_start",
    label: "Research start",
    description:
      "Start (or refine) the research loop. Creating: register the goal, success " +
      "criteria and an optional measurement command, creating .auto/research.md " +
      "with status active (goal and criteria required). While a research is active " +
      "the same call REFINES the formulation: provide goal, criteria or measure to " +
      "update them; a decision audit note is appended (startup protocol). Refused " +
      "while finish-pending (the file is left untouched); after a finished " +
      "research the old file is archived under .auto/research-archive/ first.",
    parameters: Type.Object({
      goal: Type.Optional(Type.String({ description: "The research goal (required when creating)." })),
      criteria: Type.Optional(Type.String({ description: "The success criteria (required when creating)." })),
      measure: Type.Optional(
        Type.String({ description: "Optional measurement command run at finish verification." }),
      ),
    }),
    async execute(_toolCallId, params, _signal, _onUpdate, ctx: { cwd: string }) {
      try {
        // I3: resolve the research file identically to the index.ts hook and finish.ts.
        const researchPath = path.join(ctx.cwd, ".auto", "research.md");
        const archiveDir = path.join(ctx.cwd, ".auto", "research-archive");

        if (params.goal !== undefined && typeof params.goal !== "string") {
          return errorResult("research_start goal must be a string when provided.");
        }
        if (params.criteria !== undefined && typeof params.criteria !== "string") {
          return errorResult("research_start criteria must be a string when provided.");
        }
        if (params.measure !== undefined && typeof params.measure !== "string") {
          return errorResult("research_start measure must be a string when provided.");
        }

        let archivedFrom: string | undefined;
        if (fs.existsSync(researchPath)) {
          let state: ResearchState | null;
          try {
            state = readResearchFile(researchPath);
          } catch (err) {
            return errorResult(
              `The existing research file is malformed and cannot be parsed: ${messageOf(err)}. ` +
                "It was left untouched.",
            );
          }
          if (!state) {
            return errorResult(`No research file found at ${researchPath}.`);
          }
          if (state.status === "finish-pending") {
            // Q-a: refuse while finish-pending; the file is never touched.
            return errorResult(
              `A research is already ${state.status} (${researchPath}). research_start is ` +
                "refused and the file is unchanged. Close the research with " +
                "finish_research, then start a new one.",
              { status: state.status },
            );
          }
          if (state.status === "active") {
            // Startup protocol: refine the formulation instead of refusing.
            const patch: { goal?: string; criteria?: string; measureCommand?: string } = {};
            if (params.goal !== undefined) patch.goal = params.goal;
            if (params.criteria !== undefined) patch.criteria = params.criteria;
            if (params.measure !== undefined) patch.measureCommand = params.measure;
            if (Object.keys(patch).length === 0) {
              return errorResult(
                "A research is already active; research_start refines it — provide at " +
                  "least one of goal, criteria or measure. The file is unchanged.",
                { status: state.status },
              );
            }
            try {
              const { noteId } = refineResearchFile(researchPath, patch);
              const after = readResearchFile(researchPath);
              return textResult(
                [
                  "Research formulation refined (status: active).",
                  `Goal: ${after.goal}`,
                  `Criteria: ${after.criteria}`,
                  `Measure command: ${after.measureCommand === "" ? "(none)" : after.measureCommand}`,
                  `Audit note: ${noteId}`,
                  `File: ${researchPath}`,
                ].join("\n"),
                { status: "active", refined: true, noteId, researchPath },
              );
            } catch (err) {
              return errorResult(`research_start refine failed: ${messageOf(err)}`);
            }
          }
          // status === "finished": archive the old file, then start fresh.
          archivedFrom = archiveResearchFile(researchPath, archiveDir);
        }

        if (typeof params.goal !== "string" || typeof params.criteria !== "string") {
          return errorResult(
            "research_start requires goal and criteria strings when creating a new research.",
          );
        }
        const created = createResearchFile(researchPath, {
          goal: params.goal,
          criteria: params.criteria,
          measureCommand: params.measure,
        });
        const lines = [
          "Research started.",
          `Status: ${created.status}`,
          `Goal: ${created.goal}`,
          `Criteria: ${created.criteria}`,
          `Measure command: ${created.measureCommand === "" ? "(none)" : created.measureCommand}`,
          `File: ${researchPath}`,
        ];
        if (archivedFrom) {
          lines.splice(1, 0, `Previous finished research archived: ${archivedFrom}`);
        }
        return textResult(lines.join("\n"), {
          status: created.status,
          researchPath,
          ...(archivedFrom ? { archived: archivedFrom } : {}),
        });
      } catch (err) {
        return errorResult(`research_start failed: ${messageOf(err)}`);
      }
    },
  });

  pi.registerTool({
    name: "note",
    label: "Note",
    description:
      "Work the notes log of the current research. Actions: add (append a note with " +
      "kind and single-line text; the note gets an id and a timestamp), list (compact " +
      "view: id, kind, timestamp, text truncated at 80 chars; status filter open|closed|" +
      "all, default open), read (one note by id, full text), search (case-insensitive " +
      "substring over note text and kind; covers closed notes by default, optional status " +
      "filter), close (mark a note closed when its vector is resolved; optional reason " +
      "appends a decision note referencing the id), reopen (reverse a closure). Inert " +
      "after the research is finished.",
    parameters: Type.Object({
      action: Type.String({ description: "One of: add, list, read, search, close, reopen." }),
      status: Type.Optional(
        Type.String({
          description: "Status filter: list default open, search default all; one of open, closed, all.",
        }),
      ),
      reason: Type.Optional(
        Type.String({ description: "Single-line closure reason for close (appended as a decision note)." }),
      ),
      kind: Type.Optional(
        Type.String({ description: "Note kind for add: hypothesis, finding, decision, question, result." }),
      ),
      text: Type.Optional(Type.String({ description: "Note text (single line) for add." })),
      id: Type.Optional(Type.String({ description: "Note id (e.g. n1) for read." })),
      query: Type.Optional(
        Type.String({ description: "Search query for search (case-insensitive substring)." }),
      ),
    }),
    async execute(_toolCallId, params, _signal, _onUpdate, ctx: { cwd: string }) {
      try {
        // I3: resolve the research file identically to the index.ts hook and finish.ts.
        const researchPath = path.join(ctx.cwd, ".auto", "research.md");
        if (!fs.existsSync(researchPath)) {
          return errorResult(
            `No active research: .auto/research.md not found in ${ctx.cwd}. Nothing was ` +
              "created. Start one with research_start.",
          );
        }
        let state: ResearchState;
        try {
          state = readResearchFile(researchPath);
        } catch (err) {
          return errorResult(`Research file is malformed and cannot be parsed: ${messageOf(err)}`);
        }
        if (!state) {
          return errorResult(
            `No active research: .auto/research.md not found in ${ctx.cwd}. Nothing was created.`,
          );
        }
        if (state.status === "finished") {
          // Spec "Research tools are inert after finish": error, file unchanged.
          return errorResult(
            "The research is finished; note is inert. The research file is unchanged.",
            { status: "finished" },
          );
        }
        // Refuse parameters the action does not accept instead of silently
        // ignoring them (review minor 2026-12-24). hasOwn keeps prototype
        // keys ("constructor", "__proto__") out of the whitelist lookup so
        // they fall through to the clean "Unknown action" error.
        const allowedParams = Object.hasOwn(NOTE_ACTION_PARAMS, params.action)
          ? NOTE_ACTION_PARAMS[params.action]
          : undefined;
        if (allowedParams) {
          const extra = Object.keys(params).filter((key) => !allowedParams.includes(key));
          if (extra.length > 0) {
            return errorResult(
              `note ${params.action} does not accept ${extra.join(", ")}; allowed: ${allowedParams.join(", ")}.`,
            );
          }
        }
        switch (params.action) {
          case "add": {
            if (
              typeof params.kind !== "string" ||
              !(NOTE_KINDS as readonly string[]).includes(params.kind)
            ) {
              return errorResult(`note add requires kind: one of ${NOTE_KINDS.join(", ")}.`);
            }
            if (typeof params.text !== "string") {
              return errorResult("note add requires text (single line).");
            }
            // appendNote owns the id/timestamp and the single-line + finished guards.
            const id = appendNote(researchPath, { kind: params.kind, text: params.text });
            // Re-read to report the stored timestamp (appendNote returns only the id).
            const stored = readResearchFile(researchPath);
            const note = stored?.notes.find((n) => n.id === id);
            return textResult(
              `Added note ${note ? noteLine(note) : id}.`,
              { id, timestamp: note?.timestamp, kind: params.kind },
            );
          }
          case "list": {
            const filter = noteStatusFilter(params.status, "open");
            if (filter === null) {
              return errorResult(
                `note list status must be one of open, closed, all (got '${String(params.status)}').`,
              );
            }
            const visible = state.notes.filter((n) => noteMatchesStatus(n, filter));
            if (visible.length === 0) {
              const label = filter === "all" ? "" : `${filter} `;
              return textResult(`No ${label}notes. Add one with note(action=add).`, {
                count: 0,
                status: filter,
              });
            }
            const lines = visible.map(
              (n) => `${notePrefix(n)}: ${truncate(n.text, LIST_TEXT_WIDTH)}`,
            );
            return textResult(lines.join("\n"), { count: visible.length, status: filter });
          }
          case "read": {
            if (typeof params.id !== "string" || params.id === "") {
              return errorResult(
                "note read requires an id, e.g. n1. Use note(action=list) to see the ids.",
              );
            }
            const note = state.notes.find((n) => n.id === params.id);
            if (!note) {
              return errorResult(
                `Note '${params.id}' not found. Use note(action=list) to see the ids.`,
              );
            }
            return textResult(noteLine(note), {
              id: note.id,
              timestamp: note.timestamp,
              kind: note.kind,
            });
          }
          case "search": {
            if (typeof params.query !== "string") {
              return errorResult("note search requires a query string.");
            }
            const query = params.query;
            // Validate the status filter first: an invalid filter is an error
            // even when the query is empty (review minor, 2026-12-24).
            const filter = noteStatusFilter(params.status, "all");
            if (filter === null) {
              return errorResult(
                `note search status must be one of open, closed, all (got '${String(params.status)}').`,
              );
            }
            // Q-c: an empty query is an empty success; Q-b: case-insensitive
            // substring over note text and kind.
            if (query.trim() === "") {
              return textResult("(no matches)", { count: 0, query, status: filter });
            }
            const needle = query.toLowerCase();
            const matches = state.notes.filter(
              (n) =>
                noteMatchesStatus(n, filter) &&
                (n.text.toLowerCase().includes(needle) || n.kind.toLowerCase().includes(needle)),
            );
            if (matches.length === 0) {
              return textResult("(no matches)", { count: 0, query, status: filter });
            }
            return textResult(matches.map(noteLine).join("\n"), {
              count: matches.length,
              query,
              status: filter,
            });
          }
          case "close": {
            if (typeof params.id !== "string" || params.id === "") {
              return errorResult(
                "note close requires an id, e.g. n3. Use note(action=list) to see the ids.",
              );
            }
            if (params.reason !== undefined && typeof params.reason !== "string") {
              return errorResult("note close reason must be a string when provided.");
            }
            // closeNote validates the reason (single line, not whitespace-only)
            // and writes closure + verdict atomically (review minors 2026-12-24).
            let verdictNote: string | null = null;
            try {
              verdictNote = closeNote(researchPath, params.id, params.reason);
            } catch (err) {
              return errorResult(messageOf(err));
            }
            const closedNote = readResearchFile(researchPath)?.notes.find(
              (n) => n.id === params.id,
            );
            return textResult(
              [
                closedNote
                  ? `Closed ${notePrefix(closedNote)}: ${truncate(closedNote.text, LIST_TEXT_WIDTH)}.`
                  : `Closed note ${params.id}.`,
                ...(verdictNote ? [`Verdict note ${verdictNote} appended (decision).`] : []),
              ].join("\n"),
              { id: params.id, closed: true, verdictNote },
            );
          }
          case "reopen": {
            if (typeof params.id !== "string" || params.id === "") {
              return errorResult(
                "note reopen requires an id, e.g. n3. Use note(action=list) to see the ids.",
              );
            }
            try {
              setNoteClosed(researchPath, params.id, false);
            } catch (err) {
              return errorResult(messageOf(err));
            }
            return textResult(`Reopened note ${params.id}.`, { id: params.id, closed: false });
          }
          default:
            return errorResult(
              `Unknown action '${String(params.action)}'. Expected one of: add, list, read, search, close, reopen.`,
            );
        }
      } catch (err) {
        return errorResult(`note failed: ${messageOf(err)}`);
      }
    },
  });

  pi.registerTool({
    name: "ask_owner",
    label: "Ask owner",
    description:
      "Ask the owner a blocking question and wait for the answer. Provide options to make " +
      "the owner pick one (select dialog); omit options to let the owner type free text " +
      "(input dialog). Without an interactive UI (headless / print mode) the question cannot " +
      "be asked blocking: the tool reports that and the agent should record an assumption as " +
      "a question note and proceed.",
    parameters: Type.Object({
      question: Type.String({ description: "The question shown to the owner." }),
      options: Type.Optional(
        Type.Array(Type.String(), {
          description:
            "Answer options; when present (non-empty) the owner selects one. An empty array or " +
            "omission means free text.",
        }),
      ),
      placeholder: Type.Optional(
        Type.String({
          description: "Placeholder for the free-text input (ignored when options are given).",
        }),
      ),
    }),
    async execute(
      _toolCallId,
      params,
      signal,
      _onUpdate,
      ctx: {
        hasUI: boolean;
        ui: {
          select: (
            title: string,
            options: string[],
            opts?: { signal?: AbortSignal },
          ) => Promise<string | undefined>;
          input: (
            title: string,
            placeholder?: string,
            opts?: { signal?: AbortSignal },
          ) => Promise<string | undefined>;
        };
      },
    ) {
      if (typeof params.question !== "string" || params.question.trim() === "") {
        return errorResult("ask_owner requires a non-empty question string.");
      }
      const hasOptions = Array.isArray(params.options) && params.options.length > 0;
      if (!ctx.hasUI) {
        return textResult(
          "No interactive UI in this mode; the question cannot be asked blocking. Record the " +
            "question and your assumption as notes (headless fallback) and proceed.",
          { asked: false, reason: "no-ui" },
        );
      }
      try {
        const mode = hasOptions ? "select" : "input";
        // Forward the abort signal so a cancelled turn also aborts an open dialog.
        const answer = hasOptions
          ? await ctx.ui.select(params.question, params.options, { signal })
          : await ctx.ui.input(params.question, params.placeholder ?? "", { signal });
        if (answer === undefined) {
          return textResult(
            "The owner cancelled the question; no answer was given. Record an assumption as a " +
              "question note if needed.",
            { asked: true, cancelled: true, mode },
          );
        }
        return textResult(`Owner answer (${mode}): ${answer}`, { asked: true, mode, answer });
      } catch (err) {
        return errorResult(`ask_owner failed: ${messageOf(err)}`);
      }
    },
  });
}