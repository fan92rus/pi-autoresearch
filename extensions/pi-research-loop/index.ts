/**
 * pi-research-loop — Pi Extension entry (openspec research-loop-rewrite).
 *
 * Tools: research_start / note (tools.ts), finish_research (finish.ts),
 * /research onboarding command (command.ts).
 *
 * Reminder model (owner clarification, 2026-12-24): the goal reminder is NOT
 * injected on every turn. The goal card enters the system prompt exactly once
 * per session (first turn after the research became active, reset by a new
 * research_start), so the agent knows the goal from the start. The reminder
 * then fires only when the agent goes idle: on agent_settled after a run that
 * used no research-loop tool, a bounded follow-up nudge carries the goal card
 * (autoresearch-style auto-resume with an anti-chat-loop cap). A run that used
 * a loop tool counts as progress and resets the cap. The extension never runs
 * git and never executes experiments.
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import * as fs from "node:fs";
import * as path from "node:path";

import { readResearchFile, buildInjection } from "./research-file.ts";
import { registerLoopTools } from "./tools.ts";
import { registerFinishTool } from "./finish.ts";
import { registerResearchCommand } from "./command.ts";
import {
  WIDGET_ID,
  WIDGET_LINE_WIDTH,
  buildResearchStatusLine,
  buildResearchWidgetLines,
} from "./widget.ts";

/** Goal-card budget for the idle nudge (design.md "Wiring"). */
const INJECTION_BUDGET_BYTES = 16 * 1024;

/** Tools whose use in a run counts as research progress (resets the nudge cap). */
const LOOP_TOOLS = new Set(["research_start", "note", "finish_research"]);

/** Consecutive idle settles before nudging stops (anti-chat-loop cap). */
const MAX_IDLE_NUDGES = 3;

type NudgeState = {
  runUsedLoopTool: boolean;
  idleNudges: number;
  exhaustedNotified: boolean;
  cardInjected: boolean;
};

/** Per-session runtime state; ctx identity scopes it (no cross-session bleed). */
const nudgeState = new WeakMap<ExtensionContext, NudgeState>();

/**
 * Refresh the TUI surfaces (footer status + panel above the editor) from a
 * fresh read of .auto/research.md: the panel is a pure function of the file,
 * so it never goes stale. Cleared when the file is absent or finished
 * (owner decision 2026-12-24: the panel does not survive finish).
 */
function refreshTui(ctx: ExtensionContext): void {
  const researchPath = path.join(ctx.cwd, ".auto", "research.md");
  let state = null;
  try {
    state = fs.existsSync(researchPath) ? readResearchFile(researchPath) : null;
  } catch {
    state = null; // malformed file: keep the previous surfaces untouched
  }
  if (state === null || state.status === "finished") {
    ctx.ui.setWidget(WIDGET_ID, undefined);
    ctx.ui.setStatus(WIDGET_ID, undefined);
    return;
  }
  ctx.ui.setWidget(WIDGET_ID, buildResearchWidgetLines(state, WIDGET_LINE_WIDTH));
  ctx.ui.setStatus(WIDGET_ID, buildResearchStatusLine(state));
}

function stateFor(ctx: ExtensionContext): NudgeState {
  let state = nudgeState.get(ctx);
  if (!state) {
    state = { runUsedLoopTool: false, idleNudges: 0, exhaustedNotified: false, cardInjected: false };
    nudgeState.set(ctx, state);
  }
  return state;
}

export default function researchLoopExtension(pi: ExtensionAPI): void {
  registerLoopTools(pi);
  registerFinishTool(pi);
  registerResearchCommand(pi);

  pi.on("agent_start", async (_event, ctx) => {
    stateFor(ctx).runUsedLoopTool = false;
  });

  // One-time goal card: the first turn of a session with an active research
  // carries the card in the system prompt; later turns rely on history and
  // idle nudges. A new research_start resets the one-time injection.
  pi.on("before_agent_start", async (event, ctx) => {
    const researchPath = path.join(ctx.cwd, ".auto", "research.md");
    if (!fs.existsSync(researchPath)) return undefined;
    const state = readResearchFile(researchPath);
    if (state === null || state.status === "finished") return undefined;
    const s = stateFor(ctx);
    if (s.cardInjected) return undefined;
    s.cardInjected = true;
    return { systemPrompt: `${event.systemPrompt}\n\n${buildInjection(state, INJECTION_BUDGET_BYTES)}` };
  });

  pi.on("tool_execution_end", async (event, ctx) => {
    if (!LOOP_TOOLS.has(event.toolName)) return;
    const s = stateFor(ctx);
    s.runUsedLoopTool = true;
    if (event.toolName === "research_start") s.cardInjected = false;
    refreshTui(ctx);
  });

  pi.on("agent_settled", async (event, ctx) => {
    if (event.aborted) return;
    refreshTui(ctx);
    const researchPath = path.join(ctx.cwd, ".auto", "research.md");
    if (!fs.existsSync(researchPath)) return;
    const state = readResearchFile(researchPath);
    if (state === null || state.status === "finished") return;

    const s = stateFor(ctx);
    if (s.runUsedLoopTool) {
      s.idleNudges = 0;
      s.exhaustedNotified = false;
      return;
    }
    if (s.idleNudges >= MAX_IDLE_NUDGES) {
      if (!s.exhaustedNotified) {
        s.exhaustedNotified = true;
        ctx.ui.notify(
          `Research still active but idle nudges exhausted (${MAX_IDLE_NUDGES}); continue manually or call finish_research.`,
          "info",
        );
      }
      return;
    }
    s.idleNudges += 1;
    const card = buildInjection(state, INJECTION_BUDGET_BYTES);
    pi.sendUserMessage(
      `${card}\n\nIdle reminder: the research loop is still active (status: ${state.status}). Continue the loop (experiments with your own tools, then note(...)) or call finish_research to finish.`,
      { deliverAs: "followUp" },
    );
  });
}