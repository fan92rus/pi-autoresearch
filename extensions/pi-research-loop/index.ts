/**
 * pi-research-loop — Pi Extension entry (openspec research-loop-rewrite).
 *
 * Increment #1 ships the entry plus the `before_agent_start` injection hook.
 * Tool registration is wired incrementally: `tools.ts` (research_start, note)
 * and `finish.ts` (finish_research) land in increments #2/#3, so this module
 * must NOT import them yet — a missing-module import would break both
 * `npm test` and pi load (design.md "Wiring", open question Q1).
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import * as fs from "node:fs";
import * as path from "node:path";

import { readResearchFile, buildInjection } from "./research-file.ts";

/** Per-turn injection budget (design.md "Wiring"). */
const INJECTION_BUDGET_BYTES = 16 * 1024;

export default function researchLoopExtension(pi: ExtensionAPI): void {
  pi.on("before_agent_start", async (event, ctx) => {
    const researchPath = path.join(ctx.cwd, ".auto", "research.md");
    if (!fs.existsSync(researchPath)) return;
    const state = readResearchFile(researchPath);
    if (!state || state.status === "finished") return;
    const injection = buildInjection(state, INJECTION_BUDGET_BYTES);
    return { systemPrompt: `${event.systemPrompt ?? ""}\n\n${injection}` };
  });
}
