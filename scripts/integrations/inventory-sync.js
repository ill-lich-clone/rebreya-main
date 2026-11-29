import { isInventoryMaterialItemData, readInventoryItemQuantity, inventoryMaterialQuantitiesMatch, captureInventoryItemQuantityState, buildInventoryItemQuantityRestorePatch, buildInventoryItemQuantityPatch, readInventoryItemUnitWeight, readInventoryItemUnitPrice } from "../data/inventory-material-quantity.js?v=1.4.377";
import { MODULE_ID } from "../constants.js";
import { isManagedPartyGroup } from "../data/group-context-service.js?v=1.5.90";
import { promptStorageTransferQuantity } from "../ui/storage-transfer-ui.js?v=1.5.10";
import {
  captureInventoryTransferIdentity,
  inventoryTransferIdentityMatches,
  SOCKET_EVENT_INVENTORY_SOURCE_DEPLETION_RESULT
} from "../data/inventory-service.js?v=1.6.21";

const PARTY_INVENTORY_TRANSFER_FLAG = "partyInventoryTransfer";
const DEFAULT_REFRESH_DEBOUNCE_MS = 0;
const TRANSFER_TTL_MS = 30_000;
const SOCKET_CHANNEL = `module.${MODULE_ID}`;

let hookRegistered = false;
let pendingTransfer = null;
let pendingTransferTimeout = null;
const pendingAcceptedTransfers = new Map();
const registeredSockets = new WeakSet();
const inventoryRefreshSchedules = new WeakMap();
const consumedSheetDrops = new Map();
let transferSequence = 0;

function cleanId(value) {
  return String(value ?? "").trim();
}

function isCurrentUserHook(userId) {
  const currentUserId = cleanId(globalThis.game?.user?.id);
  const hookUserId = cleanId(userId);
  return !hookUserId || !currentUserId || hookUserId === currentUserId;
}

function isCharacterItem(item) {
  const actor = item?.parent ?? item?.actor ?? null;
  return actor?.type === "character";
}

function itemUuidOf(item) {
  return cleanId(item?.uuid ?? item?.document?.uuid);
}

function itemQuantityOf(item) {
  return readInventoryItemQuantity(item?.toObject?.() ?? item);
}

function quantitiesMatch(left, right) {
  return inventoryMaterialQuantitiesMatch(Number(left), Number(right));
}

function transferFlagOf(item) {
  return item?.flags?.[MODULE_ID]?.[PARTY_INVENTORY_TRANSFER_FLAG]
    ?? item?.getFlag?.(MODULE_ID, PARTY_INVENTORY_TRANSFER_FLAG)
    ?? null;
}

function hasActiveGm() {
  const activeGm = globalThis.game?.users?.activeGM ?? null;
  return Boolean(activeGm?.id) && activeGm.active !== false;
}

function createTransferId() {
  const randomId = cleanId(globalThis.crypto?.randomUUID?.());
  if (randomId) {
    return `party-transfer:${randomId}`;
  }
  transferSequence += 1;
  return `party-transfer:${Date.now().toString(36)}:${transferSequence.toString(36)}`;
}

async function initializeDurabilityItem(item, moduleApi) {
  if (typeof moduleApi?.initializeItem === "function") {
    await moduleApi.initializeItem(item);
    return true;
  }
  if (typeof moduleApi?.durabilityService?.initializeItem === "function") {
    await moduleApi.durabilityService.initializeItem(item);
    return true;
  }
  return false;
}

async function resolveUuid(uuid) {
  if (typeof globalThis.fromUuid !== "function") {
    return undefined;
  }
  return globalThis.fromUuid(uuid);
}

