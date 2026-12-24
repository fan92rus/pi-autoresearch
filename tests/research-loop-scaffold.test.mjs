/**
 * Increment-1 scaffold gate (openspec research-loop-rewrite, tasks #1):
 * old pi-autoresearch surface removed, package renamed, test keep-set preserved.
 */
import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.dirname(TESTS_DIR);
const rel = (...p) => path.join(REPO_ROOT, ...p);

test("old extension pi-autoresearch is removed", () => {
  assert.equal(fs.existsSync(rel("extensions", "pi-autoresearch")), false);
});

test("autoresearch skills are removed", () => {
  for (const skill of ["autoresearch-create", "autoresearch-finalize", "autoresearch-hooks"]) {
    assert.equal(fs.existsSync(rel("skills", skill)), false, `skills/${skill} must be gone`);
  }
});

test("old tests and coupled harness files are removed", () => {
  const gone = [
    "tests/upstream-reference",
    "tests/charter.test.mjs",
    "tests/smoke.test.mjs",
    "tests/pbt.test.mjs",
    "tests/observer.test.mjs",
    "tests/fake-pi.ts",
    "tests/check-parse.sh",
    "tests/optimize-approve-helper.mjs",
  ];
  for (const g of gone) {
    assert.equal(fs.existsSync(rel(g)), false, `${g} must be gone`);
  }
  // No stray old *.test.mjs beyond the new research-loop test files.
  const allowed = new Set([
    "research-loop-scaffold.test.mjs",
    "research-file.test.mjs",
    "index-wiring.test.mjs",
    "measure.test.mjs",
    "finish.test.mjs",
    "tools.test.mjs",
    "e2e-research-loop.test.mjs",
    "spawn-guard.test.mjs",
    "rpc-behavior.test.mjs",
    "command.test.mjs",
    "fixture-schema.test.mjs",
    "widget.test.mjs",
  ]);
  const stray = fs
    .readdirSync(rel("tests"))
    .filter((f) => f.endsWith(".test.mjs") && !allowed.has(f));
  assert.deepEqual(stray, []);
});

test("test keep-set is preserved", () => {
  const keep = [
    "tests/test.env",
    "tests/redirect-loader.mjs",
    "tests/pi-core-stub.mjs",
    "tests/pi-ai-stub.mjs",
    "tests/pi-tui-stub.mjs",
    "tests/typebox-stub.mjs",
  ];
  for (const k of keep) {
    assert.ok(fs.existsSync(rel(k)), `${k} must be kept`);
  }
});

test("package.json renamed to pi-research-loop, pi.extensions unchanged", () => {
  const pkg = JSON.parse(fs.readFileSync(rel("package.json"), "utf8"));
  assert.equal(pkg.name, "pi-research-loop");
  assert.deepEqual(pkg.pi.extensions, ["./extensions"]);
});
