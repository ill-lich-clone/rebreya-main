import { isInventoryMaterialItemData, readInventoryItemQuantity } from "../data/inventory-material-quantity.js?v=1.4.377";
import { buildStorageCoinRow } from "../data/storage-service.js?v=1.5.75";
import { deriveStorageCoinImage } from "../data/storage-pile-presentation.js?v=1.5.91";
import { MODULE_ID } from "../constants.js";
import { buildNarrativeItemRepairPatch, loadLootgenNarrativeCatalog } from "../data/lootgen-narrative-catalog.js?v=1.4.396";
import { getAppElement } from "../ui.js";
import { AnchoredOverlay, bindAnchoredTooltips } from "./anchored-overlay.js?v=1.4.392";
import { placeTokenOverlay, storageTokenViewportBounds } from "./storage-token-overlay.js?v=1.4.197-door-trigger-target";
import { openStorageJournalViewer } from "./storage-journal-viewer.js?v=1.4.221-journal-readonly-dialog";
import { openCreatureHarvestingDialog } from "./creature-harvesting-dialog.js?v=1.6.22";
import { formatDurabilityItemName } from "../data/durability-item-presentation.js?v=1.4.200-storage-broken-presentation";
import { isDurabilityEligible } from "../data/durability-rules.js?v=1.4.195-storage-row-broken";
import { isImplantItem } from "../data/implant-service.js?v=1.6.27";
import { isJournalRecordItem } from "../data/journal-record-item.js?v=1.4.217-journal-record-items";
import {
  buildStorageDragData,
  parseStorageDragData,
  promptStorageTransferQuantity,
  storageGridColumns
} from "./storage-transfer-ui.js?v=1.5.10";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const STORAGE_TYPE_OPTIONS = [
  { value: "all", label: "Все" },
  { value: "gear", label: "Снаряжение" },
  { value: "implant", label: "Импланты" },
  { value: "journal", label: "Записки" }
];

function matchesStorageType(row, filter) {
  if (filter === "all") return true;
  if (row.rowKind === "journal" || isJournalRecordItem(row.itemData)) return filter === "journal";
  if (row.rowKind === "container") return false;
  if (isImplantItem(row.itemData)) return filter === "implant";
  return filter === "gear" && (row.sourceType === "gear" || ["equipment", "weapon", "tool"].includes(row.itemData?.type));
}

/** Inspect the saved physical instance, with editing disabled and no persistent document creation. */
export async function openStorageRowItem(row, { ItemClass = globalThis.CONFIG?.Item?.documentClass ?? globalThis.Item?.implementation ?? globalThis.Item, catalog } = {}) {
  if (!row?.itemData?.type || typeof ItemClass !== "function") return false;
  const data = structuredClone(row.itemData);
  let repair = buildNarrativeItemRepairPatch(data);
  if (!repair?.name && !clean(data.name) && data.flags?.[MODULE_ID]?.narrativeVariantId) {
    repair = buildNarrativeItemRepairPatch(data, catalog ?? await loadLootgenNarrativeCatalog());
  }
  if (repair?.name) data.name = repair.name;
  if (repair?.system) data.system = { ...data.system, ...repair.system };
  for (const field of ["_id", "id", "folder", "sort", "_stats"]) delete data[field];
  data._id = globalThis.foundry?.utils?.randomID?.()
    ?? globalThis.crypto.randomUUID().replaceAll("-", "").slice(0, 16);
  data.ownership = { default: globalThis.CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OBSERVER ?? 2 };
  const item = new ItemClass(data);
  const sourceSheet = item.sheet;
  if (!sourceSheet?.render) return false;
  const ReadOnlyStoredItemSheet = class extends sourceSheet.constructor {
    get isEditable() { return false; }
  };
  const sheet = sourceSheet instanceof ApplicationV2
    ? new ReadOnlyStoredItemSheet({ document: item })
    : new ReadOnlyStoredItemSheet(item, { editable: false });
  await sheet.render(true);
  return true;
}
const COIN_KEYS = ["pp", "gp", "sp", "cp"];
const STORAGE_TRANSFER_TYPES = new Set(["text/plain", "text", "application/json"]);
const TEXTURE_MODES = Object.freeze([
  Object.freeze({ mode: "unopened", number: "1", label: "Закрытый" }),
  Object.freeze({ mode: "opened", number: "2", label: "Открытый" }),
  Object.freeze({ mode: "empty", number: "3", label: "Пустой" })
]);

function clean(value) {
  return String(value ?? "").trim();
}

