## ADDED Requirements

### Requirement: research_start

The extension MUST provide a `research_start` tool that registers the goal, success criteria and an optional measurement command, and creates `.auto/research.md` with `status: active`.

#### Scenario: Start creates the research file

- GIVEN no active research
- WHEN `research_start` is called with goal, criteria and measure command
- THEN `.auto/research.md` exists with `status: active` and the three fields recorded

#### Scenario: Second start while active is refused

- GIVEN an active research
- WHEN `research_start` is called again
- THEN the call is refused and the existing file is unchanged

#### Scenario: Start after finish archives the previous research

- GIVEN a research with `status: finished`
- WHEN `research_start` is called
- THEN the old file is archived under `.auto/research-archive/` and a new active file is created

### Requirement: Note log

The extension MUST provide a `note` tool with actions `add`, `list`, `read` and `search`. Notes are appended with an id and a timestamp; kinds: hypothesis, finding, decision, question, result.

#### Scenario: Add appends a note

- GIVEN an active research
- WHEN `note(action=add, kind=hypothesis, text=...)` is called
- THEN a note with a new id and timestamp is appended to the log

#### Scenario: Read opens one note

- GIVEN notes exist
- WHEN `note(action=read, id=nN)` is called
- THEN the full text of that note is returned

#### Scenario: Search finds notes

- GIVEN notes exist
- WHEN `note(action=search, query=...)` is called
- THEN matching notes are returned with ids and timestamps

#### Scenario: List shows a compact view

- GIVEN notes exist
- WHEN `note(action=list)` is called
- THEN every note is shown as id, kind, timestamp and truncated text

### Requirement: Goal reminder injection

While a research is active, its research file (goal card plus notes) MUST be injected into the agent context on every turn.

#### Scenario: Injected while active

- GIVEN an active research
- WHEN a turn starts
- THEN the research file content is present in the injected context

#### Scenario: Not injected when finished

- GIVEN a research with `status: finished`
- WHEN a turn starts
- THEN no research reminder is injected

#### Scenario: Oversized file keeps the goal visible

- GIVEN a research file larger than the injection budget
- WHEN a turn starts
- THEN the injected content contains the full goal card and the most recent notes, and older notes remain reachable via `note`

### Requirement: Finish double-call gate

`finish_research` MUST NOT finish on the first call while active: it MUST set `status: finish-pending` and return a verification prompt containing the goal, the criteria, the open notes summary and the measurement result. The second call MUST finish the research: `status: finished`, a final report section, and research tools inert afterwards.

#### Scenario: First call verifies, does not finish

- GIVEN an active research
- WHEN `finish_research` is called the first time
- THEN the research is not finished, the status is `finish-pending`, and a verification prompt is returned

#### Scenario: Second call finishes

- GIVEN a research with `status: finish-pending`
- WHEN `finish_research` is called again
- THEN the status becomes `finished` and a final report is appended

#### Scenario: Research tools are inert after finish

- GIVEN a research with `status: finished`
- WHEN `note` or `finish_research` is called
- THEN the call returns an error and the research file is unchanged

#### Scenario: Finish outside active research errors

- GIVEN no active research
- WHEN `finish_research` is called
- THEN the call returns an error and creates nothing

#### Scenario: Measurement result is recorded

- GIVEN an active research with a measure command
- WHEN the first `finish_research` call runs
- THEN the command's result is captured and included in the verification prompt and the final report

### Requirement: No git automation

The extension MUST NOT execute any git command at any point.

#### Scenario: Tools leave git untouched

- GIVEN any research tool call
- WHEN the call completes
- THEN no git process was spawned and the git index and tree are unchanged

### Requirement: No autonomous execution

The extension MUST NOT run experiment commands on its own. The only command it may execute is the registered measurement command during finish verification, with a 120-second timeout.

#### Scenario: Start and note never spawn processes

- GIVEN an active research
- WHEN `research_start` or `note` is called
- THEN no child process is spawned

#### Scenario: Measure command has a timeout

- GIVEN an active research with a measure command
- WHEN finish verification runs it
- THEN the command is killed at the 120-second timeout and the partial result is recorded

### Requirement: Onboarding slash command

The extension MUST register the slash command `research`. Without arguments it notifies the current loop status (or that no research file exists) together with the start/loop/finish how-to. With a goal argument and no research file it queues a follow-up message instructing the agent to start the loop and follow the protocol. An already active, finish-pending or finished loop MUST NOT be restarted by the command.

#### Scenario: No arguments show status and how-to

- GIVEN any state of `.auto/research.md` (including absent)
- WHEN the user runs `/research` with no arguments
- THEN the command notifies the status (or "no active research file") together with the how-to

#### Scenario: Goal kicks off a new loop

- GIVEN no research file exists
- WHEN the user runs `/research <goal>`
- THEN a follow-up message is queued telling the agent to call `research_start` with the goal and follow the loop and finish protocol

#### Scenario: Existing loop is not restarted

- GIVEN `.auto/research.md` with status active, finish-pending or finished
- WHEN the user runs `/research <goal>`
- THEN no kickoff message is sent and the command notifies the current status instead