function rememberAcceptedTransfer(item, result, moduleApi, transfer) {
  const transferId = cleanId(result?.transferId);
  const targetItemUuid = cleanId(result?.targetItemUuid) || itemUuidOf(item);
  const sourceItemUuid = cleanId(result?.sourceItemUuid);
  const targetReceipt = transfer?.targetReceipt ?? null;
  if (transferId !== cleanId(transfer?.transferId)
    || sourceItemUuid !== cleanId(transfer?.sourceItemUuid)
    || !targetItemUuid
    || cleanId(targetReceipt?.targetItemUuid) !== targetItemUuid
    || typeof targetReceipt?.created !== "boolean"
    || (result?.targetReceipt
      && JSON.stringify(result.targetReceipt) !== JSON.stringify(targetReceipt))) {
    return null;
  }
  const pending = {
    item,
    moduleApi,
    transferId,
    sourceItemUuid,
    targetItemUuid,
    targetReceipt: structuredClone(targetReceipt),
    userId: cleanId(globalThis.game?.user?.id),
    approved: false
  };
  pendingAcceptedTransfers.set(transferId, pending);
  return pending;
}

async function completeAcceptedTransfer(pending) {
  if (!pending || pendingAcceptedTransfers.get(pending.transferId) !== pending) {
    return false;
  }
  pendingAcceptedTransfers.delete(pending.transferId);
  try {
    await initializeDurabilityItem(pending.item, pending.moduleApi);
    return true;
  }
  catch (error) {
    pendingAcceptedTransfers.set(pending.transferId, pending);
    throw error;
  }
}

async function settleAcceptedTransfer(pending, { sourceDeleted = false } = {}) {
  if (!pending || pendingAcceptedTransfers.get(pending.transferId) !== pending) {
    return false;
  }
  if (sourceDeleted) {
    return completeAcceptedTransfer(pending);
  }
  const sourceItem = await resolveUuid(pending.sourceItemUuid);
  if (sourceItem === null) {
    return completeAcceptedTransfer(pending);
  }
  return false;
}

async function rollbackAcceptedTransfer(pending) {
  if (!pending || pendingAcceptedTransfers.get(pending.transferId) !== pending) {
    return false;
  }
  const sourceItem = await resolveUuid(pending.sourceItemUuid);
  if (sourceItem === null) {
    return completeAcceptedTransfer(pending);
  }
  if (sourceItem === undefined) {
    return false;
  }
  const receipt = pending.targetReceipt;
  const currentQuantity = itemQuantityOf(pending.item);
  if (receipt.afterQuantityState && JSON.stringify(captureInventoryItemQuantityState(pending.item?.toObject?.() ?? pending.item)) !== JSON.stringify(receipt.afterQuantityState)
    && (!receipt.beforeQuantityState || JSON.stringify(captureInventoryItemQuantityState(pending.item?.toObject?.() ?? pending.item)) !== JSON.stringify(receipt.beforeQuantityState))) return false;
  pendingAcceptedTransfers.delete(pending.transferId);
  try {
    if (receipt.created === true) {
      if (!quantitiesMatch(currentQuantity, receipt.afterQuantity) || typeof pending.item?.delete !== "function") {
        pendingAcceptedTransfers.set(pending.transferId, pending);
        return false;
      }
      await pending.item.delete();
    }
    else {
      if (quantitiesMatch(currentQuantity, receipt.beforeQuantity)) {
        return true;
      }
      if (!quantitiesMatch(currentQuantity, receipt.afterQuantity) || typeof pending.item?.update !== "function") {
        pendingAcceptedTransfers.set(pending.transferId, pending);
        return false;
      }
      await pending.item.update(receipt.beforeQuantityState ? buildInventoryItemQuantityRestorePatch(receipt.beforeQuantityState) : buildInventoryItemQuantityPatch(pending.item?.toObject?.() ?? pending.item, receipt.beforeQuantity));
    }
    return true;
  }
  catch (error) {
    if ((receipt.created === true && await resolveUuid(pending.targetItemUuid) === null)
      || (receipt.created === false && quantitiesMatch(itemQuantityOf(pending.item), receipt.beforeQuantity))) {
      return true;
    }
    pendingAcceptedTransfers.set(pending.transferId, pending);
    throw error;
  }
}

