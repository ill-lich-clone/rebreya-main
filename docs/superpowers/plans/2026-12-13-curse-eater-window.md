# Пожиратель проклятий Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Дать игроку окно в стиле кольца, смену пары на VI и автоматический бонус характеристик на VIII.

**Architecture:** CurseEaterAutomationService рассчитывает прогресс и обновляет один эффект. Окно использует его снимок и обновляется после синхронизации. Макрос и активность ведут в один метод API.

**Tech Stack:** Foundry VTT 14.369, dnd5e, ApplicationV2, Handlebars, Node test.

**Spec:** docs/superpowers/specs/2026-12-13-curse-eater-window-design.md

## Global Constraints

- Только lich_branch. Версия 1.6.51, один процесс проверки за раз, Windows Job Object 25%.
- Сохранить подсчёт источников, пороги и бонусы I–VII. С VI разрешить менять пару. На VIII добавить по единице ко всем шести, штрафы снимает Мастер.
- Проверять владельца и черту. UI не пишет в документы. Сохранять авторские данные и прежние API.

## Review Focus

- Повторный пересчёт на VIII и откат к VII не оставляют лишних прибавок.
- Два проклятия на одном предмете видны отдельно.
- Потеря ступени во время выбора исключает запись устаревшего решения.
- Старая копия с собственной активностью сохраняет её при обновлении.
- Повторный запуск из макроса и клонированной активности оставляет одно окно.

### Task 1: Бонус VIII, выбор VI и снимок

- [ ] В tests/curse-eater-automation-service.test.mjs закрепить переходы VIII → VII, смену и отмену пары, отказ без прав и при потере VI, повторный sync и несколько источников. Ожидается `assert.deepEqual(values, [2,1,1,1,2,1])` для Силы и Мудрости на VIII. Запустить `node --test --test-concurrency=1 tests/curse-eater-automation-service.test.mjs`, увидеть отсутствие нового поведения.
- [ ] В scripts/combat/curse-eater-automation-service.js расширить buildCurseEaterEffectData и promptCurseEaterAbilityChoice. Добавить readWindow(actor) со ступенью, источниками, порогами и выбором, changeAbilities(actor) с повторной проверкой после диалога. Использовать текущий syncActor, сигнализировать открытому окну о завершении. Повторить тесты до зелёного результата.

### Task 2: Окно и входы

- [ ] В tests/curse-eater-window.test.mjs, tests/feats-compendium.test.mjs и tests/grapple-macro-service.test.mjs проверить макрос, открытие из активности, права, старые копии, перерисовку и закрытие. Для двух входов `assert.equal(first, second)`, для открытия активности `assert.equal(result, false)`. Запустить эти тесты с одним воркером и убедиться в падении.
- [ ] В scripts/data/feats-compendium.js и сервисе дать черте utility-активность без расхода. В scripts/combat/grapple-macro-service.js зарегистрировать макрос. В scripts/main.js опубликовать openCurseEater(item = null), использовать существующий preUseActivity сервиса.
- [ ] Реализовать scripts/ui/curse-eater.js, templates/curse-eater.hbs, styles/curse-eater.css, импорт в styles/main.css. Шкала, восемь строк с источниками, незачтённые проклятия, следующий порог, выбор и изменение с VI, напоминание о Мастере. Проверить обновление только изменившейся модели. Повторить профильные тесты.

### Task 3: Поставка и проверка

- [ ] Поднять ожидаемую версию в tests/module-manifest.test.mjs и tests/main-composition-root.test.mjs, проверить падение на старой. Синхронизировать module.json, scripts/main-1.6.51.js, URL затронутых импортов и ревизию компендиума. Обновить README.md и docs/function-passport.md.
- [ ] Проверить реальный сервис в Foundry QA. С разрешения открыть Foundry на временном персонаже, проверить смену пары и снять окно на разных ступенях.
- [ ] Проверить `node --test --test-concurrency=1 tests/*.test.mjs` без падений, node --check по JS/MJS и ConvertFrom-Json по JSON. Проверить git diff --check, --stat и содержательный diff, пройти итоговое ревью, закоммитить согласованный набор путей и выполнить git push -u origin lich_branch.
