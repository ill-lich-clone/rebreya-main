# SmallTime: соседний день в 10:00, 2026-12-09

Локальный SmallTime **2.0.5 → 2.0.7**. У GM под обычными стрелками добавлен второй ряд:

- `<<<` — вчера ровно в **10:00:00**;
- `>>>` — завтра ровно в **10:00:00**, независимо от текущего часа.

Кнопка выполняет один `game.time.advance(deltaSeconds)`. Старые `updateWorldTime` handlers обновляют часы/дату/освещение и календарь Ребреи; дополнительный `timeTransition()` из кнопки не вызывается. Вопрос о припасах и дневные процессы сохраняют прежнего владельца; обратная перемотка не отменяет уже выполненные игровые действия. Нового API, socket command и Rebreya runtime-кода нет. Для внешней относительной перемотки доступен штатный `game.time.advance(seconds)`.

Доступность нового ряда проверяется и при подготовке шаблона, и перед мутацией. Player/trusted старые стрелки и settings сохранены. На время pending-перехода обе кнопки disabled; повторный вызов пропускается. Ошибка native update не рисует успешный переход, показывается уведомление, кнопки снова доступны.

GM высота окна — 82px без даты / 103px с датой; player/trusted прежние 58px / 79px, clock-restricted layout сохранён. Дата GM сдвинута вниз на 24px. Ранее исправленный pinned click и существующий pin/drag flow сохранены. Подсказки новых кнопок — на русском языке для этой локальной установки; остальные переводы не меняются.

## Загрузка

`module.json` указывает `scripts/smalltime-app-2.0.7.mjs`, который импортирует `smalltime-app.mjs?v=2.0.7`. PARTS использует файловый путь `modules/smalltime/templates/smalltime-2.0.7.html` **без query/hash**; версия находится в имени файла. CSS использует HTTP cache key `2.0.7`. Helpers остаются по прежнему canonical URL: их исходник не изменён и его экземпляр используется интеграцией Rebreya. Старые loaders 2.0.5/2.0.6 оставлены неиспользуемыми файлами; активных ссылок на них в manifest нет. Rebreya сохраняет свою версию, поскольку меняются только документация, тесты и patch record.

**Исправление 2.0.7:** первоначальная версия 2.0.6 не загружала окно из-за `smalltime.html?v=2.0.6`. Серверный `Files.loadTemplate()` Foundry 14.369 проверяет расширение через `path.extname()` и не принимает URL-параметры. Первоначальные VM-тесты проверяли механику/DOM doubles, но пропустили серверную границу. Добавлены две регрессии: допустимое расширение/существование фактического PARTS template и вызов неизменённых `Files.loadTemplate()`/`isPathContained()` установленного Foundry с настоящим чтением файла. До исправления: 2 failures / 21 passes с точной ошибкой пользователя; после — 23 passes / 0 failures. Внешний вид живого окна по-прежнему не проверялся.

Уже открытые клиенты используют загруженную версию. Чтобы увидеть кнопки, штатно перезапустите Foundry для перечитывания SmallTime manifest и обновите страницы клиентов. Сервер и пользовательские сеансы в этой задаче не перезапускались.

## Восстановление и проверка patch

`manifest.json` содержит абсолютные installed/backup roots и before/after SHA-256 для всех шести файлов. Backup хранит точные четыре originals; `beforeSha256:null` означает новый loader или versioned template. `templateFixBackupRoot` дополнительно сохраняет source/manifest непосредственно перед исправлением 2.0.6 → 2.0.7. Кумулятивный `patches/smalltime.patch` применяется только к точной локальной версии 2.0.5, включая предыдущий pinned-click fix, и устанавливает сразу исправленную 2.0.7.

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

`verify-patch.ps1` проверяет installed/backup hashes и создаёт только disposable nested repository в `.superpowers/sdd/2026-12-09-smalltime-template-fix/roundtrip`; существующая папка вызывает остановку. Затем `git apply --check`, forward/reverse и hashes проверяют побайтовое восстановление и удаление только нового loader/template. Установленный SmallTime скрипт проверки не меняет. Для другой копии исходников VM tests поддерживают `SMALLTIME_TEST_ROOT`; путь к установленному Foundry можно задать через `FOUNDRY_APP_ROOT`. Если серверные исходники недоступны, только проверка настоящего server method явно пропускается, а проверка расширения/файла остаётся обязательной.

