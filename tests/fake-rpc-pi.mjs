#!/usr/bin/env node
import * as readline from "node:readline";
import * as fs from "node:fs";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const scenario = process.env.FAKE_RPC_SCENARIO ?? "success";

// research-loop scenario (openspec install-extension-into-pi-rpc-behavior-test):
// loads the REAL pi-research-loop extension against a minimal pi-API shim and
// scripts a fixture-driven RPC session. It takes over the process; the legacy
// scenarios below are not evaluated for this scenario.
if (scenario === "research-loop") {
  await runResearchLoopScenario();
  process.exit(0);
}
const sha = scenario === "foreign-sha" ? "f".repeat(64) : (process.env.FAKE_RPC_SHA ?? "0".repeat(64));
// Drift scenarios: the agent's own draft (written to .auto/research/<id>/brief.json) is what the dialog hashes.
// transcription-drift: stage-2 draft differs from the operator brief; the adopted retry transcribes it verbatim.
// double-drift: the retry drifts again. drift-no-draft: the dialog hashes a draft that was never written.
const DRIFT = scenario === "transcription-drift" || scenario === "double-drift" || scenario === "drift-no-draft" || scenario === "drift-stale-draft";
const draftBytes = (variant) => Buffer.from(`${JSON.stringify({ schema_version: 1, goal: "test", extra_rule: variant }, null, 2)}\n`);
const sha256Hex = (bytes) => createHash("sha256").update(bytes).digest("hex");
let campaignId = "unknown";
function driftDialogSha(promptNumber) {
  if (scenario === "drift-no-draft") return "f".repeat(64);
  const bytes = scenario === "double-drift" && promptNumber === 3 ? draftBytes("second") : draftBytes("first");
  const draftPath = path.join(process.cwd(), ".auto", "research", campaignId, "brief.json");
  fs.mkdirSync(path.dirname(draftPath), { recursive: true });
  fs.writeFileSync(draftPath, bytes);
  // drift-stale-draft: the draft on disk differs from the hash shown in the dialog.
  if (scenario === "drift-stale-draft") return sha256Hex(draftBytes("stale"));
  return sha256Hex(bytes);
}
const out = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
let promptCount = 0;
let reportCallId;
let awaitingConfirm = false;
const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on("line", (line) => {
  let request;
  try { request = JSON.parse(line); } catch { return; }
  if (request.type === "abort") {
    out({ type: "abort_ack" });
    input.close();
    return;
  }
  if (request.type === "extension_ui_response") {
    if (scenario === "hold-confirm") return;
    if (awaitingConfirm) {
      awaitingConfirm = false;
      if (request.confirmed === true || (scenario === "non-brief-confirm" && request.confirmed === false)) setTimeout(() => emitReport(scenario === "bad-report"), 20);
      // A refused drift dialog ends the refused turn; the wrapper decides whether to send the retry.
      else if (DRIFT && request.confirmed === false) setTimeout(() => out({ type: "agent_settled" }), 20);
      else input.close();
    }
    return;
  }
  if (request.type !== "prompt") return;
  promptCount += 1;
  if (scenario === "crash") {
    process.exit(1);
  }

  if (scenario === "silent") return;
  if (promptCount === 1) {
    if (scenario === "no-agent-start") {
      out({ id: request.id, type: "response", command: "prompt", success: true, data: { disposition: "handled" } });
      return;
    }
    out({ type: "agent_start" });
    out({ id: request.id, type: "response", command: "prompt", success: true, data: { disposition: "handled" } });
    out({ type: "agent_settled" });
    return;
  }
  if (scenario === "stage2-queued") {
    out({ id: request.id, type: "response", command: "prompt", success: true, data: { disposition: "queued" } });
    return;
  }
  if (DRIFT) campaignId = /Research campaign (\S+) /.exec(request.message)?.[1] ?? campaignId;
  out({ id: request.id, type: "response", command: "prompt", success: true, data: { disposition: "started" } });
  awaitingConfirm = true;
  if (scenario === "non-brief-confirm") {
    out({ id: "dialog-1", type: "extension_ui_request", method: "confirm", message: "Continue?" });
  } else {
    const dialogSha = DRIFT ? driftDialogSha(promptCount) : sha;
    out({ id: "dialog-1", type: "extension_ui_request", method: "confirm", message: `Brief SHA-256: ${dialogSha}\nApprove?` });
  }
});

function emitReport(error = false) {
  reportCallId = "call-report";
  out({ type: "tool_execution_start", toolCallId: reportCallId, toolName: "research", args: { action: "report" } });
  out({ type: "tool_execution_end", toolCallId: reportCallId, toolName: "research", result: { details: error ? { reason: "not_approved" } : {} }, isError: false });
  out({ type: "agent_settled" });
  input.close();
}

