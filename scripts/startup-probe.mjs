#!/usr/bin/env node
/**
 * Startup-protocol probe: drives a REAL pi child over RPC with a scripted
 * owner and reports how the agent formulates the goal, how many question
 * rounds it asks and what the refined formulation looks like.
 *
 * Pattern adapted from pi-agile RPC fixtures (scenario descriptor + payload +
 * expectations); the transport follows scripts/research-rpc.mjs (pi --mode
 * rpc, JSONL framing, LF-only splitting).
 *
 * Usage:
 *   node scripts/startup-probe.mjs [--fixture <json>] [--pi <path>]
 *     [--agent-dir <dir>] [--work <dir>] [--provider <p>] [--model <m>]
 *     [--timeout-sec <n>] [--keep-agent-dir] [--report <path>]
 *
 * The agent dir is built clean (only the fork package) and holds a copy of
 * auth.json for provider credentials; it is deleted afterwards unless
 * --keep-agent-dir, so no credential copy survives the probe.
 */
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

const FORK = "C:\\Dev\\pi-autoresearch";

function parseArgs(argv) {
  const args = {
    fixture: path.join(process.cwd(), "tests", "fixtures", "startup-protocol-rpc.json"),
    pi: "pi",
    agentDir: "C:\\tmp\\startup-probe-agent",
    work: "C:\\tmp\\startup-probe-work",
    provider: "vllm-router",
    model: "qwen4-35b-a3b",
    timeoutSec: 600,
    keepAgentDir: false,
    report: "D:\\tmp\\startup-probe-report.md",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i];
    if (!item.startsWith("--")) throw new Error(`unexpected argument: ${item}`);
    const key = item.slice(2);
    if (key === "keep-agent-dir") { args.keepAgentDir = true; continue; }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`missing value for --${key}`);
    if (key === "timeout-sec") args.timeoutSec = Number(value);
    else args[key] = value;
    i += 1;
  }
  return args;
}

function buildAgentDir(agentDir, fork) {
  fs.rmSync(agentDir, { recursive: true, force: true });
  fs.mkdirSync(agentDir, { recursive: true });
  fs.writeFileSync(
    path.join(agentDir, "settings.json"),
    JSON.stringify({ packages: [fork] }, null, 2),
    "utf8",
  );
  const userDir = path.join(os.homedir(), ".pi", "agent");
  for (const file of ["auth.json", "models.json", "litellm-models.json"]) {
    const src = path.join(userDir, file);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(agentDir, file));
  }
  return agentDir;
}

function resolvePi(piPath) {
  if (process.platform !== "win32") return { command: piPath, args: [], verbatim: false };
  const extensions = (process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";");
  for (const dir of (process.env.PATH ?? "").split(";")) {
    for (const ext of extensions) {
      const candidate = path.win32.join(dir, `${piPath}${ext.toLowerCase()}`);
      if (fs.existsSync(candidate)) return { command: candidate, args: [], verbatim: false };
    }
  }
  return { command: piPath, args: [], verbatim: false };
}

