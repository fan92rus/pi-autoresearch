/**
 * pi-research-loop — Pi Extension entry (openspec research-loop-rewrite).
 *
 * Increment #1 shipped the entry plus the `before_agent_start` injection hook.
 * Increment #2 wires the research_start/note tools (tools.ts).
 * Increment #3 wires the `finish_research` two-call gate (finish.ts).
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import * as fs from "node:fs";
import * as path from "node:path";

import { readResearchFile, buildInjection } from "./research-file.ts";
import { registerLoopTools } from "./tools.ts";
import { registerFinishTool } from "./finish.ts";
import { registerResearchCommand } from "./command.ts";

/** Per-turn injection budget (design.md "Wiring"). */
const INJECTION_BUDGET_BYTES = 16 * 1024;

export default function researchLoopExtension(pi: ExtensionAPI): void {
  // Increment #2: research_start + note tools (design.md "Wiring").
  registerLoopTools(pi);
  // Increment #3: finish_research two-call gate (design.md "Wiring").
  registerFinishTool(pi);
  // Owner request: /research onboarding + kickoff command.
  registerResearchCommand(pi);

  pi.on("before_agent_start", async (event, ctx) => {
    const researchPath = path.join(ctx.cwd, ".auto", "research.md");
    if (!fs.existsSync(researchPath)) return;
    const state = readResearchFile(researchPath);
    if (!state || state.status === "finished") return;
    const injection = buildInjection(state, INJECTION_BUDGET_BYTES);
    return { systemPrompt: `${event.systemPrompt ?? ""}\n\n${injection}` };
  });
}
