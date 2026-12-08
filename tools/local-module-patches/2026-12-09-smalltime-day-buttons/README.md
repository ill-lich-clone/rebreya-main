# SmallTime: соседний день в 10:00, 2026-12-09

Локальный SmallTime **2.0.5 → 2.0.6**. У GM под обычными стрелками добавлен второй ряд:

- `<<<` — вчера ровно в **10:00:00**;
- `>>>` — завтра ровно в **10:00:00**, независимо от текущего часа.

Кнопка выполняет один `game.time.advance(deltaSeconds)`. Старые `updateWorldTime` handlers обновляют часы/дату/освещение и календарь Ребреи; дополнительный `timeTransition()` из кнопки не вызывается. Вопрос о припасах и дневные процессы сохраняют прежнего владельца; обратная перемотка не отменяет уже выполненные игровые действия. Нового API, socket command и Rebreya runtime-кода нет. Для внешней относительной перемотки доступен штатный `game.time.advance(seconds)`.

Доступность нового ряда проверяется и при подготовке шаблона, и перед мутацией. Player/trusted старые стрелки и settings сохранены. На время pending-перехода обе кнопки disabled; повторный вызов пропускается. Ошибка native update не рисует успешный переход, показывается уведомление, кнопки снова доступны.

GM высота окна — 82px без даты / 103px с датой; player/trusted прежние 58px / 79px, clock-restricted layout сохранён. Дата GM сдвинута вниз на 24px. Ранее исправленный pinned click и существующий pin/drag flow сохранены. Подсказки новых кнопок — на русском языке для этой локальной установки; остальные переводы не меняются.

## Загрузка

`module.json` указывает `scripts/smalltime-app-2.0.6.mjs`, который импортирует `smalltime-app.mjs?v=2.0.6`. Template и CSS также получают cache key `2.0.6`. Helpers остаются по прежнему canonical URL: их исходник не изменён и его экземпляр используется интеграцией Rebreya. Старый loader 2.0.5 оставлен неиспользуемым файлом; активных ссылок на него в manifest нет. Rebreya сохраняет свою версию, поскольку меняются только документация, тесты и patch record.

Уже открытые клиенты используют загруженную версию. Чтобы увидеть кнопки, штатно перезапустите Foundry для перечитывания SmallTime manifest и обновите страницы клиентов. Сервер и пользовательские сеансы в этой задаче не перезапускались.

## Восстановление и проверка patch

`manifest.json` содержит абсолютные installed/backup roots и before/after SHA-256 для всех пяти файлов. Backup хранит точные четыре originals; `beforeSha256:null` означает новый loader. `patches/smalltime.patch` применяется только к этой точной локальной версии 2.0.5, включая предыдущий pinned-click fix.

Перед применением на установленную копию сверьте все before hashes, перед откатом — все after hashes. При отличии остановитесь: последующие изменения не должны быть затёрты. Upstream update может заменить локальную правку.

Из корня Rebreya выполните:

```powershell
$patch = 'tools/local-module-patches/2026-12-09-smalltime-day-buttons'
python "$patch/run-capped.py" pwsh -NoProfile -File "$patch/verify-patch.ps1"
python "$patch/run-capped.py" node --test --test-concurrency=1 "$patch/day-buttons.test.mjs" tools/local-module-patches/2026-10-25-smalltime-pinned-click/pinned-click.test.mjs tests/smalltime-compat.test.mjs
python "$patch/run-capped.py" node --test --test-concurrency=1 'tests/*.test.mjs'
python "$patch/run-capped.py" pwsh -NoProfile -File "$patch/verify-runtime.ps1"
git diff --check
```

`verify-patch.ps1` проверяет installed/backup hashes и создаёт только disposable nested repository в `.superpowers/sdd/2026-12-09-smalltime-day-buttons/roundtrip`; существующая папка вызывает остановку. Затем `git apply --check`, forward/reverse и hashes проверяют побайтовое восстановление и удаление только нового loader. Установленный SmallTime скрипт проверки не меняет. Для другой копии исходников VM tests поддерживают `SMALLTIME_TEST_ROOT`.

