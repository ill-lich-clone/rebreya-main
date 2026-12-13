# Интерфейсы Ребреи Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans or superpowers:subagent-driven-development.

**Goal:** Реализовать восемь пунктов обзора без правок «Простоя».

**Architecture:** Расширяем существующие окна и слой представления. Стили изолированы по области окна. Права и расчёты остаются у своих служб. В общем checkout отдельные файлы CSS подключает владелец выпуска.

**Tech Stack:** Foundry 14.369, dnd5e, ApplicationV2, Handlebars, node:test.

**Spec:** docs/superpowers/specs/2026-12-14-rebreya-ui-refresh-design.md

## Global Constraints

- Только lich_branch. Изменения ограничены согласованным обзором. Не менять экран «Простой», расчёты, доступ, формулы, ресурсы и публичные API.
- Все тесты и рендеры последовательно через проверенный Job Object с hard cap 25%. Без открытия Foundry. Один выпуск 1.6.54.
- До правок каждого участка добавить регрессионный тест, увидеть ожидаемое падение, повторить после реализации. Проверять через `node --test --test-concurrency=1` с файлами соответствующего шага. Обновить профильные разделы docs/function-passport.md.

## Review Focus

- При возврате в «Простой» после компактной шапки не меняются вид и действия.
- Полевой режим алхимии, ручные условия, ошибки, смена персонажа и навигация в узком окне.
- Повторяющиеся импланты, количество, лимиты, отмена и отсутствие права записи.
- Нулевой остаток лавки отличим от неизвестного. Сохранены права публичного просмотра.
- Генерация и очистка доступны при раскрытых настройках и на небольшой высоте.

### Task 1: Алхимия

- [ ] tests/alchemy-crafting-app.test.mjs и профильные тесты интеграции. Проверить подписи, пустое состояние, выбор рецепта, сохранение черновика и доступ к инструментам.
- [ ] В scripts/ui/alchemy-crafting-app.js, templates/alchemy-crafting.hbs и styles/alchemy-crafting.css реализовать два столбца с прокруткой и узкий режим. Сохранить ветви состояний и единственный маршрут мутаций. В scripts/integrations/dnd5e-sheet-extensions.js использовать текущую привязку листа Item и openAlchemyCraftingApp({actorId}).
- [ ] Повторить тесты окна, правил, заявок и полевого режима.

### Task 2: Инвентарь и крафт

- [ ] В tests/inventory-app-context.test.mjs и tests/inventory-crafting-view.test.mjs проверить смену вкладок, открытие каталога до выбора и независимость «Простоя».
- [ ] В scripts/ui/inventory-app.js и templates/inventory-app.hbs дать переключатель высоты для рабочих вкладок, исключая «Простой» и отдельные папки. В scripts/ui/inventory-crafting-view.js и templates/inventory-crafting.hbs показать каталог рядом с перетаскиванием без лишних запросов. Адаптивные стили в styles/inventory-workspace.css.
- [ ] Проверить оба размера, полную панораму и отсутствие изменений разметки «Простоя». Повторить тесты.

### Task 3: Город, экономика и лутген

- [ ] В tests/economy-public-ui.test.mjs, tests/city-public-ui.test.mjs и tests/lootgen-app-context.test.mjs либо соседнем тесте закрепить фильтры, данные лавок, доступ к действиям и неизменный публичный вид.
- [ ] В templates/{city-app,economy-app,lootgen-app}.hbs и соответствующих scripts/ui/*.js сделать компактные строки, локальный поиск, закреплённые фильтры и доступные действия генерации. В styles/gm-workspace.css ограничить правила этими окнами. Не создавать товар при просмотре.
- [ ] Повторить проверки публичного и мастерского контекста и шаблонов.

### Task 4: Импланты и перевязка

- [ ] В tests/implant-sheet-integration.test.mjs, tests/implant-service.test.mjs и tests/treat-wounds-dialog.test.mjs проверить сводку, дубли, изменения перед применением и условия подтверждения перевязки.
- [ ] Переиспользовать ImplantService.getActorSnapshot, templates/modification-tab.hbs и scripts/ui/implant-loadout-dialog.js для просмотра и сравнения. В scripts/ui/treat-wounds-dialog.js ограничить ширину, выделить срок, цель и расход, убрать исключения в раскрываемый блок. Стили в styles/personal-actions.css.
- [ ] Проверить исходные обработчики, неизменность данных до подтверждения и повторить тесты.

### Task 5: Интеграция и выпуск

- [ ] Закрепить версию и ключи в tests/module-manifest.test.mjs, tests/main-composition-root.test.mjs и профильных тестах. Обновить module.json, scripts/main-1.6.54.js, точечные импорты, styles/main.css, README.md и паспорт.
- [ ] Проверить локально шаблоны с демонстрационными данными на 1440 × 900 и 1366 × 768, доступность действий, раскрытые и пустые состояния, сравнить «Простой» с исходным. Сохранить скриншоты.
- [ ] Полный последовательный прогон node:test, node --check, ConvertFrom-Json, git diff --check и содержательный diff. Независимое ревью, целевой commit и push в lich_branch.
