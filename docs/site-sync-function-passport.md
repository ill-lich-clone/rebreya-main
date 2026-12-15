# Паспорт: интеграция с rebreya.com (импорт персонажа по коду и синхронизация состояния)

Профильный паспорт. Точка маршрутизации — `docs/function-passport.md`, раздел 18.

## Что делает

Игрок собирает персонажа на rebreya.com, нажимает «В Foundry» → «Получить код» (15 минут, один раз). В Foundry он нажимает «Импорт с rebreya.com» в списке персонажей или «Связать по коду» в панели Rebreya на листе. Модуль обменивает код на **токен привязки** конкретного персонажа. Пароль от сайта в Foundry не вводится. Хиты (включая временные), обычные ячейки и ячейки договора, кости хитов, спасброски от смерти, вдохновение, истощение, состояния и деньги синхронизируются в обе стороны при включённом автоматическом обмене.

Всё выключено, пока мир не включит `siteIntegrationEnabled`.

## Контракт сайта (Backend Rebreya, `/api/v1`)

| Запрос | Авторизация | Назначение |
|---|---|---|
| `POST /characters/claim/` `{code, label}` | нет | код → `{linkToken, character}`; код одноразовый |
| `GET /characters/linked/` | `Authorization: RebreyaLink <token>` | персонаж по токену |
| `GET/PATCH /characters/linked/state/` | `RebreyaLink <token>` | PATCH передаёт изменённые ключи и `expectedStateHash`; ответ содержит `stateHash`. При расхождении обновлённый API возвращает HTTP 409 и актуальный `state` без записи |

Сайт хранит только SHA-256 кодов и токенов. Владелец может отозвать привязку на сайте; тогда запросы получают 401 и модуль бросает `LinkRevoked`. Лимит PATCH состояния на сайте — 600 в час на IP.

## Владельцы и точки входа

**Границы обмена.** Состав персонажа редактируется на сайте и переносится в Foundry вручную. Поля игрового состояния синхронизируются в обе стороны. Выбранные на сайте опции показываются в панели; это не автоматическое предоставление эффектов или новых предметов. Новая привязка требует своего первого подтверждения. Синхронизация не переносит историю предыдущей привязки.

- **Composition (`scripts/main.js`).** В конструкторе `RebreyaMainModule` создаются `this.site` (`RebreyaSiteService`), `this.characterSync` (`RebreyaCharacterSync`), `this.siteSpellsCompendium`, `this.siteArticlesCompendium`, `this.siteBestiaryCompendium`. На `ready` вызываются `registerSiteShareImport(moduleApi)` и `registerSiteAutoSync(moduleApi)`; они публикуют `moduleApi.siteShareImport` и `moduleApi.siteAutoSync`.
- **HTTP-клиент `scripts/integrations/rebreya-site-api.js`.** `RebreyaSiteApi`: `request(path, {method, body, auth, linkToken})`, `claimShareCode(code, label)`, `getLinkedCharacter(linkToken)`, `getLinkedState(linkToken)`, `patchLinkedState(linkToken, patch)`, а также каталожные `list/getBySlug/manifest`. `normalizeBaseUrl(input, {allowLocal})` пропускает только https, кроме dev-режима. Ошибки — подклассы `RebreyaApiError`: `AuthRequired`, `TokenExpired`, `ApiUnavailable`, `SchemaMismatch`, `LinkRevoked`, `ShareCodeInvalid`, `RateLimited`. Без Foundry. Тест: `rebreya-site-api`.
- **Сервис настроек `scripts/integrations/rebreya-site-service.js`.** `RebreyaSiteService`: `isEnabled()`, `getLinkToken(actorId)`, `hasLinkToken(actorId)`, `setLinkToken(actorId, {token, siteId}, expectedToken?)`, `clearLinkToken(actorId, expectedToken?)`. Внутри одного клиента `#changeLink(key, entry, expectedToken)` последовательно читает, меняет и проверяет общую настройку подключений. При несовпадении ожидаемой привязки запоздалое удаление или откат пропускается. `createFoundrySettingsAdapter(game)` читает world/client settings. Локальный адрес сайта (`siteAllowLocalhost`) действует только если сама страница Foundry открыта с localhost (`isLocalPage()`). Тест: `rebreya-site-service`.
- **Импорт по коду `scripts/integrations/site-share-import.js`.** `SiteShareImport.importByCode(code, {actor, confirmReplacement})` выбирает маршрут **до** погашения кода:
  - `existing` — в существующий Actor владельца;
  - `local` — игрок с правом `ACTOR_CREATE` создаёт Actor сам;
  - `gm` — typed command `site.share-import.create-actor` через `SocketCommandBus`.

  Все три маршрута завершаются на клиенте игрока: `RebreyaCharacterSync.finishCodeImport(actor, siteId, token, holder)` в очереди листа сверяет адрес, персонажа и владельца, затем получает состояние. Если лист успел измениться, вместо перезаписи возвращается предупреждение. Общая с повторным подключением `#activateCode(binding, siteId, token, holder)` проверяет запись в клиентские настройки и во флаг листа, а при отказе восстанавливает прежнее подключение, если оно ещё относится к этому персонажу. Тесты: `site-character-sync-link`, `site-share-import`.

  Для того же сайта и персонажа `RebreyaCharacterSync.reconnect(actor, siteId, token, holder)` меняет привязку клиента в очереди листа и сверяет игровое состояние без повторного импорта. `runShareCodeImport` передаёт спорные значения в `resolveStateConflict`. Смену персонажа подтверждает игрок через `confirmReplacement(previousId, character)` (по умолчанию отказ); при изменении листа во время выбора замена отменяется. Тесты: `site-share-import`, `site-sync-panel`, `Frontend/e2e/foundry-local.mjs` в репозитории сайта.

  Если GM нет онлайн, импорт отказывает и код остаётся неиспользованным. `executeGmImport(character, requester)` выполняется на клиенте активного GM. Владелец нового Actor — `context.sender`, то есть отправитель, которого подтвердил транспорт Foundry, а не поле payload. `isValidShareImportPayload`: ровно `{operationId, character}`, `character.id` — положительное целое, JSON персонажа ≤ `MAX_SHARED_CHARACTER_BYTES` (48000). `authorizeShareImport`: текущий не-GM User. Scheduling: `keyedMutationScheduling(site-share-import:<operationId>)`. Токен привязки **никогда** не уходит в сокет: сообщения модуля получают все клиенты. Тест: `site-share-import` (настоящий `SocketCommandBus`, включая отказ на подделанный `senderId`).
