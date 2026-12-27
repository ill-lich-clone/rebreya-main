# План выпуска WebP для одиночной записки

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Цель** — выдавать один и тот же WebP при создании и обновлении одной записки.

**Архитектура** — существующая таблица категорий и `deriveGroundPilePresentation` остаются единственным владельцем выбора текстуры. Сервис размещения использует её без новой ветки.

**Стек** — Foundry 14.369, ESM, Node 24, WebP.

**Спецификация** — [Согласованное поведение](../specs/2026-12-27-journal-note-webp-design.md).

## Ограничения и риски

Сохранить старый PNG, размер и прозрачность. Не менять множественную категорию, имена прочитанных записей, количество, права и игровую логику. Проверить все четыре импорта, чтобы в одном окне не было двух вариантов таблицы. Сохранить прежние входные файлы.

### Task 1: Смена формата и проверка совместимости

- [ ] В `tests/storage-pile-presentation.test.mjs` и `tests/storage-ground-pile-service.test.mjs` проверить точные пути для одного документа, обновления после чтения и неизменной группы. В `tests/storage-asset.test.mjs` сохранить обе проверки PNG и добавить проверку заголовка и размеров WebP. В `tests/module-manifest.test.mjs` зафиксировать новый ключ импорта. Убедиться, что до правки профильные тесты падают по этим причинам.
- [ ] Получить `assets/storage/piles/journal-note.webp` из одноимённой PNG, сравнить размеры и альфа-каналы. Изменить только значение для `journal-note` в `scripts/data/storage-pile-presentation.js`.
- [ ] Обновить импорт на `?v=1.6.57` в `scripts/main.js`, `scripts/ui/storage-app.js`, `scripts/data/storage-deposit-source.js` и `scripts/data/storage-ground-pile-service.js`. Обновить `module.json`, добавить `scripts/main-1.6.57.js` с единственным импортом `./main.js`, уточнить `docs/function-passport.md`.
- [ ] Запустить профильные тесты и полный набор `node --test --test-concurrency=1 tests/*.test.mjs`, последовательно проверить JS, MJS, JSON и diff. После ревью отправить проверенный коммит в lich_branch. В развёрнутой копии проверить путь и отображение записки.
