# Палитра персональных окон Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans or superpowers:subagent-driven-development.

**Goal:** Кольцо и Пожиратель получают графитовые поверхности и золотые акценты Ребреи.

**Architecture:** В обоих CSS используются существующие переменные из :root в styles/main.css. Размеры, шаблоны, правила игры и JSON мира остаются прежними.

**Tech Stack:** Foundry 14, CSS, node:test, локальная проверка шаблонов Handlebars.

**Spec:** docs/superpowers/specs/2026-12-14-personal-window-palette-design.md

## Global Constraints

- Только lich_branch. Любой тяжёлый прогон отдельно, Windows Job Object с проверенным потолком 25% CPU. Без подключения к игровому миру и перезапуска сервера.
- Менять только палитру двух окон и необходимые для выпуска файлы. Алхимия остаётся эскизом.

## Review Focus

- Ячейка договора при переполнении сохраняет предупреждение и пунктир.
- Фокус с клавиатуры виден на фоне кнопок и строки поиска.
- На VI ступени видны выбранные характеристики и кнопка их смены.
- Вне двух окон цвета и версии остальных импортов не меняются.

### Task 1: Палитра и выпуск 1.6.53

- [ ] Добавить в tests/personal-window-palette.test.mjs проверки общих цветов, шкал, фокуса, договора и переполнения. В tests/main-composition-root.test.mjs и tests/module-manifest.test.mjs закрепить версию 1.6.53, старый forwarder и ключи CSS. Убедиться в ожидаемом падении через `node --test --test-concurrency=1 tests/personal-window-palette.test.mjs tests/module-manifest.test.mjs tests/main-composition-root.test.mjs`.
- [ ] В styles/spell-storing-ring.css и styles/curse-eater.css заменить цвета на переменные --rm-surface-window, --rm-accent, --rm-accent-strong, --rm-text-primary, --rm-text-secondary и профильные цвета состояний. Сравнить объявления до и после без изменения геометрии.
- [ ] В styles/main.css обновить оба @import до v=1.6.53. Обновить module.json, README.md, добавить scripts/main-1.6.53.js с единственным `import "./main.js";`. Повторить тесты вместе с tests/spell-storing-ring.test.mjs и tests/curse-eater-window.test.mjs.
- [ ] Локально проверить реальные шаблоны на демонстрационных данных. Выполнить полный последовательный прогон Node, node --check и разбор JSON. Проверить git diff --check, stat и содержимое diff, провести итоговое ревью, commit и push в lich_branch.