- **Сборка персонажа `scripts/integrations/site-build-importer.js` + `scripts/data/site-build-resolver.js`.**
  - `SiteBuildImporter.import(actor, character)` создаёт Items класса, подкласса, расы и предыстории. Сначала ищет в мировых компендиях модуля (`REBREYA_PACKS` → `world.rebreya-classes|subclasses|races|backgrounds`, имена из `constants.js`), затем в SRD-паках dnd5e (`SRD_PACKS`).
  - Если ничего не нашлось, создаёт заглушку `buildPlaceholderItem`.
  - Свои Items помечены `flags.rebreya-main.siteBuild`; повторный импорт заменяет только их.
  - `SiteBuildImporter.import(actor, character, {preservePlay, ensureCurrent})` переносит расход костей совпадающих классов при обновлении. После поиска в компендиумах сверяет состав листа: если игрок за это время добавил класс, обновление останавливается до замены. `ensureCurrent()` проверяет актуальность привязки перед записью.
  - `#replace(actor, ours, items, warnings, ensureCurrent)` копирует прежние записи перед заменой, проверяет фактическое удаление и при частичном удалении или создании пытается вернуть прежние записи с теми же ID. После смены привязки нельзя продолжать запись или восстановление на чужом листе. Ошибка восстановления отдельно сообщается игроку. Тест: `site-build-importer`.
  - Если основной класс уже добавлен вручную, импорт дополнительного класса не назначает его основным и не переопределяет характеристику заклинаний. Ссылка на основной класс ставится только после его создания. Тесты: `site-build-importer`, `Frontend/e2e/foundry-local.mjs`.
  - Ячейки заклинаний dnd5e выводит из классов. `flags.rebreya-main.siteSlotOverride` используется только как запасной вариант.

  Чистые функции резолвера тестируются без Foundry. Тесты: `site-build-importer`, `site-build-resolver`.
