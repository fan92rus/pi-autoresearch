# Proposal — adversarial-review-finish-gate

## Why

The `pi-research-loop` finish gate (two-call `finish_research`, 120 s measure timeout, 16 KB per-turn injection) shipped across campaign increments c0fz.1–.5, but every check so far was run by the same agent lineage that wrote the code. beads issue `pi-autoresearch-c0fz.6` (task 6 of change `research-loop-rewrite`) demands a fresh adversarial review — own gate runs, refutation by mutating finish state, counterfactual measure timeout, injection-budget probe — plus fixes and a targeted commit before the campaign closes.

## What Changes

- Fresh adversarial review of the finish-gate contract (`extensions/pi-research-loop/`: `finish.ts`, `measure.ts`, `research-file.ts`, `index.ts`). The reviewer runs the full gate himself (`npm test`) and tries to refute on three axes:
  1. **Finish-state mutation** — externally mutate `.auto/research.md` (status flips, malformed note lines, injected `## Measure result`) and verify the gate handles each per the state machine without corrupting the file.
  2. **Counterfactual measure timeout** — run a measure command that outlives the timeout; verify tree kill, partial-output capture, duration record, and the pinned 120 s `MEASURE_TIMEOUT_MS`.
  3. **Injection budget** — oversize the research file; verify per-turn injection ≤ 16 KB with a complete goal card and newest-priority notes; a finished research is not injected.
- Fix any blocker the refutation surfaces (smallest correct change; re-run the gate after each fix).
- Targeted Conventional-Commits commit of the review outcome and fixes; restore `core.hooksPath` to `.beads/hooks` (campaign-completion step, git config).

## Capabilities

### New Capabilities
- `research-loop`: in-flight via change `research-loop-rewrite` (not yet in `openspec/specs/`). This change adds the adversarial-review verification contract on top of it: finish-gate mutation resistance, measure-timeout tree kill with partial capture, and the per-turn injection budget bound.

### Modified Capabilities

(none — no existing main-spec capability changes; `research-loop` materializes at archive of `research-loop-rewrite`)

## Impact

- The review itself changes no product code; blocker fixes (if any) touch `extensions/pi-research-loop/finish.ts`, `measure.ts`, `research-file.ts` and their tests (`tests/finish.test.mjs`, `tests/measure.test.mjs`, `tests/research-file.test.mjs`).
- Campaign state: `core.hooksPath` restored from `.beads/hooks-disabled` to `.beads/hooks` (git config, not a repo file).
- beads issue `pi-autoresearch-c0fz.6` closes with the review verdict.

## Out of scope

- Re-implementation or refactoring of the research loop; features beyond blocker fixes.
- The implementation tasks 1–5 of `research-loop-rewrite` (already merged); other extensions/tools; git automation.
- Archiving/syncing OpenSpec changes (campaign-close step).

## Open questions (resolved during review, not by this plan)

- Externally flipped `finish-pending` with a registered-but-unrecorded measure command: the current finish branch finishes without running the measure and the report claims "No measure command registered." Blocker or documented tamper boundary? (Candidate fixes: refuse finish when `measureCommand` is non-empty and no `measureResult` is recorded; or document the boundary.)
- A single note larger than the 16 KB budget is never injected (card-only injection); acceptable per byte-exact budget semantics, or should a truncated note be injected?