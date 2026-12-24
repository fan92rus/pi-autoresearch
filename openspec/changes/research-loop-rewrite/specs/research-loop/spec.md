## ADDED Requirements

### Requirement: research_start

The extension MUST provide a `research_start` tool that registers the goal, success criteria and an optional measurement command, and creates `.auto/research.md` with `status: active`. While a research is active the same call MUST refine the formulation (goal, criteria or measure) and append a decision audit note; during finish-pending it MUST refuse and leave the file untouched.

#### Scenario: Start creates the research file

- GIVEN no active research
- WHEN `research_start` is called with goal, criteria and measure command
- THEN `.auto/research.md` exists with `status: active` and the three fields recorded

#### Scenario: Refinement while active updates fields with an audit note

- GIVEN an active research
- WHEN `research_start` is called again with a new goal
- THEN the goal field is updated, untouched fields stay and status remains active
- AND a decision note records the formulation change (audit trail)

#### Scenario: Refinement with nothing to change is refused

- GIVEN an active research
- WHEN `research_start` is called with no fields or unchanged fields
- THEN the call errors and the file is unchanged

#### Scenario: Start after finish archives the previous research

- GIVEN a research with `status: finished`
- WHEN `research_start` is called
- THEN the old file is archived under `.auto/research-archive/` and a new active file is created

### Requirement: Startup clarification protocol

When a research becomes active, the goal card MUST carry a startup protocol: the agent formulates the goal completely, closes every point it can verify itself (environment details, code artifacts, prior work) with notes and a formulation refinement, and only then asks the owner in rounds until the formulation is complete.

#### Scenario: Completeness checklist on the card

- GIVEN an active research
- WHEN the goal card is built
- THEN it lists the completeness checklist (what/why, in/out of scope, measurable criteria, measure command, constraints, definition of done)

#### Scenario: Card carries the startup protocol

- GIVEN an active research
- WHEN the goal card is built
- THEN it includes the startup protocol steps (formulate completely, close self-verifiable points first, question rounds until complete, refine)

#### Scenario: Self-verification precedes owner questions

- GIVEN an active research whose notes contain owner questions
- WHEN the startup protocol ran
- THEN points closable by evidence (environment, repo artifacts, prior work) are recorded as findings or decisions before the first question note, and the formulation refinement incorporates them

#### Scenario: Question rounds continue until the goal is complete

- GIVEN the owner's answers leave ambiguities on the completeness checklist
- WHEN the agent asks another round of questions
- THEN the startup protocol continues until the formulation passes the checklist (or the run is headless and assumptions are recorded)

#### Scenario: Unanswered owner questions do not block the loop

- GIVEN the owner does not answer the question batch (headless run)
- WHEN the agent records the assumptions as question notes
- THEN the loop continues without blocking

### Requirement: TUI status surfaces

When a research is active or finish-pending the extension MUST surface the loop state in the TUI: a footer status line (status, note count, question count) and a panel with the goal, the recent notes and the measure command; both are cleared when the research file is absent or finished.

#### Scenario: Panel and footer reflect the file

- GIVEN an active research
- WHEN a loop tool ends or the agent settles
- THEN the footer carries status, note and question counts, and the panel carries the goal, up to four recent notes and the measure command

#### Scenario: Surfaces clear on finish

- GIVEN a research whose status is finished, or no research file
- WHEN the extension refreshes the surfaces
- THEN the widget and the footer status are cleared

### Requirement: Note log

The extension MUST provide a `note` tool with actions `add`, `list`, `read`, `search`, `close` and `reopen`. Notes are appended with an id and a timestamp; kinds: hypothesis, finding, decision, question, result.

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
- THEN the notes matching the status filter (open by default) are shown as id, kind, timestamp and truncated text

### Requirement: Note closure

The `note` tool MUST provide closure actions (`close`, `reopen`); notes carry an open
(default) or closed state. Closing an unknown id, a no-op transition or a finished
research MUST be refused. The goal card and the widget MUST list open notes only;
note search MUST cover closed notes by default.

#### Scenario: Closing a resolved note
- **GIVEN** an active research with an open hypothesis note `n1`
- **WHEN** the agent calls `note action=close` with id `n1`
- **THEN** the note is marked closed in the file and the goal card and widget no longer list it

#### Scenario: Verdict note records the closure reason
- **GIVEN** an active research with an open hypothesis note `n1`
- **WHEN** the agent closes `n1` with a reason (the vector was resolved: hypothesis confirmed or refuted)
- **THEN** a decision note referencing `n1` stores the reason and the note is closed

#### Scenario: Search covers closed notes
- **GIVEN** a closed note `n1`
- **WHEN** the agent calls `note action=search` with a query matching `n1`
- **THEN** the match is returned with a CLOSED marker (search covers open and closed by default)

#### Scenario: List filters by status
- **GIVEN** open and closed notes
- **WHEN** the agent calls `note action=list` without a status filter
- **THEN** only open notes are shown; `status=closed` shows only closed notes and `status=all` shows both

#### Scenario: Reopen reverses a closure
- **GIVEN** a closed note `n1`
- **WHEN** the agent calls `note action=reopen` with id `n1`
- **THEN** the note is open again and reappears in the card and the widget

