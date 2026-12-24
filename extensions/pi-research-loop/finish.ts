/**
 * finish.ts — the finish_research two-call gate for the pi-research-loop
 * extension (openspec research-loop-rewrite, design.md "Протокол finish",
 * spec "Finish double-call gate").
 *
 * Call 1 (status active): run the registered measure command (120 s timeout,
 * tree-killed — measure.ts), record its result (OQ1: the '## Measure result'
 * section survives appendNote/setStatus between the calls), set
 * status finish-pending and return the verification prompt (goal, criteria,
 * open notes, measure result).
 *
 * Call 2 (status finish-pending): set status finished and append the final
 * report section (goal, criteria, measure result, note count, double-call
 * confirmation). The measure command is NEVER re-run.
 *
 * Any call after finish (or with no research at all) returns an error result
 * and leaves the file untouched; a failed finish creates nothing.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "@sinclair/typebox";
import * as fs from "node:fs";
import * as path from "node:path";

import type { Note, ResearchState } from "./research-file.ts";
import { readResearchFile, setStatus, setMeasureResult } from "./research-file.ts";
import type { MeasureResult } from "./measure.ts";
import { runMeasureCommand } from "./measure.ts";

/** Head/tail window for embedding measure output into prompt and report. */
const EMBED_HEAD_CHARS = 1500;
const EMBED_TAIL_CHARS = 500;

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function errorResult(
  text: string,
  details: Record<string, unknown> = {},
): { content: [{ type: "text"; text: string }]; details: Record<string, unknown>; isError: true } {
  return { content: [{ type: "text", text }], details, isError: true };
}

/**
 * Neutralize lines the research-file parser would read as structural markers
 * ('##' section headers or 'status:' lines) by prefixing a space: command
 * output can then never re-route sections, corrupt notes or break the
 * serialize -> parse identity. (research-file.ts refuses structural lines in
 * measure results; this is the boundary that makes output safe to store.)
 */
