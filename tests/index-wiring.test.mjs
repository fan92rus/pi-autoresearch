/**
 * Wiring gate (openspec research-loop-rewrite, design.md "Wiring"):
 * index.ts is the pi entry (export default function), registers the idle
 * reminder nudge (agent_start / tool_execution_end / agent_settled), the
 * research_start/note tools (tools.ts) and the finish_research tool (finish.ts).
 * The success of this import chain is itself the pin for the module boundary.
 *
 * Reminder model (owner clarification 2026-12-24): no per-turn injection; the
 * goal reminder fires only on agent_settled after a run that used no
 * research-loop tool, capped at 3 consecutive idle settles.
 */
import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import researchLoop from "../extensions/pi-research-loop/index.ts";
import { createResearchFile, setStatus, appendNote, setNoteClosed } from "../extensions/pi-research-loop/research-file.ts";

const BUDGET_BYTES = 16 * 1024;

function fakePi() {
  const handlers = [];
  const tools = [];
  const sent = [];
  const notifies = [];
  return {
    handlers,
    tools,
    sent,
    notifies,
    on: (name, handler) => handlers.push({ name, handler }),
    registerTool: (def) => tools.push(def),
    registerCommand: () => {},
    sendUserMessage: (msg, opts) => sent.push({ msg, opts }),
  };
}

function tmpProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "research-wiring-"));
}

function makeCtx(cwd, notifies) {
  const widgets = [];
  const statuses = [];
  return {
    cwd,
    widgets,
    statuses,
    ui: {
      notify: (msg, level) => notifies.push({ msg, level }),
      setWidget: (id, value) => widgets.push({ id, value }),
      setStatus: (id, value) => statuses.push({ id, value }),
    },
  };
}

function call(pi, name, event, ctx) {
  const handler = pi.handlers.find((h) => h.name === name);
  assert.ok(handler, `${name} handler must be registered`);
  return handler.handler(event, ctx);
}

function startResearch(cwd, overrides = {}) {
  createResearchFile(path.join(cwd, ".auto", "research.md"), {
    goal: "Reduce p99 latency",
    criteria: "p99 < 200ms",
    measureCommand: "npm run bench",
    ...overrides,
  });
}

test("index.ts exports a default function (pi entry)", () => {
  assert.equal(typeof researchLoop, "function");
});

test("entry registers the lifecycle handlers (one-time card + idle nudge)", () => {
  const pi = fakePi();
  researchLoop(pi);
  for (const name of ["before_agent_start", "agent_start", "tool_execution_end", "agent_settled"]) {
    assert.ok(pi.handlers.some((h) => h.name === name), `${name} handler must be registered`);
  }
});

test("first turn of a session carries the goal card once", async () => {
  const cwd = tmpProject();
  startResearch(cwd);
  const pi = fakePi();
  researchLoop(pi);
  const ctx = makeCtx(cwd, pi.notifies);
  const first = await call(pi, "before_agent_start", { systemPrompt: "BASE" }, ctx);
  assert.ok(first, "the first turn must carry the goal card");
  assert.ok(first.systemPrompt.startsWith("BASE\n\n"));
  assert.ok(first.systemPrompt.includes("Reduce p99 latency"));
  const second = await call(pi, "before_agent_start", { systemPrompt: "BASE" }, ctx);
  assert.equal(second, undefined, "the card must not repeat every turn");
});

test("no card when the research is finished or absent", async () => {
  const cwd = tmpProject();
  const researchPath = path.join(cwd, ".auto", "research.md");
  startResearch(cwd);
  setStatus(researchPath, "finished");
  const pi = fakePi();
  researchLoop(pi);
  const ctx = makeCtx(cwd, pi.notifies);
  assert.equal(await call(pi, "before_agent_start", { systemPrompt: "BASE" }, ctx), undefined);

  const cwd2 = tmpProject();
  const pi2 = fakePi();
  researchLoop(pi2);
  const ctx2 = makeCtx(cwd2, pi2.notifies);
  assert.equal(await call(pi2, "before_agent_start", { systemPrompt: "BASE" }, ctx2), undefined);
});

