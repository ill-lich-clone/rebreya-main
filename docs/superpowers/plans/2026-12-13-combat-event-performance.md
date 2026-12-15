# Оптимизация боевых событий Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Сократить копирование инвентаря и повторный поиск реакций, исключить автоматические записи статусов с чужих клиентов.

**Architecture:** Сохраняем текущие точки входа в combat/hooks.js. Фильтрация в службах усовершенствований и реакций, снимок рун ограничен одним пересчётом. CombatStatusService выбирает единственного исполнителя только для автоматических хуков.

**Tech Stack:** Foundry 14.369, dnd5e, ES modules, node:test, Foundry QA.

**Spec:** docs/superpowers/specs/2026-12-13-combat-event-performance-design.md

## Global Constraints

- Только lich_branch. Версия 1.6.52. Проверки последовательно, Windows Job Object hard cap 25%.
- Сохранить формулы, расходы и условия доступности, интеграции и публичные вызовы. Не запускать игровой клиент и не изменять данные мира.

## Review Focus

- Старая служебная активность без флага на предмете всё ещё очищается.
- После исчерпания первой из двух одинаковых рун выбирается вторая.
- Изменение срока пророческого состояния или недееспособности обновляет реакции.
- Внешний поставщик продолжает видеть изменения длительности.
- При двух Мастерах, нескольких владельцах или потере прав эффект исправляет ровно один уполномоченный клиент.

### Task 1: Ограничить копирование инвентаря

- [ ] В tests/item-upgrade-automation-service.test.mjs проверить обновление HP и длительности при 98 посторонних предметах (`assert.equal(clones, 0)`) и очистку оставшейся служебной активности. Увидеть падение через `node --test --test-concurrency=1 tests/item-upgrade-automation-service.test.mjs`.
- [ ] В scripts/automation/item-upgrade-automation-service.js отфильтровать предметы до toObject в syncWeaponModActivities(actor). Переиспользовать проверку при загрузке. Повторить тесты без ошибок.

### Task 2: Устранить повторный поиск реакций

- [ ] В tests/reaction-capability-index.test.mjs, tests/rune-knight-automation-service.test.mjs проверить один обход, дубли рун, старые имена, расход, внешнего поставщика и значимые эффекты. Закрепить `assert.equal(itemReads, 1)` для четырёх рун. Убедиться в падении через `node --test --test-concurrency=1 tests/reaction-capability-index.test.mjs tests/rune-knight-automation-service.test.mjs`.
- [ ] В scripts/combat/reaction-capability-index.js и hooks.js передавать контекст обновления эффекта. Пропускать только заведомо безопасные изменения длительности. В rune-knight-automation-service.js использовать общий результат внутри одного пересчёта. При необходимости объявить зависимости встроенных поставщиков в attack-service.js и spell-automation-service.js. Повторить тесты.

### Task 3: Выбрать исполнителя сверки статусов

- [ ] В tests/combat-status.test.mjs воспроизвести создание, изменение и удаление со стороны игрока без доступа, двух GM и владельцев без GM. Проверить `assert.equal(writes, 1)` суммарно и ноль чужих вызовов. Увидеть падение через `node --test --test-concurrency=1 tests/combat-status.test.mjs`.
- [ ] В scripts/combat/status-service.js до обработки хуков выбрать активного GM или одного владельца по действующему правилу размера. Сохранить явные команды и синхронизацию особых статусов. Повторить тесты.

### Task 4: Поставка и проверка

- [ ] Закрепить ожидаемые ключи в tests/{main-composition-root,module-manifest,storage-main-registration}.test.mjs. Проверить падение, затем обновить module.json, scripts/main-1.6.52.js, scripts/main.js, README.md и паспорта docs/{function,weapon-mods-function}-passport.md.
- [ ] На одном снимке в памяти сравнить исходный и новый код с Foundry QA. Проверить нагрузку от шести изменений длительности, HP и перемещения, работу реакций и отказ в чужой записи. Проверить `node --test --test-concurrency=1 tests/*.test.mjs`, node --check, ConvertFrom-Json и git diff --check без ошибок.
- [ ] Проверить diff и stat, передать итог на ревью, затем выполнить целевой commit и git push -u origin lich_branch.
