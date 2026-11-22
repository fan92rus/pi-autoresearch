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

function git(dir, args) {
  return execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function tempRepo(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `bugfix-baseref-${label}-`));
  git(dir, ["init"]);
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "index.js"), "// base\n");
  fs.writeFileSync(path.join(dir, "tap.cjs"),
    `process.stdout.write(${JSON.stringify("# tests 3\n# pass 3\n# fail 0\n# skipped 0\n")});\n`);
  fs.writeFileSync(path.join(dir, "measured.txt"), "original\n");
  git(dir, ["add", "-A"]);
  git(dir, ["config", "user.name", "Test"]);
  git(dir, ["config", "user.email", "test@test.com"]);
  git(dir, ["commit", "-m", "base"]);
  const base = git(dir, ["rev-parse", "HEAD"]);
  fs.writeFileSync(path.join(dir, "src", "index.js"), "// head\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", "head"]);
  git(dir, ["checkout", "--orphan", "other"]);
  fs.writeFileSync(path.join(dir, "src", "unrelated.js"), "// unrelated\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", "unrelated"]);
  const unrelated = git(dir, ["rev-parse", "HEAD"]);
  git(dir, ["tag", "unrelated-tag", unrelated]);
  git(dir, ["checkout", "master"]);
  return { dir, base, unrelated };
}

function prepare(dir, baseRef) {
  const config = {
    campaignId: "campaign1", name: "bugfix", testCommand: "node tap.cjs",
    testIdCommand: "node --test {test}",
    proofCommands: { good: "run-good", defect: "run-defect", fixed: "run-fixed", counterfactual: "run-counterfactual" },
    scopePaths: ["src"], baseRef, baselineFail: 0, baselineTests: 3,
  };
  assert.equal(writeStoredConfig(dir, "campaign1", config, hashMeasurementFiles(["measured.txt"], dir)).ok, true);
  appendRow(dir, "campaign1", EVIDENCE_FILE, {
    kind: "evidence", experimentId: "e1", defectId: "P1:baseref", severity: "P1",
    stateIds: { defect: "d", fixed: "f", counterfactual: "c" },
    checks: ["defect", "fixed", "counterfactual"].map((name, i) => ({
      name, command: `run-${name}`, exitCode: i === 1 ? 0 : 1, output: `out-${name}`,
    })),
  });
  appendRow(dir, "campaign1", DECISIONS_FILE, { kind: "decision", experimentId: "e1", status: "keep" });
}

function mustRefuse(label, baseRefOf) {
  const { dir, base, unrelated } = tempRepo(label);
  prepare(dir, baseRefOf(base, unrelated));
  const result = measure(["--campaign", "campaign1", "--cwd", dir]);
  assert.equal(result.code, 2, JSON.stringify(result));
  assert.match(result.error ?? "", /baseRef|ancestor/i);
}

test("bugfixMeasureRefusesUnrelatedBaseRefCommit", () => {
  mustRefuse("commit", (_base, unrelated) => unrelated);
});

test("bugfixMeasureRefusesUnrelatedBaseRefTag", () => {
  mustRefuse("tag", () => "unrelated-tag");
});

test("bugfixMeasureRefusesUnrelatedBaseRefAbbrev", () => {
  mustRefuse("abbrev", (_base, unrelated) => unrelated.slice(0, 8));
});