// .cmd/.bat shims cannot be spawned directly on Windows (EINVAL since the
// Node spawn security fix); route them through cmd /c verbatim, as
// scripts/research-rpc.mjs does in piLaunch.
function launchInvocation(piPath, extraArgs) {
  const found = resolvePi(piPath);
  if (/\.(cmd|bat)$/i.test(found.command)) {
    return {
      command: process.env.ComSpec ?? "cmd.exe",
      args: ["/d", "/s", "/c", `""${found.command}" ${extraArgs.join(" ")}"`],
      verbatim: true,
    };
  }
  return { command: found.command, args: extraArgs, verbatim: false };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const fixture = JSON.parse(fs.readFileSync(args.fixture, "utf8"));
  const { goal, kickoff, ownerAnswers, maxOwnerRounds } = fixture.session;

  fs.rmSync(args.work, { recursive: true, force: true });
  fs.mkdirSync(args.work, { recursive: true });
  buildAgentDir(args.agentDir, FORK);

  const launch = launchInvocation(args.pi, [
    "--mode",
    "rpc",
    "--no-session",
    "--agent-dir",
    args.agentDir,
    "--provider",
    args.provider,
    "--model",
    args.model,
  ]);
  const child = spawn(launch.command, launch.args, {
    cwd: args.work,
    windowsHide: true,
    stdio: ["pipe", "pipe", "inherit"],
    windowsVerbatimArguments: launch.verbatim,
  });

  const timeline = [];
  const toolCalls = [];
  let assistantBuffer = "";
  let rounds = 0;
  let questionRounds = 0;
  let finished = false;
  let lastSettledText = "";

  const send = (record) => {
    if (!child.stdin.destroyed && child.stdin.writable) child.stdin.write(`${JSON.stringify(record)}\n`);
  };
  const stop = (reason) => {
    if (finished) return;
    finished = true;
    timeline.push({ kind: "stop", reason });
    try { child.stdin.end(); } catch { /* closed */ }
    setTimeout(() => {
      if (child.exitCode === null && !child.killed) {
        if (process.platform === "win32" && child.pid) {
          spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" }).unref();
        } else child.kill("SIGKILL");
      }
    }, 8000).unref();
  };

  child.stdout.setEncoding("utf8");
  let buffer = "";
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      let record;
      try { record = JSON.parse(line); } catch { continue; }
      if (record.type === "message_update") {
        const update = record.assistantMessageEvent ?? {};
        if (update.type === "text_delta") assistantBuffer += update.delta ?? "";
        continue;
      }
      if (record.type === "tool_execution_start") {
        toolCalls.push({ tool: record.toolName, args: record.args ?? {} });
        timeline.push({ kind: "tool", tool: record.toolName, args: record.args ?? {} });
        continue;
      }
      if (record.type === "tool_execution_end" && (record.isError || record.status === "error")) {
        timeline.push({
          kind: "tool_error",
          tool: record.toolName ?? "?",
          text: JSON.stringify(record.result ?? record.error ?? record).slice(0, 400),
        });
        continue;
      }
      if (record.type === "agent_settled") {
        const text = assistantBuffer;
        assistantBuffer = "";
        lastSettledText = text;
        const asksQuestion = /\?/.test(text);
        if (asksQuestion) questionRounds += 1;
        timeline.push({ kind: "settle", round: rounds + 1, asksQuestion, text: text.slice(-1200) });
        if (asksQuestion && rounds < maxOwnerRounds && rounds < ownerAnswers.length) {
          const answer = ownerAnswers[rounds];
          rounds += 1;
          timeline.push({ kind: "owner_answer", round: rounds, text: answer });
          // agent_settled can race pi's internal processing release; queue the
          // owner answer as a follow-up (the documented escape hatch).
          send({ id: `probe-answer-${rounds}`, type: "prompt", message: answer, streamingBehavior: "followUp" });
        } else {
          stop(asksQuestion ? "question_rounds_exhausted" : "no_more_questions");
        }
        continue;
      }
      if (record.type === "response" && record.command === "prompt" && record.success !== true) {
        timeline.push({ kind: "prompt_error", error: record.error ?? JSON.stringify(record).slice(0, 300) });
        stop("prompt_rejected");
      }
    }
  });

  const timer = setTimeout(() => stop("timeout"), args.timeoutSec * 1000);
  send({ id: "probe-kickoff", type: "prompt", message: kickoff });

  await new Promise((resolve) => child.on("close", resolve));
  clearTimeout(timer);
  if (!args.keepAgentDir) fs.rmSync(args.agentDir, { recursive: true, force: true });

  // Evaluate the research file the agent left behind.
  const researchPath = path.join(args.work, fixture.expectations.researchFile ?? ".auto/research.md");
  const raw = fs.existsSync(researchPath) ? fs.readFileSync(researchPath, "utf8") : "";
  // The file stores card fields as sections (## Goal / ## Criteria /
  // ## Measure command) with multi-line values — extract by section, not key.
  const sectionText = (name) => {
    const out = [];
    let active = false;
    for (const line of raw.split("\n")) {
      const header = /^##\s+(.+)$/.exec(line);
      if (header) {
        if (active) break;
        active = header[1].trim().toLowerCase() === name;
        continue;
      }
      if (active) out.push(line);
    }
    return out.join("\n").trim();
  };
  const finalGoal = sectionText("goal");
  const finalCriteria = sectionText("criteria");
  const finalMeasure = sectionText("measure command");
  const auditNotes = raw.split("\n").filter((l) => l.includes("goal formulation refined"));
  const startCalls = toolCalls.filter((c) => c.tool === "research_start");
  // Ordering evidence: self-verification notes (finding) must appear before
  // the first owner question note — the protocol closes what the agent can
  // verify itself before asking the owner.
  const noteLines = raw.split("\n").filter((l) => /^- \[n\d+\] \(/.test(l));
  const firstFinding = noteLines.findIndex((l) => /\) finding:/.test(l));
  const firstQuestion = noteLines.findIndex((l) => /\) question:/.test(l));
  const evidenceBeforeQuestions =
    firstFinding >= 0 && (firstQuestion < 0 || firstFinding < firstQuestion);

  const checks = {
    create: startCalls.length >= 1 && raw.length > 0,
    refine: startCalls.length >= 2 || auditNotes.length >= 1,
    auditNote: auditNotes.length >= 1,
    questionRound: questionRounds >= 1,
    evidenceBeforeQuestions,
    goalChanged: finalGoal !== "" && finalGoal !== goal,
  };
  const hardOk = checks.create && checks.refine && checks.auditNote;
  const softWarning = checks.questionRound ? null : "SOFT: no question round observed (agent skipped clarification)";
  const softOrderWarning = checks.evidenceBeforeQuestions
    ? null
    : "SOFT: no finding note before the first question note (self-verification did not precede owner questions)";

  const report = [
    `# Startup protocol probe — ${new Date().toISOString()}`,
    "",
    `Goal handed to the agent: ${goal}`,
    `Owner answer rounds used: ${rounds}/${maxOwnerRounds}; question rounds: ${questionRounds}`,
    "",
    "## Checks",
    ...Object.entries(checks).map(([k, v]) => `- ${k}: ${v ? "OK" : "FAIL"}`),
    ...(softWarning ? [softWarning] : []),
    ...(softOrderWarning ? [softOrderWarning] : []),
    hardOk && !softWarning ? "" : "",
    `## Final formulation`,
    `goal: ${finalGoal}`,
    `criteria: ${finalCriteria}`,
    `measure: ${finalMeasure || "(none)"}`,
    `audit notes: ${auditNotes.length ? auditNotes.join(" | ") : "(none)"}`,
    "",
    "## Timeline",
    ...timeline.map((t) =>
      t.kind === "tool"
        ? `- [tool] ${t.tool} ${JSON.stringify(t.args).slice(0, 200)}`
        : t.kind === "settle"
          ? `- [settle#${t.round}] question=${t.asksQuestion} :: ${t.text.slice(-400).replace(/\n/g, " ")}`
          : t.kind === "owner_answer"
            ? `- [owner#${t.round}] ${t.text}`
            : t.kind === "prompt_error"
              ? `- [prompt_error] ${t.error}`
              : t.kind === "tool_error"
              ? `- [tool_error] ${t.tool} ${t.text}`.slice(0, 500)
              : `- [${t.kind}] ${t.reason ?? ""}`,
    ),
    "",
    `Exit hard gate: ${hardOk ? "PASS" : "FAIL"}`,
  ].join("\n");
  fs.mkdirSync(path.dirname(args.report), { recursive: true });
  fs.writeFileSync(args.report, report, "utf8");
  console.log(report);
  // Explicit exit: a stuck pi child (or an orphaned tool grandchild holding a
  // stdio pipe) must never keep the probe process alive past the report.
  process.exit(hardOk ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  });
}