export function formatStorageTransferError(error) {
  const completed = Array.isArray(error?.completedSourceKeys)
    ? error.completedSourceKeys.map(clean).filter(Boolean)
    : [];
  const failed = clean(error?.failedSourceKey);
  const unprocessed = Array.isArray(error?.unprocessedSourceKeys)
    ? error.unprocessedSourceKeys.map(clean).filter(Boolean)
    : [];
  if (error?.code === "transfer-manual-review") {
    const progress = completed.length
      ? ` Перенесено строк до остановки: ${completed.length}.`
      : "";
    return failed
      ? `Перенос остановлен на строке «${failed}». Требуется ручная сверка хранилища и партийного инвентаря.${progress}`
      : `Перенос требует ручной сверки хранилища и партийного инвентаря.${progress}`;
  }
  if (completed.length || failed || error?.code === "inventory-ingress-partial") {
    const parts = [
      `Перенесено строк: ${completed.length}`,
      failed ? `ошибка на строке «${failed}»` : "пакет завершён частично",
      `не обработано: ${unprocessed.length}`
    ];
    return `${parts.join("; ")}. Повторите действие только для оставшихся строк.`;
  }
  return error?.message ?? "Не удалось выполнить действие хранилища.";
}

function clone(value) {
  return globalThis.foundry?.utils?.deepClone
    ? globalThis.foundry.utils.deepClone(value)
    : JSON.parse(JSON.stringify(value));
}

function mutationId(prefix) {
  const random = globalThis.foundry?.utils?.randomID?.() ?? globalThis.randomID?.() ?? Math.random().toString(36).slice(2);
  return `${prefix}-${Date.now()}-${random}`;
}

export async function promptStorageClaimAllDestination(
  DialogV2 = globalThis.foundry?.applications?.api?.DialogV2
) {
  if (typeof DialogV2?.wait !== "function") {
    throw new Error("Диалог выбора назначения добычи недоступен.");
  }
  const destination = await DialogV2.wait({
    window: { title: "Забрать всё" },
    content: "<p>Куда перенести содержимое хранилища?</p>",
    buttons: [
      {
        action: "self",
        label: "Забрать всё себе",
        icon: "fa-solid fa-user",
        default: true,
        callback: () => "self"
      },
      {
        action: "party",
        label: "Забрать в инвентарь",
        icon: "fa-solid fa-box-open",
        callback: () => "party"
      },
      { action: "cancel", label: "Отмена", callback: () => null }
    ],
    rejectClose: false,
    close: () => null
  });
  return destination === "self" || destination === "party" ? destination : null;
}

function dragEventData(event) {
  const foundryData = globalThis.TextEditor?.getDragEventData?.(event);
  if (foundryData != null) return foundryData;
  try {
    return JSON.parse(event?.dataTransfer?.getData?.("text/plain") || "{}");
  }
  catch (_error) {
    return null;
  }
}

function isSupportedStorageWindowDrop(data) {
  if (parseStorageDragData(data)) return true;
  return ["Item", "ItemUUID", "JournalEntry", "JournalEntryPage"].includes(clean(data?.type))
    && Boolean(clean(data?.uuid));
}

function isEditableDropTarget(target) {
  return Boolean(target?.closest?.("input, textarea, select, [contenteditable='true'], [contenteditable='']"));
}

function hasStorageTransferType(dataTransfer) {
  return Array.from(dataTransfer?.types ?? []).some((type) => STORAGE_TRANSFER_TYPES.has(clean(type).toLowerCase()));
}

function normalizeCoins(coins = {}) {
  return Object.fromEntries(COIN_KEYS.map((key) => [key, Math.max(0, Math.trunc(Number(coins?.[key] ?? 0))) ]));
}

function coinsLabel(coins = {}) {
  const normalized = normalizeCoins(coins);
  const labels = { pp: "пм", gp: "зм", sp: "см", cp: "мм" };
  const parts = COIN_KEYS.filter((key) => normalized[key] > 0).map((key) => `${normalized[key]} ${labels[key]}`);
  return parts.length ? parts.join(" ") : "0 мм";
}