function pendingForSocketResult(message) {
  const transferId = cleanId(message?.transferId);
  const sourceItemUuid = cleanId(message?.sourceItemUuid);
  const targetItemUuid = cleanId(message?.targetItemUuid);
  if (!transferId || !sourceItemUuid || !targetItemUuid) {
    return null;
  }
  const pending = pendingAcceptedTransfers.get(transferId) ?? null;
  const currentUserId = cleanId(globalThis.game?.user?.id);
  if (!pending
    || pending.sourceItemUuid !== sourceItemUuid
    || pending.targetItemUuid !== targetItemUuid
    || (currentUserId && pending.userId !== currentUserId)) {
    return null;
  }
  return pending;
}

async function handleSourceDepletionResult(message) {
  if (message?.type !== SOCKET_EVENT_INVENTORY_SOURCE_DEPLETION_RESULT) {
    return false;
  }
  const currentUserId = cleanId(globalThis.game?.user?.id);
  if (cleanId(message?.forUserId) !== currentUserId) {
    return false;
  }
  const pending = pendingForSocketResult(message);
  if (!pending) {
    return false;
  }
  if (message.ok === true) {
    pending.approved = true;
    return settleAcceptedTransfer(pending);
  }
  if (cleanId(message?.inventoryTransferMode) === "simple"
    && cleanId(message?.code) === "transfer-manual-review") {
    pendingAcceptedTransfers.delete(pending.transferId);
    return false;
  }
  return rollbackAcceptedTransfer(pending);
}

function registerSourceDepletionSocket() {
  const socket = globalThis.game?.socket;
  if (!socket || typeof socket.on !== "function" || registeredSockets.has(socket)) {
    return false;
  }
  registeredSockets.add(socket);
  socket.on(SOCKET_CHANNEL, (message) => {
    handleSourceDepletionResult(message).catch((error) => {
      console.error(`${MODULE_ID} | Failed to settle party inventory transfer.`, error);
    });
  });
  return true;
}

function clearPendingTransfer() {
  pendingTransfer = null;
  if (pendingTransferTimeout) {
    globalThis.clearTimeout?.(pendingTransferTimeout);
    pendingTransferTimeout = null;
  }
}

export function buildPartyInventoryItemDragData(sourceItemUuid, sourceItem = globalThis.fromUuidSync?.(sourceItemUuid)) {
  const safeSourceItemUuid = cleanId(sourceItemUuid);
  const expectedIdentity = captureInventoryTransferIdentity(sourceItem);
  const expectedQuantity = itemQuantityOf(sourceItem);
  if (!hasActiveGm()) {
    throw new Error("Party inventory transfer requires an active GM.");
  }
  if (!safeSourceItemUuid || !expectedIdentity || expectedQuantity <= 0) {
    throw new Error("Party inventory drag requires a captured source identity and quantity.");
  }
  const transferId = createTransferId();
  pendingTransfer = {
    transferId,
    sourceItemUuid: safeSourceItemUuid,
    expectedIdentity,
    expectedQuantity,
    userId: cleanId(globalThis.game?.user?.id),
    expiresAt: Date.now() + TRANSFER_TTL_MS
  };
  if (pendingTransferTimeout) {
    globalThis.clearTimeout?.(pendingTransferTimeout);
  }
  pendingTransferTimeout = globalThis.setTimeout?.(clearPendingTransfer, TRANSFER_TTL_MS) ?? null;

  return {
    type: "Item",
    uuid: safeSourceItemUuid,
    flags: {
      [MODULE_ID]: {
        [PARTY_INVENTORY_TRANSFER_FLAG]: {
          sourceItemUuid: safeSourceItemUuid,
          transferId,
          expectedIdentity: structuredClone(expectedIdentity),
          expectedQuantity
        }
      }
    }
  };
}

