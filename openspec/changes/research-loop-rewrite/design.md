# Design — research-loop-rewrite

## Layout

- `extensions/pi-research-loop/` — новый extension:
  - `index.ts` — регистрация трёх тулов и хук `before_agent_start` (инжект напоминания о цели).
  - `research-file.ts` — модель `.auto/research.md`: parse/serialize/append/setStatus/archive/buildInjection.
  - `tools.ts` — `research_start` и `note` (`registerLoopTools`).
  - `finish.ts` — `finish_research` (`registerFinishTool`): state machine двух вызовов.
  - `measure.ts` — исполнение measure-команды с таймаутом (spawn/killTree из `bash-shell.ts`; git не вызывается).
- Состояние: `.auto/research.md`; архив `.auto/research-archive/`.

## Формат файла (инвариант — дорого менять)

```markdown
# Research Loop
status: active
## Goal
<текст>
## Criteria
<текст>
## Measure command
<команда или пусто>
## Notes
- [n1] (2026-12-23T23:30:00Z) hypothesis: <текст>
```

- Заметки: `- [nN] (ISO ts) kind: text`, kinds: `hypothesis | finding | decision | question | result`.
- Статус (`active | finish-pending | finished`) живёт в файле — переживает compaction и рестарт; отдельного state-файла нет.

## API research-file.ts (контракт для tools.ts и finish.ts)

- `readResearchFile(path)`, `parseResearchFile(text)`, `serializeResearchFile(state)`
- `createResearchFile(path, { goal, criteria, measureCommand })`
- `appendNote(path, { kind, text }) → id`
- `setStatus(path, status)`
- `archiveResearchFile(path, archiveDir)`
- `buildInjection(state, budgetBytes)` — карточка цели целиком + последние заметки в пределах бюджета.

## Wiring

- `index.ts` статически импортирует `registerLoopTools` (tools.ts) и `registerFinishTool` (finish.ts).
- `before_agent_start`: если файл есть и `status != finished` → инжект `buildInjection(state, 16KB)`; при переполнении — карточка цели целиком + последние заметки, влезшие в бюджет.

## Протокол finish

1. Вызов 1 (`status=active`): исполнить measure-команду (если задана, таймаут 120с) → `status=finish-pending` → вернуть промпт проверки (цель, критерий, открытые заметки, результат measure).
2. Вызов 2 (`status=finish-pending`): `status=finished` → append секции Final report (цель, критерий, результат measure, число заметок, «подтверждено двойным вызовом») → тулы исследования возвращают inert-ошибку.
3. Вызов вне активной петлёй: ошибка, ничего не создаётся.

## Инварианты no-git / no-execution

- Единственный spawn в extension — measure.ts для зарегистрированной команды.
- Тест-страж: spy на spawn утверждает, что git не вызывается никогда, а `research_start`/`note` не спавнят процессы.

## Удаления и package

- Удалить: `extensions/pi-autoresearch/`, старые `tests/*.test.mjs` (test.env, стабы и redirect-loader оставить — нужны новым тестам), `skills/autoresearch-*`.
- package.json: name `pi-research-loop`, новое описание; `pi.extensions: ["./extensions"]` без изменений.
- README.md, CHANGELOG.md — переписать под новую модель.

## Тесты

- Юнит: research-file (parse/serialize/статусы/архив/переполнение инжекта), tools (start/note все действия, отказы, архив при рестарте), finish (два вызова, measure, inert после finish), хук инжекта, no-git guard.
- e2e smoke: загрузка extension через fake pi api, полный цикл start → note → finish ×2.