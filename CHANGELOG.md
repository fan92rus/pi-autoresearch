# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

### Changed — rewrite: pi-autoresearch → pi-research-loop (openspec `research-loop-rewrite`)

- Fork reset: the autonomous campaign machinery of pi-autoresearch (25+ tools,
  council/expedition/campaigns, measurement eras, automatic git keep/discard commits) is
  removed. The extension is rewritten as a minimal agent-driven research loop.
- New extension `pi-research-loop`: goal card + notes in `.auto/research.md`, per-turn goal
  injection (`before_agent_start`, 16 KB budget), two-call `finish_research` gate, no git
  automation and no autonomous execution.
- Package renamed `pi-autoresearch` → `pi-research-loop`; old test suite and
  `skills/autoresearch-*` removed; test harness keep-set (env, stubs, redirect-loader)
  preserved for the new tests.
- History of the previous model is preserved in git history.
