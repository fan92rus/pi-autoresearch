# pi-research-loop

### Agent-driven research loop for pi

An extension for **[pi](https://pi.dev/)** — an AI coding agent that runs in your terminal.

pi-research-loop gives pi a minimal, agent-driven research loop: the agent states a goal, keeps
hypotheses and notes, and closes the work through a two-call finish gate. There is no git
automation and no autonomous experiment execution — the agent runs experiments with its own
tools; the only command the extension ever executes is the registered measurement command
during finish verification.

This is a fork of [pi-autoresearch](https://github.com/davebcn87/pi-autoresearch): the
autonomous campaign machinery (25+ tools, council/expedition/campaigns, measurement eras,
automatic keep/discard git commits) was removed in favour of this minimal loop.

## How it works

- **One research file.** `.auto/research.md` holds the goal card (goal, criteria, measure
  command), the status and the notes log. The status (`active | finish-pending | finished`)
  lives inside the file, so it survives compaction and restarts — there is no separate state
  file.
- **Reminder model.** The goal card enters the system prompt once per session (first turn
  after the research became active); while the loop runs, an idle nudge repeats the goal
  card plus recent notes (16 KB budget) when the agent settles without using a loop tool
  (capped, progress-aware). Per-turn injection is not used.
- **TUI surfaces.** While a loop is active or finish-pending: a footer status
  line (status, note and question counts) and a panel above the editor with the
  goal, the four most recent notes and the measure command; both refresh from
  the file on loop-tool ends and idle settles, and both clear on finish.
- **Startup protocol.** The goal card carries a startup protocol: formulate the goal completely
  (what/why, scope in/out, measurable criteria, measure command, constraints, definition of
  done), closing every self-verifiable point yourself first (environment details, code
  artifacts, prior work — findings/decisions plus formulation refinements); only then ask the
  owner what remains in rounds until the formulation is complete (headless: record assumptions
  and proceed), then fix the complete formulation —
  `research_start` while active refines the file and appends a decision audit note.
- **Notes.** `- [nN] (timestamp) kind: text`, kinds: `hypothesis`, `finding`, `decision`,
  `question`, `result`. Notes carry a closure state: when a vector is resolved (hypothesis
  confirmed or refuted) the agent records the verdict and closes the note — closed notes
  leave the goal card and the widget but stay searchable.
- **Tools.** `research_start` registers the goal (and refines it while active), `note` adds,
  lists (open by default, status filter), reads, searches (covers closed by default),
  closes and reopens notes; `ask_owner` asks the owner a blocking question (options -> select
  dialog, no options -> free-text input; with no interactive UI it reports no-ui and the agent
  records an assumption); `finish_research` closes the loop.
- **Finish gate.** The first `finish_research` call runs the measure command (120s timeout)
  and returns a verification prompt (goal, criteria, the notes with open/closed markers,
  measurement result); the second call finishes the research with a final report. Research
  tools are inert afterwards. `/research stop` ends the loop immediately by user instruction
  (terminal status plus a stop decision note, no measure run).
- **Finish discipline.** The measure command is for diagnostics through the agent's own shell;
  `finish_research` is the completion gate, not a measure runner, so it is never called to test
  the measure script. Work is not finished while hypotheses or vectors remain open: solution
  paths are explored until every vector has a verdict, and an unanswered owner question is
  recorded rather than treated as a reason to finish.
- **No git, no autonomous execution.** The extension never runs git and never starts
  experiments on its own.

## Install

```bash
pi install npm:pi-research-loop
pi
```

Or load the package for one session only with `pi -e npm:pi-research-loop`.

## Development

```bash
npm test
```

Unit tests cover the research-file contract (parse/serialize/status/notes/archive/injection
budget) and the extension wiring (`before_agent_start` injection hook).

## License

MIT