#### Scenario: Parameters the action does not accept are refused
- **GIVEN** an active research
- **WHEN** the agent calls `note` with parameters the action does not accept (e.g. `status` on `close`)
- **THEN** the call errors and the research file is unchanged

#### Scenario: Whitespace-only reason is refused
- **GIVEN** an active research with an open note `n1`
- **WHEN** the agent closes `n1` with a whitespace-only reason
- **THEN** the call errors and the research file is unchanged

### Requirement: Blocking owner questions (ask_owner)

The extension MUST register an `ask_owner` tool that asks the owner a blocking question and
waits for the answer. Non-empty `options` select one answer (select dialog); omitted or empty
`options` take free text (input dialog). With no interactive UI it reports that no answer can
be obtained instead of blocking. An empty question is refused.

#### Scenario: Empty options fall back to free text
- **GIVEN** an interactive session
- **WHEN** the agent calls `ask_owner` with an empty `options` array
- **THEN** the input dialog is shown (select is not used) and the typed text is the answer

#### Scenario: Options produce a select dialog
- **GIVEN** an interactive session
- **WHEN** the agent calls `ask_owner` with a question and `options`
- **THEN** a blocking select dialog is shown and the returned answer is the chosen option

#### Scenario: No options produce a free-text input
- **GIVEN** an interactive session
- **WHEN** the agent calls `ask_owner` with a question and no `options`
- **THEN** a blocking input dialog is shown and the returned answer is the typed text

#### Scenario: Headless reports no answer
- **GIVEN** a session without an interactive UI
- **WHEN** the agent calls `ask_owner`
- **THEN** the tool reports that no answer can be obtained (no blocking) so the agent records an assumption

### Requirement: Session-start goal card

When a research is active, the goal card MUST enter the system prompt exactly once per session — on the first turn after the research became active (including a mid-session `research_start`) — so the agent knows the goal from the start. Later turns of the same session MUST NOT repeat the card; continuity is carried by conversation history and idle nudges.

#### Scenario: First turn carries the goal card

- **GIVEN** an active `.auto/research.md` with a goal and criteria
- **WHEN** the first turn of a session starts
- **THEN** the system prompt ends with the goal card
- **AND** the second turn of the same session appends nothing

#### Scenario: A new loop re-injects once

- **GIVEN** a session whose card was already injected once
- **WHEN** the agent calls `research_start` for a new loop
- **THEN** the next turn injects the new goal card exactly once

#### Scenario: No card when finished or absent

- **GIVEN** `.auto/research.md` is absent or `status: finished`
- **WHEN** any turn starts
- **THEN** nothing is appended to the system prompt

### Requirement: Idle reminder nudge

While a research is active, the goal reminder (goal card plus recent notes) MUST be delivered only when the agent goes idle: on `agent_settled` after a run that used no research-loop tool, the extension queues a follow-up message carrying the goal card and a continue-or-finish instruction. Nudging is progress-aware and capped; see the scenarios.

#### Scenario: Idle settle nudges with the goal card

- GIVEN an active research
- WHEN a run settles that used no research-loop tool
- THEN a follow-up message is queued carrying the goal card and a continue-or-finish instruction

#### Scenario: Progress run does not nudge

- GIVEN an active research
- WHEN a run settles that used at least one research-loop tool
- THEN no nudge is sent and the idle counter resets

#### Scenario: Nudge cap stops nagging

- GIVEN an active research with three consecutive idle settles already nudged
- WHEN another idle run settles
- THEN no further nudge is sent and the owner is notified once that nudges are exhausted

#### Scenario: No nudge when finished, absent or aborted

- GIVEN a research that is finished, absent, or a run that was aborted
- WHEN the agent settles
- THEN no nudge is sent

### Requirement: Finish double-call gate

`finish_research` MUST NOT finish on the first call while active: it MUST set `status: finish-pending` and return a verification prompt containing the goal, the criteria, the notes summary (open and closed with markers; open notes counted as unresolved vectors) and the measurement result. The second call MUST finish the research: `status: finished`, a final report section, and research tools inert afterwards.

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

### Requirement: Finish discipline

The goal card and the `/research` how-to MUST instruct the agent that `finish_research` is the completion gate, not a measure runner (the measure command is run for diagnostics through the agent's own shell), and that work is not finished while hypotheses or vectors remain open.

#### Scenario: Measure diagnostics use the shell, not finish

- GIVEN an active research with a measure command
- WHEN the agent wants to check the measure script
- THEN the instructions direct it to run the measure command through its own shell, and reserve `finish_research` for completion

#### Scenario: Open vectors block finishing

- GIVEN an active research with an open hypothesis or an unanswered owner question
- WHEN the agent considers finishing
- THEN the instructions direct it to keep working the remaining vectors, recording the open question as a note; an unanswered question alone does not block finishing once every vector has a verdict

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

The extension MUST register the slash command `research`. Without arguments it notifies the current loop status (or that no research file exists) together with the how-to. With a goal and no research file it queues a follow-up telling the agent to start the loop and follow the protocol. An already active, finish-pending or finished loop MUST NOT be restarted. The argument `stop` terminates the loop by user instruction.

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

#### Scenario: Stop terminates the loop by user instruction

- GIVEN `.auto/research.md` with status active or finish-pending
- WHEN the user runs `/research stop`
- THEN the status becomes finished, a decision note records the stop, and the tools become inert