function getPendingTransfer(item, event = {}) {
  const itemTransfer = transferFlagOf(event?.changes) ?? transferFlagOf(item);
  const candidate = pendingTransfer;
  const transferId = cleanId(candidate?.transferId);
  const sourceItemUuid = cleanId(candidate?.sourceItemUuid);
  const expectedIdentity = candidate?.expectedIdentity ?? null;
  const expectedQuantity = Number(candidate?.expectedQuantity);
  if (!transferId
    || !sourceItemUuid
    || !expectedIdentity
    || !Number.isFinite(expectedQuantity)
    || expectedQuantity <= 0) {
    return null;
  }

  if (pendingTransfer && pendingTransfer.expiresAt < Date.now()) {
    clearPendingTransfer();
    return null;
  }
  const currentUserId = cleanId(globalThis.game?.user?.id);
  if (currentUserId && cleanId(candidate?.userId) !== currentUserId) {
    return null;
  }

  if (itemTransfer && (cleanId(itemTransfer.transferId) !== transferId
    || cleanId(itemTransfer.sourceItemUuid) !== sourceItemUuid)) {
    return null;
  }
  const targetItemUuid = itemUuidOf(item);
  if (!targetItemUuid || !inventoryTransferIdentityMatches(item, expectedIdentity)) {
    return null;
  }

  const afterQuantity = itemQuantityOf(item);
  const created = event?.eventType !== "updateItem";
  const changedQuantity = event?.changes?.["system.quantity"]
    ?? event?.changes?.system?.quantity;
  if (created) {
    if (!quantitiesMatch(afterQuantity, expectedQuantity)) {
      return null;
    }
  }
  else if (changedQuantity === undefined
    || !quantitiesMatch(changedQuantity, isInventoryMaterialItemData(item?.toObject?.() ?? item) ? item.system.quantity : afterQuantity)
    || afterQuantity <= expectedQuantity) {
    return null;
  }

  const beforeQuantity = created ? 0 : Number((afterQuantity - expectedQuantity).toFixed(12));

  return {
    transferId,
    sourceItemUuid,
    targetItemUuid,
    expectedIdentity: structuredClone(expectedIdentity),
    expectedQuantity,
    targetReceipt: {
      targetItemUuid,
      created,
      beforeQuantity,
      afterQuantity,
      delta: expectedQuantity,
      ...(isInventoryMaterialItemData(item?.toObject?.() ?? item) ? { afterQuantityState: captureInventoryItemQuantityState(item?.toObject?.() ?? item) } : {}),
      ...(candidate.beforeQuantityState ? { beforeQuantityState: candidate.beforeQuantityState } : {})
    }
  };
}

export async function handleAcceptedPartyInventoryItem(item, _options = {}, userId = "", moduleApi = globalThis.game?.rebreyaMain) {
  if (!isCurrentUserHook(userId) || !isCharacterItem(item)) {
    return false;
  }

  const transfer = getPendingTransfer(item, _options);
  if (!transfer) {
    return false;
  }

  clearPendingTransfer();
  const operation = async () => {
    const pending = rememberAcceptedTransfer(item, {
      transferId: transfer.transferId,
      sourceItemUuid: transfer.sourceItemUuid,
      targetItemUuid: transfer.targetItemUuid,
      targetReceipt: transfer.targetReceipt
    }, moduleApi, transfer);
    let result;
    try {
      result = await moduleApi?.inventoryService?.handleAcceptedPartyInventoryItem?.(item, transfer);
    }
    catch (error) {
      if (error?.code === "source-debit-failed") {
        let rolledBack = false;
        let rollbackError = null;
        try {
          rolledBack = await rollbackAcceptedTransfer(pending);
        }
        catch (caughtRollbackError) {
          rollbackError = caughtRollbackError;
        }
        if (!rolledBack) {
          if (pending) pendingAcceptedTransfers.delete(pending.transferId);
          const manualError = new Error("Native inventory transfer target requires manual review after source debit failure.");
          manualError.code = "transfer-manual-review";
          manualError.inventoryTransferMode = "simple";
          manualError.sourceItemUuid = transfer.sourceItemUuid;
          manualError.targetItemUuid = transfer.targetItemUuid;
          manualError.sourceActorId = cleanId(error?.sourceActorId);
          manualError.targetActorId = cleanId(error?.targetActorId);
          manualError.debitError = cleanId(error?.message);
          if (rollbackError) manualError.rollbackError = cleanId(rollbackError?.message);
          throw manualError;
        }
      }
      else if (pending) {
        pendingAcceptedTransfers.delete(pending.transferId);
      }
      throw error;
    }
    if (result?.handled) {
      // The receipt was registered before dispatch so a synchronous GM result cannot race it.
      if (result.requested === true) {
        await settleAcceptedTransfer(pending);
      }
      else {
        if (pending) await completeAcceptedTransfer(pending);
        else await initializeDurabilityItem(item, moduleApi);
      }
    }
    else if (pending) {
      pendingAcceptedTransfers.delete(pending.transferId);
    }
    return result;
  };
  const result = typeof moduleApi?.runInventoryMutation === "function"
    ? await moduleApi.runInventoryMutation(operation, {
      actorIdsFromResult: (outcome, error) => [
        outcome?.actorId ?? error?.sourceActorId,
        outcome?.targetActorId ?? error?.targetActorId
      ]
    })
    : await operation();
  if (result?.handled) {
    if (typeof moduleApi?.runInventoryMutation !== "function") {
      let refreshTask;
      try {
        refreshTask = Promise.resolve(moduleApi?.refreshInventoryViews?.({
          actorIds: [result.actorId, result.targetActorId]
        }));
      }
      catch (error) {
        refreshTask = Promise.reject(error);
      }
      if (result?.inventoryTransferMode === "simple") {
        Promise.resolve(refreshTask).catch((error) => {
          console.error(`${MODULE_ID} | Deferred inventory refresh failed.`, error);
          globalThis.ui?.notifications?.warn?.(
            "Инвентарь изменён, но интерфейс не удалось обновить автоматически."
          );
        });
      }
      else {
        await refreshTask;
      }
    }
    return true;
  }

  return false;
}

