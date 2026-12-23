# Spec Delta

## Purpose

The pi-research-loop extension maintains an agent-driven research loop: a goal card and note log in `.auto/research.md`, a per-turn context injection within a byte budget, and a two-call finish gate that runs the registered measure command exactly once. This delta adds the adversarial-review verification contract for that gate.

## ADDED Requirements

### Requirement: Finish gate mutation resistance
Every `finish_research` call MUST re-read and validate `.auto/research.md`; a call on a file the parser rejects MUST return an error and leave the file untouched. A research with `status: finished` MUST be inert. Mutations that produce a valid state MUST be handled by the state machine: `active` runs the measure and moves to `finish-pending`; `finish-pending` finishes; the measure command MUST NOT be spawned by the finish branch.

#### Scenario: Malformed research file is refused
- **GIVEN** a research file containing a malformed note line
- **WHEN** `finish_research` is called
- **THEN** an error result is returned and the file is byte-for-byte unchanged

#### Scenario: Finished research is inert
- **GIVEN** a research with `status: finished`
- **WHEN** `finish_research` is called
- **THEN** an error result is returned and the file is unchanged

#### Scenario: Externally flipped status follows the state machine
- **GIVEN** a research file whose `status` was externally set to `finish-pending`
- **WHEN** `finish_research` is called
- **THEN** the finish transition runs (status `finished`, final report appended) and no measure command is spawned

### Requirement: Measure timeout kills the process tree
The registered measure command MUST be killed at the production timeout (`MEASURE_TIMEOUT_MS` = 120 s) together with its whole process tree; output produced before the kill MUST be captured per stream up to the capture cap; the result MUST record the timeout flag, exit code and wall-clock duration. The command MUST be spawned exactly once, on the first finish call, and MUST NOT be re-run by the second call.

#### Scenario: Timeout kills the tree and records partial output
- **GIVEN** a measure command that spawns a descendant and sleeps past the timeout
- **WHEN** the finish gate runs it with a shortened test timeout
- **THEN** the command and its descendants are killed, the partial stdout/stderr are recorded, and the result is marked timed out

#### Scenario: Production timeout is pinned
- **GIVEN** the measure module
- **WHEN** its exported timeout constant is read
- **THEN** it equals 120000 ms

#### Scenario: The measure command runs exactly once
- **GIVEN** an active research with a registered measure command
- **WHEN** the two `finish_research` calls run
- **THEN** the command was spawned exactly once (side-effect counter)

### Requirement: Injection budget bound
The per-turn research injection MUST stay within the 16 KB budget: the goal card MUST always be complete; notes MUST be selected newest-first while they fit; a research with `status: finished` MUST NOT be injected at all.

#### Scenario: Oversize file stays within budget
- **GIVEN** a research file whose notes exceed the injection budget
- **WHEN** a turn starts
- **THEN** the injected content is at most 16 KB and contains the full goal card

#### Scenario: Notes are selected newest-first
- **GIVEN** notes that only partially fit the budget
- **WHEN** a turn starts
- **THEN** the newest notes are present and older notes remain reachable via the `note` tool

#### Scenario: Finished research is not injected
- **GIVEN** a research with `status: finished`
- **WHEN** a turn starts
- **THEN** no research reminder is injected