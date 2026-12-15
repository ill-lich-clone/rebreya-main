# Подписи фильтров dnd5e 6.0.6

`#parseControlOptions(list)` читает текст из обычных HTML-элементов option. Чтение `innerText` во время подключения компонентов инвентаря синхронизирует раскладку. `textContent` берёт текст прямо из разметки.

Из корня Rebreya Main:

```powershell
node tools/local-module-patches/2026-12-06-dnd5e-inventory-labels/apply.mjs D:/FoundryVTT/Data/systems/dnd5e --check
node tools/local-module-patches/2026-12-06-dnd5e-inventory-labels/apply.mjs D:/FoundryVTT/Data/systems/dnd5e
```

Скрипт проверяет версию системы и единственное совпадение строки. Исходный файл сохраняется рядом как `dnd5e.mjs.pre-rebreya-inventory-labels`. Для отката восстановите эту копию. Клиент подхватывает правку после принудительного обновления. При обновлении dnd5e заново сверяйте реализацию парсера.
