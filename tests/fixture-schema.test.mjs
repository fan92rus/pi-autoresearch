/**
 * Fixture schema validator (owner request 2026-12-24, task item: harness).
 *
 * The RPC fixtures drive expensive LLM probes and the fake-RPC behavior
 * session; a malformed payload currently fails deep inside those runs with a
 * confusing diagnostic. This test validates each fixture's shape up front,
 * fail-closed with a path-qualified message, so a broken fixture is caught
 * before any probe or session launch.
 *
 * Schemas mirror what the consumers actually read:
 * - startup-protocol-rpc.json  -> scripts/startup-probe.mjs
 * - research-loop-rpc.json     -> tests/rpc-behavior.test.mjs (+ fake-rpc-pi.mjs)
 * - research-consent-golden.json -> legacy golden artifact (no live consumer;
 *   shape pinned so the file stays a valid golden reference).
 */
import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(TESTS_DIR, "fixtures");

function load(name) {
  const full = path.join(FIXTURES, name);
  let raw;
  try {
    raw = fs.readFileSync(full, "utf8");
  } catch (err) {
    throw new Error(`fixture unreadable: ${full} (${err instanceof Error ? err.message : String(err)})`);
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(`fixture is not valid JSON: ${full} (${err instanceof Error ? err.message : String(err)})`);
  }
}

function req(obj, key, types, name) {
  const at = `${name}.${key}`;
  assert.ok(obj && Object.prototype.hasOwnProperty.call(obj, key), `missing required field: ${at}`);
  const value = obj[key];
  const ok = types.some((t) =>
    t === "string" ? typeof value === "string"
    : t === "boolean" ? typeof value === "boolean"
    : t === "object" ? value !== null && typeof value === "object" && !Array.isArray(value)
    : t === "array" ? Array.isArray(value)
    : t === "int" ? Number.isInteger(value)
    : false,
  );
  assert.ok(ok, `${at}: expected one of [${types.join("|")}], got ${JSON.stringify(value)}`);
  return value;
}

function opt(obj, key, types, name) {
  if (obj[key] === undefined) return undefined;
  return req(obj, key, types, name);
}

test("startup-protocol-rpc fixture matches the probe schema", () => {
  const name = "startup-protocol-rpc.json";
  const fx = load(name);
  req(fx, "scenario", ["string"], name);
  req(fx, "description", ["string"], name);
  const session = req(fx, "session", ["object"], name);
  const goal = req(session, "goal", ["string"], `${name}.session`);
  assert.ok(goal.length > 0, `${name}.session.goal must be non-empty`);
  const kickoff = req(session, "kickoff", ["string"], `${name}.session`);
  assert.ok(kickoff.includes(goal), `${name}.session.kickoff must hand the goal to the agent`);
  const answers = req(session, "ownerAnswers", ["array"], `${name}.session`);
  assert.ok(answers.length >= 1, `${name}.session.ownerAnswers must not be empty`);
  answers.forEach((a, i) => {
    assert.equal(typeof a, "string", `${name}.session.ownerAnswers[${i}] must be a string`);
    assert.ok(a.length > 0, `${name}.session.ownerAnswers[${i}] must be non-empty`);
  });
  const rounds = req(session, "maxOwnerRounds", ["int"], `${name}.session`);
  assert.ok(rounds >= 1, `${name}.session.maxOwnerRounds must be >= 1`);
  const exp = req(fx, "expectations", ["object"], name);
  opt(exp, "researchFile", ["string"], `${name}.expectations`);
  for (const flag of ["requireCreate", "requireRefine", "requireAuditNote", "requireQuestionRound", "questionRoundIsSoft"]) {
    req(exp, flag, ["boolean"], `${name}.expectations`);
  }
});

test("research-loop-rpc fixture matches the rpc-behavior schema", () => {
  const name = "research-loop-rpc.json";
  const fx = load(name);
  req(fx, "scenario", ["string"], name);
  req(fx, "description", ["string"], name);
  const session = req(fx, "session", ["object"], name);
  req(session, "baseSystemPrompt", ["string"], `${name}.session`);
  opt(session, "measureCommand", ["string"], `${name}.session`);
  const steps = req(session, "steps", ["array"], `${name}.session`);
  assert.ok(steps.length > 0, `${name}.session.steps must not be empty`);
  const expectKeys = new Set(["isError", "status", "nudged", "contains", "count", "id", "kind"]);
  steps.forEach((step, i) => {
    const at = `${name}.session.steps[${i}]`;
    const kind = req(step, "kind", ["string"], at);
    assert.ok(kind === "tool" || kind === "prompt", `${at}.kind must be tool|prompt, got ${kind}`);
    if (kind === "tool") {
      req(step, "tool", ["string"], at);
      req(step, "args", ["object"], at);
    } else {
      req(step, "message", ["string"], at);
    }
    const expect = req(step, "expect", ["object"], at);
    for (const key of Object.keys(expect)) {
      assert.ok(expectKeys.has(key), `${at}.expect: unknown key ${key} (allowed: ${[...expectKeys].join(", ")})`);
    }
  });
  const exp = req(fx, "expectations", ["object"], name);
  const budget = req(exp, "nudgeBudgetBytes", ["int"], `${name}.expectations`);
  assert.ok(budget > 0, `${name}.expectations.nudgeBudgetBytes must be > 0`);
  opt(exp, "researchFileUnchangedByInertNote", ["boolean"], `${name}.expectations`);
  const spawnReport = req(exp, "spawnReport", ["object"], `${name}.expectations`);
  req(spawnReport, "forbiddenCommandPattern", ["string"], `${name}.expectations.spawnReport`);
  opt(spawnReport, "onlyCommand", ["string"], `${name}.expectations.spawnReport`);
  const count = req(spawnReport, "count", ["int"], `${name}.expectations.spawnReport`);
  assert.ok(count >= 0, `${name}.expectations.spawnReport.count must be >= 0`);
});

test("research-consent-golden fixture keeps the legacy golden shape", () => {
  const name = "research-consent-golden.json";
  const fx = load(name);
  req(fx, "source", ["string"], name);
  const sha = req(fx, "sha256", ["string"], name);
  assert.match(sha, /^[0-9a-f]{64}$/, `${name}.sha256 must be 64 hex chars`);
  const cases = req(fx, "cases", ["object"], name);
  assert.ok(Object.keys(cases).length > 0, `${name}.cases must not be empty`);
});