function neutralizeStructuralLines(text: string): string {
  return text
    .split("\n")
    .map((line) => (/^(?:##|status:)/.test(line) ? ` ${line}` : line))
    .join("\n");
}

function embedStream(text: string): string {
  if (text === "") return "(no output)";
  if (text.length <= EMBED_HEAD_CHARS + EMBED_TAIL_CHARS) return text;
  const hidden = text.length - EMBED_HEAD_CHARS - EMBED_TAIL_CHARS;
  return (
    text.slice(0, EMBED_HEAD_CHARS) +
    `\n...[${hidden} chars truncated]...\n` +
    text.slice(-EMBED_TAIL_CHARS)
  );
}

/** Format a measure result for the verification prompt and the stored record. */
function formatMeasureResult(result: MeasureResult): string {
  const outcome = result.error
    ? `failed to start: ${result.error}`
    : result.timedOut
      ? "killed at timeout; partial output recorded"
      : `exited with code ${result.exitCode ?? "null"}`;
  const parts = [
    `Command: ${result.command}`,
    `Outcome: ${outcome}`,
    `Duration: ${result.durationMs}ms`,
    "stdout:",
    embedStream(result.stdout) + (result.stdoutTruncated ? " [truncated at capture cap]" : ""),
    "stderr:",
    embedStream(result.stderr) + (result.stderrTruncated ? " [truncated at capture cap]" : ""),
  ];
  return neutralizeStructuralLines(parts.join("\n"));
}

/** Call 1 return: the verification prompt (goal, criteria, notes, measure). */
function buildVerificationPrompt(state: ResearchState, measureText: string | null): string {
  const renderNote = (n: Note): string =>
    `- [${n.id}] (${n.timestamp}) ${n.kind}${n.closed ? " CLOSED" : ""}: ${n.text}`;
  const openCount = state.notes.filter((n) => !n.closed).length;
  const notes =
    state.notes.length === 0
      ? "(no notes)"
      : `open (unresolved): ${openCount}, closed: ${state.notes.length - openCount}\n` +
        state.notes.map(renderNote).join("\n");
  return [
    "Finish verification — call 1 of 2.",
    "",
    "The research is NOT finished. Status is now finish-pending.",
    "Review the material below, then call finish_research again to finish the research and write the final report.",
    "",
    "## Goal",
    state.goal,
    "",
    "## Criteria",
    state.criteria,
    "",
    "## Notes (open = unresolved vectors)",
    notes,
    "",
    "## Measure result",
    measureText ?? "No measure command registered — nothing to run.",
  ].join("\n");
}

/** Call 2 return (and file section): the final report. */
function buildFinalReport(state: ResearchState): string {
  // Three truthful cases: a recorded result; a registered command whose
  // result was never recorded (external flip / tamper boundary — the finish
  // branch does not re-run it, so the report must not claim none exists);
  // and no command at all.
  const measure =
    state.measureResult !== undefined && state.measureResult !== ""
      ? state.measureResult
      : state.measureCommand.trim() !== ""
        ? "Measure command registered but no measurement result recorded."
        : "No measure command registered.";
  return [
    "## Final report",
    "",
    "Confirmed by double call (finish-pending -> finished).",
    `Notes recorded: ${state.notes.length} (open ${state.notes.filter((n) => !n.closed).length}, closed ${state.notes.filter((n) => n.closed === true).length}).`,
    "",
    "Goal:",
    state.goal,
    "",
    "Criteria:",
    state.criteria,
    "",
    "Measure result:",
    measure,
  ].join("\n");
}

/** Append the final report section to the research file (raw append; the
 *  parser ignores unknown sections, so this never disturbs the state). */
function appendFinalReport(researchPath: string, report: string): void {
  fs.appendFileSync(researchPath, `\n${report}\n`, "utf8");
}

/** Register the finish_research tool (name pinned by README and spec). */
export function registerFinishTool(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "finish_research",
    label: "Finish research",
    description:
      "Close the current research through the two-call finish gate. First call (status active): " +
      "runs the registered measure command (120s timeout) and returns a verification prompt " +
      "(goal, criteria, notes with open/closed state, measure result), setting status finish-pending. Second call: " +
      "finishes the research (status finished), appends the final report, and research tools " +
      "become inert.",
    parameters: Type.Object({}),
    async execute(_toolCallId, _params, _signal, _onUpdate, ctx: { cwd: string }) {
      try {
        // I7: resolve the research file identically to the index.ts injection
        // hook (ctx.cwd + .auto/research.md).
        const researchPath = path.join(ctx.cwd, ".auto", "research.md");
        if (!fs.existsSync(researchPath)) {
          return errorResult(
            `No active research: .auto/research.md not found in ${ctx.cwd}. Nothing was created.`,
          );
        }
        let state: ResearchState | null;
        try {
          state = readResearchFile(researchPath);
        } catch (err) {
          return errorResult(`Research file is malformed and cannot be parsed: ${messageOf(err)}`);
        }
        if (!state) {
          return errorResult(`No active research: .auto/research.md not found in ${ctx.cwd}.`);
        }
        if (state.status === "finished") {
          return errorResult(
            "The research is already finished; finish_research is inert. The research file is unchanged.",
            { status: "finished" },
          );
        }
        if (state.status === "finish-pending") {
          // Call 2: finish. The measure result was recorded by call 1 and
          // survives in the state — never re-run the measure command here.
          setStatus(researchPath, "finished");
          const report = buildFinalReport(state);
          appendFinalReport(researchPath, report);
          return {
            content: [{ type: "text", text: report }],
            details: { status: "finished" },
          };
        }
        // Call 1 (status active): measure -> record -> finish-pending -> prompt.
        let measureText: string | null = null;
        let measureSummary: Record<string, unknown> | undefined;
        if (state.measureCommand.trim() !== "") {
          const result = await runMeasureCommand(state.measureCommand);
          measureText = formatMeasureResult(result);
          // Record before the status transition: a crash in between leaves the
          // research active (clean retry); the record survives appendNote and
          // setStatus because it is part of the state (OQ1).
          setMeasureResult(researchPath, measureText);
          measureSummary = {
            timedOut: result.timedOut,
            exitCode: result.exitCode,
            durationMs: result.durationMs,
          };
        }
        setStatus(researchPath, "finish-pending");
        return {
          content: [{ type: "text", text: buildVerificationPrompt(state, measureText) }],
          details: { status: "finish-pending", measure: measureSummary },
        };
      } catch (err) {
        return errorResult(`finish_research failed: ${messageOf(err)}`);
        }
    },
  });
}