test("research_start resets the one-time card", async () => {
  const cwd = tmpProject();
  startResearch(cwd);
  const pi = fakePi();
  researchLoop(pi);
  const ctx = makeCtx(cwd, pi.notifies);
  assert.ok(await call(pi, "before_agent_start", { systemPrompt: "BASE" }, ctx));
  await call(pi, "tool_execution_end", { toolName: "research_start" }, ctx);
  assert.ok(
    await call(pi, "before_agent_start", { systemPrompt: "BASE" }, ctx),
    "a new loop must re-inject the card once",
  );
  assert.equal(await call(pi, "before_agent_start", { systemPrompt: "BASE" }, ctx), undefined);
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

test("idle settle nudges with the goal card", async () => {
  const cwd = tmpProject();
  startResearch(cwd);
  const pi = fakePi();
  researchLoop(pi);
  const ctx = makeCtx(cwd, pi.notifies);
  await call(pi, "agent_start", {}, ctx);
  await call(pi, "agent_settled", { aborted: false }, ctx);
  assert.equal(pi.sent.length, 1, "an idle settle must nudge once");
  const { msg, opts } = pi.sent[0];
  assert.ok(msg.includes("Reduce p99 latency"));
  assert.ok(msg.includes("p99 < 200ms"));
  assert.ok(msg.includes("Idle reminder"));
  assert.equal(opts.deliverAs, "followUp");
  assert.ok(Buffer.byteLength(msg, "utf8") <= BUDGET_BYTES + 512, "nudge must stay near the budget");
  assert.equal(pi.notifies.length, 0);
});

test("no nudge when there is no research file", async () => {
  const cwd = tmpProject();
  const pi = fakePi();
  researchLoop(pi);
  const ctx = makeCtx(cwd, pi.notifies);
  await call(pi, "agent_start", {}, ctx);
  await call(pi, "agent_settled", { aborted: false }, ctx);
  assert.equal(pi.sent.length, 0);
});

test("no nudge when the research is finished", async () => {
  const cwd = tmpProject();
  const researchPath = path.join(cwd, ".auto", "research.md");
  startResearch(cwd);
  setStatus(researchPath, "finished");
  const pi = fakePi();
  researchLoop(pi);
  const ctx = makeCtx(cwd, pi.notifies);
  await call(pi, "agent_start", {}, ctx);
  await call(pi, "agent_settled", { aborted: false }, ctx);
  assert.equal(pi.sent.length, 0);
});

test("no nudge on an aborted settle", async () => {
  const cwd = tmpProject();
  startResearch(cwd);
  const pi = fakePi();
  researchLoop(pi);
  const ctx = makeCtx(cwd, pi.notifies);
  await call(pi, "agent_start", {}, ctx);
  await call(pi, "agent_settled", { aborted: true }, ctx);
  assert.equal(pi.sent.length, 0);
});

test("a run that used a loop tool does not nudge", async () => {
  const cwd = tmpProject();
  startResearch(cwd);
  const pi = fakePi();
  researchLoop(pi);
  const ctx = makeCtx(cwd, pi.notifies);
  await call(pi, "agent_start", {}, ctx);
  await call(pi, "tool_execution_end", { toolName: "note" }, ctx);
  await call(pi, "agent_settled", { aborted: false }, ctx);
  assert.equal(pi.sent.length, 0, "progress run must not nudge");
});

test("nudge cap: three idle nudges then a one-time owner notice", async () => {
  const cwd = tmpProject();
  startResearch(cwd);
  const pi = fakePi();
  researchLoop(pi);
  const ctx = makeCtx(cwd, pi.notifies);
  for (let i = 0; i < 4; i += 1) {
    await call(pi, "agent_start", {}, ctx);
    await call(pi, "agent_settled", { aborted: false }, ctx);
  }
  assert.equal(pi.sent.length, 3, "consecutive idle nudges are capped at 3");
  assert.equal(pi.notifies.length, 1, "the cap must notify the owner once");
  assert.match(pi.notifies[0].msg, /exhausted/i);
});

test("progress resets the nudge cap", async () => {
  const cwd = tmpProject();
  startResearch(cwd);
  const pi = fakePi();
  researchLoop(pi);
  const ctx = makeCtx(cwd, pi.notifies);
  await call(pi, "agent_start", {}, ctx);
  await call(pi, "agent_settled", { aborted: false }, ctx);
  await call(pi, "agent_start", {}, ctx);
  await call(pi, "tool_execution_end", { toolName: "note" }, ctx);
  await call(pi, "agent_settled", { aborted: false }, ctx);
  await call(pi, "agent_start", {}, ctx);
  await call(pi, "agent_settled", { aborted: false }, ctx);
  assert.equal(pi.sent.length, 2, "progress between idles resets the counter");
  assert.equal(pi.notifies.length, 0);
});

test("closing a note live-updates the panel (review minor fix)", async () => {
  const cwd = tmpProject();
  startResearch(cwd);
  const researchPath = path.join(cwd, ".auto", "research.md");
  appendNote(researchPath, { kind: "finding", text: "open one" });
  appendNote(researchPath, { kind: "finding", text: "closed one" });
  setNoteClosed(researchPath, "n2", true);
  const pi = fakePi();
  researchLoop(pi);
  const ctx = makeCtx(cwd, pi.notifies);
  await call(pi, "tool_execution_end", { toolName: "note" }, ctx);
  assert.match(ctx.widgets[0].value[0], /^research: active \(notes 1 open, 1 closed, questions 0\)$/);
  assert.ok(
    ctx.widgets[0].value.some((line) => line.includes("open one")),
    "open note stays in the panel",
  );
  assert.ok(
    !ctx.widgets[0].value.some((line) => line.includes("closed one")),
    "closed note leaves the panel",
  );
});

test("TUI surfaces follow the research file and clear on finish", async () => {
  const cwd = tmpProject();
  startResearch(cwd);
  const pi = fakePi();
  researchLoop(pi);
  const ctx = makeCtx(cwd, pi.notifies);
  await call(pi, "tool_execution_end", { toolName: "note" }, ctx);
  assert.equal(ctx.widgets.length, 1);
  assert.equal(ctx.widgets[0].id, "research-loop");
  assert.ok(Array.isArray(ctx.widgets[0].value));
  assert.match(ctx.widgets[0].value[0], /^research: active \(notes 0 open, 0 closed, questions 0\)$/);
  assert.equal(ctx.statuses.length, 1);
  assert.match(ctx.statuses[0].value, /^research: active · notes 0 open\/0 closed · questions 0$/);
  setStatus(path.join(cwd, ".auto", "research.md"), "finished");
  await call(pi, "agent_settled", { aborted: false }, ctx);
  assert.equal(ctx.widgets[ctx.widgets.length - 1].value, undefined, "panel clears on finish");
  assert.equal(ctx.statuses[ctx.statuses.length - 1].value, undefined, "footer clears on finish");
});