function isInventoryRelevantItem(item) {
  const actor = item?.parent ?? item?.actor ?? null;
  return actor?.type === "character" || actor?.type === "group";
}

const INVENTORY_NEUTRAL_ACTOR_PATHS = ["system.attributes.hp", `flags.${MODULE_ID}.reactionState`, "_stats", "_id"];

function isInventoryNeutralActorChange(change, path = "") {
  if (INVENTORY_NEUTRAL_ACTOR_PATHS.some(prefix => path === prefix || path.startsWith(`${prefix}.`))) return true;
  if (!change || typeof change !== "object" || Array.isArray(change)) return false;
  const entries = Object.entries(change);
  return entries.length > 0 && entries.every(([key, value]) => (
    isInventoryNeutralActorChange(value, path ? `${path}.${key}` : key)
  ));
}

function isInventoryRelevantActor(actor) {
  return actor?.type === "character" || actor?.type === "group";
}

function inventoryActorIdOf(document) {
  const actor = document?.type === "character" || document?.type === "group"
    ? document
    : document?.parent ?? document?.actor ?? null;
  return cleanId(actor?.id);
}

function inventoryActorReference(document) {
  const actor = document?.type === "character" || document?.type === "group"
    ? document : document?.parent ?? document?.actor ?? null;
  const uuid = String(actor?.uuid ?? "").trim();
  return uuid.startsWith("Scene.")
    ? { actorIds: [], actorUuids: [uuid] }
    : { actorIds: [inventoryActorIdOf(document)], actorUuids: [] };
}

