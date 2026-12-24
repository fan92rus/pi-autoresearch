# Design — research-loop-rewrite

## Layout

- `extensions/pi-research-loop/` — новый extension:
  - `index.ts` — регистрация трёх тулов, one-time goal-card в systemPrompt (`before_agent_start`, один раз на сессию, сброс на новый `research_start`) и idle-nudge (`agent_settled` + трекинг loop-тулов); пер-ходовой инжект убран по уточнению владельца 2026-12-24 (напоминание когда агент в idle, капы как в autoresearch auto-resume; карточка один раз на старте — по предложению владельца 2026-12-24).
  - `research-file.ts` — модель `.auto/research.md`: parse/serialize/append/setStatus/archive/refine/buildInjection.
  - `widget.ts` — чистые TUI-билдеры: строки панели (статус-заголовок, goal в одну строку, последние 4 заметки, measure) и footer-строка; index.ts перечитывает файл на каждом refresh (tool_execution_end / agent_settled) и снимает поверхности при finish/absent (решение владельца 2026-12-24: панель после finish не остаётся).
  - `tools.ts` — `research_start` (создание + refinement при active с audit-заметкой — startup protocol: полная формулировка + раунды вопросов до полноты, headless — assumption-заметки) и `note` (`registerLoopTools`).
  - `finish.ts` — `finish_research` (`registerFinishTool`): state machine двух вызовов.
  - `measure.ts` — исполнение measure-команды с таймаутом (120с, own spawn + kill дерева процессов; `bash-shell.ts` удалён вместе со старым extension и НЕ существует — хелпер пишется внутри `measure.ts`; git не вызывается).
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

Строка заметки может нести опциональный токен закрытия (владелец 2026-12-24):
`- [n1] (<ts>) hypothesis closed: <текст>`; строки без токена — open, файлы до введения
токена парсятся без изменений (обратимость).

- Заметки: `- [nN] (ISO ts) kind: text`, kinds: `hypothesis | finding | decision | question | result`.
- Статус (`active | finish-pending | finished`) живёт в файле — переживает compaction и рестарт; отдельного state-файла нет.

## API research-file.ts (контракт для tools.ts и finish.ts)

- `readResearchFile(path)`, `parseResearchFile(text)`, `serializeResearchFile(state)`
- `createResearchFile(path, { goal, criteria, measureCommand })`
- `appendNote(path, { kind, text }) → id`
- `setNoteClosed(path, id, closed)` — closure-статус заметки (владелец 2026-12-24): строка заметки получает опциональный токен `closed`; файлы без токена парсятся как open (обратимость).
- `closeNote(path, id, reason?)` — атомарное закрытие с вердикт-заметкой (minors ревью 2026-12-24): один read-modify-write, reason валидируется (single line, не whitespace-only) до любой записи; возвращает id вердикт-заметки или null.
- `setStatus(path, status)`
- `archiveResearchFile(path, archiveDir)`
- `buildInjection(state, budgetBytes)` — карточка цели целиком + последние заметки в пределах бюджета.

## Wiring

- `index.ts` — точка входа (`export default function(pi)`). Регистрация тулов подключается инкрементально: в инкременте #1 `index.ts` несёт entry + хук `before_agent_start` и НЕ импортирует `tools.ts`/`finish.ts` — этих модулей ещё нет, а import отсутствующего модуля уронил бы и `npm test` (ERR_MODULE_NOT_FOUND), и загрузку pi. Статические импорты `registerLoopTools` (tools.ts) и `registerFinishTool` (finish.ts) вместе с их вызовами добавляются в инкрементах #2/#3, когда модули существуют.
- `agent_settled`: если файл есть, `status != finished`, run не aborted и в run не использован ни один loop-тул (`research_start`/`note`/`finish_research`) → follow-up nudge с `buildInjection(state, 16KB)` + instructions continue-or-finish; капы: 3 consecutive idle settles, затем одноразовый notify владельцу; любой loop-тул в run сбрасывает капы.