- **Персонаж и состояние `scripts/integrations/rebreya-character-sync.js` + `scripts/data/site-character-mapper.js` + `scripts/data/site-state-mapping.js`.**
  - `RebreyaCharacterSync`: `importBuild(actor, character, opts)`, `refreshBuild(actor)`, `pushState(actor, {force, remote, acceptSite})`, `applySiteState(actor, remote, {fullState})`, `localStatePatch(actor)`, `isLocallyDirty(actor)`, `getLink(actor)`, `canSync(actor)`. При частичном применении `fullState` — полный ответ сервера для следующего сравнения.
  - Флаг связи — `flags.rebreya-main.siteCharacter`: `id` персонажа на сайте, `lastStateHash`, `linkHolderUserId`, `autoSync`, `syncMode`, `ownerUserId` (`buildSiteCharacterFlags`).
  - `importBuild(actor, character, opts)` сверяет права и подпись состояния при выходе из очереди. Если за время ожидания поменялись игровые значения, замена отменяется. `#updateBinding(actor, update)` перед заменой предметов сверяет сохранённые поля привязки, включая дату изменения на сайте и выбранные варианты. При отказе обновить данные листа старые заклинания не удаляются. Тесты: `site-character-sync-link`.
  - `chosenOptions(character)` сохраняет в панели названия отмеченных вариантов основного класса и мультиклассов. Ключи вида `slug::архетип · умение::вариант` относятся только к действующему архетипу. Старый выбор на сайте не удаляется. Тест: `site-character-mapper`.
  - Состояния сайта ↔ статусы dnd5e: `SITE_CONDITION_TO_STATUS`. Производный dnd5e-статус `bloodied` не синхронизируется.
  - `#enqueue` последовательно выполняет ручные и автоматические операции одного Actor в данном клиенте. Проверяется исходная привязка, а не только хеш значений. После смены персонажа прежний результат чтения / диалога не применяется. На разных устройствах версии сверяет сервер.
  - При загрузке подтверждается рассчитанный снимок, а не все значения Actor в конце запроса. Потраченные во время загрузки монеты остаются несинхронизированными до следующей отправки. Если нет первой подтверждённой версии, запрашивается решение игрока.
  - `#applySiteState` после записи проверяет изменяемые счётчики и расход костей. Если значение осталось прежним вопреки запрошенному изменению, возвращается `SiteStateApplyError`; подтверждение версии не отправляется. Следующий опрос может повторить загрузку. Третье значение, введённое игроком во время записи, не считается отказом. Тест: `site-character-sync-link`.
  - `#sameSource(link, id)` проверяет номер персонажа и адрес сервера. Для старого листа без адреса сохраняется сравнение по номеру. `#checkSource(actor)` останавливает чтение данных с другого сервера; `getLinkToken`, `canSync` и `findActorLinkedTo` учитывают адрес. `#updateBinding(actor, update)`, `reconnect` и `unlinkActor` проверяют результат записи перед продолжением обмена или очисткой прежней привязки. Тест: `site-character-sync-link`.
  - `#applySiteState` отклоняет ответ без версии до записи в лист. `#acknowledge(actor, state, extra, accepted)` сверяет в Actor версию, подпись и основу для следующего сравнения. При отказе Foundry не показывает ложный успех. Если сайт успел записать правки, а встречная загрузка или подтверждение на листе прервались, `#preserveAttempt(binding, patch, outgoing)` сохраняет отправленные значения для сверки. `#attemptFor(actor, link)` возвращает их для того же персонажа и исходной версии. Если заблокирована даже запись флага, временная копия остаётся только в памяти до перезагрузки; игрок видит предупреждение. Проверки: `site-character-sync-link` (отмена изменения при встречной загрузке, молчаливом отказе хука и исключении).
  - `spentHitDice` передаёт расход по номиналам для разных костей, иначе общее число. Неоднозначные старые номера ячеек мультикласса не превращаются в ячейки договора. Максимум хитов 0 на сайте означает «не задан», а не нулевой предел в Foundry.
  - Первая запись группы счётчиков не создаёт конфликт из-за ранее отсутствовавших нулей. Одновременные траты разных костей объединяются, если исходно известна разбивка или ещё ничего не потрачено. Ненулевую общую трату без разбивки автоматически по типам не распределяем при конфликте.
  - Обновление уже привязанного персонажа меняет классы, характеристики и заклинания, но не повторяет первичную установку игровых ресурсов. Текущие хиты, траты и состояния обслуживаются обменом состояния.
  - `scripts/data/site-state-reconcile.js`: `stateBaseline(local, remote)` сохраняет во флаге `syncBaseline` два набора игровых значений без метаданных запроса. `reconcileState(baseline, local, remote, choice, unconfirmed)` возвращает `push`, `pull`, `conflicts`. Отдельно сравнивает номиналы монет и уровни ячеек. На старых листах без снимка действует `detectStateConflict(remoteHash, lastStateHash)`. Ошибка чтения или отсутствие версии останавливает отправку; HTTP 409 не подтверждает сохранение.
  - `RebreyaSiteApi.patchCharacterState` и `patchLinkedState` не повторяют запись при потере ответа. При неоднозначном результате `pushState` сохраняет в `unconfirmedState` значения листа на момент отправки и фактически отправленные игровые поля. `isLocallyDirty` учитывает эту попытку даже после отмены игроком. Следующая сверка отличает уже записанные поля от конкурирующих правок. Подтверждение или смена персонажа очищает попытку. Проверки: `site-character-sync-link`, `site-state-reconcile`, `rebreya-site-api`.
  - `buildStatePatch`/ `buildActorStateUpdate` обмениваются `tempHp`. `readUsedSlots` и `buildSlotValueUpdate` поддерживают `pact` и явные нули. `distributeSpentHitDice` принимает общее число или карту по типу кости, сохраняет уже выбранные классы при неизменном количестве.
  - `#applySiteState(actor, binding, remoteState, {fullState})` перед записью расходов сверяет уровень класса, тип и расход кости. Отсутствующий `hd.spent` считается нулём; при смене типа кости во время обновления прежний расход не переносится. Тест: `site-character-sync-link`.
  - `refreshBuild` останавливается при несохранённой правке. `#importBuild` передаёт в импорт состава и заклинаний `ensureCurrent()`: сверяются привязка, права и отметка времени на сайте. При ошибке замены классов обновление списка заклинаний пропускается.
  - `#embedSpells(actor, character, warnings, ensureCurrent)` проверяет состав списка после поиска, не добавляет дубль при параллельном ручном вводе и предупреждает об отказе удалить заклинание. Удаляются только прежние записи с `flags.rebreya-main.siteSpell`, равным ID этого персонажа, после полного сопоставления. Копии без метки сохраняются. Тест: `site-character-sync-link`.

  Тесты: `site-character-mapper`, `site-character-sync-link`, `site-state-mapping`, `site-state-reconcile`, `site-sync-panel`.