function scheduleInventoryRefresh(moduleApi, { actorIds, actorUuids }, debounceMs, refreshActorSheets) {
  if (!moduleApi) {
    return Promise.resolve(false);
  }

  let schedule = inventoryRefreshSchedules.get(moduleApi);
  if (!schedule) {
    schedule = {
      actorIds: new Set(),
      actorUuids: new Set(),
      sheetActorIds: new Set(),
      sheetActorUuids: new Set(),
      timeout: null,
      waiters: []
    };
    inventoryRefreshSchedules.set(moduleApi, schedule);
  }

  for (const id of actorIds) {
    if (!id) continue;
    schedule.actorIds.add(id);
    if (refreshActorSheets) schedule.sheetActorIds.add(id);
  }
  for (const uuid of actorUuids) {
    if (!uuid) continue;
    schedule.actorUuids.add(uuid);
    if (refreshActorSheets) schedule.sheetActorUuids.add(uuid);
  }
  const completion = new Promise((resolve, reject) => {
    schedule.waiters.push({ resolve, reject });
  });
  if (schedule.timeout !== null) {
    globalThis.clearTimeout?.(schedule.timeout);
  }

  const flush = async () => {
    schedule.timeout = null;
    const pendingActorIds = Array.from(schedule.actorIds);
    const pendingActorUuids = Array.from(schedule.actorUuids);
    const sheetActorIds = Array.from(schedule.sheetActorIds);
    const sheetActorUuids = Array.from(schedule.sheetActorUuids);
    const waiters = schedule.waiters.splice(0);
    schedule.actorIds.clear();
    schedule.actorUuids.clear();
    schedule.sheetActorIds.clear();
    schedule.sheetActorUuids.clear();
    try {
      await moduleApi.refreshInventoryViews?.({
        actorIds: pendingActorIds,
        ...(pendingActorUuids.length ? { actorUuids: pendingActorUuids } : {}),
        sheetActorIds,
        sheetActorUuids
      });
      waiters.forEach(({ resolve }) => resolve(true));
    }
    catch (error) {
      waiters.forEach(({ reject }) => reject(error));
    }
  };
  if (typeof globalThis.setTimeout === "function") {
    schedule.timeout = globalThis.setTimeout(() => {
      void flush();
    }, Math.max(0, debounceMs));
  }
  else {
    void flush();
  }
  return completion;
}

function handlePartyInventorySheetDrop(actor, _sheet, data, moduleApi) {
  const transfer = data?.flags?.[MODULE_ID]?.[PARTY_INVENTORY_TRANSFER_FLAG];
  if (actor?.type !== "character" || actor.isToken === true || data?.type !== "Item"
    || !cleanId(transfer?.transferId) || transfer.sourceItemUuid !== data.uuid) return;
  const transferId = cleanId(transfer.transferId);
  if (consumedSheetDrops.has(transferId)) return false;
  if (pendingTransfer?.transferId === transferId) clearPendingTransfer();
  const operation = Promise.resolve().then(async () => {
    const source = globalThis.fromUuidSync?.(data.uuid) ?? await globalThis.fromUuid?.(data.uuid);
    if (!source || !isManagedPartyGroup(source.parent)) throw new Error("Исходный групповой предмет недоступен.");
    if (actor.isOwner !== true && globalThis.game?.user?.isGM !== true) throw new Error("Нет прав на персонажа назначения.");
    const expectedSourceQuantity = itemQuantityOf(source);
    const quantity = await promptStorageTransferQuantity(expectedSourceQuantity, {
      material: isInventoryMaterialItemData(source.toObject?.() ?? source)
    });
    if (quantity === null) return;
    await moduleApi.takeInventoryItemToCharacter(source.id, {
      actorId: actor.id, groupActorId: source.parent.id, quantity,
      expectedSourceQuantity, mutationId: transferId
    });
  }).catch(error => {
    console.error(`${MODULE_ID} | Failed to transfer party inventory drop.`, error);
    globalThis.ui?.notifications?.error?.(error.message || "Не удалось перенести предмет персонажу.");
  });
  consumedSheetDrops.set(transferId, operation);
  if (consumedSheetDrops.size > 256) consumedSheetDrops.delete(consumedSheetDrops.keys().next().value);
  return false;
}

