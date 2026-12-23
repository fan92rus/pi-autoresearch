# Spec Delta

## Purpose

Covers how the pi-research-loop extension is installed into pi and how its installed behavior is verified over the RPC surface: project-settings install with load proof, and an RPC session demonstrating reminder injection, note actions, the two-call finish gate, and zero git spawns.

## ADDED Requirements

### Requirement: Project-settings installation

The pi-research-loop extension SHALL be installed into pi through project settings: a `.pi/settings.json` at the repository root whose `extensions` list names the extension directory, so that pi started from the repository root loads it. The install content SHALL be recorded in the task comment as evidence (the `.pi/` directory is gitignored, so the install is machine-local).

#### Scenario: Settings entry present and well-formed

- WHEN the repository root is inspected
- THEN `.pi/settings.json` exists, parses as JSON, and its `extensions` array contains an entry resolving to the `extensions/pi-research-loop` directory

#### Scenario: pi loads the extension over RPC

- WHEN pi is started from the repository root in RPC mode with project trust granted and is prompted to use a research tool
- THEN the session event stream shows the extension's tool executing (tool name from the registered surface `research_start` / `note` / `finish_research`) and no extension load error is reported

### Requirement: RPC behavior session

A fixture-driven RPC session SHALL demonstrate the full behavior contract of the loaded extension: goal-reminder injection on every prompt turn while research is not finished, all four note actions, the two-call finish protocol, and zero git process spawns. The session host SHALL report every child-process spawn attempt made during the session.

#### Scenario: Goal reminder injected while active

- GIVEN an active or finish-pending research created through the session
- WHEN a prompt turn is handled
- THEN the injection emitted for that turn carries the goal text and the recorded note text, within the per-turn budget

#### Scenario: Goal reminder absent after finish

- GIVEN a research whose status is finished
- WHEN a prompt turn is handled
- THEN no injection is emitted for that turn

#### Scenario: Note actions round-trip

- GIVEN an active research
- WHEN note add, list, read and search are driven through the session
- THEN add assigns an id and timestamp, list shows the compact view, read returns the full note text by id, and search returns case-insensitive matches over note text and kind

#### Scenario: Finish double-call protocol

- GIVEN an active research with a registered measure command
- WHEN finish_research is called twice through the session
- THEN call 1 returns the verification prompt and leaves status finish-pending with the measure result recorded, call 2 finishes and appends the final report, and a note call after finish errors while leaving the research file unchanged

#### Scenario: Zero git spawns in the session

- GIVEN the full session cycle (start, notes, finish twice)
- WHEN the session host's spawn report is inspected
- THEN no recorded spawn command is a git command, and the only spawned command is the registered measure command

### Requirement: Fixture-driven session payloads

The RPC behavior test SHALL drive the session from a fixture payload file stored under `tests/fixtures/`, adapted from the pi-agile RPC fixtures (`pi-rpc-campaign-launch.json`, `pi-rpc-taskflow-host.json`): the payload-driven pattern (scenario descriptor, payload records, expectations) with content adapted to the research loop. The test SHALL fail when the fixture is missing or malformed; payload literals SHALL NOT be duplicated inline in the test.

#### Scenario: Fixture consumed by the test

- WHEN the RPC behavior test runs
- THEN it loads the fixture payload from `tests/fixtures/` and drives prompts, tool calls and expectations from it

#### Scenario: Malformed fixture fails closed

- WHEN the fixture file is missing, unreadable or not valid JSON
- THEN the test fails with a diagnostic naming the fixture path