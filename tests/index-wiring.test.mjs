/**
 * Increment-3 wiring gate (openspec research-loop-rewrite, design.md "Wiring"):
 * index.ts is the pi entry (export default function) and registers the
 * before_agent_start injection hook. Increment #1 ships NO tool registration —
 * the successful import of index.ts (with tools.ts/finish.ts absent) is itself
 * the pin for the B1 resolution; tools land in increments #2/#3.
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
  return { handlers, on: (name, handler) => handlers.push({ name, handler }) };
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
