/**
 * /research command — onboarding and kickoff for the research loop.
 *
 * No args: notify the current loop status (or "no active research file") plus
 * the how-to (start / startup protocol / loop / finish). With a goal argument
 * and no research file: queue a kickoff message that tells the agent to start
 * a loop with research_start and follow the startup protocol plus the
 * loop/finish protocol. An already active, finish-pending or finished loop is
 * never restarted by the command; an active loop is refined via research_start.
 *
 * Loop invariants apply here too: the command never runs git and never
 * executes experiments.
 */
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import * as path from "node:path";

import { appendNote, readResearchFile, setStatus } from "./research-file.ts";

export const RESEARCH_COMMAND_NAME = "research";

/** How-to text shared by the no-arg notification and the kickoff message. */
export const RESEARCH_HOWTO = [
  "How the research loop works:",
  "1. Start: research_start(goal, criteria, optional measure) creates .auto/research.md (status: active); the goal card enters the system prompt once per session and idle nudges repeat it while the loop runs.",
  "1b. Startup protocol (first turn): formulate the goal completely (what/why, scope in/out, measurable criteria, measure command, constraints, definition of done), marking every unknown; then close every self-verifiable point yourself FIRST (environment details, repo/code artifacts, prior work, docs, runs) — finding/decision notes plus formulation refinements; only then ask the owner what remains via ask_owner (options -> blocking select dialog, no options -> blocking free-text input), in rounds until the formulation is complete; with no interactive UI (headless) ask_owner reports no-ui — record each assumption as a question note and proceed; fix the complete formulation with research_start again — it refines the active file and leaves an audit note; never hand-edit .auto/research.md for formulation changes.",
  "2. Loop: form a hypothesis, run the experiment yourself with your own tools (bash/ctx_shell/...), record outcomes with note (kinds: hypothesis, finding, decision, question, result). The extension never runs git and never executes experiments for you.",
  "3. Review: note action=list / search / read; search covers closed notes by default.",
  "3b. Note lifecycle: when a vector is resolved (hypothesis confirmed or refuted), record the verdict (result/decision note referencing the id) and close the note — note(action=close, id, reason?); note(action=reopen, id) reverses it. list defaults to open notes (status filter open|closed|all).",
  "4. Finish: finish_research first call -> status finish-pending plus a verification prompt (the registered measure command re-runs, informative only); finish_research second call -> status finished, final report written, tools inert.",
  "4b. Finish discipline: run the measure command through your own shell for diagnostics — finish_research is the completion gate, not a measure runner, so never call it to test the measure script. Do not finish while hypotheses or vectors remain open: keep exploring solution paths until every vector has a verdict and is closed; an unanswered owner question is recorded, not a reason to finish.",
  "5. Stop: /research stop ends the loop now by user instruction (status finished, a decision note records the stop; no measure run, no final report). research_start then archives the stopped file and starts a new loop.",
  "After finish, research_start archives the finished file and starts a new loop.",
].join("\n");

export function registerResearchCommand(pi: ExtensionAPI): void {
  pi.registerCommand(RESEARCH_COMMAND_NAME, {
    description: "Research loop: show status and how-to, kick off a goal, or stop the loop (/research stop)",
    handler: async (args: string, ctx: ExtensionCommandContext) => {
      const goal = (args ?? "").trim();
      const researchPath = path.join(ctx.cwd, ".auto", "research.md");
      const state = readResearchFile(researchPath);

      if (goal.toLowerCase() === "stop") {
        if (state === null) {
          ctx.ui.notify("No active research to stop.", "info");
          return;
        }
        if (state.status === "finished") {
          ctx.ui.notify("Research is already finished.", "info");
          return;
        }
        // Record the stop while the file is still mutable, then terminate.
        const noteId = appendNote(researchPath, {
          kind: "decision",
          text: "research stopped by user via /research stop",
        });
        setStatus(researchPath, "finished");
        ctx.ui.notify(
          `Research stopped by user (status: finished). Stop recorded as note ${noteId}; ` +
            "tools are inert. research_start will archive the stopped file and start a new loop.",
          "info",
        );
        return;
      }

      if (goal === "") {
        const status = state === null ? "no active research file" : `status: ${state.status}`;
        ctx.ui.notify(`${status}\n\n${RESEARCH_HOWTO}`, "info");
        return;
      }

      if (state !== null && state.status === "finish-pending") {
        ctx.ui.notify(
          "Research is finish-pending: call finish_research a second time to finish the loop.",
          "info",
        );
        return;
      }
      if (state !== null && state.status === "finished") {
        ctx.ui.notify("Previous research is finished. Start a new loop: research_start.", "info");
        return;
      }
      if (state !== null) {
        ctx.ui.notify(
          `Research already active (status: ${state.status}). To refine the formulation call research_start again; idle nudges repeat the goal card.`,
          "info",
        );
        return;
      }

      ctx.ui.notify(`Research kickoff queued for goal: ${goal}`, "info");
      pi.sendUserMessage(
        [
          `Start a research loop now. Goal: ${goal}`,
          "1) Call research_start with this goal; run the startup protocol from the goal card: formulate completely, close every self-verifiable point yourself first, ask me only about what remains (rounds until complete), refine the formulation with research_start.",
          "2) Loop: hypothesis -> experiment with your own tools -> note(...); review with note list/search.",
          "3) Finish only when the goal is reached or ALL vectors are exhausted with verdicts (no open hypotheses; run the measure via your shell for diagnostics, not via finish_research): finish_research first call returns the verification prompt, then finish_research again to finish.",
          RESEARCH_HOWTO,
        ].join("\n"),
        { deliverAs: "followUp" },
      );
    },
  });
}