export function registerInventorySyncHooks(moduleApi, { Hooks = globalThis.Hooks, debounceMs = DEFAULT_REFRESH_DEBOUNCE_MS, force = false } = {}) {
  if ((!force && hookRegistered) || typeof Hooks?.on !== "function") {
    return false;
  }

  hookRegistered = true;
  registerSourceDepletionSocket();
  Hooks.on("dropActorSheetData", (actor, sheet, data) => handlePartyInventorySheetDrop(actor, sheet, data, moduleApi));
  Hooks.on("preUpdateItem", (item, changes, options, userId) => {
    if (!isCurrentUserHook(userId) || !isCharacterItem(item) || !pendingTransfer || pendingTransfer.expiresAt < Date.now()) return;
    const data = item?.toObject?.() ?? item;
    const source = globalThis.fromUuidSync?.(pendingTransfer.sourceItemUuid);
    const sourceData = source?.toObject?.() ?? source;
    if (!isInventoryMaterialItemData(data) || !sourceData || !inventoryTransferIdentityMatches(item, pendingTransfer.expectedIdentity)) return;
    const changedCount = changes?.["system.quantity"] ?? changes?.system?.quantity;
    if (changedCount === undefined || Number(changedCount) !== Number(data.system.quantity) + Number(sourceData.system?.quantity)) return;
    if (readInventoryItemUnitWeight(data) !== readInventoryItemUnitWeight(sourceData)
      || JSON.stringify(readInventoryItemUnitPrice(data)) !== JSON.stringify(readInventoryItemUnitPrice(sourceData))) return false;
    pendingTransfer.beforeQuantityState = captureInventoryItemQuantityState(data);
    Object.assign(changes, buildInventoryItemQuantityPatch(data, Number((itemQuantityOf(item) + pendingTransfer.expectedQuantity).toFixed(12))));
  });
  const onItemChange = async (item, changes = {}, options = {}, userId = "") => {
    const handledTransfer = await handleAcceptedPartyInventoryItem(item, {
      eventType: "updateItem",
      changes,
      options
    }, userId, moduleApi);
    if (!handledTransfer && isInventoryRelevantItem(item)) {
      await scheduleInventoryRefresh(moduleApi, inventoryActorReference(item), debounceMs, options.render === false);
    }
  };
  const onItemCreate = async (item, options = {}, userId = "") => {
    const handledTransfer = await handleAcceptedPartyInventoryItem(item, {
      eventType: "createItem",
      options
    }, userId, moduleApi);
    if (!handledTransfer && isCurrentUserHook(userId) && item?.parent?.type) {
      await initializeDurabilityItem(item, moduleApi);
    }
    if (!handledTransfer && isInventoryRelevantItem(item)) {
      await scheduleInventoryRefresh(moduleApi, inventoryActorReference(item), debounceMs, options.render === false);
    }
    return handledTransfer;
  };
  const onActorChange = async (actor, options) => {
    if (isInventoryRelevantActor(actor)) {
      await scheduleInventoryRefresh(moduleApi, inventoryActorReference(actor), debounceMs, options?.render === false);
    }
  };

  Hooks.on("createItem", (item, options, userId) => {
    onItemCreate(item, options, userId).catch((error) => {
      console.error(`${MODULE_ID} | Failed to process created inventory item.`, error);
    });
  });
  Hooks.on("updateItem", (item, changes, options, userId) => {
    onItemChange(item, changes, options, userId).catch((error) => {
      console.error(`${MODULE_ID} | Failed to process updated inventory item.`, error);
    });
  });
  Hooks.on("deleteItem", (item, options) => {
    const deletedItemUuid = itemUuidOf(item);
    const matching = [...pendingAcceptedTransfers.values()].filter(
      (entry) => entry.sourceItemUuid === deletedItemUuid
    );
    const pending = matching.length === 1
      ? matching
      : matching.filter((entry) => entry.approved === true);
    Promise.all(pending.map((entry) => settleAcceptedTransfer(entry, { sourceDeleted: true })))
      .then(() => onActorChange(item?.parent ?? item?.actor ?? null, options))
      .catch((error) => {
        console.error(`${MODULE_ID} | Failed to refresh inventory after item deletion.`, error);
      });
  });
  Hooks.on("updateActor", (actor, changes = {}, options) => {
    if (isInventoryNeutralActorChange(changes)) return;
    onActorChange(actor, options).catch((error) => {
      console.error(`${MODULE_ID} | Failed to refresh inventory after actor update.`, error);
    });
  });

  return true;
}
