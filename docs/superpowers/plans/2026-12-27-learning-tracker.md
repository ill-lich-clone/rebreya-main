# Обучение в чарнике — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans or superpowers:subagent-driven-development. Steps use checkbox syntax for tracking.

**Goal:** Дать игроку книгу со счётчиком и редактируемым списком занятий в «Способностях».

**Architecture:** Правила, чтение каталога и запись одного флага принадлежат scripts/data/learning-tracker.js. scripts/integrations/learning-tracker.js подключает кнопку и DialogV2 через существующие обработчики листа, без новых глобальных хуков.

**Tech Stack:** Foundry 14.369, dnd5e 6.0.6, ES modules, CSS, node:test.

**Spec:** [Утверждённый дизайн](../specs/2026-12-27-learning-tracker-design.md).

## Global Constraints

Только lich_branch. Ручной ввод обеих величин в неделях, без мутаций календаря, валюты, владений и заявок. Версия 1.6.56. Проверки по одной с Windows Job Object HARD_CAP=25% и --test-concurrency=1. Для краткости ниже cap обозначает python tools/local-module-patches/2026-12-09-smalltime-day-buttons/run-capped.py.

## Review Focus

1. Отрицательный Интеллект, повтор одной черты и нечётный запас с «Обучаемым» дают правильную границу.
2. Снижение лимита не уничтожает список. Обмен двух владений проверяется по итоговой сумме.
3. Ноль недель отличим от пустого срока. Отметка завершения сама недель не добавляет.
4. Два рендера и повторное открытие не дублируют кнопку, сохранение и обработчики.
5. Отмена, отзыв прав, устаревшее окно и HTML в названии не портят данные.

### Task 1: Данные и правила

- [x] В tests/learning-tracker.test.mjs зафиксировать `assert.deepEqual(costs,[1,1,2,2,3,5,9])`, цены [25,25,100,25,30,100,150], `assert.equal(min.max,2)`, `assert.equal(trained.max,16)` при ИНТ +4 и БМ +3. Образование даёт 2/3/4 без дублей.
- [x] Проверить `assert.equal(state.used,3)` для изученного навыка и текущего языка, ручной ноль, пустой срок, обмен, превышение, права, пропуск одинаковой записи, отклонение устаревшей формы. Запустить `cap node --test --test-concurrency=1 tests/learning-tracker.test.mjs` до реализации, ожидать ошибку отсутствующего модуля.
- [x] В scripts/data/learning-tracker.js реализовать loadLearningTypes() → Promise типов из training.rankTable по стабильным ID вариантов. Один кэш, повтор при сбое. getLearningState(actor, types, draft?) → {adjustment, entries, max, used, ...}. Строка {type, name, weeks, total, learned}. Учесть пять условий проверки. saveLearning(actor, types, draft, initial) → Promise изменения только flags.rebreya-main.learningTracker владельцем или GM.
- [x] Повторить команду, ожидать ноль ошибок.

### Task 2: Кнопка, окно и подключение

- [x] В tests/learning-tracker-ui.test.mjs проверить `assert.equal(buttons.length,1)` после двух вызовов, «3/9», безопасную подсказку, отсутствие у NPC и постороннего, расходы без списания, ручные поля и отмену без записи. Запустить `cap node --test --test-concurrency=1 tests/learning-tracker-ui.test.mjs`, увидеть отсутствие интеграции.
- [x] В scripts/integrations/learning-tracker.js реализовать bindLearningTracker(root, actor) для вкладки features и editLearningTracker(actor, types) для черновика в DialogV2. Стиль книги и счётчика по образцу зелий, строки с добавлением, удалением, ценой, двумя полями недель и отметкой изучения. Стили ограничить классами обучения в styles/main.css.
- [x] Подключить рядом с существующей привязкой пояса персонажа в scripts/integrations/dnd5e-sheet-extensions.js. Обновить scripts/main.js, module.json и scripts/main-1.6.56.js. Описать в docs/function-passport.md и README.md.
- [x] Повторить профильные проверки с tests/universal-belt.test.mjs и tests/potion-tracker-popover.test.mjs, ожидать ноль ошибок. Не изменять живой мир для проверки. Обозначить пределы проверки без интерфейса.
- [x] Полная проверка по AGENTS.md, git diff --check, --stat и обзор diff, отдельный commit по путям функциональности, git push -u origin lich_branch. Обе части составляют одно изменение версии.