- **Автосинхронизация `scripts/integrations/site-auto-sync.js`.**
  - `stop()` отменяет таймеры и освобождает очередь. При новом `start()` метод `pullAll()` проверяет листы по последнему подтверждению и возвращает неотправленные изменения в очередь, даже если игрок больше ничего не менял.
  - Синхронизирует ровно один клиент на Actor — браузер с токеном (`linkHolderUserId`). Изменения GM доходят до него обычными обновлениями документов.
  - Push: `notifyChange` откладывает отправку на `2000` мс отдельно для каждого листа. `#nextPending(now)` выбирает первый готовый к записи лист в порядке постановки в очередь либо ближайший срок для `#kick()`. Правки одного персонажа не задерживают остальных. `#processOne()` повторно проверяет срок перед отправкой. Общий интервал между PATCH — не менее `8000` мс при одном запросе за раз (до 450/час на клиент). Если отпечаток состояния не изменился, push пропускается; так гасится и эхо собственного pull.
  - Pull: при рендере листа (не чаще раза в 10 с) и раз в 30 с. Цикл опроса (`syncLoop()`) работает, только пока включены `siteIntegrationEnabled` и `siteAutoSync`; `onChange` обеих настроек запускает или останавливает его без перезагрузки. В мирах без интеграции таймеров нет.
  - Чтение и запись одного Actor не выполняются параллельно. Независимые изменения объединяются, а для спорных значений `resolveStateConflict` показывает данные обеих сторон. Если за время выбора на сайте появилась новая версия, решение запрашивается заново. По умолчанию — отмена.
  - `#conflict(actor, conflict)` приостанавливает только спорный лист. Пока его диалог открыт, `pullAll` и `#processOne` продолжают обмен остальных персонажей. Отмена не повторяет вопрос до изменения привязки, версии сайта или значений листа. Новые правки этого Actor остаются в очереди до закрытия окна. Тесты: `site-auto-sync` (pull и push с двумя листами).

  Hooks: `updateActor`, `create/update/deleteActiveEffect`, `updateItem` (только `class`), `renderActorSheet(V2)`. Всё работает при `siteAutoSync`, а для отдельного Actor можно выключить флагом `siteCharacter.autoSync`. Тест: `site-auto-sync`.
