# Кольцо хранения заклинаний · Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal** — игрок сам заполняет своё кольцо через макрос и активность, применяет заклинания с листа.

**Architecture** — один диалог, один обработчик вложения. На экземпляре кольца отдельная dnd5e Cast activity с одноразовым расходом для каждой записи. Системный связанный документ обслуживает лист, цели и концентрацию.

**Tech Stack** — Foundry 14.369, dnd5e 6.0.6, JS ESM, DialogV2, Node test runner, Foundry QA.

**Spec** — [утверждённое поведение](../specs/2026-12-13-spell-storing-ring-design.md).

## Global Constraints

Только свой персонаж, 1–5 уровней, ёмкость 5, без повторного расхода ячейки. Сохраняем ручные активности, настройки, количества, формулы и прочие предметы. Только lich_branch, тесты последовательно, тяжёлые проверки под Job Object ≤25%.

## Review Focus

- Двойной клик расходует одну ячейку.
- Устаревшая форма не списывает уже потраченную ячейку.
- При отмене переполнения расхода нет.
- Две копии одного заклинания независимы.
- Синхронизация оставляет содержимое уже выданного кольца.

### Task 1: Вложение и применение

- [x] В tests/spell-storing-ring.test.mjs закрепить проверки `assert.equal(used, 5)`, `assert.equal(slot.value, before - 1)` для 2+3, Магии договора, двойного клика и подтверждённой потери. Проверить `assert.equal(writes, 0)` для отказа, неверного владельца, устаревшего выбора, заговора и пустой ячейки. Проверить снятие, настройку, отмену и независимость копий.
- [x] Запустить `node --test --test-concurrency=1 tests/spell-storing-ring.test.mjs`, увидеть отсутствие реализации.
- [x] В scripts/data/spell-storing-ring.js реализовать `ringOptions(ring)` (записи, занятые уровни, заклинания и ячейки), `storeRingSpell(ring, selection)` (асинхронное вложение с повторной проверкой, защитой от дубля и возвратом ресурса при ошибке). Сохранить уровень, характеристику, атаку и Сл. Защитить связанное применение через `prepareRingUse(activity, usage)` в scripts/combat/hooks.js. Учитывать штатный расход одной записи без восстановления.
- [x] Повторить тест до PASS. Сохранить изменения для общего коммита после полной проверки.

### Task 2: Два входа, выдача и выпуск

- [x] В tests/grapple-macro-service.test.mjs, tests/magic-items-compendium.test.mjs, tests/magic-item-equipped-sync.test.mjs и тесте кольца проверить `assert.equal(ring.system.attunement, "required")`, сохранность записей, выбор конкретного кольца и открытие одного диалога без расхода при отмене. Запустить эти тесты как в п. 1, убедиться в FAIL.
- [x] В scripts/data/magic-items-compendium.js и scripts/data/magic-item-embedded-sync.js добавить «Вложить заклинание» и настройку только кольцу. В scripts/ui/spell-storing-ring.js реализовать `openSpellStoringRing(ring?)` через ringOptions и storeRingSpell, показать занятость и подтвердить переполнение. Подключить через scripts/main.js, scripts/combat/hooks.js и scripts/combat/grapple-macro-service.js к API и макросу «Ребрея».
- [x] Повторить профильные тесты до PASS, проверить сценарий расхода в памяти Foundry QA. Обновить README.md, docs/function-passport.md, module.json и scripts/main-1.6.49.js.
- [x] Проверить `node --test --test-concurrency=1 tests/*.test.mjs`, `node --check` для JS/MJS, ConvertFrom-Json, git diff --check и содержательный diff. Проверить итоговый список путей, выполнить `git commit -m "Автоматизировать кольцо хранения заклинаний"` и `git push -u origin lich_branch`.
