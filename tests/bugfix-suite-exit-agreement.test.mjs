import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { execFileSync } from "node:child_process";

const { measure } = await import(
  new URL("../extensions/pi-autoresearch/bugfix-mode-measure.ts", import.meta.url).href
);
const {
  appendRow, DECISIONS_FILE, EVIDENCE_FILE, hashMeasurementFiles, writeStoredConfig,
} = await import(
  new URL("../extensions/pi-autoresearch/bugfix-mode-store.ts", import.meta.url).href
);

const config = {
  campaignId: "campaign1", name: "bugfix", testCommand: "node tap.cjs",
  testIdCommand: "node --test {test}",
  proofCommands: { good: "run-good", defect: "run-defect", fixed: "run-fixed", counterfactual: "run-counterfactual" },
  scopePaths: ["src"], baseRef: "HEAD", baselineFail: 0, baselineTests: 0,
};

const proof = (experimentId) => ({
  kind: "evidence", experimentId, defectId: "P1:suitedisagree", severity: "P1",
  stateIds: { defect: "d", fixed: "f", counterfactual: "c" },
  checks: ["defect", "fixed", "counterfactual"].map((name, i) => ({
    name, command: `run-${name}`, exitCode: i === 1 ? 0 : 1, output: `out-${name}`,
  })),
});

function tempRepo(label, tap) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `bugfix-suite-${label}-`));
  execFileSync("git", ["init"], { cwd: dir, stdio: "pipe" });
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "index.js"), "// seeded\n");
  fs.writeFileSync(path.join(dir, "tap.cjs"), tap);
  fs.writeFileSync(path.join(dir, "measured.txt"), "original\n");
  execFileSync("git", ["add", "-A"], { cwd: dir, stdio: "pipe" });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir, stdio: "pipe" });
  execFileSync("git", ["config", "user.email", "test@test.com"], { cwd: dir, stdio: "pipe" });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir, stdio: "pipe" });
  assert.equal(writeStoredConfig(dir, "campaign1", config, hashMeasurementFiles(["measured.txt"], dir)).ok, true);
  appendRow(dir, "campaign1", EVIDENCE_FILE, proof("e1"));
  appendRow(dir, "campaign1", DECISIONS_FILE, { kind: "decision", experimentId: "e1", status: "keep" });
  return dir;
}

const tap = (tests, pass, fail, exit) =>
  `process.stdout.write(${JSON.stringify(`# tests ${tests}\n# pass ${pass}\n# fail ${fail}\n# skipped 0\n`)});\nprocess.exit(${exit});\n`;

test("bugfixMeasureRefusesFailedExitWithZeroFails", () => {
  const dir = tempRepo("failed-exit", tap(3, 3, 0, 1));
  const result = measure(["--campaign", "campaign1", "--cwd", dir]);
  assert.equal(result.code, 2, JSON.stringify(result));
  assert.match(result.error ?? "", /exit.*disagree|disagree.*fail/i);
});

test("bugfixMeasureRefusesCrashExitWithZeroFails", () => {
  const dir = tempRepo("crash-exit", tap(3, 3, 0, 2));
  const result = measure(["--campaign", "campaign1", "--cwd", dir]);
  assert.equal(result.code, 2, JSON.stringify(result));
  assert.match(result.error ?? "", /exit.*disagree|disagree.*fail/i);
});

test("bugfixMeasureRefusesZeroExitWithReportedFails", () => {
  const dir = tempRepo("zero-exit", tap(3, 2, 1, 0));
  const result = measure(["--campaign", "campaign1", "--cwd", dir]);
  assert.equal(result.code, 2, JSON.stringify(result));
  assert.match(result.error ?? "", /exit.*disagree|disagree.*fail/i);
});