`run-capped.py` создаёт Windows Job Object, задаёт и читает обратно `ENABLE | HARD_CAP`, `CpuRate=2500` (25% общей мощности). Процесс создаётся suspended, назначается job, членство проверяется до resume; child processes наследуют job. При ошибке настройки команда не запускается; закрытие job завершает только его дерево. Проверки запускаются последовательно; Node test concurrency = 1.

## Результаты и границы

- RED до продуктовых правок: 20 ожидаемых failures из-за отсутствующих методов/кнопок/GM layout.
- Focused после исправления шаблона: **49 passed, 0 failed** (23 новых, прежние pinned-click и SmallTime integration; server Files.loadTemplate test выполнен без skip).
- Regression на дублирование визуального обновления: до исправления **15 failures / 6 passes**, после исправления **21 passed / 0 failed**. Единственный дополнительный вызов удалён; штатный hook обновляет часы/slider/освещение один раз.
- Полный повторный `node --test --test-concurrency=1 'tests/*.test.mjs'` после исправления 2.0.7: **6293 passed, 0 failed, 2 skipped** (6295 total). Пропущены существующие UI-тесты `rendered compact template has one numbered marker per group outside cartridge scope` и `rendered ghost is removable and mechanically empty; authored names are escaped and readonly controls disabled`: Foundry Handlebars отсутствует в Node resolution. Rebreya runtime не менялся.
- Installed/backup hashes и forward/reverse patch для 2.0.7: **6 after / 4 before SHA-256 совпали**; новые loader/template удалены при reverse. Установленные файлы проверка не меняла.
- Повторный `verify-runtime.ps1` для 2.0.7: **1503 JS/MJS syntax passed, 77 JSON parse passed, 0 failed**. Это все tracked JS/MJS Rebreya и все установленные JS/MJS SmallTime; tracked JSON плюс patch manifest и SmallTime manifest.
- Все тяжёлые запуски прошли последовательно с подтверждённым Windows Job Object hard cap **25%**; review выполнялся только чтением исходников. `git diff --check` / staged diff check — PASS. `.gitattributes` сохраняет точные байты patch и исключает его служебные context-пробелы из whitespace lint.
- Независимое review: замечание о дублировании `timeTransition()` воспроизведено, исправлено и проверено RED→GREEN; повторное review исправления template path и server regression tests также завершилось без замечаний по коду.

Новые VM tests исполняют настоящий установленный класс, listeners, layout function, `Helpers` и существующий `updateWorldTime` hook. Doubles моделируют внешние Foundry/DOM/settings/time I/O, расчёт sunrise provider и realtime controls; canvas transition является внешней границей и заменён записью вызова. Проверяются обе даты, секунды/полночь/отрицательное/дробное время, GM/player/trusted, неправильные входы, pending/retry, обычные стрелки и высоты. Регрессия проверяет единственный визуальный переход через штатный hook и реальные результаты `handleTimeChange()` для slider, hours и minutes. Существующие integration tests исполняют настоящий `smalltime-compat.js` с моделью Rebreya API и подтверждения припасов.

Live Foundry/DOM/CSS, реальные GM/player сессии, поведение ядра/сторонних модулей за пределами doubles не проверены: компьютерное управление текущей задачей не разрешено. Заявленная среда проекта — Foundry **14.369**, dnd5e; runtime version мира не считывалась. Manifest minimum 13 / verified 14 сохранён, новых заявлений о runtime-совместимости нет.

Спецификация: `docs/superpowers/specs/2026-12-08-smalltime-day-buttons-design.md`. План: `docs/superpowers/plans/2026-12-09-smalltime-day-buttons.md`. Пользователь согласовал поведение и дальнейшую реализацию/проверки. Git поставка — `lich_branch`.
