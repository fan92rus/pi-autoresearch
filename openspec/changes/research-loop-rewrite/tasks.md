# Tasks — research-loop-rewrite

- [ ] 1. Удаления + scaffold: снести `extensions/pi-autoresearch/`, старые `tests/*.test.mjs`, `skills/autoresearch-*`; package.json → `pi-research-loop`; README/CHANGELOG; skeleton `extensions/pi-research-loop/index.ts` (полный wiring: регистрация тулов + хук инжекта) и `research-file.ts` (контрактный API из design.md) + placeholder-тест (гейт не пустой).
- [ ] 2. Тулы `research_start` и `note` (`tools.ts`: add/list/read/search; отказ второго start при active; архив при рестарте после finish) + тесты. Зависит от 1.
- [ ] 3. `finish_research` (`finish.ts`: два вызова, finish-pending, final report, inert после finish) + `measure.ts` (таймаут, capture) + тесты. Зависит от 1.
- [ ] 4. e2e smoke полного цикла через fake pi api + no-git/spawn guard; полный гейт `npm test` зелёный. Зависит от 2, 3.
- [ ] 5. Ревью fresh-ревьюером (опровержение: свой прогон, мутации, контрфакт для finish-гейта) → правки → коммит. Зависит от 4.