// ---------------------------------------------------------------------------
// research-loop scenario: loads the REAL extension and scripts a fixture RPC
// session. The child_process patch is installed BEFORE the extension import
// (the proven spawn-guard pattern, plan invariant I5), so every spawn attempt
// is recorded and reported through the session_report command.
// ---------------------------------------------------------------------------
async function runResearchLoopScenario() {
  const fixturePath = process.env.FAKE_RPC_FIXTURE;
  const cwd = process.env.FAKE_RPC_CWD;
  const emit = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

  let fixture;
  try {
    fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
  } catch (err) {
    emit({ type: "host_error", message: `fixture load failed (${fixturePath}): ${err instanceof Error ? err.message : String(err)}` });
    return;
  }
  const base = typeof fixture?.session?.baseSystemPrompt === "string" ? fixture.session.baseSystemPrompt : "BASE";

  // --- child_process patch: installed BEFORE the extension import (I5) ---
  const nodeRequire = createRequire(import.meta.url);
  const cp = nodeRequire("node:child_process");
  const spawnCalls = [];
  const fakeChild = () => {
    const { EventEmitter } = nodeRequire("node:events");
    const child = new EventEmitter();
    child.stdout = null; // measure.ts uses child.stdout?.on(...) — null-safe
    child.stderr = null;
    child.pid = 4242;
    child.kill = () => {};
    // Resolve the measure promise without spawning anything real.
    process.nextTick(() => child.emit("close", 0));
    return child;
  };
  cp.spawn = (command, args, options) => {
    spawnCalls.push({ surface: "spawn", command: String(command), args: Array.isArray(args) ? args.slice() : undefined, options });
    return fakeChild();
  };
  for (const name of ["spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) {
    cp[name] = (...args) => {
      spawnCalls.push({ surface: name, command: String(args[0]) });
      throw new Error(`spawn guard: forbidden surface ${name}(${String(args[0])})`);
    };
  }
  if (cp.promises && typeof cp.promises === "object") {
    for (const name of ["spawn", "exec", "execFile"]) {
      if (typeof cp.promises[name] === "function") {
        cp.promises[name] = async (...args) => {
          spawnCalls.push({ surface: `promises.${name}`, command: String(args[0]) });
          throw new Error(`spawn guard: forbidden surface promises.${name}(${String(args[0])})`);
        };
      }
    }
  }

  // --- import the REAL extension only after the patch is in place (I5) ---
  const { default: researchLoop } = await import("../extensions/pi-research-loop/index.ts");
  const handlers = [];
  const tools = [];
  const sent = [];
  const notifies = [];
  const piShim = {
    on: (name, handler) => handlers.push({ name, handler }),
    registerTool: (def) => tools.push(def),
    registerCommand: () => {},
    sendUserMessage: (msg, opts) => sent.push({ msg, opts }),
  };
  researchLoop(piShim);
  const ctx = { cwd, ui: { notify: (msg, level) => notifies.push({ msg, level }) } };

  let turn = 0;
  const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  input.on("line", (line) => {
    let request;
    try { request = JSON.parse(line); } catch { return; }
    if (request.type === "abort") {
      emit({ type: "abort_ack" });
      input.close();
      return;
    }
    if (request.type === "prompt") {
      turn += 1;
      emit({ type: "agent_start" });
      void (async () => {
        try {
          const startHandler = handlers.find((h) => h.name === "agent_start");
          if (startHandler) await startHandler.handler({}, ctx);
          const sentBefore = sent.length;
          emit({ id: request.id, type: "response", command: "prompt", success: true, data: { disposition: "handled" } });
          const settleHandler = handlers.find((h) => h.name === "agent_settled");
          if (settleHandler) await settleHandler.handler({ aborted: false }, ctx);
          const nudged = sent.slice(sentBefore);
          emit({ type: "nudge_observed", turn, nudged: nudged.length > 0, message: nudged[0]?.msg ?? null });
        } catch (err) {
          emit({ type: "host_error", message: `prompt turn ${turn} failed: ${err instanceof Error ? err.message : String(err)}` });
        }
      })();
      return;
    }
    if (request.type === "tool_call") {
      const def = tools.find((t) => t.name === request.tool);
      if (!def) {
        emit({ id: request.id, type: "response", command: "tool_call", success: false, error: `unknown tool ${String(request.tool)}` });
        return;
      }
      const callId = request.callId ?? request.id;
      emit({ type: "tool_execution_start", toolCallId: callId, toolName: request.tool, args: request.args });
      void (async () => {
        let result;
        try {
          result = await def.execute(callId, request.args ?? {}, undefined, undefined, ctx);
        } catch (err) {
          result = { content: [{ type: "text", text: String(err instanceof Error ? err.message : err) }], isError: true };
        }
        emit({ type: "tool_execution_end", toolCallId: callId, toolName: request.tool, result, isError: result?.isError === true });
        const toolEndHandler = handlers.find((h) => h.name === "tool_execution_end");
        if (toolEndHandler) await toolEndHandler.handler({ toolName: request.tool }, ctx);
        emit({ id: request.id, type: "response", command: "tool_call", success: true, data: { disposition: "handled" } });
      })();
      return;
    }
    if (request.type === "session_report") {
      emit({ type: "spawn_report", spawns: spawnCalls });
      return;
    }
  });

  // Keep the process alive until the client closes stdin (end of session).
  await new Promise((resolve) => input.on("close", resolve));
}
