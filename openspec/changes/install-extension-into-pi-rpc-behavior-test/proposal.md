# Proposal

## Why

The `pi-research-loop` extension (research_start, note, finish_research, goal-reminder injection) is implemented and covered by in-process tests against a fake pi API collector (tasks #1–#4 of `research-loop-rewrite`), but it has never been proven as an installed pi extension: nothing shows that pi loads it from project settings, or that the full behavior contract — reminder injection, all four note actions, the two-call finish gate, zero git spawns — holds in an RPC session. Task #5 of `research-loop-rewrite` requires exactly this install + RPC behavior verification, with fixture payloads adapted from `C:/Dev/pi-agile/tests/fixtures` and results recorded in the task comment.

## What Changes

- Add a project-settings install: `.pi/settings.json` at the repo root with an `extensions` entry pointing at `extensions/pi-research-loop` (path resolved relative to the `.pi` directory). Note: `.pi/` is gitignored in this repo, so the install is machine-local; the exact content is recorded in the task comment as acceptance evidence.
- Add an RPC behavior test (`tests/rpc-behavior.test.mjs`) that drives an RPC session over the JSONL protocol. The session host is `tests/fake-rpc-pi.mjs` extended with a new scenario that loads the REAL extension (registered against a minimal pi-API shim) and scripts it from a fixture payload; the existing fake-pi scenarios used for wrapper testing stay unchanged.
- Add a fixture payload under `tests/fixtures/` adapted from the pi-agile RPC fixtures (`pi-rpc-campaign-launch.json`, `pi-rpc-taskflow-host.json`): same payload-driven pattern (scenario descriptor + payload records + expectations), content adapted to the research loop.
- The session host patches `node:child_process` before importing the extension (the proven pattern of `tests/spawn-guard.test.mjs`) and reports every spawn attempt, proving zero git spawns and that only the registered measure command can spawn.
- No changes to extension behavior code, no changes to `scripts/research-rpc.mjs` (legacy wrapper bound to the removed pi-autoresearch surface), no new dependencies, no `.gitignore` change.

## Capabilities

### New Capabilities
- `research-loop-install`: the extension's installation contract into pi (project settings, load proof) and the RPC-session verification surface (injection observability, note actions, finish x2 protocol, spawn confinement, fixture-driven payloads).

### Modified Capabilities

(None. The `research-loop` behavior requirements from the pending `research-loop-rewrite` delta are unchanged; this change verifies the installed surface, it does not alter extension behavior.)

## Impact

- New files: `.pi/settings.json` (machine-local install, gitignored), `tests/rpc-behavior.test.mjs`, `tests/fixtures/` payload fixture.
- Modified: `tests/fake-rpc-pi.mjs` (one new scenario; existing scenarios untouched).
- Gate: the new test joins `npm test` automatically (glob `tests/*.test.mjs`); the full suite must stay green.
- Runtime: the one-shot real-pi load proof creates `.auto/research.md` in the repo root and removes it after evidence capture; the hermetic test runs in temp scratch dirs.
- Systems: pi CLI (v1.10.0) project-settings loading; Node >= 22 `--experimental-strip-types` + `tests/redirect-loader.mjs` stub chain for the host subprocess.