export class StorageApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    classes: ["rebreya-main", "rebreya-storage-app"],
    window: {
      title: "Хранилище",
      icon: "fa-solid fa-box-open",
      resizable: true
    },
    position: { width: 286, height: "auto" }
  };

  static PARTS = {
    main: {
      root: true,
      template: `modules/${MODULE_ID}/templates/storage-app.hbs`
    }
  };

  constructor(moduleApi, tokenUuid, options = {}) {
    super(options);
    this.moduleApi = moduleApi;
    this.tokenUuid = clean(tokenUuid);
    this.characterTokenUuid = clean(options.characterTokenUuid);
    this.path = (Array.isArray(options.path) ? options.path : []).map(clean).filter(Boolean).slice(0, 8);
    this.pathNames = (Array.isArray(options.pathNames) ? options.pathNames : []).map(clean).filter(Boolean).slice(0, 8);
    this.rootName = clean(options.rootName);
    this.configure = options.configure === true;
    this.typeFilter = "all";
    this.openStorageJournalViewer = options.openStorageJournalViewer ?? openStorageJournalViewer;
    this.anchorRequested = options.anchorToToken === true;
    this.anchorDetached = false;
    this.snapshot = null;
    this.snapshotRequest = 0;
    this.activeRowId = "";
    this.rowPopover = null;
    this.claimAllPending = false;
    this.renderListenersAbortController = null;
    this.liveHookSubscriptions = [];
  }

  get id() {
    return `${MODULE_ID}-storage-${this.tokenUuid.replace(/[^a-z0-9_-]/giu, "-")}`;
  }

  get title() {
    return clean(this.snapshot?.name) || clean(this.options?.window?.title) || "Сундук";
  }

  prepareOpen({ path = [], characterTokenUuid = "" } = {}) {
    this.snapshotRequest += 1;
    this.snapshot = null;
    this.activeRowId = "";
    this.typeFilter = "all";
    this.path = (Array.isArray(path) ? path : []).map(clean).filter(Boolean).slice(0, 8);
    this.pathNames = [];
    this.characterTokenUuid = clean(characterTokenUuid);
    this.rowPopover?.close();
  }

  #pathRequest() {
    return {
      ...(this.path.length ? { path: [...this.path] } : {}),
      ...(this.characterTokenUuid ? { characterTokenUuid: this.characterTokenUuid } : {})
    };
  }

  async #requestSnapshot() {
    while (true) {
      try {
        return await this.moduleApi.getStorageSnapshot(this.tokenUuid, this.#pathRequest());
      }
      catch (error) {
        if (!this.path.length) throw error;
        this.path.pop();
        this.pathNames.pop();
        this.activeRowId = "";
      }
    }
  }

  async _prepareContext() {
    if (!this.snapshot) {
      const request = ++this.snapshotRequest;
      const snapshot = await this.#requestSnapshot();
      if (request === this.snapshotRequest) this.snapshot = snapshot;
    }
    const windowTitle = clean(this.snapshot?.name) || "Сундук";
    if (!this.path.length) this.rootName = windowTitle;
    this.options ??= {};
    this.options.window ??= {};
    this.options.window.title = windowTitle;
    const canManage = globalThis.game?.user?.isGM === true;
    const configurationEnabled = canManage && this.configure;
    const template = configurationEnabled ? clone(this.snapshot?.template ?? null) : null;
    let templateAvailable = false;
    if (template?.sourceUuid && (typeof this.moduleApi.resolveLootgenTemplate === "function"
      || typeof this.moduleApi.getLootgenTemplate === "function")) {
      try {
        templateAvailable = Boolean(typeof this.moduleApi.resolveLootgenTemplate === "function"
          ? await this.moduleApi.resolveLootgenTemplate(template.sourceUuid)
          : await this.moduleApi.getLootgenTemplate(template.sourceUuid));
      }
      catch (_error) {
        templateAvailable = false;
      }
    }
    const coins = normalizeCoins(this.snapshot?.coins);
    const hasTextureSet = TEXTURE_MODES.every(({ mode }) => clean(this.snapshot?.textures?.[mode]));
    const snapshotRows = this.snapshot?.rows ?? [];
    const nonzeroCoinKeys = COIN_KEYS.filter((key) => coins[key] > 0);
    const hasCoins = nonzeroCoinKeys.length > 0;
    const coinRows = (this.typeFilter === "all" ? nonzeroCoinKeys : []).map(denomination => ({
      ...buildStorageCoinRow({ manualCoins: coins }, `__coins:${denomination}`),
      name: coinsLabel({ [denomination]: coins[denomination] }),
      img: deriveStorageCoinImage({ [denomination]: coins[denomination] }),
      expanded: this.activeRowId === `__coins:${denomination}`
    }));
    const gridColumns = storageGridColumns(snapshotRows.length + nonzeroCoinKeys.length);
    const rows = snapshotRows.filter((row) => matchesStorageType(row, this.typeFilter)).map((row) => {
      const isJournal = row.rowKind === "journal";
      const isContainer = row.rowKind === "container" && Boolean(row.container);
      const durability = row.itemData?.flags?.[MODULE_ID]?.durability;
      const durabilityState = clean(durability?.state).toLowerCase();
      const hasToggleableDurability = durability?.version === 1
        && durability?.eligible === true
        && ["intact", "broken"].includes(durabilityState)
        && Number.isFinite(Number(durability?.hp?.max))
        && Number(durability.hp.max) > 0;
      const canToggleBroken = configurationEnabled && (
        hasToggleableDurability
        || (durability == null && isDurabilityEligible(row.itemData))
      );
      const itemName = clean(row.name ?? row.itemData?.name) || "Предмет";
      const displayName = isJournal && row.journalRead === true
        ? `${itemName} (прочитано)`
        : formatDurabilityItemName(itemName, row.itemData?.flags?.[MODULE_ID]?.durability);
      return {
        ...clone(row),
        rowId: clean(row.rowId),
        name: displayName,
        img: clean(row.img ?? row.itemData?.img),
        quantity: isInventoryMaterialItemData(row.itemData) ? Number(row.quantity ?? readInventoryItemQuantity(row.itemData)) : Math.max(1, Number(row.quantity ?? 1)),
        typeLabel: clean(row.typeLabel ?? row.itemData?.type) || "Предмет",
        sourceType: clean(row.sourceType),
        sourceId: clean(row.sourceId),
        isJournal,
        canDrag: true,
        canClaim: true,
        canOpenSource: !isJournal && Boolean(clean(row.sourceId) || row.itemData?.type),
        isContainer,
        primaryAction: isContainer ? "storage-open-container" : "storage-toggle-row",
        canEdit: configurationEnabled && !isJournal,
        canToggleBroken,
        broken: durabilityState === "broken",
        canDelete: isJournal ? canManage : configurationEnabled,
        active: this.activeRowId === clean(row.rowId),
        showQuantity: !isJournal && !isContainer && Math.max(1, Number(row.quantity ?? 1)) > 1
      };
    });
    const validPopoverIds = new Set(rows.map((row) => row.rowId));
    for (const row of coinRows) validPopoverIds.add(row.rowId);
    if (this.activeRowId === "__coins") this.activeRowId = coinRows[0]?.rowId ?? "";
    if (this.activeRowId && !validPopoverIds.has(this.activeRowId)) this.activeRowId = "";
    const selectedRow = rows.find((row) => row.rowId === this.activeRowId) ?? null;
    const selectedCoin = coinRows.find(row => row.rowId === this.activeRowId);
    const activePopover = selectedCoin
      ? {
          isCoins: true,
          ...selectedCoin,
          anchorRowId: selectedCoin.rowId
        }
      : selectedRow ? { ...selectedRow, anchorRowId: selectedRow.rowId } : null;
    const breadcrumbs = [
      { index: 0, name: this.rootName || "Сундук" },
      ...this.path.map((rowId, index) => ({
        index: index + 1,
        rowId,
        name: clean(this.pathNames[index]) || `Контейнер ${index + 1}`
      }))
    ].map((entry, index, values) => ({ ...entry, current: index === values.length - 1 }));

    return {
      tokenUuid: this.tokenUuid,
      name: windowTitle,
      state: clean(this.snapshot?.state) || "unopened",
      isEmpty: this.snapshot?.state === "empty",
      canManage,
      canHarvest: !this.path.length && this.snapshot?.canHarvest === true,
      harvested: !this.path.length && this.snapshot?.harvested === true,
      rows,
      activePopover,
      breadcrumbs,
      hasBreadcrumbs: breadcrumbs.length > 1,
      hasRows: rows.length > 0,
      hasGridItems: rows.length > 0 || coinRows.length > 0,
      hasContents: snapshotRows.length > 0 || hasCoins,
      typeOptions: STORAGE_TYPE_OPTIONS.map((option) => ({ ...option, selected: option.value === this.typeFilter })),
      canClaimAll: !this.configure && (snapshotRows.some((row) => row.rowKind !== "journal") || hasCoins),
      claimAllPending: this.claimAllPending,
      gridColumns,
      coins,
      coinRows,
      coinsLabel: coinsLabel(coins),
      hasCoins,
      coinsExpanded: this.activeRowId === "__coins",
      configuration: {
        enabled: configurationEnabled,
        baseName: clean(this.snapshot?.baseName) || clean(this.snapshot?.name) || "Хранилище",
        canAddManualItems: configurationEnabled,
        template,
        templateAvailable,
        templateUnavailable: Boolean(template?.sourceUuid) && !templateAvailable,
        hasManualContentWithoutMix: (Array.isArray(this.snapshot?.manualRows) && this.snapshot.manualRows.length > 0
          || COIN_KEYS.some((key) => Number(this.snapshot?.manualCoins?.[key] ?? 0) > 0))
          && this.snapshot?.mixGeneratedLoot !== true,
        mixGeneratedLoot: this.snapshot?.mixGeneratedLoot === true,
        triggerActiveCount: Math.max(0, Math.trunc(Number(this.snapshot?.triggerActiveCount) || 0)),
        manualRows: configurationEnabled ? clone(this.snapshot?.manualRows ?? []) : [],
        canReset: configurationEnabled && ["opened", "empty"].includes(this.snapshot?.state),
        canSetTexture: configurationEnabled && hasTextureSet,
        displayMode: configurationEnabled && hasTextureSet ? clean(this.snapshot?.displayMode) : "",
        textureModes: configurationEnabled && hasTextureSet
          ? TEXTURE_MODES.map((entry) => ({
              ...entry,
              active: this.snapshot?.displayMode === entry.mode
            }))
          : []
      }
    };
  }

  async _onRender(context, options) {
    await super._onRender?.(context, options);
    this.#registerLiveHooks();
    this.renderListenersAbortController?.abort();
    this.renderListenersAbortController = new AbortController();
    const root = getAppElement(this);
    if (!root) return;
    const windowTitle = clean(context?.name) || this.title;
    const windowTitleElement = root.querySelector?.(".window-title");
    if (windowTitleElement) windowTitleElement.textContent = windowTitle;
    const listenerOptions = { signal: this.renderListenersAbortController.signal };
    root.addEventListener("click", (event) => this.#onClick(event), listenerOptions);
    root.addEventListener("change", (event) => this.#onStorageChange(event), listenerOptions);
    root.addEventListener("contextmenu", (event) => this.#onContextMenu(event), listenerOptions);
    root.addEventListener("drop", (event) => this.#onDrop(event), listenerOptions);
    root.addEventListener("dragstart", (event) => this.#onDragStart(event), listenerOptions);
    root.addEventListener("dragover", (event) => {
      if (this.#acceptsDropTarget(event) && hasStorageTransferType(event.dataTransfer)) {
        event.preventDefault();
      }
    }, listenerOptions);
    globalThis.document?.addEventListener?.("click", (event) => {
      if (!this.activeRowId || root.contains?.(event.target) || event.composedPath?.().includes(root)) return;
      if (this.rowPopover?.element?.contains(event.target) || event.composedPath?.().includes(this.rowPopover?.element)) return;
      this.activeRowId = "";
      void this.#renderCurrent();
    }, listenerOptions);
    const columns = context?.gridColumns ?? 3;
    root.style?.setProperty?.("--rm-storage-columns", String(columns));
    const viewportWidth = Math.max(320, Number(globalThis.innerWidth) || 1920);
    const width = this.configure ? 430 : Math.min(viewportWidth - 32, Math.max(286, (columns * 80) + 46));
    this.setPosition?.({ width });
    this.#syncRowPopover(root, listenerOptions);
    bindAnchoredTooltips(root, root.querySelectorAll?.(".rm-storage-item__icon[data-rm-tooltip]") ?? [], {
      signal: listenerOptions.signal,
      getText: target => this.activeRowId ? "" : target.dataset.rmTooltip
    });
    root.querySelector?.(".window-header")?.addEventListener?.("pointerdown", () => this.#detachAnchor(), listenerOptions);
    if (this.anchorRequested && !this.anchorDetached) {
      const schedule = globalThis.requestAnimationFrame ?? ((callback) => globalThis.setTimeout?.(callback, 0));
      schedule?.(() => this.repositionToToken());
    }
  }

  #syncRowPopover(root, listenerOptions) {
    const content = root.querySelector?.("[data-storage-popover]");
    if (!content || !this.activeRowId) {
      this.rowPopover?.close();
      return;
    }
    if (this.rowPopover?.ownerElement !== root) {
      this.rowPopover?.destroy();
      this.rowPopover = new AnchoredOverlay({
        ownerElement: root,
        resolveAnchor: () => Array.from(root.querySelectorAll(".rm-storage-item__icon[data-row-id]"))
          .find(element => element.dataset.rowId === this.activeRowId),
        onClose: () => {
          if (!this.activeRowId) return;
          this.activeRowId = "";
          for (const button of root.querySelectorAll(".rm-storage-item__icon[aria-expanded]")) {
            button.setAttribute("aria-expanded", "false");
          }
        }
      });
    }
    content.addEventListener("click", event => this.#onClick(event), listenerOptions);
    content.addEventListener("change", event => this.#onStorageChange(event), listenerOptions);
    this.rowPopover.show(content);
  }

  async #onStorageChange(event) {
    const input = event.target;
    if (input?.matches?.("[data-storage-type-filter]")) {
      this.typeFilter = input.value;
      this.activeRowId = "";
      await this.#renderCurrent();
      return;
    }
    if (input?.matches?.("[data-storage-broken]")) {
      const rowId = clean(input.dataset?.rowId);
      try {
        await this.moduleApi.setStorageRowBroken(this.tokenUuid, rowId, input.checked === true, this.#pathRequest());
        await this.#refresh();
      }
      catch (error) {
        console.error(`${MODULE_ID} | Storage broken-state update failed.`, error);
        globalThis.ui?.notifications?.error(error?.message ?? "Не удалось изменить состояние предмета.");
      }
      return;
    }
    if (!input?.matches?.("[data-storage-quantity]")) return;
    const rowId = clean(input.dataset?.rowId);
    const quantity = Number(input.value);
    try {
      await this.moduleApi.updateStorageRowQuantity(this.tokenUuid, rowId, quantity, this.#pathRequest());
      await this.#refresh();
    }
    catch (error) {
      console.error(`${MODULE_ID} | Storage quantity update failed.`, error);
      globalThis.ui?.notifications?.error(error?.message ?? "Не удалось изменить количество предмета.");
    }
  }

  requestTokenAnchor() {
    this.anchorRequested = true;
    this.anchorDetached = false;
  }

  async repositionToToken() {
    if (!this.anchorRequested || this.anchorDetached) return false;
    const document = await globalThis.fromUuid?.(this.tokenUuid);
    const root = getAppElement(this);
    const bounds = storageTokenViewportBounds(document?.object ?? document);
    if (!root || !bounds) return false;
    const rect = root.getBoundingClientRect?.() ?? { width: 430, height: 560 };
    const position = placeTokenOverlay({
      tokenBounds: bounds,
      overlaySize: rect,
      viewport: { width: globalThis.innerWidth, height: globalThis.innerHeight },
      gap: 14,
      margin: 16
    });
    this.setPosition?.({ left: position.left, top: position.top });
    root.classList?.add?.("is-token-anchored");
    root.dataset.anchorPlacement = position.placement;
    root.style?.setProperty?.("--rm-storage-pointer-left", `${position.pointerLeft}px`);
    return true;
  }

  #detachAnchor() {
    this.anchorDetached = true;
    this.anchorRequested = false;
    const root = getAppElement(this);
    root?.classList?.remove?.("is-token-anchored");
    if (root?.dataset) delete root.dataset.anchorPlacement;
  }

  #matchesToken(document) {
    return clean(document?.uuid ?? document?.document?.uuid) === this.tokenUuid;
  }

  #registerLiveHooks() {
    const Hooks = globalThis.Hooks;
    if (this.liveHookSubscriptions.length || typeof Hooks?.on !== "function") return;
    const subscribe = (name, callback) => {
      const id = Hooks.on(name, callback);
      this.liveHookSubscriptions.push({ name, id });
    };
    subscribe("updateToken", (token) => (
      this.#matchesToken(token) ? this.scheduleSnapshotRefresh() : undefined
    ));
    subscribe("updateSetting", setting => {
      if (setting.key === `${MODULE_ID}.creatureHarvestRecords` && this.snapshot?.canHarvest) this.scheduleSnapshotRefresh();
    });
    subscribe("deleteToken", (token) => (
      this.#matchesToken(token) ? this.close?.() : undefined
    ));
    subscribe(`${MODULE_ID}.storageUpdated`, (token) => (
      this.#matchesToken(token) ? this.scheduleSnapshotRefresh() : undefined
    ));
  }

  async _onClose(options) {
    this.prepareOpen({ characterTokenUuid: this.characterTokenUuid });
    this.rowPopover?.destroy();
    this.rowPopover = null;
    this.renderListenersAbortController?.abort();
    this.renderListenersAbortController = null;
    const Hooks = globalThis.Hooks;
    for (const { name, id } of this.liveHookSubscriptions.splice(0)) {
      Hooks?.off?.(name, id);
    }
    return super._onClose?.(options);
  }

  async scheduleSnapshotRefresh() {
    const request = ++this.snapshotRequest;
    const snapshot = await this.#requestSnapshot();
    if (request !== this.snapshotRequest) return false;
    this.snapshot = snapshot;
    await this.render({ force: true });
    return true;
  }

  async #renderCurrent() {
    await this.render({ force: true });
  }

  async #refresh() {
    await this.scheduleSnapshotRefresh();
  }

  #rowById(rowId) {
    return (this.snapshot?.rows ?? []).find((row) => clean(row?.rowId) === clean(rowId))
      ?? buildStorageCoinRow({ manualCoins: this.snapshot?.coins }, clean(rowId));
  }

  async #claimRow(rowId, destination) {
    const row = this.#rowById(rowId);
    if (!row) throw new Error("Предмет хранилища уже недоступен.");
    const available = isInventoryMaterialItemData(row.itemData) ? Number(row.quantity ?? readInventoryItemQuantity(row.itemData)) : Math.max(1, Math.trunc(Number(row.quantity ?? 1)) || 1);
    const quantity = await promptStorageTransferQuantity(available, { material: isInventoryMaterialItemData(row.itemData) });
    if (quantity === null) return false;
    return this.moduleApi.claimStorageRow(
      this.tokenUuid,
      rowId,
      destination,
      mutationId("storage-row"),
      { quantity, ...this.#pathRequest() }
    );
  }

  async #claimAll(destination) {
    return this.moduleApi.claimStorageAll(
      this.tokenUuid,
      destination,
      mutationId("storage-all"),
      this.#pathRequest()
    );
  }

  async #promptAndClaimAll() {
    if (this.claimAllPending) return null;
    this.claimAllPending = true;
    let result = null;
    try {
      await this.#renderCurrent();
      const destination = await promptStorageClaimAllDestination();
      if (!destination) return null;
      result = await this.#claimAll(destination);
      return result;
    }
    finally {
      this.claimAllPending = false;
      if (!result) await this.#renderCurrent();
    }
  }

  async #openContainer(rowId) {
    const row = this.#rowById(rowId);
    if (!row || row.rowKind !== "container" || !row.container) {
      throw new Error("Вложенный контейнер уже недоступен.");
    }
    const nextPath = [...this.path, clean(row.rowId)];
    if (!this.configure) {
      await this.moduleApi.openStorage(this.tokenUuid, { ...this.#pathRequest(), path: nextPath });
    }
    this.path = nextPath;
    this.pathNames.push(clean(row.name) || "Контейнер");
    this.activeRowId = "";
    this.typeFilter = "all";
    this.snapshot = null;
    await this.scheduleSnapshotRefresh();
  }

  async #openRowSource(rowId) {
    const row = this.#rowById(rowId);
    if (!row) throw new Error("Предмет хранилища уже недоступен.");
    if (row.rowKind === "journal") throw new Error("Запись журнала доступна только для чтения.");
    if (await openStorageRowItem(row)) return;
    const sourceId = clean(row.sourceId);
    if (sourceId.includes(".") && typeof globalThis.fromUuid === "function") {
      const document = await globalThis.fromUuid(sourceId);
      if (document?.sheet?.render) {
        await document.sheet.render(true);
        return;
      }
    }
    if (typeof this.moduleApi.openTradeEntry === "function" && sourceId) {
      await this.moduleApi.openTradeEntry(clean(row.sourceType), sourceId, clean(row.name));
      return;
    }
    throw new Error("Исходный документ предмета не найден.");
  }

  async #readJournal(rowId) {
    const row = this.#rowById(rowId);
    if (!row || row.rowKind !== "journal") throw new Error("Запись журнала уже недоступна.");
    const snapshot = await this.moduleApi.readStorageJournal(this.tokenUuid, rowId, this.#pathRequest());
    const recordMutationId = mutationId("storage-journal-record");
    await this.openStorageJournalViewer(snapshot, {
      onRecord: () => this.moduleApi.recordStorageJournal(
        this.tokenUuid,
        rowId,
        recordMutationId,
        this.#pathRequest()
      )
    });
    await this.#refresh();
  }

  async #onClick(event) {
    const control = event.target?.closest?.("[data-action]");
    if (!control) return;
    const action = clean(control.dataset.action);
    const rowId = clean(control.dataset.rowId);
    event.preventDefault?.();
    try {
      if (action === "storage-harvest") {
        await openCreatureHarvestingDialog(request => this.moduleApi.harvestStorage(this.tokenUuid, {
          ...request, characterTokenUuid: this.characterTokenUuid
        }));
        await this.#refresh();
        return;
      }
      if (action === "storage-close-popover") {
        if (this.rowPopover?.element) {
          this.rowPopover.close({ restoreFocus: true });
          return;
        }
        this.activeRowId = "";
        await this.#renderCurrent();
        return;
      }
      else if (action === "storage-toggle-row") {
        this.activeRowId = this.activeRowId === rowId ? "" : rowId;
        await this.#renderCurrent();
        return;
      }
      else if (action === "storage-toggle-coins") {
        this.activeRowId = this.activeRowId === rowId ? "" : rowId;
        await this.#renderCurrent();
        return;
      }
      else if (action === "storage-open-item") {
        await this.#openRowSource(rowId);
        return;
      }
      else if (action === "storage-read-journal") {
        await this.#readJournal(rowId);
        return;
      }
      else if (action === "storage-open-container") {
        await this.#openContainer(rowId);
        return;
      }
      else if (action === "storage-breadcrumb") {
        const index = Math.max(0, Math.trunc(Number(control.dataset.index) || 0));
        this.path = this.path.slice(0, index);
        this.pathNames = this.pathNames.slice(0, index);
        this.activeRowId = "";
        this.typeFilter = "all";
        this.snapshot = null;
        await this.scheduleSnapshotRefresh();
        return;
      }
      else if (action === "storage-claim-self" || action === "storage-claim-party") {
        const result = await this.#claimRow(rowId, action.endsWith("self") ? "self" : "party");
        if (!result) return;
        this.activeRowId = "";
        if (result.sourceDeleted === true) {
          await this.close?.();
          return;
        }
      }
      else if (action === "storage-claim-coins-self" || action === "storage-claim-coins-party") {
        const result = await this.moduleApi.claimStorageCoins(
          this.tokenUuid,
          action.endsWith("self") ? "self" : "party",
          mutationId("storage-coins"),
          { ...this.#pathRequest(), denomination: this.activeRowId.split(":")[1] }
        );
        if (result?.sourceDeleted === true) {
          await this.close?.();
          return;
        }
      }
      else if (action === "storage-claim-all") {
        const result = await this.#promptAndClaimAll();
        if (!result) return;
        this.activeRowId = "";
        if (result?.sourceDeleted === true) {
          await this.close?.();
          return;
        }
      }
      else if (action === "storage-save-config") {
        const form = control.closest("form");
        await this.moduleApi.configureStorageToken(this.tokenUuid, {
          baseName: clean(form?.elements?.baseName?.value),
          mixGeneratedLoot: form?.elements?.mixGeneratedLoot?.checked === true
        }, this.#pathRequest());
      }
      else if (action === "storage-clear-template") {
        await this.moduleApi.clearStorageLootgenTemplate(this.tokenUuid, {
          ...this.#pathRequest(),
          operationId: mutationId("storage-template-clear")
        });
      }
      else if (action === "storage-open-template") {
        const sourceUuid = clean(this.snapshot?.template?.sourceUuid);
        if (!sourceUuid) throw new Error("Исходный Item шаблона недоступен.");
        await this.moduleApi.openLootgenApp({ newWindow: true, templateUuid: sourceUuid });
        return;
      }
      else if (action === "storage-remove-manual-item") {
        await this.moduleApi.removeManualStorageItem(this.tokenUuid, rowId, this.#pathRequest());
      }
      else if (action === "storage-update-row") {
        const row = control.closest?.("[data-storage-row]");
        const quantity = Number(row?.querySelector?.("[data-storage-quantity]")?.value);
        await this.moduleApi.updateStorageRowQuantity(this.tokenUuid, rowId, quantity, this.#pathRequest());
      }
      else if (action === "storage-delete-row") {
        await this.moduleApi.deleteStorageRow(this.tokenUuid, rowId, this.#pathRequest());
        this.activeRowId = "";
      }
      else if (action === "storage-reset") {
        await this.moduleApi.resetStorageToken(this.tokenUuid, this.#pathRequest());
      }
      else if (action === "storage-open-trigger-editor") {
        await this.moduleApi.openStorageTriggerEditor(this.tokenUuid, this.#pathRequest());
        return;
      }
      else if (action === "storage-reset-triggers") {
        await this.moduleApi.resetStorageTriggerExecutions(this.tokenUuid, "", this.#pathRequest());
      }
      else if (action === "storage-set-texture") {
        await this.moduleApi.setStorageTextureMode(this.tokenUuid, clean(control.dataset.mode), this.#pathRequest());
      }
      else {
        return;
      }
      await this.#refresh();
    }
    catch (error) {
      console.error(`${MODULE_ID} | Storage action failed.`, error);
      if (["inventory-ingress-partial", "transfer-manual-review"].includes(clean(error?.code))) {
        Promise.resolve(this.#refresh()).catch((refreshError) => {
          console.error(`${MODULE_ID} | Storage refresh after partial transfer failed.`, refreshError);
        });
      }
      globalThis.ui?.notifications?.error(formatStorageTransferError(error));
    }
  }

  async #onContextMenu(event) {
    const control = event.target?.closest?.(
      "[data-action='storage-toggle-row'], [data-action='storage-open-container'], [data-action='storage-toggle-coins']"
    );
    if (!control) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    if (clean(control.dataset.action) === "storage-open-container") {
      const rowId = clean(control.dataset.rowId);
      this.activeRowId = this.activeRowId === rowId ? "" : rowId;
      await this.#renderCurrent();
      return;
    }
    await this.#onClick({ target: control });
  }

  #onDragStart(event) {
    const source = event.target?.closest?.("[data-storage-row-drag]");
    if (!source || !event.dataTransfer) return;
    const row = this.#rowById(clean(source.dataset.rowId));
    if (!row) return;
    const payload = buildStorageDragData({
      tokenUuid: this.tokenUuid,
      path: this.path,
      rowId: clean(row.rowId),
      quantity: isInventoryMaterialItemData(row.itemData) ? Number(row.quantity ?? readInventoryItemQuantity(row.itemData)) : Math.max(1, Math.trunc(Number(row.quantity ?? 1)) || 1)
    });
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", JSON.stringify(payload));
  }

  #acceptsDropTarget(event) {
    if (isEditableDropTarget(event?.target)) return false;
    return this.configure !== true
      || Boolean(event?.target?.closest?.("[data-storage-dropzone]"))
      || Boolean(event?.target?.closest?.("[data-storage-template-drop]"));
  }

  #acceptsDrop(event, data) {
    return this.#acceptsDropTarget(event) && isSupportedStorageWindowDrop(data);
  }

  async #onDrop(event) {
    const data = dragEventData(event);
    if (!this.#acceptsDrop(event, data)) return;
    event.preventDefault();
    try {
      if (this.configure && event?.target?.closest?.("[data-storage-template-drop]")) {
        const itemUuid = clean(data?.uuid ?? data?.itemUuid);
        if (!["Item", "ItemUUID"].includes(clean(data?.type)) || !itemUuid) {
          throw new Error("Перетащите Item шаблона Lootgen.");
        }
        await this.moduleApi.assignStorageLootgenTemplate(this.tokenUuid, itemUuid, {
          ...this.#pathRequest(),
          operationId: mutationId("storage-template-assign")
        });
        await this.#refresh();
        return;
      }
      const inspected = await this.moduleApi.inspectStorageDepositSource(data);
      const quantity = await promptStorageTransferQuantity(inspected.available, { material: inspected.material === true });
      if (quantity === null) return;
      await this.moduleApi.depositStorageItem(
        this.tokenUuid,
        inspected.source,
        quantity,
        mutationId("storage-window-deposit"),
        {
          ...this.#pathRequest(),
          ...(this.configure ? { administrative: true } : {})
        }
      );
      await this.#refresh();
    }
    catch (error) {
      console.error(`${MODULE_ID} | Failed to add a manual storage item.`, error);
      globalThis.ui?.notifications?.error(error?.message ?? "Не удалось добавить предмет.");
    }
  }
}