## Протокол finish

1. Вызов 1 (`status=active`): исполнить measure-команду (если задана, таймаут 120с) → `status=finish-pending` → вернуть промпт проверки (цель, критерий, открытые заметки, результат measure).
2. Вызов 2 (`status=finish-pending`): `status=finished` → append секции Final report (цель, критерий, результат measure, число заметок, «подтверждено двойным вызовом») → тулы исследования возвращают inert-ошибку.
3. Вызов вне активной петлёй: ошибка, ничего не создаётся.

## Инварианты no-git / no-execution

- Единственный spawn в extension — measure.ts для зарегистрированной команды.
- Тест-страж: spy на spawn утверждает, что git не вызывается никогда, а `research_start`/`note` не спавнят процессы.

## Удаления и package

- Удалить: `extensions/pi-autoresearch/`, старые `tests/*.test.mjs`, `tests/upstream-reference/` (activation.test.mjs импортирует удалённый `extensions/pi-autoresearch/index.ts`, а glob `tests/*.test.mjs` его не ловит — иначе файл выживает нерешаемым и `test:upstream` падает), `skills/autoresearch-*` (test.env, стабы и redirect-loader оставить — нужны новым тестам).
- package.json: name `pi-research-loop`, новое описание; `pi.extensions: ["./extensions"]` без изменений.
- README.md, CHANGELOG.md — переписать под новую модель.

## Тесты

- Юнит: research-file (parse/serialize/статусы/архив/переполнение инжекта), tools (start/note все действия, отказы, архив при рестарте), finish (два вызова, measure, inert после finish), хук инжекта, no-git guard.
- e2e smoke: загрузка extension через fake pi api, полный цикл start → note → finish ×2.

## Open questions

Открытые вопросы зафиксированы с proposed-разрешением и инкрементом, где закрываются (implementation detail намеренно не заморожен здесь).

- **Q1 — Wiring index.ts против тулов (разрешён в этом плане).** design.md требовал статических импортов `registerLoopTools`/`registerFinishTool` в инкременте #1, но `tools.ts`/`finish.ts` создаются в #2/#3. Разрешение: инкремент #1 `index.ts` = entry + хук инжекта, без импортов несуществующих модулей; регистрация тулов добавляется в #2/#3. Закрывается: инкремент #1 (см. Wiring и tasks #1).
- **Q2 — Harness-файлы, связанные с удалённым extension.** `tests/fake-pi.ts` (импортирует `extensions/pi-autoresearch/test-hooks.ts`), `tests/optimize-approve-helper.mjs`, `tests/check-parse.sh` ссылаются на удаляемый код (не `*.test.mjs`, на гейт `npm test` не влияют). Proposed: удалить в инкременте #1; новый fake-pi харнесс для e2e smoke — в инкременте #4 (возможно на базе `packages/pi-extension-testkit`). Закрывается: #1 (удаление) и #4 (новый харнесс).
- **Q3 — Aux test-скрипты.** `test:core` (tests/observer.test.mjs), `test:ext` (smoke/pbt) и `test:upstream` (upstream-reference) ссылаются на удаляемые файлы. Proposed: удалить или ретаргетить в инкременте #1; основной скрипт `test` (glob `tests/*.test.mjs`) сохранить. Закрывается: #1.
- **Q4 — Висячий `pi.skills`.** После удаления `skills/autoresearch-*` каталог `skills/` пустеет, а `pi.skills: ["./skills"]` остаётся. Acceptance пинит только `pi.extensions`. Proposed: оставить без изменений (минимальное вмешательство). Закрывается: #1.
- **Q5 — Scope placeholder-теста.** Proposed: самодостаточный round-trip `research-file.ts` (create → append → setStatus → parse → serialize → archive → buildInjection) без зависимости от pi-стабов, чтобы гейт покрыл контрактный модуль. Закрывается: #1.