- **UI.**
  - `scripts/integrations/site-sync-panel.js`: `bindSiteSyncPanel(root, app, moduleApi)` — кнопка «Rebreya» в шапке листа персонажа, идемпотентна. Вызывается из обоих путей рендера в `dnd5e-sheet-extensions.js` (legacy hook и ApplicationV2).
  - `bindActorDirectoryShareButton(root, moduleApi)` — «Импорт с rebreya.com» в директории Actors.
  - `openSyncDialog(actor, moduleApi)` предлагает перепривязку вместо обмена с другим сервером, отменяет действие при смене персонажа в открытой панели, проверяет результат переключателя автообмена и ручной синхронизации. Тест: `site-sync-panel`.
  - `pickCharacter(characterSync)` получает через `RebreyaCharacterSync.listCharacters({summary: true})` → `RebreyaSiteApi.listCharacters({summary: true})` краткие карточки. Без параметров сохраняется прежний полный список. `accountCharacterLabel(character)` показывает классы и суммарный уровень. `RebreyaCharacterSync.importFromAccount(actor, id, {opening})` в очереди несвязанного листа проверяет его состояние до и после чтения, импортирует свежий состав и получает игровое состояние. При первом импорте и обновлении без кода `#accountCharacter(id)` и `#fetchCharacter` читают только выбранный лист. Тесты: `rebreya-site-api`, `site-sync-panel`, `site-character-sync-link`.
  - `runShareCodeImport(moduleApi, {actor})` вызывает `promptShareCode(actor, linked)`: перед вводом одноразового кода диалог различает создание персонажа, импорт в текущий лист и повторную привязку. Тест: `site-sync-panel`.
  - `resolveStateConflict(actor, moduleApi, conflict)` показывает `conflictTable(conflicts)` только для спорных полей и оставляет полную сводку доступной отдельно. Значения даёт `RebreyaCharacterSync.previewConflicts(actor, remote)` без запросов и записей; отсутствие исходного сравнения (`null`) отличается от отсутствия расхождений (`[]`). Во втором случае доступно объединение без принудительной замены. При записи `pushState` сверяет `selectedSignature` уже внутри очереди. Устаревший выбор требует нового сравнения. Тесты: `site-sync-panel`, `site-character-sync-link`.
  - `scripts/ui/site-catalog-sync-app.js` — меню настроек GM `siteCatalogSyncMenu`.
- **Каталоги сайта в компендии.**
  - `SiteSpellsCompendiumService.sync()` → `world.rebreya-site-spells`. При прежнем хеше `legacySpellPatch(existing, record, data, baseUrl)` обновляет только старые автоматически сформированные поля: описание при точном совпадении, длительность и дистанцию при совпадении прежней заглушки и исходной формулировки. Версия `site.spellTemplate` в `buildSpellItemData` исключает повторную перезапись. `parseDuration` распознаёт «1 день», «Пока не рассеяно» и «Пока не рассеяно или не сработает», `parseRange` — «Без ограничений». Тесты: `site-spells-compendium`, `site-spell-mapper`.
  - `scripts/data/site-spell-mapper.js`: `buildDescriptionHtml(record, { baseUrl, legacy })` берёт раздел «На больших уровнях» из полного текста. Для старых ответов без раздела использует `higherLevel`. Режим `legacy` воспроизводит прежний HTML только для сравнения. Приватная `spellText(value)` передаёт заголовки, списки и таблицы в `renderDescriptionMarkdown` с проверкой сохранности текста, для непригодной разметки использует экранированные абзацы. Тесты: `site-spell-mapper`, локальный сквозной сценарий сайта.
  - `SiteArticlesCompendiumService.sync()` → `world.rebreya-site-articles`.
  - `SiteBestiaryCompendiumService.sync({limit})` → `world.rebreya-site-bestiary`.

  Провайдер `SiteApiCatalogProvider` обновляет документы по `content_hash`. `ensureCompendiumFolders` создаёт папки с типом документа пака. Тесты: `site-spell-mapper`, `site-article-mapper`, `site-monster-mapper`.

## Настройки

| Ключ | Scope | Смысл |
|---|---|---|
| `siteIntegrationEnabled` | world | главный выключатель, по умолчанию выключен |
| `siteBaseUrl` | world | `https://rebreya.com` |
| `siteCatalogMode` | world | `local` / `site-api` / `hybrid` |
| `siteCharacterSyncMode` | client | режим связи листа |
| `siteAutoSync` | world, GM | автосинхронизация, по умолчанию включена |
| `siteAllowLocalhost` | world, GM | dev: локальный сайт, только при локальной странице Foundry |
| `siteLinkTokens` | client | токены привязки; только localStorage этого браузера |
| `siteAccessToken`, `siteRefreshToken` | client | вход по паролю для каталогов |
| `siteLastCatalogSyncAt` | world | метки синхронизации каталогов |

Токены не лежат в world/user settings и во флагах Actor: эти данные Foundry рассылает всем клиентам. Цена — привязка действует на одном устройстве; на другом браузере игрок вводит новый код.

## Ограничения

- Если держатель токена офлайн, синхронизация ждёт его возвращения. Затем изменения сводятся: при расхождении открывается диалог.
- Каталожные компендии и вход по паролю — для GM. Импорт персонажа по коду пароля не требует.
