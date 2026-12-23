# Proposal — research-loop-rewrite (fork: pi-autoresearch → pi-research-loop)

## Why

pi-autoresearch вырос в machinery автономных кампаний: ~70 модулей, 25+ тулов, campaign/council/expedition/measurement-эпохи, автоматические git commit/revert на keep/discard. Для модели «агент ведёт исследование сам» это лишний orchestration и surprising side-эффекты (git-автоматика, авто-откаты). Нужна минимальная агент-ведомая петля: цель, гипотезы, заметки, гейт завершения — и всё.

## What Changes

- Extension `pi-autoresearch` удаляется целиком (модули, тулы, skills, тесты).
- Новый extension `pi-research-loop` с тремя тулами: `research_start`, `note`, `finish_research`.
- Один файл исследования `.auto/research.md`: карточка цели (goal, criteria, measure command, status) + лог заметок; инжектится в контекст каждый ход, пока активен (напоминание о цели).
- `note`: add / list / read / search — просмотр, открытие и поиск заметок одним тулом.
- `finish_research`: протокол двух вызовов — первый возвращает промпт проверки (цель, критерий, открытые векторы, результат measure-команды), второй завершает исследование итоговым отчётом.
- Никакой git-автоматики; никакой автономнойexecution экспериментов — эксперименты агент гоняет своими инструментами; единственная команда плагина — measure-команда при проверке finish.

## Capabilities

### New

- `research-loop`: агент-ведомая петля исследования с напоминанием о цели, заметками и двухвызовным гейтом finish.

### Removed

- Все capabilities плагина pi-autoresearch (campaign-report, candidate-branches, findings, measurement-track, research-brief-consent, research-brief-gates, research-precedent-search, research-vectors, result-lens, subagent-wait-guard, headless-launch, optimize-brief-consent). Delta не перечисляет REMOVED-требования поштучно: старые main specs остаются историей форка, а не живым контрактом.

## Impact

- package.json: name → `pi-research-loop`, новое описание; `pi.extensions` остаётся `./extensions`.
- tests/: старый набор (155 файлов) удаляется; новые тесты research-loop.
- README.md, CHANGELOG.md переписаны под новую модель.
- skills/autoresearch-* удаляются (ссылаются на мёртвые тулы).

## Out of scope

- Любая git-автоматика; автономный запуск экспериментов; widget/dashboard; owner-подтверждения; measurement-эпохи/rescore-артефакты; council/expedition/campaigns; миграция старых `.auto/` данных; правки site/ и docs/ (история форка).