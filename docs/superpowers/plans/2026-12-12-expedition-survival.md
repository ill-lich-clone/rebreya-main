# Expedition survival Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 16 рецептов снаряжения и четыре съёмных улучшения с эффектами на карте.

**Architecture:** Main хранит рецепты, экземпляры и текущий выбор группы. Обычное путешествие запрашивает эффекты при движении без записи в параметры транспорта.

**Tech Stack:** Foundry 14, Infinite Canvas, ES modules, node:test.

**Spec:** [Предметы и эффекты](../specs/2026-12-12-expedition-survival-design.md)

## Global Constraints
Девять материалов, первая машина за 432 энергии, без цены в золоте и лимита на крафт. Рецепты и формулы по спецификации. Чужие файлы не менять. Тяжёлые проверки под Job Object 25%, последовательно.

## Review Focus
Дробные партии. Повтор после потери ответа. Снятие с незавершённой машины. Смена группы или машины. Приоритет дороги и нулевой расход.

## Выполнение
1. [x] В tests/expedition-catalog.test.mjs и expedition-crafting.test.mjs проверить 53 рецепта, наличие 16 ID в gear.json, дроби, выдачу и повтор. После красного теста расширить scripts/data/expedition-recipes.js и expedition-materials.js, различать gear и material при выдаче и подсчёте в scripts/application/expedition-crafting.js.
2. [x] Тестами expedition-assembly.test.mjs закрепить уникальность, снятие и разбор, переход между машинами. В scripts/engine/expedition-assembly.js и Main добавить чистый расчёт эффектов и чтение только группы. Не дублировать станции.
3. [x] Проверить группировку фильтрами в expedition-board.test.mjs. Добавить категории и управление оснащением в scripts/integrations/expedition-board.js и scripts/ui/expedition-board-panel.js. Сохранить поиск и дерево дефицита.
4. [x] В rebreya-astral-sea/tests/journey-step.test.mjs проверить обычный шаг с бонусами и без, дорогу, топливо и отсутствие Main. Добавить явное включение в scripts/journey-controls.mjs, чтение бонусов в scripts/journey.mjs. Не менять восстановление платежа, башню, профиль и Астрал.
5. [x] Профильные тесты, независимое ревью, документация, паспорт, версии и кэш. Выпустить сборку путешествий. Полный прогон обоих модулей, синтаксис, diff, коммит только целевых файлов Main и push в lich_branch.
