# Окно кольца · Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal** — управлять собственным кольцом и применять записи в постоянном окне с поиском.

**Architecture** — прежние входы ведут в один ApplicationV2 на экземпляр. Сервис кольца владеет ресурсами и разрешает конкретную Cast activity, представление использует штатную разметку Handlebars и подсказки Ребреи.

**Tech Stack** — Foundry 14.369, dnd5e 6.0.6, ESM, Node, Foundry QA.

**Spec** — [Окно Кольца хранения заклинаний](../specs/2026-12-13-spell-ring-window-design.md).

## Global Constraints

Ёмкость 5, ячейки 1–5 и Магия договора, подтверждение переполнения, настройка и экипировка. Сохраняем макрос, активность, лист, формулы и данные. Проверки последовательно под Windows Job Object 25%.

## Review Focus

- Две копии имеют разные ID, применяется выбранная.
- Чужой или устаревший перенос не тратит ячейку.
- Остатки обычной и договорной ячеек одинакового уровня независимы.
- Отмена переполнения и закрытие не расходуют ресурс.
- Повторное открытие не размножает окна и обработчики.

### Task 1: Операции и данные

- [x] В tests/spell-storing-ring.test.mjs проверить `assert.equal(calls[0], second.id)`, отказ на потраченной записи и без настройки, остатки при равном уровне ячеек, исключение чужого UUID. Запустить `node --test --test-concurrency=1 tests/spell-storing-ring.test.mjs` до ожидаемой ошибки.
- [x] Дополнить `ringOptions(ring)` в scripts/data/spell-storing-ring.js идентичностью сохранённых копий. `useRingSpell(ring, id)` проверяет запись и вызывает её штатный use. Сохранить прежнее списание и защиту от повторов.
- [x] Повторить тест до PASS. Подготовить изменения к общему коммиту с интерфейсом.

### Task 2: Постоянное окно

- [x] Проверить в tests/spell-storing-ring.test.mjs оба открытия, `assert.equal(first, reopened)`, фильтрацию, отказ и подтверждение переполнения, перенос без расхода, рендеры и закрытие. Подтвердить FAIL до замены диалога.
- [x] В scripts/ui/spell-storing-ring.js сохранить `openSpellStoringRing(item?, options?)` и выбор кольца, добавить SpellStoringRingApp. Использовать шаблон templates/spell-storing-ring.hbs, styles/spell-storing-ring.css и импорт в styles/main.css. Сохранить фокус и прокрутку. Объединять обновления по документам и полям, снимать подписки.
- [x] Обновить scripts/main.js, импорты изменённого сервиса, data/compendium-revisions.json, module.json, scripts/main-1.6.50.js, проверки версии, README.md и docs/function-passport.md. Прогнать профильные тесты и Foundry QA. При разрешении на UI проверить реальный клиент с временным персонажем и снять скриншоты.
- [x] Перед общим коммитом проверить `node --test --test-concurrency=1 tests/*.test.mjs`, `node --check`, ConvertFrom-Json, git diff --check и diff. Проверить состав, выполнить `git commit -m "Добавить окно управления кольцом хранения заклинаний"` и `git push -u origin lich_branch`.