`run-capped.py` создаёт Windows Job Object, задаёт и читает обратно `ENABLE | HARD_CAP`, `CpuRate=2500` (25% общей мощности). Процесс создаётся suspended, назначается job, членство проверяется до resume; child processes наследуют job. При ошибке настройки команда не запускается; закрытие job завершает только его дерево. Проверки запускаются последовательно; Node test concurrency = 1.

## Результаты и границы

- RED до продуктовых правок: 20 ожидаемых failures из-за отсутствующих методов/кнопок/GM layout.
- Focused после review: **47 passed, 0 failed** (21 новый, прежние pinned-click и SmallTime integration).
- Regression на дублирование визуального обновления: до исправления **15 failures / 6 passes**, после исправления **21 passed / 0 failed**. Единственный дополнительный вызов удалён; штатный hook обновляет часы/slider/освещение один раз.
- Полный `node --test --test-concurrency=1 'tests/*.test.mjs'`: **6293 passed, 0 failed, 2 skipped** (6295 total). Пропущены существующие UI-тесты `rendered compact template has one numbered marker per group outside cartridge scope` и `rendered ghost is removable and mechanically empty; authored names are escaped and readonly controls disabled`: Foundry Handlebars отсутствует в Node resolution. После полного запуска изменён только sibling-код и его focused-тесты, которые перепроверены; Rebreya runtime не менялся.
- Installed/backup hashes и forward/reverse patch: **5 after / 4 before SHA-256 совпали**, новый loader удалён при reverse. Установленные файлы проверка не меняла.
- `verify-runtime.ps1`: **1502 JS/MJS syntax passed, 77 JSON parse passed, 0 failed**. Это все tracked JS/MJS Rebreya плюс новый тест и все установленные JS/MJS SmallTime; tracked JSON плюс patch manifest и SmallTime manifest.
- Все тяжёлые запуски прошли последовательно с подтверждённым Windows Job Object hard cap **25%**; review выполнялся только чтением исходников. `git diff --check` / staged diff check — PASS. `.gitattributes` сохраняет точные байты patch и исключает его служебные context-пробелы из whitespace lint.
- Независимое review: замечание о дублировании `timeTransition()` воспроизведено, исправлено и проверено RED→GREEN; после повторной проверки замечаний по коду нет.

Новые VM tests исполняют настоящий установленный класс, listeners, layout function, `Helpers` и существующий `updateWorldTime` hook. Doubles моделируют внешние Foundry/DOM/settings/time I/O, расчёт sunrise provider и realtime controls; canvas transition является внешней границей и заменён записью вызова. Проверяются обе даты, секунды/полночь/отрицательное/дробное время, GM/player/trusted, неправильные входы, pending/retry, обычные стрелки и высоты. Регрессия проверяет единственный визуальный переход через штатный hook и реальные результаты `handleTimeChange()` для slider, hours и minutes. Существующие integration tests исполняют настоящий `smalltime-compat.js` с моделью Rebreya API и подтверждения припасов.

Live Foundry/DOM/CSS, реальные GM/player сессии, поведение ядра/сторонних модулей за пределами doubles не проверены: компьютерное управление текущей задачей не разрешено. Заявленная среда проекта — Foundry **14.369**, dnd5e; runtime version мира не считывалась. Manifest minimum 13 / verified 14 сохранён, новых заявлений о runtime-совместимости нет.

Спецификация: `docs/superpowers/specs/2026-12-08-smalltime-day-buttons-design.md`. План: `docs/superpowers/plans/2026-12-09-smalltime-day-buttons.md`. Пользователь согласовал поведение и дальнейшую реализацию/проверки. Git поставка — `lich_branch`.
