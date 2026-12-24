import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  registerResearchCommand,
  RESEARCH_COMMAND_NAME,
  RESEARCH_HOWTO,
} from "../extensions/pi-research-loop/command.ts";
import {
  createResearchFile,
  setStatus,
} from "../extensions/pi-research-loop/research-file.ts";

function shim() {
  const commands = [];
  const sent = [];
  const notifies = [];
  const pi = {
    registerCommand: (name, def) => commands.push({ name, def }),
    sendUserMessage: (msg, opts) => sent.push({ msg, opts }),
    on: () => {},
    registerTool: () => {},
  };
  return { commands, sent, notifies, pi };
}

function makeCtx(cwd, notifies) {
  return { cwd, hasUI: true, ui: { notify: (msg, level) => notifies.push({ msg, level }) } };
}

function tmpProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "research-cmd-"));
}

test("command is registered under the exact name research", () => {
  const { commands, pi } = shim();
  registerResearchCommand(pi);
  assert.equal(commands.length, 1);
  assert.equal(commands[0].name, RESEARCH_COMMAND_NAME);
  assert.equal(typeof commands[0].def.handler, "function");
  assert.ok(commands[0].def.description.length > 0);
});

test("no args notifies status plus how-to", async () => {
  const dir = tmpProject();
  const { commands, notifies, sent, pi } = shim();
  registerResearchCommand(pi);
  await commands[0].def.handler("", makeCtx(dir, notifies));
  assert.equal(sent.length, 0);
  assert.equal(notifies.length, 1);
  assert.match(notifies[0].msg, /no active research file/);
  assert.ok(notifies[0].msg.includes(RESEARCH_HOWTO));
  assert.match(notifies[0].msg, /research_start/);
  assert.match(notifies[0].msg, /finish_research/);
});

test("no args with active file reports its status", async () => {
  const dir = tmpProject();
  createResearchFile(path.join(dir, ".auto", "research.md"), { goal: "g", criteria: "c" });
  const { commands, notifies, pi } = shim();
  registerResearchCommand(pi);
  await commands[0].def.handler("   ", makeCtx(dir, notifies));
  assert.equal(notifies.length, 1);
  assert.match(notifies[0].msg, /status: active/);
});

test("goal without research file queues a kickoff message", async () => {
  const dir = tmpProject();
  const { commands, notifies, sent, pi } = shim();
  registerResearchCommand(pi);
  await commands[0].def.handler("speed up the parser", makeCtx(dir, notifies));
  assert.equal(sent.length, 1);
  assert.match(sent[0].msg, /speed up the parser/);
  assert.match(sent[0].msg, /research_start/);
  assert.match(sent[0].msg, /finish_research/);
  assert.equal(sent[0].opts.deliverAs, "followUp");
  assert.equal(notifies.length, 1);
});

test("active loop is not restarted by a goal", async () => {
  const dir = tmpProject();
  createResearchFile(path.join(dir, ".auto", "research.md"), { goal: "g", criteria: "c" });
  const { commands, notifies, sent, pi } = shim();
  registerResearchCommand(pi);
  await commands[0].def.handler("new goal", makeCtx(dir, notifies));
  assert.equal(sent.length, 0);
  assert.equal(notifies.length, 1);
  assert.match(notifies[0].msg, /already active/);
});

test("finish-pending asks for the second finish call", async () => {
  const dir = tmpProject();
  const researchPath = path.join(dir, ".auto", "research.md");
  createResearchFile(researchPath, { goal: "g", criteria: "c" });
  setStatus(researchPath, "finish-pending");
  const { commands, notifies, sent, pi } = shim();
  registerResearchCommand(pi);
  await commands[0].def.handler("new goal", makeCtx(dir, notifies));
  assert.equal(sent.length, 0);
  assert.equal(notifies.length, 1);
  assert.match(notifies[0].msg, /finish_research a second time/);
});

test("finished loop points to research_start", async () => {
  const dir = tmpProject();
  const researchPath = path.join(dir, ".auto", "research.md");
  createResearchFile(researchPath, { goal: "g", criteria: "c" });
  setStatus(researchPath, "finished");
  const { commands, notifies, sent, pi } = shim();
  registerResearchCommand(pi);
  await commands[0].def.handler("new goal", makeCtx(dir, notifies));
  assert.equal(sent.length, 0);
  assert.equal(notifies.length, 1);
  assert.match(notifies[0].msg, /finished/);
  assert.match(notifies[0].msg, /research_start/);
});