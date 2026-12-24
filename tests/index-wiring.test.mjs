/**
 * Wiring gate (openspec research-loop-rewrite, design.md "Wiring"):
 * index.ts is the pi entry (export default function), registers the
 * before_agent_start injection hook, the research_start/note tools
 * (increment #2, tools.ts) and the finish_research tool (increment #3,
 * finish.ts). The success of this import chain is itself the pin for the
 * module boundary.
 */
import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import researchLoop from "../extensions/pi-research-loop/index.ts";
import { createResearchFile, setStatus } from "../extensions/pi-research-loop/research-file.ts";

const BUDGET_BYTES = 16 * 1024;

function fakePi() {
  const handlers = [];
  const tools = [];
  return {
    handlers,
    tools,
    on: (name, handler) => handlers.push({ name, handler }),
    registerTool: (def) => tools.push(def),
    registerCommand: () => {},
  };
}

function tmpProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "research-wiring-"));
}

async function runHook(cwd) {
  const pi = fakePi();
  researchLoop(pi);
  const hook = pi.handlers.find((h) => h.name === "before_agent_start");
  assert.ok(hook, "before_agent_start handler must be registered");
  return hook.handler({ systemPrompt: "BASE" }, { cwd });
}

test("index.ts exports a default function (pi entry)", () => {
  assert.equal(typeof researchLoop, "function");
});

test("entry registers the before_agent_start hook", () => {
  const pi = fakePi();
  researchLoop(pi);
  assert.ok(pi.handlers.some((h) => h.name === "before_agent_start"));
});

test("entry registers the finish_research tool (increment #3)", () => {
  const pi = fakePi();
  researchLoop(pi);
  const def = pi.tools.find((t) => t.name === "finish_research");
  assert.ok(def, "finish_research must be registered");
  assert.equal(typeof def.execute, "function");
});

test("entry registers the research_start tool (increment #2)", () => {
  const pi = fakePi();
  researchLoop(pi);
  const def = pi.tools.find((t) => t.name === "research_start");
  assert.ok(def, "research_start must be registered");
  assert.equal(typeof def.execute, "function");
});

test("entry registers the note tool (increment #2)", () => {
  const pi = fakePi();
  researchLoop(pi);
  const def = pi.tools.find((t) => t.name === "note");
  assert.ok(def, "note must be registered");
  assert.equal(typeof def.execute, "function");
});

test("hook injects the research card while active", async () => {
  const cwd = tmpProject();
  createResearchFile(path.join(cwd, ".auto", "research.md"), {
    goal: "Reduce p99 latency",
    criteria: "p99 < 200ms",
    measureCommand: "npm run bench",
  });
  const result = await runHook(cwd);
  assert.ok(result, "active research must inject");
  assert.equal(typeof result.systemPrompt, "string");
  assert.ok(result.systemPrompt.startsWith("BASE"));
  assert.ok(result.systemPrompt.includes("Reduce p99 latency"));
  assert.ok(result.systemPrompt.includes("p99 < 200ms"));
});

test("hook skips injection when there is no research file", async () => {
  const result = await runHook(tmpProject());
  assert.equal(result, undefined);
});

test("hook skips injection when the research is finished", async () => {
  const cwd = tmpProject();
  const researchPath = path.join(cwd, ".auto", "research.md");
  createResearchFile(researchPath, { goal: "g", criteria: "c" });
  setStatus(researchPath, "finished");
  const result = await runHook(cwd);
  assert.equal(result, undefined);
});

test("hook injection respects the 16KB budget (goal card stays, oversized note dropped)", async () => {
  const cwd = tmpProject();
  const researchPath = path.join(cwd, ".auto", "research.md");
  createResearchFile(researchPath, { goal: "GOAL-CARD", criteria: "CRITERIA" });
  // A single note far larger than the budget: buildInjection must drop it,
  // keeping the goal card complete.
  const { appendNote } = await import("../extensions/pi-research-loop/research-file.ts");
  appendNote(researchPath, { kind: "finding", text: "NEEDLE".repeat(4000) });
  const result = await runHook(cwd);
  assert.ok(result);
  const injected = result.systemPrompt.slice("BASE\n\n".length);
  assert.ok(Buffer.byteLength(injected, "utf8") <= BUDGET_BYTES);
  assert.ok(injected.includes("GOAL-CARD"));
  assert.ok(!injected.includes("NEEDLE"), "oversized note must not be injected");
});
