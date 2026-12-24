/**
 * /research command — onboarding and kickoff for the research loop.
 *
 * No args: notify the current loop status (or "no active research file") plus
 * the how-to (start / loop / finish protocol). With a goal argument and no
 * research file: queue a kickoff message that tells the agent to start a loop
 * with research_start and follow the loop/finish protocol. An already active,
 * finish-pending or finished loop is never restarted by the command — the goal
 * card is injected every turn while the loop runs anyway.
 *
 * Loop invariants apply here too: the command never runs git and never
 * executes experiments.
 */
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import * as path from "node:path";

import { readResearchFile } from "./research-file.ts";

export const RESEARCH_COMMAND_NAME = "research";

/** How-to text shared by the no-arg notification and the kickoff message. */
export const RESEARCH_HOWTO = [
  "How the research loop works:",
  "1. Start: research_start(goal, criteria, optional measure_command) creates .auto/research.md (status: active); the goal card is injected every turn while the loop is not finished.",
  "2. Loop: form a hypothesis, run the experiment yourself with your own tools (bash/ctx_shell/...), record outcomes with note (kinds: hypothesis, finding, decision, question, result). The extension never runs git and never executes experiments for you.",
  "3. Review: note action=list / search / read.",
  "4. Finish: finish_research first call -> status finish-pending plus a verification prompt (the registered measure command re-runs, informative only); finish_research second call -> status finished, final report written, tools inert.",
  "After finish, research_start archives the finished file and starts a new loop.",
].join("\n");

export function registerResearchCommand(pi: ExtensionAPI): void {
  pi.registerCommand(RESEARCH_COMMAND_NAME, {
    description: "Research loop: show status and how-to, or kick off a new research goal",
    handler: async (args: string, ctx: ExtensionCommandContext) => {
      const goal = (args ?? "").trim();
      const researchPath = path.join(ctx.cwd, ".auto", "research.md");
      const state = readResearchFile(researchPath);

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
          `Research already active (status: ${state.status}). The goal card is injected every turn.`,
          "info",
        );
        return;
      }

      ctx.ui.notify(`Research kickoff queued for goal: ${goal}`, "info");
      pi.sendUserMessage(
        [
          `Start a research loop now. Goal: ${goal}`,
          "1) Call research_start with this goal; if measurable criteria or a measure command are unclear, ask the owner in one message before starting.",
          "2) Loop: hypothesis -> experiment with your own tools -> note(...); review with note list/search.",
          "3) When the goal is reached or no vectors remain: finish_research (first call returns the verification prompt), then finish_research again to finish.",
          RESEARCH_HOWTO,
        ].join("\n"),
        { deliverAs: "followUp" },
      );
    },
  });
}