import { consumeTreatWoundsKitOnce } from "../application/treat-wounds-kit-consumption.js?v=1.4.372";
import { getAlchemyAspectKind } from "./alchemy-aspects.js";
import { getRebreyaCraftToolFamily } from "./rebreya-tool-proficiencies.js?v=1.6.29";
import { preserveItemSourceUuid } from "./item-source-reference.js?v=1.4.377";
import { getEquipmentSize, isEquipmentSize } from "./equipment-size-rules.js?v=1.4.393";
import {
  isInventoryMaterialItemData, readInventoryItemQuantity, readInventoryItemUnitWeight,
  readInventoryItemUnitPrice, withInventoryItemQuantity, buildInventoryItemQuantityPatch,
  inventoryMaterialQuantitiesMatch, captureInventoryItemQuantityState, buildInventoryItemQuantityRestorePatch
} from "./inventory-material-quantity.js?v=1.4.377";
import { ItemInstanceWorkflow, itemInstanceFingerprint } from "../application/item-instance-workflow.js?v=1.5.105";
import { planItemInstanceMutation } from "./item-instance-rules.js?v=1.4.379";
import { RUNTIME_ITEM_GRAPH_FLAG, captureRuntimeItemGraph, buildRuntimeGraphDocuments, materializeRuntimeItemGraph, runtimeItemGraphMatchesSource, deleteRuntimeItemGraph, rollbackRuntimeItemGraph } from "./runtime-item-graph.js?v=1.5.66";
import { INVENTORY_GRAPH_TRANSFER_KIND, isInventoryGraphItem, transferInventoryGraph, transferInventoryGraphNative } from "../application/inventory-graph-transfer.js?v=1.5.18";
import { readLootgenPreparedComposition } from "./lootgen-prepared-item.js?v=1.4.396";
import { ItemInstanceDocuments } from "../infrastructure/foundry/item-instance-documents.js?v=1.5.10";
import {
  DOWNTIME_ITEM_TYPE,
  ENERGY_BASE_DAYS,
  ENERGY_MIN_DAYS,
  GEAR_COMPENDIUM_NAME,
  LOOTGEN_TEMPLATE_ITEM_TYPE,
  MAGIC_ITEMS_COMPENDIUM_NAME,
  MATERIALS_COMPENDIUM_NAME,
  MODULE_ID,
  REBREYA_TOOLS,
  SETTINGS_KEYS
} from "../constants.js";
import {
  GROUP_CONTEXT_ERRORS,
  getGroupMemberActors,
  isManagedPartyGroup,
  normalizeGroupSupplyCoverage,
  normalizeGroupTransportState,
  resolveGroupMemberActor
} from "./group-context-service.js?v=1.5.90";
import { DurableMutationJournal } from "../application/durable-mutation-journal.js?v=1.6.40";
import { WorldMutationCoordinator } from "../application/world-mutation-coordinator.js";
import { finiteNumber as toNumber } from "../shared/foundry-values.js";
import { buildActorInventoryWeightSnapshot, buildInventoryStorageProfile } from "./inventory-weight.js?v=1.5.94";
import { buildDurabilitySignature, isDurabilityEligible } from "./durability-rules.js?v=1.4.195-storage-row-broken";
import {
  getInventoryDismantleBlockReason,
  resolveInventoryDismantleMinimumQuantity,
  resolveInventoryDismantleOutputs
} from "./inventory-ingress-descriptor.js?v=1.4.396";
import {
  InventoryIngressRuleError,
  findInventoryIngressRuleConflicts,
  normalizeInventoryIngressRule,
  normalizeInventoryIngressRuleState
} from "./inventory-ingress-rules.js";
import { applyLootgenRowDurability } from "./lootgen-durability.js?v=1.4.154-corpse-storage-broken-name";
import { applyLootgenNarrativeVariant, hasLootgenNarrative } from "./lootgen-narrative-catalog.js?v=1.4.396";
import { formatDurabilityItemName } from "./durability-item-presentation.js?v=1.4.200-storage-broken-presentation";
import { isJournalRecordItem } from "./journal-record-item.js?v=1.4.217-journal-record-items";
import { isImplantItem } from "./implant-service.js?v=1.6.27";
import {
  buildTransportFuelInventorySnapshot,
  normalizeTransportFuelSelector
} from "./transport-fuel-item.js?v=1.4.377";
import {
  normalizeTransportFuelConsumption,
  resolveTransportFuelConsumption
} from "./transport-fuel-consumption.js";
import {
  INVENTORY_FOLDER_STATE_VERSION,
  InventoryFolderStateError,
  createInventoryFolder as createInventoryFolderState,
  deleteInventoryFolder as deleteInventoryFolderState,
  itemMatchesType,
  moveInventoryFolder as moveInventoryFolderState,
  moveInventoryItemToFolder as moveInventoryItemToFolderState,
  normalizeExpandedFolderIds,
  normalizePinnedFolderIds,
  normalizeInventoryFolderState,
  selectInventoryFolderItemIds,
  setInventoryFolderColor as setInventoryFolderColorState,
  renameInventoryFolder as renameInventoryFolderState
} from "./inventory-folder-tree.js?v=1.6.1";
import {
  appendInventoryAcquisitionEntry,
  readInventoryAcquisitionHistory,
  writeInventoryAcquisitionHistory
} from "./inventory-acquisition-history.js?v=1.4.318";
import { resolveGearItemIcon } from "./gear-icon-resolver.js?v=1.4.327";

const SOCKET_CHANNEL = `module.${MODULE_ID}`;
export const SOCKET_EVENT_INVENTORY_IMPORT_REQUEST = "inventory-import-request";
export const SOCKET_EVENT_INVENTORY_IMPORT_RESULT = "inventory-import-result";
export const SOCKET_EVENT_INVENTORY_SOURCE_DEPLETION_REQUEST = "inventory-source-depletion-request";
export const SOCKET_EVENT_INVENTORY_SOURCE_DEPLETION_RESULT = "inventory-source-depletion-result";
export const SOCKET_EVENT_INVENTORY_ITEM_ACTION_REQUEST = "inventory-item-action-request";
export const SOCKET_EVENT_INVENTORY_ITEM_ACTION_RESULT = "inventory-item-action-result";
export const INVENTORY_TAKE_COMMAND = "inventory.take";
export const INVENTORY_SALE_COMMAND = "inventory.sale";
export const INVENTORY_DISMANTLE_COMMAND = "inventory.dismantle";
export const INVENTORY_IMPORT_COMMAND = "inventory.import";
export const INVENTORY_CURRENCY_UPDATE_COMMAND = "inventory.currency.update";
export const INVENTORY_CURRENCY_CONVERT_COMMAND = "inventory.currency.convert";
export const INVENTORY_FOLDER_CREATE_COMMAND = "inventory.folder.create";
export const INVENTORY_FOLDER_COLOR_COMMAND = "inventory.folder.set-color";
export const INVENTORY_FOLDER_RENAME_COMMAND = "inventory.folder.rename";
export const INVENTORY_FOLDER_MOVE_COMMAND = "inventory.folder.move";
export const INVENTORY_FOLDER_DELETE_COMMAND = "inventory.folder.delete";
export const INVENTORY_FOLDER_BATCH_COMMAND = "inventory.folder.batch";
export const INVENTORY_ITEM_FOLDER_MOVE_COMMAND = "inventory.item.folder.move";
export const INVENTORY_ITEM_QUANTITY_COMMAND = "inventory.item.quantity.update";
export const INVENTORY_INGRESS_RULE_CREATE_COMMAND = "inventory.ingress-rule.create";
export const INVENTORY_INGRESS_RULE_UPDATE_COMMAND = "inventory.ingress-rule.update";
export const INVENTORY_INGRESS_RULE_DELETE_COMMAND = "inventory.ingress-rule.delete";
export const GROUP_TRANSPORT_REPLACE_STATE_COMMAND = "group.transport.replaceState";
const INVENTORY_FOLDER_UI_FLAG = "inventoryFolderUi";
const INVENTORY_FOLDER_UI_STATE_VERSION = 2;
const DEFAULT_PARTY_ACTOR_NAME = "Инвентарь группы Rebreya";
const DEFAULT_PARTY_ACTOR_IMAGE = "icons/svg/item-bag.svg";
const LOOTGEN_CHAT_ACTOR_NAME = "Лут Rebreya";
const FOOD_ITEM_NAME = "Еда";
const WATER_ITEM_NAME = "Галлоны воды";
const WATER_LB_PER_GALLON = 8;
const FOOD_SUPPLY_ICON = "icons/consumables/food/berries-ration-round-red.webp";
const WATER_SUPPLY_ICON = "icons/sundries/survival/waterskin-leather-brown.webp";
const RATION_ITEM_NAME_WORDS = new Set(["ration", "rations", "паек", "пайки", "рацион", "рационы"]);
const DEFAULT_CAPACITY_MULTIPLIER = 15;
const DEFAULT_TRAVEL_SPEED_MPH = 3;
const COIN_LABELS = {
  pp: "пм",
  gp: "зм",
  sp: "см",
  cp: "мм"
};

const CURRENCY_MULTIPLIERS = {
  pp: 1000,
  gp: 100,
  sp: 10,
  cp: 1
};

const REBREYA_TOOL_IDS = new Set(REBREYA_TOOLS.map((tool) => tool.id));
const REBREYA_TOOL_LABEL_BY_ID = new Map(REBREYA_TOOLS.map((tool) => [tool.id, tool.label]));
const REBREYA_TOOL_ID_BY_LABEL = new Map(REBREYA_TOOLS.map((tool) => [normalizeText(tool.label), tool.id]));
const GROUP_CONTEXT_FALLBACK_ERRORS = new Set([
  GROUP_CONTEXT_ERRORS.GM_NO_ACTIVE_GROUP,
  GROUP_CONTEXT_ERRORS.PLAYER_NO_GROUP
]);
const NATIVE_GROUP_MEMBERSHIP_MESSAGE = "Состав группы управляется листом dnd5e группы. Откройте лист группы, чтобы добавить или удалить участников.";
const INVENTORY_MUTATION_FLAG = "inventoryMutation";
const CRAFT_QUANTITY_PRECISION = 5;
const CRAFT_EXECUTION_CONTEXT_ERRORS = new WeakSet();
const LEGACY_REBREYA_TOOL_LABEL_ALIASES = [
  ["Воровские", "thieves"],
  ["Алхимические", "alchemy"],
  ["Кузнеца", "smith"],
  ["Каллиграфа", "calligrapher"],
  ["Поддельщика", "forgery"],
  ["Гримёра", "disguise"],
  ["Художественные", "artisan"],
  ["Исследователя", "investigator"],
  ["Жестянщика", "tinker"],
  ["Камнелома", "mason"],
  ["Каменолома", "mason"],
  ["Кожедела", "leatherworker"],
  ["Пивовара", "brewer"],
  ["Деревянщика", "woodcarver"],
  ["Повара", "cook"],
  ["Ювелира", "jeweler"]
];
REBREYA_TOOL_ID_BY_LABEL.set(normalizeText("Камнелома"), "mason");
REBREYA_TOOL_ID_BY_LABEL.set(normalizeText("Каменолома"), "mason");
for (const [legacyLabel, toolId] of LEGACY_REBREYA_TOOL_LABEL_ALIASES) {
  REBREYA_TOOL_ID_BY_LABEL.set(normalizeText(legacyLabel), toolId);
}

const PARTY_ROLE_DEFAULTS = {
  member: {
    role: "member",
    foodPerDay: 1,
    waterGalPerDay: 1
  },
  mount: {
    role: "mount",
    foodPerDay: 4,
    waterGalPerDay: 4
  },
  transport: {
    role: "transport",
    foodPerDay: 0,
    waterGalPerDay: 0
  }
};

function roundNumber(value, precision = 2) {
  const factor = 10 ** precision;
  return Math.round((toNumber(value, 0) + Number.EPSILON) * factor) / factor;
}

function isBlankNumberInput(value) {
  return value === null || value === undefined || String(value).trim() === "";
}

function parseNullableInteger(value, { min = null } = {}) {
  if (isBlankNumberInput(value)) {
    return null;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return null;
  }

  const normalized = Math.floor(parsed);
  return min === null ? normalized : Math.max(min, normalized);
}

function parseNullableDecimal(value, { min = null, precision = 2 } = {}) {
  if (isBlankNumberInput(value)) {
    return null;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return null;
  }

  const normalized = roundNumber(parsed, precision);
  return min === null ? normalized : Math.max(min, normalized);
}

function normalizeText(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/['\u2019\u2018\u02BC\u02B9\u2032"\u201C\u201D\u00AB\u00BB]/gu, "")
    .replace(/\s+/gu, " ");
}

function cleanId(value) {
  return String(value ?? "").trim();
}

function normalizeInventoryFolderTarget(value) {
  if (value === null || value === undefined) return null;
  const folderId = cleanId(value);
  if (!folderId) {
    throw new Error("Inventory folder target must be a non-empty string or null.");
  }
  return folderId;
}

function createInventoryMutationId(prefix, requestedId = "") {
  const explicit = cleanId(requestedId);
  if (explicit) {
    return explicit;
  }
  const randomPart = globalThis.crypto?.randomUUID?.()
    ?? Math.random().toString(36).slice(2);
  return `${prefix}-${Date.now()}-${randomPart}`;
}

function requireCraftMutationId(value) {
  const mutationId = typeof value === "string" ? value.trim() : "";
  if (!mutationId) {
    throw new Error("Craft operations require an explicit nonempty stable mutation ID.");
  }
  return mutationId;
}

function normalizeInventoryMutationJournal(value) {
  return {
    version: 1,
    records: Array.isArray(value?.records)
      ? foundry.utils.deepClone(value.records)
      : []
  };
}

function retainExpeditionCraftReceipt(record) {
  if (typeof record.id !== "string" || !record.id.startsWith("expedition-craft:")) return false;
  const pending = game.actors?.get(record.groupId ?? record.groupActorId)?.getFlag(MODULE_ID,"expeditionCraftPending");
  return Boolean(pending && (record.id === `${pending.id}:materials` || record.id === `${pending.id}:output`));
}

function inventoryQuantitiesMatch(left, right, itemData = null) {
  if (isInventoryMaterialItemData(itemData)) return inventoryMaterialQuantitiesMatch(left, right);
  return Math.abs(toNumber(left, 0) - toNumber(right, 0)) <= 1e-9;
}

function roundStockQuantity(value) {
  return Number(Number(value).toFixed(12));
}

function setInventoryItemQuantityData(itemData, quantity) {
  Object.assign(itemData, withInventoryItemQuantity(itemData, quantity));
  return itemData;
}

function inventoryQuantityStateMatches(itemData, state) {
  if (!state) return true;
  const sorted = (_key, value) => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]])) : value;
  return JSON.stringify(captureInventoryItemQuantityState(itemData), sorted) === JSON.stringify(state, sorted);
}

function inventoryReceiptQuantityPatch(itemData, receipt, phase) {
  const state = receipt[`${phase}QuantityState`];
  return state ? buildInventoryItemQuantityRestorePatch(state)
    : buildInventoryItemQuantityPatch(itemData, receipt[`${phase}Quantity`]);
}

function inventoryAcquisitionHistoriesMatch(left, right) {
  return JSON.stringify(readInventoryAcquisitionHistory({
    flags: { [MODULE_ID]: { inventoryAcquisitionHistory: left } }
  })) === JSON.stringify(readInventoryAcquisitionHistory({
    flags: { [MODULE_ID]: { inventoryAcquisitionHistory: right } }
  }));
}

function roundCraftQuantity(value) {
  return roundNumber(value, CRAFT_QUANTITY_PRECISION);
}

function requireCraftQuantity(value, label) {
  const numeric = Number(value ?? 0);
  if (!Number.isFinite(numeric) || numeric < 0) {
    throw new Error(`${label} must be a nonnegative number.`);
  }
  return roundCraftQuantity(numeric);
}

function normalizeCraftResourceRequest(value = {}, { requireProjectId = true } = {}) {
  const source = value && typeof value === "object" ? value : {};
  const craftProject = source.craftProject && typeof source.craftProject === "object"
    ? source.craftProject
    : {};
  const nested = source.materialReservation && typeof source.materialReservation === "object"
    ? source.materialReservation
    : (craftProject.materialReservation && typeof craftProject.materialReservation === "object"
      ? craftProject.materialReservation
      : (source.reservation && typeof source.reservation === "object"
        ? source.reservation
        : (craftProject.reservation && typeof craftProject.reservation === "object"
          ? craftProject.reservation
          : (Object.keys(craftProject).length ? craftProject : source))));
  const projectId = cleanId(source.projectId ?? craftProject.projectId ?? nested.projectId);
  if (requireProjectId && !projectId) {
    throw new Error("Craft project ID is required.");
  }

  const predominantMaterialId = cleanId(
    nested.predominantMaterialId
    ?? source.predominantMaterialId
  );
  const predominantMaterialLb = requireCraftQuantity(
    nested.predominantMaterialLb
    ?? nested.predominantMaterialLbReserved
    ?? nested.predominantMaterialLbRemaining
    ?? source.predominantMaterialLb
    ?? 0,
    "Predominant material quantity"
  );
  const baseRawMaterialId = cleanId(
    nested.baseRawMaterialId
    ?? source.baseRawMaterialId
  );
  const baseRawQuantity = requireCraftQuantity(
    nested.baseRawQuantity
    ?? nested.baseRawMaterialQuantity
    ?? nested.baseRawQuantityReserved
    ?? nested.baseRawQuantityRemaining
    ?? source.baseRawQuantity
    ?? 0,
    "Base raw material quantity"
  );

  if (predominantMaterialLb > 0 && !predominantMaterialId) {
    throw new Error("Predominant material ID is required for reservation quantity.");
  }
  if (baseRawQuantity > 0 && !baseRawMaterialId) {
    throw new Error("Base raw material ID is required for reservation quantity.");
  }

  const ingredients = (Array.isArray(source.ingredients) ? source.ingredients : []).map(({ materialId, quantity }) => {
    const sourceId = cleanId(materialId);
    if (!sourceId) throw new Error("Craft ingredient requires a material ID.");
    return { materialId: sourceId, quantity: requireCraftQuantity(quantity, "Ingredient quantity") };
  });
  const currencyCopper = Number(source.currencyCopper ?? 0);
  if (!Number.isSafeInteger(currencyCopper) || currencyCopper < 0) throw new Error("Invalid craft currency cost.");
  return {
    projectId,
    predominantMaterialId,
    predominantMaterialLb,
    baseRawMaterialId,
    baseRawQuantity,
    ...(ingredients.length ? { ingredients } : {}),
    ...(currencyCopper ? { currencyCopper } : {}),
    ...(nested.materialAccountingVersion === 2 || source.materialAccountingVersion === 2 ? {
      materialAccountingVersion: 2,
      predominantUnitWeightLb: Number(nested.predominantUnitWeightLb ?? source.predominantUnitWeightLb),
      baseRawUnitWeightLb: Number(nested.baseRawUnitWeightLb ?? source.baseRawUnitWeightLb),
      ...(source.materialLots ? { materialLots: foundry.utils.deepClone(source.materialLots) } : {})
    } : {})
  };
}

function normalizeCraftSpendRequest(projectId, spend = {}) {
  const source = spend && typeof spend === "object" ? spend : {};
  return {
    projectId: cleanId(projectId),
    predominantMaterialLb: requireCraftQuantity(
      source.predominantMaterialLb ?? source.predominantMaterialLbSpent ?? 0,
      "Predominant material spend"
    ),
    baseRawQuantity: requireCraftQuantity(
      source.baseRawQuantity ?? source.baseRawMaterialQuantity ?? source.baseRawQuantitySpent ?? 0,
      "Base raw material spend"
    )
  };
}

function craftMaterialWeight(request, sourceId) {
  if (sourceId === request.predominantMaterialId) return request.predominantUnitWeightLb;
  if (sourceId === request.baseRawMaterialId) return request.baseRawUnitWeightLb;
  return null;
}

function collectCraftMaterialResources(request) {
  if (request.materialAccountingVersion === 2) {
    for (const [amount, weight] of [[request.predominantMaterialLb, request.predominantUnitWeightLb], [request.baseRawQuantity, request.baseRawUnitWeightLb]]) {
      if (amount > 0 && (!(weight > 0) || !Number.isFinite(weight))) throw new Error("Craft material unit weight must be positive and pinned.");
    }
  }
  const resourcesBySourceId = new Map();
  const resources = [
    {
      resource: "predominant",
      sourceId: request.predominantMaterialId,
      quantity: request.materialAccountingVersion === 2 ? roundStockQuantity(request.predominantMaterialLb / request.predominantUnitWeightLb) : request.predominantMaterialLb
    },
    {
      resource: "baseRaw",
      sourceId: request.baseRawMaterialId,
      quantity: request.baseRawQuantity
    },
    ...(request.ingredients ?? []).map((entry) => ({
      resource: "ingredient", sourceId: entry.materialId, quantity: entry.quantity
    }))
  ].filter((entry) => entry.quantity > 0);

  for (const resource of resources) {
    const component = foundry.utils.deepClone(resource);
    const existing = resourcesBySourceId.get(resource.sourceId);
    if (existing) {
      existing.quantity = roundStockQuantity(existing.quantity + resource.quantity);
      existing.components.push(component);
      continue;
    }
    resourcesBySourceId.set(resource.sourceId, {
      ...resource,
      components: [component]
    });
  }
  return Array.from(resourcesBySourceId.values());
}

function takeCraftMaterialComponents(pendingComponents, quantity) {
  let remaining = roundStockQuantity(quantity);
  const allocated = [];
  for (const component of pendingComponents) {
    if (remaining <= 0) {
      break;
    }
    const available = roundStockQuantity(component.quantity);
    if (available <= 0) {
      continue;
    }
    const taken = roundStockQuantity(Math.min(available, remaining));
    allocated.push({ ...foundry.utils.deepClone(component), quantity: taken });
    component.quantity = roundStockQuantity(available - taken);
    remaining = roundStockQuantity(remaining - taken);
  }
  if (remaining > 0) {
    throw new Error("Craft material components do not match their total quantity.");
  }
  return allocated;
}

function normalizeCraftOutputs(outputs, allowMagic) {
  if (!Array.isArray(outputs) || outputs.length === 0) {
    throw new Error("Craft outputs are required.");
  }
  return outputs.map((output) => {
    const sourceType = normalizeInventorySourceType(output?.sourceType ?? "gear");
    const sourceId = cleanId(output?.sourceId ?? output?.gearId ?? output?.id);
    const quantity = Number(output?.quantity ?? 1);
    if (sourceType !== "gear" && !(allowMagic && sourceType === "magicItem")) {
      throw new Error("Magic and non-gear craft outputs are not supported.");
    }
    if (!sourceId) {
      throw new Error("Craft output source ID is required.");
    }
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new Error("Craft output quantity must be a positive integer.");
    }
    return {
      sourceType,
      sourceId,
      quantity,
      sourceDocumentId: cleanId(output?.sourceDocumentId ?? output?.gearDocumentId),
      ...(sourceType === "gear" && output.materialId ? {
        materialId:cleanId(output.materialId), materialName:String(output.materialName ?? "")
      } : {})
    };
  });
}

function collectionValues(collection) {
  if (!collection) {
    return [];
  }

  if (Array.isArray(collection)) {
    return collection;
  }

  if (Array.isArray(collection.contents)) {
    return collection.contents;
  }

  if (typeof collection.values === "function") {
    return Array.from(collection.values());
  }

  return [];
}

function getSocketUser(senderId) {
  const safeSenderId = cleanId(senderId);
  if (!safeSenderId) {
    return null;
  }

  return game.users?.get?.(safeSenderId)
    ?? collectionValues(game.users).find((user) => user?.id === safeSenderId)
    ?? (game.user?.id === safeSenderId ? game.user : null)
    ?? null;
}

function getActiveGm() {
  return game.users?.activeGM
    ?? collectionValues(game.users).find((user) => user?.isGM && user?.active)
    ?? null;
}

function isActiveGmClient() {
  if (!game.user?.isGM) {
    return false;
  }

  const activeGm = getActiveGm();
  return !activeGm?.id || activeGm.id === game.user.id;
}

function isExplicitActiveGmClient() {
  const activeGm = getActiveGm();
  return Boolean(game.user?.isGM)
    && Boolean(activeGm?.id)
    && activeGm.active !== false
    && activeGm.id === game.user.id;
}

function userOwnsActor(actor, user) {
  if (!actor || !user) {
    return false;
  }

  if (user.isGM) {
    return true;
  }

  if (typeof actor.testUserPermission === "function") {
    try {
      return actor.testUserPermission(user, "OWNER") === true;
    }
    catch (_error) {
      return false;
    }
  }

  const ownership = actor.ownership ?? actor._source?.ownership ?? {};
  return Number(ownership[user.id] ?? ownership.default ?? 0) >= 3;
}

function isActorDocument(document) {
  if (!document) {
    return false;
  }

  if (typeof globalThis.Actor === "function" && document instanceof globalThis.Actor) {
    return true;
  }

  return document.documentName === "Actor"
    || Boolean(document.id && document.system && document.items);
}

function isItemDocument(document) {
  if (!document) {
    return false;
  }

  if (typeof globalThis.Item === "function" && document instanceof globalThis.Item) {
    return true;
  }

  return document.documentName === "Item"
    || Boolean(document.id && document.system && document.parent);
}

function assertPhysicalInventoryItem(itemDocument) {
  if (itemDocument?.type === LOOTGEN_TEMPLATE_ITEM_TYPE) {
    throw new Error("Шаблон Lootgen является конфигурацией и не может быть помещён в инвентарь.");
  }
}

async function resolveUuid(uuid) {
  const safeUuid = cleanId(uuid);
  if (!safeUuid || typeof globalThis.fromUuid !== "function") {
    return null;
  }

  try {
    return await globalThis.fromUuid(safeUuid);
  }
  catch (_error) {
    return null;
  }
}

function getLootgenChatClaimFromDropData(dropData = {}) {
  const chatFlag = dropData?.data?.flags?.[MODULE_ID]?.lootgenChat ?? null;
  const lootId = cleanId(chatFlag?.lootId);
  const rowId = cleanId(chatFlag?.rowId);
  return lootId && rowId ? { lootId, rowId } : null;
}

function durabilityTransferSignature(item) {
  const itemData = item?.toObject?.() ?? item;
  if (!isDurabilityEligible(itemData)) {
    return "";
  }
  const durability = item?.getFlag?.(MODULE_ID, "durability")
    ?? itemData?.flags?.[MODULE_ID]?.durability
    ?? null;
  return durability && typeof durability === "object"
    ? buildDurabilitySignature(durability)
    : "uninitialized";
}

function equipmentSizeProfilesMatch(sourceData, acceptedData) {
  if (getEquipmentSize(sourceData) !== getEquipmentSize(acceptedData)) return false;
  const left = sourceData.flags?.[MODULE_ID]?.equipmentSize, right = acceptedData.flags?.[MODULE_ID]?.equipmentSize;
  if (!left && !right) return true;
  if (left?.reference && right?.reference && itemInstanceFingerprint(left.reference) !== itemInstanceFingerprint(right.reference)) return false;
  const profile = data => ({ base: data.flags?.[MODULE_ID]?.versatileBaseDamageOriginal ?? data.system?.damage?.base,
    versatile: data.system?.damage?.versatile, weight: data.system?.weight, price: data.system?.price });
  return itemInstanceFingerprint(profile(sourceData)) === itemInstanceFingerprint(profile(acceptedData));
}

export function itemsCanRepresentSameTransfer(sourceItem, acceptedItem) {
  if (!sourceItem || !acceptedItem) {
    return false;
  }

  const sourceData = sourceItem?.toObject?.() ?? sourceItem;
  const acceptedData = acceptedItem?.toObject?.() ?? acceptedItem;
  const sourceFlags = sourceData?.flags?.[MODULE_ID] ?? {};
  const acceptedFlags = acceptedData?.flags?.[MODULE_ID] ?? {};
  const sourceHasIdentity = Boolean(sourceFlags.sourceType && sourceFlags.sourceId);
  const acceptedHasIdentity = Boolean(acceptedFlags.sourceType && acceptedFlags.sourceId);
  const sameSource = sourceHasIdentity || acceptedHasIdentity
    ? sourceHasIdentity && acceptedHasIdentity
      && sourceFlags.sourceType === acceptedFlags.sourceType
      && sourceFlags.sourceId === acceptedFlags.sourceId
    : sourceData.type === acceptedData.type
      && normalizeText(sourceData.name) === normalizeText(acceptedData.name);
  return Boolean(sameSource)
    && equipmentSizeProfilesMatch(sourceData, acceptedData)
    && durabilityTransferSignature(sourceItem) === durabilityTransferSignature(acceptedItem);
}

function inventoryStackIdentity(item) {
  const itemData = item?.toObject?.() ?? item;
  const flags = itemData?.flags?.[MODULE_ID] ?? {};
  const aspect = getAlchemyAspectKind(itemData);
  if (aspect) return `alchemy-aspect:${aspect}`;
  if (isInventoryMaterialItemData(itemData)) return `material:${cleanId(flags.materialId ?? flags.sourceId)}`;
  const identities = [
    ["gear", flags.gearId],
    ["material", flags.materialId],
    ["magicItem", flags.magicItemId],
    ["good", flags.linkedGoodId]
  ];
  const identity = identities.find(([, value]) => cleanId(value));
  return identity ? `${identity[0]}:${cleanId(identity[1])}` : "";
}

function itemsCanMergeInInventory(sourceItem, acceptedItem) {
  if (hasLootgenNarrative(sourceItem) || hasLootgenNarrative(acceptedItem)) return false;
  const sourceCraft = sourceItem?.flags?.[MODULE_ID]?.alchemyCraft;
  const acceptedCraft = acceptedItem?.flags?.[MODULE_ID]?.alchemyCraft;
  if (sourceCraft || acceptedCraft || sourceItem?.flags?.[MODULE_ID]?.alchemyAspectCredit
    || acceptedItem?.flags?.[MODULE_ID]?.alchemyAspectCredit) return false;
  const sourceIdentity = inventoryStackIdentity(sourceItem);
  const acceptedIdentity = inventoryStackIdentity(acceptedItem);
  const materialPrice = item => {
    const price = readInventoryItemUnitPrice(item?.toObject?.() ?? item);
    return Number((price.value * (CURRENCY_MULTIPLIERS[price.denomination] ?? 100)).toFixed(12));
  };
  const sameStack = sourceIdentity || acceptedIdentity
    ? Boolean(sourceIdentity && acceptedIdentity && sourceIdentity === acceptedIdentity)
    : itemsCanRepresentSameTransfer(sourceItem, acceptedItem);
  return sameStack
    && equipmentSizeProfilesMatch(sourceItem?.toObject?.() ?? sourceItem, acceptedItem?.toObject?.() ?? acceptedItem)
    && durabilityTransferSignature(sourceItem) === durabilityTransferSignature(acceptedItem)
    && (!isInventoryMaterialItemData(sourceItem?.toObject?.() ?? sourceItem)
      || (isInventoryMaterialItemData(acceptedItem?.toObject?.() ?? acceptedItem)
        && readInventoryItemUnitWeight(sourceItem?.toObject?.() ?? sourceItem) === readInventoryItemUnitWeight(acceptedItem?.toObject?.() ?? acceptedItem)
        && materialPrice(sourceItem) === materialPrice(acceptedItem)));
}

export function captureInventoryTransferIdentity(item) {
  if (!item) {
    return null;
  }
  const itemData = item?.toObject?.() ?? item;
  const flags = itemData?.flags?.[MODULE_ID] ?? {};
  const aspect = getAlchemyAspectKind(itemData);
  const sourceType = aspect ? "alchemyAspect" : cleanId(flags.sourceType);
  const sourceId = aspect ? `alchemy-aspect-${aspect}` : cleanId(flags.sourceId);
  const hasManagedIdentity = Boolean(sourceType && sourceId);
  return {
    sourceType: hasManagedIdentity ? sourceType : "",
    sourceId: hasManagedIdentity ? sourceId : "",
    itemType: hasManagedIdentity ? "" : cleanId(itemData?.type),
    normalizedName: hasManagedIdentity ? "" : normalizeText(itemData?.name),
    durability: durabilityTransferSignature(item),
    ...(getEquipmentSize(itemData)!=="med"?{equipmentSize:getEquipmentSize(itemData)}:{})
  };
}

function normalizeInventoryTransferIdentity(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const identity = {
    sourceType: cleanId(value.sourceType),
    sourceId: cleanId(value.sourceId),
    itemType: cleanId(value.itemType),
    normalizedName: normalizeText(value.normalizedName),
    durability: cleanId(value.durability),
    ...(value.equipmentSize && value.equipmentSize!=="med"?{equipmentSize:value.equipmentSize}:{})
  };
  if (value.equipmentSize !== undefined && !isEquipmentSize(value.equipmentSize)) return null;
  const hasManagedIdentity = Boolean(identity.sourceType && identity.sourceId);
  const hasFallbackIdentity = Boolean(identity.itemType && identity.normalizedName);
  if (hasManagedIdentity === hasFallbackIdentity) {
    return null;
  }
  if (hasManagedIdentity) {
    identity.itemType = "";
    identity.normalizedName = "";
  }
  else {
    identity.sourceType = "";
    identity.sourceId = "";
  }
  return identity;
}

export function inventoryTransferIdentityMatches(item, expectedIdentity) {
  const actualIdentity = captureInventoryTransferIdentity(item);
  if (actualIdentity && !expectedIdentity?.materialUnit) delete actualIdentity.materialUnit;
  const normalizedExpected = normalizeInventoryTransferIdentity(expectedIdentity);
  return Boolean(actualIdentity && normalizedExpected)
    && JSON.stringify(actualIdentity) === JSON.stringify(normalizedExpected);
}

function normalizeInventoryTransferTargetReceipt(value, targetItemUuid, expectedQuantity) {
  const safeTargetItemUuid = cleanId(targetItemUuid);
  const beforeQuantity = roundStockQuantity(value?.beforeQuantity);
  const afterQuantity = roundStockQuantity(value?.afterQuantity);
  const delta = roundStockQuantity(value?.delta);
  if (!value
    || typeof value.created !== "boolean"
    || typeof value.beforeQuantity !== "number"
    || typeof value.afterQuantity !== "number"
    || typeof value.delta !== "number"
    || !Number.isFinite(value.beforeQuantity)
    || !Number.isFinite(value.afterQuantity)
    || !Number.isFinite(value.delta)
    || cleanId(value.targetItemUuid) !== safeTargetItemUuid
    || beforeQuantity < 0
    || afterQuantity <= 0
    || delta <= 0
    || !inventoryQuantitiesMatch(afterQuantity - beforeQuantity, delta)
    || !inventoryQuantitiesMatch(delta, expectedQuantity)
    || (value.created === true && beforeQuantity !== 0)) {
    return null;
  }
  return {
    targetItemUuid: safeTargetItemUuid,
    created: value.created,
    beforeQuantity,
    afterQuantity,
    delta
  };
}

function isRationItemName(value) {
  const words = normalizeText(value)
    .replace(/ё/gu, "е")
    .split(/[^a-zа-я0-9]+/iu)
    .filter(Boolean);
  return words.some((word) => RATION_ITEM_NAME_WORDS.has(word));
}

const LEGACY_CORE_ICON_REPLACEMENTS = new Map([
  ["icons/consumables/food/bowl-oatmeal-brown.webp", FOOD_SUPPLY_ICON],
  ["icons/consumables/water/waterskin-leather-blue.webp", WATER_SUPPLY_ICON]
]);
const INVENTORY_ICON_PLACEHOLDERS = new Set([
  "icons/svg/item-bag.svg",
  "icons/svg/item-bag.svg",
  "systems/dnd5e/icons/svg/items/loot.svg"
]);

function normalizeInventoryIconPath(value) {
  const path = String(value ?? "").trim();
  return LEGACY_CORE_ICON_REPLACEMENTS.get(path) ?? path;
}

function isUsableInventoryIcon(value) {
  const path = normalizeInventoryIconPath(value);
  return Boolean(path) && !INVENTORY_ICON_PLACEHOLDERS.has(path);
}

function normalizeInventorySourceType(value) {
  const compact = normalizeText(value).replace(/[_\-\s]+/gu, "");
  if (!compact) {
    return "";
  }

  if (["material", "materials", "материал", "материалы"].includes(compact)) {
    return "material";
  }

  if (["gear", "equipment", "loot", "снаряжение"].includes(compact)) {
    return "gear";
  }

  if (["supply", "supplies", "resource", "resources", "запасы"].includes(compact)) {
    return "supply";
  }

  if (["magicitem", "magicitems", "magic", "magical", "магическийпредмет", "магия"].includes(compact)) {
    return "magicItem";
  }

  if (["custom", "other", "прочее"].includes(compact)) {
    return "custom";
  }

  if (["manual", "manualentry", "textentry", "ручной", "текстоваязапись"].includes(compact)) {
    return "manual";
  }

  return "";
}

function normalizeRole(role) {
  const safeRole = String(role ?? "member").trim().toLowerCase();
  if (safeRole === "mount" || safeRole === "transport" || safeRole === "member") {
    return safeRole;
  }

  if (safeRole === "скакун") {
    return "mount";
  }

  if (safeRole === "транспорт") {
    return "transport";
  }

  return "member";
}

function getRoleLabel(role) {
  switch (normalizeRole(role)) {
    case "mount":
      return "Скакун";
    case "transport":
      return "Транспорт";
    case "member":
    default:
      return "Член группы";
  }
}

function getProperty(source, path) {
  if (!path) {
    return undefined;
  }
  if (globalThis.foundry?.utils?.getProperty) {
    return globalThis.foundry.utils.getProperty(source, path);
  }

  return String(path).split(".").reduce((value, key) => (
    value && typeof value === "object" ? value[key] : undefined
  ), source);
}

function asPlainObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function firstDefinedValue(source, paths = []) {
  for (const path of paths) {
    const value = getProperty(source, path);
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      return value;
    }
  }
  return undefined;
}

function extractNumber(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  const text = String(value ?? "").replace(/\s+/gu, " ").replace(",", ".");
  const match = text.match(/-?\d+(?:\.\d+)?/u);
  if (!match) {
    return null;
  }
  const number = Number(match[0]);
  return Number.isFinite(number) ? number : null;
}

function parseSpeedMph(value) {
  const number = extractNumber(value);
  if (!Number.isFinite(number) || number <= 0) {
    return null;
  }

  const normalized = normalizeText(value);
  if (normalized.includes("фут")) {
    return roundNumber(number / 10, 2);
  }
  return roundNumber(number, 2);
}

function parseWeightToPounds(value) {
  const number = extractNumber(value);
  if (!Number.isFinite(number) || number < 0) {
    return null;
  }

  const normalized = normalizeText(value);
  if (normalized.includes("тонн") || normalized.includes("ton")) {
    return roundNumber(number * 2000, 2);
  }
  if (normalized.includes("кг") || normalized.includes("kg")) {
    return roundNumber(number * 2.20462, 2);
  }
  return roundNumber(number, 2);
}

function formatTransportSpeedLabel(speedMph) {
  const speed = roundNumber(toNumber(speedMph, 0), 2);
  return speed > 0 ? `${formatNumberLabel(speed)} миль/час` : "-";
}

function formatPoundLabel(value) {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) {
    return "-";
  }
  const pounds = roundNumber(numericValue, 2);
  return `${formatNumberLabel(pounds)} фнт.`;
}

function formatNumberLabel(value, precision = 2) {
  const rounded = roundNumber(value, precision);
  return Number.isInteger(rounded)
    ? String(rounded)
    : String(rounded).replace(".", ",");
}

function getDurabilityLabel(value, maximum) {
  const currentHp = extractNumber(value);
  const maxHp = extractNumber(maximum);
  if (Number.isFinite(currentHp) && Number.isFinite(maxHp) && maxHp > 0) {
    return `${formatNumberLabel(currentHp)} / ${formatNumberLabel(maxHp)}`;
  }
  if (Number.isFinite(maxHp) && maxHp > 0) {
    return `${formatNumberLabel(maxHp)} хитов`;
  }
  if (Number.isFinite(currentHp) && currentHp > 0) {
    return `${formatNumberLabel(currentHp)} хитов`;
  }
  return "-";
}

function getTransportConditionLabel(value) {
  switch (cleanId(value)) {
    case "damaged":
      return "Повреждён";
    case "broken":
      return "Сломан";
    case "operational":
    default:
      return "Исправен";
  }
}

function isTransportText(value) {
  const text = normalizeText(value);
  return Boolean(text && (
    text.includes("транспорт")
    || text.includes("скакун")
    || text.includes("автомоб")
    || text.includes("фургон")
    || text.includes("локомотив")
    || text.includes("вертол")
    || text.includes("самолет")
    || text.includes("самолёт")
    || text.includes("кораб")
    || text.includes("лодк")
    || text.includes("дирижаб")
    || text.includes("велосипед")
    || text.includes("мотоцикл")
    || text.includes("лошад")
    || text.includes("мул")
    || text.includes("пони")
  ));
}

function buildTransportProfile({
  id,
  name,
  img = "",
  sourceKind = "",
  sourceLabel = "",
  typeLabel = "",
  speedValue = null,
  fallbackSpeedValue = null,
  cargoValue = null,
  hpValue = null,
  hpMax = null,
  acValue = null,
  crew = null,
  passengers = null,
  fuel = "",
  rank = null,
  size = "",
  quantity = null,
  isTransport = false,
  actorId = "",
  actorUuid = "",
  isActorBacked = false,
  isConcreteInstance = false,
  canEditState = false,
  condition = "operational",
  fuelSelector = null,
  fuelConsumption = null,
  consumption = null,
  hasExplicitCargoCapacity = false,
  accelerationFt = null,
  breakdownThreshold = null
} = {}) {
  const speedMph = parseSpeedMph(speedValue) ?? parseSpeedMph(fallbackSpeedValue) ?? 0;
  const cargoCapacityLb = parseWeightToPounds(cargoValue) ?? 0;
  const ac = extractNumber(acValue);
  const safeRank = extractNumber(rank);
  const crewCount = extractNumber(crew);
  const passengerCount = extractNumber(passengers);
  const details = [
    typeLabel,
    Number.isFinite(safeRank) && safeRank > 0 ? `ранг ${safeRank}` : "",
    cleanId(size),
    cleanId(fuel)
  ].filter(Boolean);

  return {
    id: cleanId(id),
    name: cleanId(name) || "Транспорт",
    img: cleanId(img) || "icons/svg/wingfoot.svg",
    sourceKind: cleanId(sourceKind),
    sourceLabel: cleanId(sourceLabel),
    typeLabel: cleanId(typeLabel) || "Транспорт",
    speedMph,
    speedLabel: formatTransportSpeedLabel(speedMph),
    cargoCapacityLb,
    cargoLabel: formatPoundLabel(cargoCapacityLb),
    hpValue: extractNumber(hpValue) ?? 0,
    hpMax: extractNumber(hpMax) ?? 0,
    ac: Number.isFinite(ac) ? ac : 0,
    acLabel: Number.isFinite(ac) && ac > 0 ? String(ac) : "-",
    durabilityLabel: getDurabilityLabel(hpValue, hpMax),
    crew: Number.isFinite(crewCount) ? crewCount : null,
    passengers: Number.isFinite(passengerCount) ? passengerCount : null,
    crewLabel: Number.isFinite(crewCount) ? String(crewCount) : "-",
    passengersLabel: Number.isFinite(passengerCount) ? String(passengerCount) : "-",
    fuel: cleanId(fuel),
    rank: Number.isFinite(safeRank) ? safeRank : null,
    size: cleanId(size),
    quantity: quantity === null ? null : Math.max(0, roundNumber(toNumber(quantity, 0), 2)),
    detailsLabel: details.join(" • "),
    isTransport: Boolean(isTransport || speedMph > 0 || cargoCapacityLb > 0 || isTransportText(typeLabel) || isTransportText(name)),
    actorId: cleanId(actorId),
    actorUuid: cleanId(actorUuid),
    isActorBacked: isActorBacked === true,
    isConcreteInstance: isConcreteInstance === true,
    canEditState: canEditState === true,
    condition: ["operational", "damaged", "broken"].includes(cleanId(condition))
      ? cleanId(condition)
      : "operational",
    conditionLabel: getTransportConditionLabel(condition),
    fuelSelector: normalizeTransportFuelSelector(fuelSelector),
    fuelConsumption: normalizeTransportFuelConsumption(fuelConsumption, { optional: true }),
    consumption: {
      kind: cleanId(consumption?.kind),
      amount: Math.max(0, toNumber(consumption?.amount, 0)),
      unit: cleanId(consumption?.unit),
      cadence: cleanId(consumption?.cadence),
      raw: cleanId(consumption?.raw)
    },
    hasExplicitCargoCapacity: hasExplicitCargoCapacity === true,
    accelerationFt: extractNumber(accelerationFt),
    breakdownThreshold: extractNumber(breakdownThreshold)
  };
}

function buildTransportProfileFromActor(actor, memberState = {}, {
  memberCapacityLb = 0,
  memberRole = "",
  groupActorId = ""
} = {}) {
  const actorData = actor?.toObject?.() ?? actor ?? {};
  const moduleFlags = asPlainObject(getProperty(actorData, `flags.${MODULE_ID}`));
  const transportFlags = asPlainObject(moduleFlags.transport);
  const role = normalizeRole(memberRole || memberState.role);
  const hasTransportFlags = Object.keys(transportFlags).length > 0;
  const isExplicitTransportActor = actor?.type === "vehicle"
    || role === "transport"
    || role === "mount"
    || hasTransportFlags;
  if (!isExplicitTransportActor) {
    return null;
  }

  const movementSpeed = firstDefinedValue(actorData, [
    "system.attributes.movement.land",
    "system.attributes.movement.walk",
    "system.attributes.movement.ground",
    "system.attributes.movement.fly",
    "system.attributes.movement.swim"
  ]);
  const explicitCargoValue = firstDefinedValue(actorData, [
    `flags.${MODULE_ID}.transport.cargoCapacityLb`,
    `flags.${MODULE_ID}.transport.cargoCapacity`,
    "system.attributes.capacity.cargo.value",
    "system.attributes.capacity.weight.value",
    "system.capacity.weight.value",
    "system.attributes.capacity.cargo"
  ]);
  const instanceState = asPlainObject(transportFlags.instanceState);
  const consumption = asPlainObject(transportFlags.consumption);
  const isConcreteInstance = actor?.type === "vehicle"
    && transportFlags.instance === true
    && Boolean(cleanId(transportFlags.sourceId ?? moduleFlags.sourceId))
    && Boolean(cleanId(transportFlags.sourceActorUuid))
    && cleanId(transportFlags.groupActorId) === cleanId(groupActorId);
  const profile = buildTransportProfile({
    id: actor?.id ? `member:${actor.id}` : "",
    name: actor?.name,
    img: actor?.img,
    sourceKind: "member",
    sourceLabel: "Участник группы",
    typeLabel: cleanId(transportFlags.sourceType)
      || cleanId(transportFlags.typeLabel)
      || cleanId(getProperty(actorData, "system.details.type"))
      || (actor?.type === "vehicle" ? "Транспорт" : getRoleLabel(role)),
    speedValue: firstDefinedValue(actorData, [
      `flags.${MODULE_ID}.transport.speedMph`,
      `flags.${MODULE_ID}.transport.travelSpeedMph`,
      "system.attributes.travel.speeds.land",
      "system.attributes.travel.speeds.walk",
      "system.attributes.travel.speeds.ground",
      "system.attributes.travel.speeds.water",
      "system.attributes.travel.speeds.air"
    ]),
    fallbackSpeedValue: movementSpeed == null ? null : `${movementSpeed} футов`,
    cargoValue: explicitCargoValue ?? memberCapacityLb,
    hpValue: firstDefinedValue(actorData, [
      `flags.${MODULE_ID}.transport.hp.value`,
      "system.attributes.hp.value"
    ]),
    hpMax: firstDefinedValue(actorData, [
      `flags.${MODULE_ID}.transport.hp.max`,
      "system.attributes.hp.max"
    ]),
    acValue: firstDefinedValue(actorData, [
      `flags.${MODULE_ID}.transport.ac`,
      "system.attributes.ac.flat",
      "system.attributes.ac.value"
    ]),
    crew: firstDefinedValue(actorData, [
      `flags.${MODULE_ID}.transport.crew`,
      "system.crew.max",
      "system.attributes.crew.max",
      "system.attributes.crew",
      "system.crew"
    ]),
    passengers: firstDefinedValue(actorData, [
      `flags.${MODULE_ID}.transport.passengers`,
      "system.passengers.max",
      "system.attributes.passengers.max",
      "system.attributes.passengers",
      "system.passengers"
    ]),
    fuel: firstDefinedValue(actorData, [
      `flags.${MODULE_ID}.transport.fuel`,
      `flags.${MODULE_ID}.transport.consumption.raw`,
      "system.attributes.fuel",
      "system.fuel"
    ]),
    rank: firstDefinedValue(actorData, [
      `flags.${MODULE_ID}.transport.rank`,
      `flags.${MODULE_ID}.rank`,
      "system.details.level"
    ]),
    size: firstDefinedValue(actorData, [
      `flags.${MODULE_ID}.transport.size`,
      "system.traits.size",
      "system.attributes.size"
    ]),
    isTransport: true,
    actorId: actor?.id,
    actorUuid: actor?.uuid,
    isActorBacked: true,
    isConcreteInstance,
    canEditState: isConcreteInstance,
    condition: instanceState.condition,
    fuelSelector: instanceState.fuelSelector,
    fuelConsumption: instanceState.fuelConsumption,
    consumption,
    hasExplicitCargoCapacity: explicitCargoValue !== undefined,
    accelerationFt: transportFlags.accelerationFt,
    breakdownThreshold: transportFlags.breakdownThreshold
  });

  return profile.isTransport ? profile : null;
}

function buildTransportProfileFromInventoryItem(itemData, {
  itemId = "",
  itemUuid = "",
  itemTypeLabel = "",
  sourceTypeLabel = "",
  sourceFlags = {},
  matchedGear = null,
  quantity = null
} = {}) {
  const moduleFlags = asPlainObject(itemData?.flags?.[MODULE_ID]);
  const transportFlags = asPlainObject(moduleFlags.transport);
  const typeLabel = cleanId(transportFlags.typeLabel)
    || cleanId(matchedGear?.transportType)
    || cleanId(matchedGear?.equipmentType)
    || cleanId(sourceFlags.transportType)
    || cleanId(itemTypeLabel);
  const isTransport = Boolean(
    moduleFlags.transport
    || moduleFlags.sourceType === "transport"
    || itemData?.type === "vehicle"
    || isTransportText(typeLabel)
    || isTransportText(sourceTypeLabel)
    || isTransportText(sourceFlags.equipmentType)
    || isTransportText(itemData?.name)
  );
  if (!isTransport) {
    return null;
  }

  const profile = buildTransportProfile({
    id: itemId ? `item:${itemId}` : cleanId(itemUuid),
    name: itemData?.name,
    img: itemData?.img,
    sourceKind: "item",
    sourceLabel: "Склад",
    typeLabel,
    speedValue: transportFlags.speedMph
      ?? transportFlags.travelSpeedMph
      ?? matchedGear?.speedMph
      ?? matchedGear?.travelSpeed
      ?? sourceFlags.speedMph
      ?? sourceFlags.travelSpeedMph,
    fallbackSpeedValue: (() => {
      const movement = firstDefinedValue(itemData, [
      "system.attributes.movement.land",
      "system.attributes.movement.walk",
      "system.movement.land"
      ]);
      return movement == null ? null : `${movement} футов`;
    })(),
    cargoValue: transportFlags.cargoCapacityLb
      ?? transportFlags.cargoCapacity
      ?? matchedGear?.cargoCapacityLb
      ?? matchedGear?.capacity
      ?? sourceFlags.cargoCapacityLb
      ?? sourceFlags.capacity
      ?? firstDefinedValue(itemData, [
        "system.capacity.weight.value",
        "system.attributes.capacity.cargo"
      ]),
    hpValue: transportFlags.hp?.value ?? firstDefinedValue(itemData, ["system.attributes.hp.value"]),
    hpMax: transportFlags.hp?.max ?? firstDefinedValue(itemData, ["system.attributes.hp.max"]),
    acValue: transportFlags.ac ?? firstDefinedValue(itemData, ["system.attributes.ac.value", "system.armor.value"]),
    crew: transportFlags.crew ?? sourceFlags.crew,
    passengers: transportFlags.passengers ?? sourceFlags.passengers,
    fuel: transportFlags.fuel ?? transportFlags.consumption ?? sourceFlags.fuel ?? sourceFlags.consumption,
    rank: transportFlags.rank ?? moduleFlags.rank ?? sourceFlags.rank ?? matchedGear?.rank,
    size: transportFlags.size ?? sourceFlags.size,
    quantity,
    isTransport,
    isActorBacked: false,
    canEditState: false
  });

  return profile.isTransport ? profile : null;
}

function buildTransportProfileFromPartyMember(member = {}) {
  if (member.transport && typeof member.transport === "object") {
    return {
      ...member.transport,
      id: cleanId(member.transport.id) || (member.actorId ? `member:${member.actorId}` : ""),
      name: cleanId(member.transport.name) || cleanId(member.actorName) || "Транспорт",
      img: cleanId(member.transport.img) || cleanId(member.actorImg) || "icons/svg/wingfoot.svg",
      sourceKind: "member",
      sourceLabel: cleanId(member.transport.sourceLabel) || "Участник группы",
      speedLabel: cleanId(member.transport.speedLabel) || formatTransportSpeedLabel(member.transport.speedMph),
      cargoLabel: cleanId(member.transport.cargoLabel) || formatPoundLabel(member.transport.cargoCapacityLb),
      durabilityLabel: cleanId(member.transport.durabilityLabel) || getDurabilityLabel(member.transport.hpValue, member.transport.hpMax),
      isTransport: true
    };
  }

  const role = normalizeRole(member.role);
  if (role !== "transport" && role !== "mount" && member.isVehicle !== true) {
    return null;
  }

  return buildTransportProfile({
    id: member.actorId ? `member:${member.actorId}` : "",
    name: member.actorName,
    img: member.actorImg,
    sourceKind: "member",
    sourceLabel: "Участник группы",
    typeLabel: role === "mount" ? "Скакун" : "Транспорт",
    speedValue: member.speedMph,
    cargoValue: member.capacityLb,
    hpValue: member.hpValue,
    hpMax: member.hpMax,
    acValue: member.ac,
    isTransport: true
  });
}

function buildTransportProfileFromInventoryEntry(entry = {}) {
  if (entry.transport && typeof entry.transport === "object") {
    return {
      ...entry.transport,
      id: cleanId(entry.transport.id) || (entry.itemId ? `item:${entry.itemId}` : ""),
      name: cleanId(entry.transport.name) || cleanId(entry.name) || "Транспорт",
      img: cleanId(entry.transport.img) || cleanId(entry.img) || "icons/svg/wingfoot.svg",
      sourceKind: "item",
      sourceLabel: cleanId(entry.transport.sourceLabel) || "Склад",
      quantity: entry.quantity,
      speedLabel: cleanId(entry.transport.speedLabel) || formatTransportSpeedLabel(entry.transport.speedMph),
      cargoLabel: cleanId(entry.transport.cargoLabel) || formatPoundLabel(entry.transport.cargoCapacityLb),
      durabilityLabel: cleanId(entry.transport.durabilityLabel) || getDurabilityLabel(entry.transport.hpValue, entry.transport.hpMax),
      isTransport: true
    };
  }

  if (!isTransportText([entry.name, entry.itemTypeLabel, entry.sourceTypeLabel].join(" "))) {
    return null;
  }

  return buildTransportProfile({
    id: entry.itemId ? `item:${entry.itemId}` : "",
    name: entry.name,
    img: entry.img,
    sourceKind: "item",
    sourceLabel: "Склад",
    typeLabel: entry.itemTypeLabel,
    quantity: entry.quantity,
    isTransport: true
  });
}

function buildEmptyTransportSnapshot({ warning = "", canManage = false } = {}) {
  return {
    available: !warning,
    warning,
    canManage: Boolean(canManage),
    vehicles: [],
    hasVehicles: false,
    activeTransportId: "",
    activeVehicle: null,
    fuel: {
      configured: false,
      selector: normalizeTransportFuelSelector(null),
      card: null,
      quantity: 0,
      consumptionPerMile: 0,
      unit: "",
      consumptionSource: "none",
      miles: 0,
      isEmpty: false,
      stacks: [],
      reason: "noTransport"
    },
    effectiveSpeedMph: DEFAULT_TRAVEL_SPEED_MPH,
    speedLabel: `${DEFAULT_TRAVEL_SPEED_MPH} мили/час`,
    speedSourceLabel: "Пешком",
    cargoLabel: "-",
    durabilityLabel: "-"
  };
}

function getRawQuantity(itemData) {
  return readInventoryItemQuantity(itemData);
}

function buildTransportFuelSnapshot(activeVehicle, groupActor) {
  if (!activeVehicle?.isConcreteInstance) {
    return {
      configured: false,
      selector: normalizeTransportFuelSelector(null),
      card: null,
      quantity: 0,
      consumptionPerMile: 0,
      unit: "",
      miles: 0,
      isEmpty: false,
      stacks: [],
      reason: "noTransport"
    };
  }

  const inventoryFuel = buildTransportFuelInventorySnapshot(
    groupActor?.items,
    activeVehicle.fuelSelector
  );
  const effectiveConsumption = resolveTransportFuelConsumption(
    activeVehicle.fuelConsumption,
    activeVehicle.consumption
  );
  const consumptionPerMile = effectiveConsumption.amount;
  const miles = consumptionPerMile > 0
    ? Math.max(0, Math.floor(inventoryFuel.quantity / consumptionPerMile))
    : 0;
  const primaryItem = inventoryFuel.primaryItemId
    ? groupActor?.items?.get?.(inventoryFuel.primaryItemId)
      ?? groupActor?.items?.contents?.find?.((item) => cleanId(item?.id) === inventoryFuel.primaryItemId)
      ?? null
    : null;
  const primaryData = primaryItem?.toObject?.() ?? primaryItem ?? {};
  const weight = Math.max(0, toNumber(getProperty(primaryData, "system.weight.value"), 0));
  const price = getProperty(primaryData, "system.price") ?? {};
  const card = inventoryFuel.configured
    ? {
        ...inventoryFuel.selector,
        itemId: inventoryFuel.primaryItemId,
        itemUuid: inventoryFuel.primaryItemUuid,
        openUuid: inventoryFuel.openUuid,
        name: inventoryFuel.name,
        img: inventoryFuel.img,
        type: inventoryFuel.type,
        quantity: inventoryFuel.quantity,
        weight,
        weightLabel: weight > 0 ? `${roundNumber(weight, 2)} фнт.` : "-",
        valueLabel: formatPriceLabel(price),
        canOpen: Boolean(inventoryFuel.openUuid)
      }
    : null;
  return {
    configured: inventoryFuel.configured,
    selector: inventoryFuel.selector,
    card,
    quantity: inventoryFuel.quantity,
    consumptionPerMile,
    unit: effectiveConsumption.unit,
    consumptionSource: effectiveConsumption.source,
    miles,
    isEmpty: inventoryFuel.configured && inventoryFuel.isEmpty,
    stacks: inventoryFuel.stacks,
    reason: inventoryFuel.configured ? (consumptionPerMile > 0 ? "" : "noConsumption") : "unconfigured"
  };
}

function getItemWeight(itemData) {
  if (isInventoryMaterialItemData(itemData)) return readInventoryItemUnitWeight(itemData);
  return Math.max(0, toNumber(foundry.utils.getProperty(itemData, "system.weight.value"), 0));
}

function getActorStrength(actor) {
  return Math.max(0, Math.floor(toNumber(foundry.utils.getProperty(actor, "system.abilities.str.value"), 0)));
}

function formatPriceLabel(price) {
  const rawValue = toNumber(price?.value, 0);
  if (rawValue <= 0) {
    return "-";
  }

  const denomination = String(price?.denomination ?? "gp").toLowerCase();
  return `${rawValue} ${COIN_LABELS[denomination] ?? denomination}`;
}

function buildCurrencyLabel(actor) {
  const currency = foundry.utils.getProperty(actor, "system.currency") ?? {};
  const parts = ["pp", "gp", "sp", "cp"]
    .map((key) => {
      const amount = Math.floor(Math.max(0, toNumber(currency[key], 0)));
      return amount > 0 ? `${amount} ${COIN_LABELS[key]}` : "";
    })
    .filter(Boolean);

  return parts.length ? parts.join(" ") : `0 ${COIN_LABELS.cp}`;
}

function buildCurrencySnapshot(actor) {
  const value = {
    pp: getCurrencyValue(actor, "pp"),
    gp: getCurrencyValue(actor, "gp"),
    sp: getCurrencyValue(actor, "sp"),
    cp: getCurrencyValue(actor, "cp")
  };
  return {
    ...value,
    totalCopper: actorCurrencyToCopper(actor),
    label: buildCurrencyLabel(actor)
  };
}

function getCurrencyValue(actor, key) {
  const currency = foundry.utils.getProperty(actor, "system.currency") ?? {};
  return Math.floor(Math.max(0, toNumber(currency?.[key], 0)));
}

function actorCurrencyToCopper(actor) {
  return Object.entries(CURRENCY_MULTIPLIERS)
    .reduce((sum, [key, multiplier]) => sum + (getCurrencyValue(actor, key) * multiplier), 0);
}

function copperToCurrency(totalCopper, mode = "normalized") {
  let remaining = Math.max(0, Math.floor(toNumber(totalCopper, 0)));
  const result = {
    pp: 0,
    gp: 0,
    sp: 0,
    cp: 0
  };

  if (mode === "cp") {
    result.cp = remaining;
    return result;
  }

  if (mode === "sp") {
    result.sp = Math.floor(remaining / CURRENCY_MULTIPLIERS.sp);
    result.cp = remaining % CURRENCY_MULTIPLIERS.sp;
    return result;
  }

  if (mode === "gp") {
    result.gp = Math.floor(remaining / CURRENCY_MULTIPLIERS.gp);
    remaining -= result.gp * CURRENCY_MULTIPLIERS.gp;
    result.sp = Math.floor(remaining / CURRENCY_MULTIPLIERS.sp);
    result.cp = remaining % CURRENCY_MULTIPLIERS.sp;
    return result;
  }

  result.pp = Math.floor(remaining / CURRENCY_MULTIPLIERS.pp);
  remaining -= result.pp * CURRENCY_MULTIPLIERS.pp;
  result.gp = Math.floor(remaining / CURRENCY_MULTIPLIERS.gp);
  remaining -= result.gp * CURRENCY_MULTIPLIERS.gp;
  result.sp = Math.floor(remaining / CURRENCY_MULTIPLIERS.sp);
  remaining -= result.sp * CURRENCY_MULTIPLIERS.sp;
  result.cp = remaining;
  return result;
}

function normalizeCurrencyMode(mode = "normalized") {
  return ["normalized", "gp", "sp", "cp"].includes(mode) ? mode : "normalized";
}

function buildNextCurrency(values = {}, currentCurrency = {}) {
  return {
    pp: values.pp !== undefined ? Math.max(0, Math.floor(toNumber(values.pp, currentCurrency.pp))) : currentCurrency.pp,
    gp: values.gp !== undefined ? Math.max(0, Math.floor(toNumber(values.gp, currentCurrency.gp))) : currentCurrency.gp,
    sp: values.sp !== undefined ? Math.max(0, Math.floor(toNumber(values.sp, currentCurrency.sp))) : currentCurrency.sp,
    cp: values.cp !== undefined ? Math.max(0, Math.floor(toNumber(values.cp, currentCurrency.cp))) : currentCurrency.cp
  };
}

function buildCurrencyUpdatePatch(currency) {
  return {
    "system.currency.pp": Math.max(0, Math.floor(toNumber(currency.pp, 0))),
    "system.currency.gp": Math.max(0, Math.floor(toNumber(currency.gp, 0))),
    "system.currency.ep": 0,
    "system.currency.sp": Math.max(0, Math.floor(toNumber(currency.sp, 0))),
    "system.currency.cp": Math.max(0, Math.floor(toNumber(currency.cp, 0)))
  };
}

function priceToCopper(price = {}) {
  const value = Math.max(0, toNumber(price?.value, 0));
  if (value <= 0) {
    return 0;
  }

  const denomination = String(price?.denomination ?? "gp").toLowerCase();
  const multiplier = CURRENCY_MULTIPLIERS[denomination] ?? CURRENCY_MULTIPLIERS.gp;
  return Math.max(0, Math.floor(value * multiplier));
}

function isMagicalInventoryItem(itemData) {
  const flags = foundry.utils.deepClone(itemData?.flags?.[MODULE_ID] ?? {});
  const dnd5eFlags = foundry.utils.deepClone(itemData?.flags?.dnd5e ?? {});
  const propertyHasMagicMarker = (properties) => {
    if (properties instanceof Set || Array.isArray(properties)) {
      return Array.from(properties).some((entry) => propertyHasMagicMarker(entry));
    }
    if (typeof properties === "string") {
      return ["mgc", "magic", "magical", "магия", "магический"].includes(normalizeText(properties));
    }
    if (!properties || typeof properties !== "object") {
      return false;
    }
    return propertyHasMagicMarker(properties.value)
      || Object.entries(properties).some(([key, enabled]) => (
        key !== "value" && enabled === true && propertyHasMagicMarker(key)
      ));
  };
  const rarityValue = itemData?.system?.rarity;
  const rarity = normalizeText(
    rarityValue && typeof rarityValue === "object"
      ? rarityValue.value ?? rarityValue.id ?? rarityValue.key ?? rarityValue.slug
      : rarityValue
  );
  const rebreyaMagicMarkers = [
    flags.magical,
    flags.isMagical,
    flags.isMagic,
    flags.magic,
    flags.magicItemId,
    flags.magicId,
    flags.magicItem,
    flags.magicWeaponTemplate,
    flags.magicArmorTemplate,
    flags.magicShieldTemplate,
    flags.magicEquipmentTemplate,
    flags.magicAmmunitionTemplate
  ];
  return normalizeInventorySourceType(flags.sourceType) === "magicItem"
    || normalizeInventorySourceType(flags.itemType) === "magicItem"
    || normalizeInventorySourceType(flags.magicItemType) === "magicItem"
    || propertyHasMagicMarker(itemData?.system?.properties)
    || Boolean(rarity && !["mundane", "none"].includes(rarity))
    || rebreyaMagicMarkers.some(Boolean)
    || Boolean(dnd5eFlags.magical || dnd5eFlags.isMagical || dnd5eFlags.isMagic || dnd5eFlags.magic);
}

export function resolveInventorySaleQuote(itemData, quantity = 1) {
  const currentQuantity = getRawQuantity(itemData);
  const material = isInventoryMaterialItemData(itemData);
  const sellQuantity = currentQuantity > 0
    ? material ? Math.min(currentQuantity, Math.max(0, roundStockQuantity(toNumber(quantity, 1))))
      : Math.max(0.01, Math.min(currentQuantity, roundNumber(toNumber(quantity, 1), 2)))
    : 0;
  const unitCopper = priceToCopper(readInventoryItemUnitPrice(itemData));
  if (itemData?.flags?.[MODULE_ID]?.alchemyCraft?.pending) {
    return { eligible: false, code: "alchemy-pending", message: "Выдача зелья ещё подтверждается.",
      quantity: sellQuantity, unitCopper, multiplier: 0, gainedCopper: 0 };
  }
  if (isMagicalInventoryItem(itemData)) {
    return {
      eligible: false,
      code: "magical-item",
      message: "Магические предметы нельзя продать через партийный склад.",
      quantity: sellQuantity,
      unitCopper,
      multiplier: 0,
      gainedCopper: 0
    };
  }
  const multiplier = foundry.utils.getProperty(itemData, "system.type.value") === "treasure" ? 1 : 0.5;
  if (currentQuantity <= 0) {
    return {
      eligible: false,
      code: "invalid-quantity",
      message: "Inventory item quantity must be greater than zero to sell it.",
      quantity: 0,
      unitCopper,
      multiplier,
      gainedCopper: 0
    };
  }
  const gainedCopper = Math.floor(unitCopper * sellQuantity * multiplier);
  if (unitCopper <= 0 || gainedCopper <= 0) {
    return {
      eligible: false,
      code: "no-price",
      message: "У предмета нет цены для продажи.",
      quantity: sellQuantity,
      unitCopper,
      multiplier,
      gainedCopper: 0
    };
  }
  return {
    eligible: true,
    code: "sellable",
    message: "",
    quantity: sellQuantity,
    unitCopper,
    multiplier,
    gainedCopper
  };
}

function normalizeToolId(value) {
  const text = normalizeText(value);
  if (!text) {
    return "";
  }

  if (REBREYA_TOOL_IDS.has(text)) {
    return text;
  }

  return REBREYA_TOOL_ID_BY_LABEL.get(text) ?? "";
}

function buildDefaultToolState() {
  return {
    owned: false,
    prof: false,
    mod: 0,
    rank: 0
  };
}

function normalizeToolState(value) {
  const mod = roundNumber(toNumber(value?.mod, 0), 2);
  return {
    owned: Boolean(value?.owned),
    prof: Boolean(value?.prof),
    mod: Number.isFinite(mod) ? mod : 0,
    rank: Math.max(0, Math.floor(toNumber(value?.rank, 0)))
  };
}

function normalizeToolsMap(value) {
  const source = value && typeof value === "object" ? value : {};
  const normalizedSource = {};
  for (const [rawKey, rawValue] of Object.entries(source)) {
    const normalizedKey = normalizeToolId(rawKey);
    if (!normalizedKey) {
      continue;
    }

    normalizedSource[normalizedKey] = rawValue;
  }

  const result = {};
  for (const tool of REBREYA_TOOLS) {
    result[tool.id] = normalizeToolState(
      source[tool.id]
      ?? normalizedSource[tool.id]
      ?? buildDefaultToolState()
    );
  }
  return result;
}

function getActorConMod(actor) {
  const conMod = toNumber(foundry.utils.getProperty(actor, "system.abilities.con.mod"), 0);
  return Math.floor(conMod);
}

function resolveEnergyMax(memberState, actorDocument = null) {
  const conOverride = memberState.conModOverride;
  const conMod = conOverride !== null && conOverride !== undefined
    ? Math.floor(toNumber(conOverride, 0))
    : getActorConMod(actorDocument);
  return Math.max(ENERGY_MIN_DAYS, Math.floor(ENERGY_BASE_DAYS + conMod));
}

function clampEnergyCurrent(memberState, actorDocument = null) {
  const maxEnergy = resolveEnergyMax(memberState, actorDocument);
  const current = Math.floor(toNumber(memberState.energyCurrent, maxEnergy));
  return {
    current: Math.max(0, Math.min(maxEnergy, current)),
    max: maxEnergy
  };
}

function sanitizeEmbeddedItemData(itemData, { sourceUuid = "" } = {}) {
  const source = sourceUuid ? preserveItemSourceUuid(itemData, { sourceUuid }) : foundry.utils.deepClone(itemData);
  delete source._id;
  delete source.folder;
  delete source.sort;
  delete source.ownership;
  delete source._stats;
  return source;
}

function clearCraftOutputAttunement(itemData) {
  foundry.utils.setProperty(itemData, "system.attuned", false);
  const system = itemData?.system;
  if (!system || typeof system !== "object" || !Object.hasOwn(system, "attunement")) {
    return;
  }

  const attunement = system.attunement;
  if (attunement && typeof attunement === "object" && !Array.isArray(attunement)) {
    foundry.utils.setProperty(itemData, "system.attunement", {
      ...foundry.utils.deepClone(attunement),
      value: typeof attunement.value === "boolean" ? false : 0
    });
  }
  else if (typeof attunement === "boolean") {
    foundry.utils.setProperty(itemData, "system.attunement", false);
  }
  else if (typeof attunement === "string") {
    foundry.utils.setProperty(itemData, "system.attunement", "");
  }
  else {
    foundry.utils.setProperty(itemData, "system.attunement", 0);
  }
}

function getLegacyInventoryMergeKey(itemData) {
  const flags = foundry.utils.deepClone(itemData?.flags?.[MODULE_ID] ?? {});
  if (flags.sourceType && flags.sourceId) {
    return `source:${flags.sourceType}:${flags.sourceId}`;
  }

  return `custom:${normalizeText(itemData?.name)}:${itemData?.type ?? ""}`;
}

function buildInventoryMergeIndex(actor) {
  const index = new Map();
  for (const item of actor?.items?.contents ?? []) {
    const itemData = item.toObject?.() ?? item;
    const key = getLegacyInventoryMergeKey(itemData);
    if (key && !index.has(key)) {
      index.set(key, item);
    }
  }

  return index;
}

function buildLegacyInventorySourceMergeGroups(actor) {
  const groups = new Map();
  for (const sourceItem of actor?.items?.contents ?? []) {
    const sourceItemData = sanitizeEmbeddedItemData(sourceItem.toObject?.() ?? sourceItem);
    const quantity = isInventoryMaterialItemData(sourceItemData) ? roundStockQuantity(getRawQuantity(sourceItemData)) : roundNumber(getRawQuantity(sourceItemData), 2);
    if (quantity <= 0) {
      continue;
    }

    const key = getLegacyInventoryMergeKey(sourceItemData);
    const existing = groups.get(key);
    if (existing) {
      if (isInventoryMaterialItemData(sourceItemData) && !itemsCanMergeInInventory(existing.itemData, sourceItemData)) throw new Error("Материалы с разным весом или ценой единицы требуют отдельного переноса.");
      existing.quantity = isInventoryMaterialItemData(sourceItemData) ? roundStockQuantity(existing.quantity + quantity) : roundNumber(existing.quantity + quantity, 2);
      continue;
    }

    groups.set(key, {
      key,
      itemData: sourceItemData,
      quantity
    });
  }

  return groups;
}

function getLegacyInventoryPairKey(legacyActorId, groupActorId) {
  return `${legacyActorId}::${groupActorId}`;
}

function getLegacyInventoryMergePairState(groupState, pairKey) {
  return groupState?.migration?.legacyInventoryMergePairs?.[pairKey] ?? {};
}

function getLegacyInventoryItemPairState(item, pairKey, itemKey) {
  return item?.flags?.[MODULE_ID]?.legacyInventoryItemMergePairs?.[pairKey]?.[itemKey] ?? {};
}

function getLegacyInventoryCurrencyPairState(actor, pairKey) {
  return actor?.flags?.[MODULE_ID]?.legacyInventoryCurrencyMergePairs?.[pairKey] ?? {};
}

function getLegacyInventoryCompletionPairState(legacyActor, pairKey) {
  const legacyFlag = legacyActor?.getFlag?.(MODULE_ID, "legacyInventoryMergedIntoGroup") ?? {};
  const pairState = legacyFlag.pairs?.[pairKey] ?? {};
  if (Number(pairState.completedAt) > 0) {
    return pairState;
  }

  const groupActorId = pairKey.split("::").slice(1).join("::");
  if (legacyFlag.groupActorId === groupActorId && Number(legacyFlag.mergedAt) > 0) {
    return {
      groupActorId,
      completedAt: Number(legacyFlag.mergedAt)
    };
  }

  return {};
}

function hasLegacyInventoryCompletionMarker(groupState, legacyActor, pairKey) {
  const pairState = getLegacyInventoryMergePairState(groupState, pairKey);
  if (Number(pairState.completedAt) > 0) {
    return true;
  }

  const legacyPairState = getLegacyInventoryCompletionPairState(legacyActor, pairKey);
  return Number(legacyPairState.completedAt) > 0;
}

function buildDefaultPartyState() {
  return {
    version: 1,
    inventoryActorId: "",
    defaultCapMod: DEFAULT_CAPACITY_MULTIPLIER,
    coverFoodExpenses: false,
    coverWaterExpenses: false,
    members: {}
  };
}

function buildDefaultMemberState(role = "member") {
  const defaults = PARTY_ROLE_DEFAULTS[normalizeRole(role)] ?? PARTY_ROLE_DEFAULTS.member;
  return {
    role: defaults.role,
    foodPerDay: defaults.foodPerDay,
    waterGalPerDay: defaults.waterGalPerDay,
    strOverride: null,
    capModOverride: null,
    capBonusLb: 0,
    conModOverride: null,
    energyCurrent: null,
    tools: normalizeToolsMap({})
  };
}

function buildSupplyItemData(resourceKey, quantity) {
  const isWater = resourceKey === "water";
  const name = isWater ? WATER_ITEM_NAME : FOOD_ITEM_NAME;
  const img = isWater ? WATER_SUPPLY_ICON : FOOD_SUPPLY_ICON;
  const weightPerUnit = isWater ? WATER_LB_PER_GALLON : 1;
  const description = isWater
    ? "<p>Общий запас воды группы. Количество считается в галлонах.</p>"
    : "<p>Общий запас еды группы. Количество считается в фунтах.</p>";

  return {
    name,
    type: "loot",
    img,
    system: {
      description: {
        value: description,
        chat: ""
      },
      unidentified: {
        description: ""
      },
      quantity: Math.max(0, roundNumber(quantity, 2)),
      price: {
        value: 0,
        denomination: "cp"
      },
      weight: {
        value: weightPerUnit,
        units: "lb"
      },
      type: {
        value: "loot",
        subtype: "Запасы"
      }
    },
    flags: {
      [MODULE_ID]: {
        managedPartySupply: true,
        resourceKey
      }
    }
  };
}

export class InventoryService {
  #catalogNameIndexes = new WeakMap();

  async consumeTreatWoundsKitOnce(payload, context) {
    return consumeTreatWoundsKitOnce(this, payload, context, { adapter: this.moduleApi.treatWoundsAdapter });
  }
  constructor(moduleApi) {
    this.moduleApi = moduleApi;
    this.lastGroupContextError = "";
    this.mutationCoordinator = moduleApi.worldMutationCoordinator ?? new WorldMutationCoordinator();
    this.mutationJournal = new DurableMutationJournal({
      readState: () => game.settings.get(MODULE_ID, SETTINGS_KEYS.INVENTORY_MUTATION_JOURNAL),
      writeState: (state) => game.settings.set(MODULE_ID, SETTINGS_KEYS.INVENTORY_MUTATION_JOURNAL, state),
      normalizeState: normalizeInventoryMutationJournal,
      retainTerminal: retainExpeditionCraftReceipt
    });
    this.simpleMutationFingerprints = new Map();
    this.simpleIngressExecutions = new Map();
  }

  #normalizeMemberState(member, fallbackRole = "member") {
    const nextRole = normalizeRole(member?.role ?? fallbackRole);
    const defaults = PARTY_ROLE_DEFAULTS[nextRole] ?? PARTY_ROLE_DEFAULTS.member;
    const strOverride = parseNullableInteger(member?.strOverride, { min: 0 });
    const capModOverride = parseNullableDecimal(member?.capModOverride, { min: 1, precision: 2 });
    const conModOverride = parseNullableInteger(member?.conModOverride);
    const energyCurrent = parseNullableInteger(member?.energyCurrent, { min: 0 });

    return {
      role: nextRole,
      foodPerDay: Math.max(0, roundNumber(toNumber(member?.foodPerDay, defaults.foodPerDay), 2)),
      waterGalPerDay: Math.max(0, roundNumber(toNumber(member?.waterGalPerDay, defaults.waterGalPerDay), 2)),
      strOverride,
      capModOverride,
      capBonusLb: Math.max(0, roundNumber(toNumber(member?.capBonusLb, 0), 2)),
      conModOverride,
      energyCurrent,
      tools: normalizeToolsMap(member?.tools)
    };
  }

  #getState() {
    const rawState = game.settings.get(MODULE_ID, SETTINGS_KEYS.PARTY_STATE);
    const state = foundry.utils.mergeObject(buildDefaultPartyState(), foundry.utils.deepClone(rawState ?? {}));
    state.inventoryActorId = String(state.inventoryActorId ?? "").trim();
    state.defaultCapMod = Math.max(1, roundNumber(toNumber(state.defaultCapMod, DEFAULT_CAPACITY_MULTIPLIER), 2));
    state.coverFoodExpenses = state.coverFoodExpenses === true;
    state.coverWaterExpenses = state.coverWaterExpenses === true;
    state.members = state.members && typeof state.members === "object" ? state.members : {};

    for (const [actorId, member] of Object.entries(state.members)) {
      state.members[actorId] = this.#normalizeMemberState(member);
    }

    return state;
  }

  async #setState(nextState) {
    await game.settings.set(MODULE_ID, SETTINGS_KEYS.PARTY_STATE, nextState);
    return nextState;
  }

  #getGroupInventoryActor() {
    this.lastGroupContextError = "";
    try {
      const context = this.moduleApi.groupContextService?.resolveForCurrentUser?.();
      const groupActor = context?.groupActor ?? null;
      return groupActor?.type === "group" ? groupActor : null;
    }
    catch (error) {
      if (!GROUP_CONTEXT_FALLBACK_ERRORS.has(error?.message)) {
        throw error;
      }

      this.lastGroupContextError = error.message;
      return null;
    }
  }

  #getNativeGroupState(inventoryActor) {
    if (!this.#isNativeGroupInventoryActor(inventoryActor)) {
      return null;
    }
    const service = this.moduleApi.groupContextService;
    const context = service?.resolveForGroup?.(inventoryActor.id)
      ?? service?.resolveForCurrentUser?.()
      ?? null;
    const resolvedGroupId = cleanId(context?.groupId ?? context?.groupActor?.id);
    if (resolvedGroupId && resolvedGroupId !== cleanId(inventoryActor.id)) {
      return null;
    }
    return context?.groupState && typeof context.groupState === "object"
      ? context.groupState
      : null;
  }

  #getSupplyCoverage(state, inventoryActor) {
    const scoped = this.#getNativeGroupState(inventoryActor)?.supplyCoverage;
    return {
      coverFoodExpenses: scoped?.coverFoodExpenses ?? state.coverFoodExpenses,
      coverWaterExpenses: scoped?.coverWaterExpenses ?? state.coverWaterExpenses
    };
  }

  canManagePartyInventory(actor = null) {
    if (game.user?.isGM) {
      return true;
    }

    const inventoryActor = actor ?? (() => {
      const groupActor = this.#getGroupInventoryActor();
      if (groupActor) {
        return groupActor;
      }

      const state = this.#getState();
      return state.inventoryActorId ? game.actors.get(state.inventoryActorId) ?? null : null;
    })();
    return inventoryActor?.isOwner === true;
  }

  canDropInventoryItems(actor = null) {
    if (this.canManagePartyInventory(actor)) {
      return true;
    }

    try {
      const context = this.moduleApi.groupContextService?.resolveForCurrentUser?.();
      const groupActor = context?.groupActor ?? null;
      const inventoryActor = actor ?? groupActor;
      return Boolean(
        context?.canManage
        && groupActor?.id
        && inventoryActor?.id === groupActor.id
        && isManagedPartyGroup(groupActor)
      );
    }
    catch (error) {
      if (GROUP_CONTEXT_FALLBACK_ERRORS.has(error?.message)) {
        return false;
      }
      throw error;
    }
  }

  #assertCanManagePartyInventory(actor = null) {
    if (!this.canManagePartyInventory(actor)) {
      throw new Error("Партийным инвентарём управляют владельцы склада.");
    }
  }

  #assertActiveGmCraftMutation() {
    if (!isActiveGmClient()) {
      throw new Error("Craft inventory mutations can only be run by the active GM.");
    }
  }

  #craftExecutionContextError(error) {
    const normalized = error instanceof Error
      ? error
      : new Error(String(error ?? "Craft execution context changed."));
    CRAFT_EXECUTION_CONTEXT_ERRORS.add(normalized);
    return normalized;
  }

  #isCraftExecutionContextError(error) {
    return error instanceof Error && CRAFT_EXECUTION_CONTEXT_ERRORS.has(error);
  }

  #resolveCraftExecutionContext(options = {}) {
    const source = options && typeof options === "object" ? options : {};
    const requestedGroupId = cleanId(source.groupId);
    const guards = [...new Set([source.guard, source.assertExecutionContext].filter((guard) => guard != null))];
    if (guards.some((guard) => typeof guard !== "function")) {
      throw new TypeError("Craft execution guards must be functions.");
    }
    const groupContextService = this.moduleApi.groupContextService;
    if (typeof groupContextService?.resolveForGroup !== "function") {
      throw new Error("Craft inventory mutations require groupContextService.resolveForGroup().");
    }

    let resolved;
    try {
      this.#assertActiveGmCraftMutation();
      for (const guard of guards) guard();
      resolved = groupContextService.resolveForGroup(requestedGroupId);
    }
    catch (error) {
      throw this.#craftExecutionContextError(error);
    }

    const actor = resolved?.groupActor ?? null;
    const groupId = requestedGroupId || cleanId(resolved?.groupId) || cleanId(actor?.id);
    if (!actor?.id || !groupId || cleanId(actor.id) !== groupId) {
      throw this.#craftExecutionContextError(
        this.#inventoryReconciliationError("Craft execution group actor does not match the captured group.")
      );
    }
    const destinationId = cleanId(source.destinationId);
    const destination = !destinationId || destinationId === actor.id ? actor
      : resolved.memberActorIds?.includes(destinationId) ? game.actors?.get?.(destinationId) : null;
    if (!destination) throw this.#inventoryReconciliationError("Craft destination is unavailable.");
    const execution = Object.freeze({
      groupId,
      groupActorId: cleanId(actor.id),
      actorId: cleanId(destination.id),
      actor: destination,
      guards: Object.freeze(guards)
    });
    this.#assertCraftExecutionContext(execution);
    return execution;
  }

  #assertCraftExecutionContext(execution) {
    try {
      this.#assertActiveGmCraftMutation();
      for (const guard of execution.guards) guard();
      const resolved = this.moduleApi.groupContextService.resolveForGroup(execution.groupId);
      if (cleanId(resolved?.groupId ?? resolved?.groupActor?.id) !== execution.groupId
        || cleanId(resolved?.groupActor?.id) !== execution.groupActorId
        || (execution.actorId !== execution.groupActorId && !resolved.memberActorIds?.includes(execution.actorId))) {
        throw this.#inventoryReconciliationError("Craft execution group changed during mutation.");
      }
    }
    catch (error) {
      throw this.#craftExecutionContextError(error);
    }
  }

  async #awaitCraftExecution(execution, operation) {
    this.#assertCraftExecutionContext(execution);
    let result;
    try {
      result = await operation();
    }
    catch (error) {
      this.#assertCraftExecutionContext(execution);
      throw error;
    }
    this.#assertCraftExecutionContext(execution);
    return result;
  }

  #findCraftMutationRecord(execution, operationId) {
    return this.#awaitCraftExecution(execution, () => this.mutationJournal.find(operationId));
  }

  #startCraftMutationRecord(execution, record) {
    return this.#awaitCraftExecution(execution, () => this.mutationJournal.start(record));
  }

  #checkpointCraftMutationRecord(execution, operationId, expectedPhase, nextPhase, patch = {}) {
    return this.#awaitCraftExecution(
      execution,
      () => this.mutationJournal.checkpoint(operationId, expectedPhase, nextPhase, patch)
    );
  }

  #finishCraftMutationRecord(execution, operationId, result) {
    return this.#awaitCraftExecution(execution, () => this.mutationJournal.finish(operationId, result));
  }

  #assertCraftMutationScope(record, execution, label) {
    if (cleanId(record?.groupId) !== execution.groupId || cleanId(record?.actorId) !== execution.actorId) {
      throw this.#inventoryReconciliationError(`${label} party inventory group or actor changed.`);
    }
  }

  #resolveRecipientCharacter(actorId = "", groupActor = null) {
    const safeActorId = cleanId(actorId);
    const explicitActor = safeActorId ? game.actors?.get?.(safeActorId) ?? null : null;
    const controlledActors = (globalThis.canvas?.tokens?.controlled ?? [])
      .map((token) => token?.actor)
      .filter(Boolean);
    const actor = [
      explicitActor,
      game.user?.character ?? null,
      ...controlledActors
    ].find((candidate) => candidate?.type === "character") ?? null;

    if (!actor) {
      throw new Error("Не выбран персонаж для получения предмета. Назначьте персонажа пользователю или выберите токен персонажа.");
    }

    const memberActor = resolveGroupMemberActor(groupActor, actor);
    if (isManagedPartyGroup(groupActor) && !memberActor) {
      throw new Error("Персонаж для получения предмета не входит в выбранную группу.");
    }

    if (!game.user?.isGM && actor.isOwner === false) {
      throw new Error("У вас нет прав на персонажа, который получает предмет.");
    }

    return memberActor ?? actor;
  }

  #assertInventoryActionSocketAvailable(actor) {
    if (!this.canDropInventoryItems(actor)) {
      throw new Error("У вас нет прав на действия с партийным складом.");
    }

    if (!cleanId(actor?.uuid) || typeof game.socket?.emit !== "function") {
      throw new Error("Не удалось отправить действие склада мастеру.");
    }
  }

  #emitInventoryItemActionRequest(action, payload = {}) {
    game.socket.emit(SOCKET_CHANNEL, {
      type: SOCKET_EVENT_INVENTORY_ITEM_ACTION_REQUEST,
      payload: {
        action,
        ...foundry.utils.deepClone(payload)
      },
      senderId: game.user?.id ?? ""
    });
  }

  #getInventoryItem(actor, itemId) {
    const safeItemId = cleanId(itemId);
    const item = safeItemId ? actor?.items?.get?.(safeItemId) ?? null : null;
    if (!item) {
      throw new Error("Предмет не найден в партийном инвентаре.");
    }
    return item;
  }

  async #depleteInventoryItem(item, quantity) {
    const itemData = item.toObject();
    const currentQuantity = getRawQuantity(itemData);
    if (currentQuantity <= 0) {
      throw new Error("Inventory item quantity must be greater than zero before depletion.");
    }
    const material = isInventoryMaterialItemData(itemData);
    const safeQuantity = material ? Math.min(currentQuantity, roundStockQuantity(toNumber(quantity, 1)))
      : Math.max(0.01, Math.min(currentQuantity, roundNumber(toNumber(quantity, 1), 2)));
    if (safeQuantity <= 0) throw new Error("Inventory depletion quantity must be positive.");
    const nextQuantity = material ? roundStockQuantity(currentQuantity - safeQuantity)
      : roundNumber(currentQuantity - safeQuantity, 2);
    if (nextQuantity <= 0) {
      await item.delete();
    }
    else {
      await item.update(buildInventoryItemQuantityPatch(itemData, nextQuantity));
    }

    return safeQuantity;
  }

  #findMutationItem(actor, mutationId) {
    return actor?.items?.contents?.find((item) => (
      cleanId(item.getFlag?.(MODULE_ID, INVENTORY_MUTATION_FLAG)?.id
        ?? item.flags?.[MODULE_ID]?.[INVENTORY_MUTATION_FLAG]?.id) === mutationId
    )) ?? null;
  }

  #readInventoryTerminal(record) {
    if (record?.terminal !== true) {
      return { terminal: false, value: undefined };
    }
    if (record.result?.ok === false) {
      const error = new Error(record.result.error || "Inventory mutation was compensated.");
      error.code = record.result.code || "inventory-mutation-failed";
      if (record.result.details && typeof record.result.details === "object") {
        error.details = foundry.utils.deepClone(record.result.details);
        Object.assign(error, foundry.utils.deepClone(record.result.details));
      }
      throw error;
    }
    return {
      terminal: true,
      value: foundry.utils.deepClone(record.result?.value)
    };
  }

  #simpleMutationFingerprint(operationType, request) {
    return JSON.stringify({ operationType, ...request });
  }

  #claimSimpleMutationFingerprint(operationId, fingerprint) {
    const current = this.simpleMutationFingerprints.get(operationId);
    if (current && current !== fingerprint) {
      const error = new Error(`Inventory mutation '${operationId}' conflicts with another request.`);
      error.code = "mutation-conflict";
      throw error;
    }
    if (!current) {
      this.simpleMutationFingerprints.set(operationId, fingerprint);
      while (this.simpleMutationFingerprints.size > 256) {
        this.simpleMutationFingerprints.delete(this.simpleMutationFingerprints.keys().next().value);
      }
    }
  }

  #assertSimpleMutationRecord(record, fingerprint) {
    if (record?.kind === "inventory-simple-v1" && cleanId(record.fingerprint) === fingerprint) {
      return;
    }
    const error = new Error(`Inventory mutation '${record?.id ?? ""}' conflicts with the simple transfer request.`);
    error.code = "mutation-conflict";
    throw error;
  }

  #simpleTransferError(code, message, details = {}) {
    const error = new Error(message);
    error.code = code;
    error.details = foundry.utils.deepClone(details);
    Object.assign(error, foundry.utils.deepClone(details));
    return error;
  }

  async #recordSimpleTerminal(record, result) {
    try {
      this.#assertSourceDepletionAuthority();
      await this.mutationJournal.recordTerminal(record, result);
      this.#assertSourceDepletionAuthority();
      return { auditPersisted: true, auditError: null };
    }
    catch (auditError) {
      return { auditPersisted: false, auditError };
    }
  }

  async #finishSimpleFailure(record, error, details = {}) {
    const code = cleanId(error?.code) || "inventory-transfer-failed";
    const message = cleanId(error?.message) || "Inventory transfer failed.";
    const outcomeDetails = {
      inventoryTransferMode: "simple",
      ...foundry.utils.deepClone(details)
    };
    const audit = await this.#recordSimpleTerminal(record, {
      ok: false,
      code,
      error: message,
      details: outcomeDetails
    });
    const failure = this.#simpleTransferError(code, message, {
      ...outcomeDetails,
      ...(audit.auditPersisted ? {} : {
        auditPersisted: false,
        auditWarning: cleanId(audit.auditError?.message) || "Inventory audit outcome was not persisted."
      })
    });
    throw failure;
  }

  #inventoryReconciliationError(message) {
    const error = new Error(message);
    error.code = "reconciliation-required";
    return error;
  }

  #sourceReceiptState(actor, receipt) {
    const item = actor?.items?.get?.(receipt.itemId)
      ?? actor?.items?.contents?.find?.((candidate) => candidate.id === receipt.itemId)
      ?? null;
    if (!item) {
      return {
        item: null,
        applied: receipt.afterQuantity <= 0,
        before: false
      };
    }
    const quantity = getRawQuantity(item.toObject());
    return {
      item,
      applied: inventoryQuantitiesMatch(quantity, receipt.afterQuantity, item.toObject()) && inventoryQuantityStateMatches(item.toObject(), receipt.afterQuantityState),
      before: inventoryQuantitiesMatch(quantity, receipt.beforeQuantity, item.toObject()) && inventoryQuantityStateMatches(item.toObject(), receipt.beforeQuantityState)
    };
  }

  async #applySourceReceipt(actor, receipt) {
    let state = this.#sourceReceiptState(actor, receipt);
    if (state.applied) {
      return;
    }
    if (!state.before || !state.item) {
      throw this.#inventoryReconciliationError("Inventory source quantity no longer matches the prepared receipt.");
    }
    try {
      await this.#depleteInventoryItem(state.item, receipt.delta);
    }
    catch (error) {
      state = this.#sourceReceiptState(actor, receipt);
      if (state.applied) {
        return;
      }
      throw error;
    }
    state = this.#sourceReceiptState(actor, receipt);
    if (!state.applied) {
      throw this.#inventoryReconciliationError("Inventory source debit was not observed after mutation.");
    }
  }

  #assertCraftMutationIdentity(record, kind, request) {
    const sameRequest = JSON.stringify(record?.request ?? null) === JSON.stringify(request);
    if (record?.kind === kind && sameRequest) {
      return;
    }
    const error = new Error(`Inventory mutation '${record?.id ?? ""}' conflicts with the craft request.`);
    error.code = "mutation-conflict";
    throw error;
  }

  #findMaterialInventoryItems(actor, sourceId) {
    const safeSourceId = cleanId(sourceId);
    if (!safeSourceId) {
      return [];
    }
    return collectionValues(actor?.items).filter((item) => {
      const flags = foundry.utils.deepClone(item?.flags?.[MODULE_ID] ?? {});
      const candidateIds = [flags.sourceId, flags.materialId, flags.predominantMaterialId]
        .map(cleanId)
        .filter(Boolean);
      return candidateIds.includes(safeSourceId)
        && normalizeInventorySourceType(flags.sourceType ?? "material") === "material";
    });
  }

  #findMaterialInventoryItem(actor, sourceId) {
    return this.#findMaterialInventoryItems(actor, sourceId)[0] ?? null;
  }

  #prepareCraftDebitReceipts(actor, request) {
    const receipts = [];
    const receiptByItemId = new Map();
    for (const resource of collectCraftMaterialResources(request)) {
      const unitWeight = craftMaterialWeight(request, resource.sourceId);
      const pinned = request.materialAccountingVersion === 2 && unitWeight > 0;
      const items = this.#findMaterialInventoryItems(actor, resource.sourceId)
        .filter((item) => !pinned || readInventoryItemUnitWeight(item.toObject()) === unitWeight);
      if (!items.length) {
        throw Object.assign(new Error(`Craft material '${resource.sourceId}' was not found in party inventory.`),{code:"craft-stock-shortage"});
      }
      let remaining = roundStockQuantity(resource.quantity);
      const pendingComponents = resource.components.map((component) => foundry.utils.deepClone(component));
      for (const item of items) {
        if (remaining <= 0) {
          break;
        }
        const existing = receiptByItemId.get(item.id);
        const beforeQuantity = existing?.afterQuantity
          ?? roundStockQuantity(getRawQuantity(item.toObject()));
        const quantity = roundStockQuantity(Math.min(beforeQuantity, remaining));
        if (quantity <= 0) {
          continue;
        }
        const afterQuantity = roundStockQuantity(beforeQuantity - quantity);
        const components = takeCraftMaterialComponents(pendingComponents, quantity);
        if (existing) {
          existing.quantity = roundStockQuantity(existing.quantity + quantity);
          existing.delta = existing.quantity;
          existing.afterQuantity = afterQuantity;
          existing.components.push(...components);
        }
        else {
          const receipt = {
            ...resource,
            quantity,
            components,
            sourceType: "material",
            itemId: item.id,
            itemUuid: cleanId(item.uuid),
            beforeQuantity,
            afterQuantity,
            delta: quantity,
            ...(request.materialAccountingVersion === 2 ? { itemData: item.toObject(), materialAccountingVersion: 2, beforeQuantityState: captureInventoryItemQuantityState(item.toObject()), afterQuantityState: captureInventoryItemQuantityState(withInventoryItemQuantity(item.toObject(), afterQuantity)) } : {})
          };
          receipts.push(receipt);
          receiptByItemId.set(item.id, receipt);
        }
        remaining = roundStockQuantity(remaining - quantity);
      }
      if (remaining > 0) {
        throw Object.assign(new Error(`Not enough craft material '${resource.sourceId}' in party inventory.`),{code:"craft-stock-shortage"});
      }
    }
    if (request.currencyCopper) receipts.push(this.#craftCurrencyReceipt(actor, -request.currencyCopper));
    return receipts;
  }

  #craftCurrencyReceipt(actor, delta) {
    const beforeCopper = actorCurrencyToCopper(actor);
    const afterCopper = beforeCopper + delta;
    if (!Number.isSafeInteger(afterCopper) || afterCopper < 0) throw new Error("Недостаточно монет для крафта.");
    return {
      sourceType: "currency", beforeCopper, afterCopper,
      before: buildCurrencySnapshot(actor), after: copperToCurrency(afterCopper)
    };
  }

  async #applyCraftCurrencyReceipt(actor, receipt, execution, reverse = false) {
    const before = reverse ? receipt.afterCopper : receipt.beforeCopper;
    const after = reverse ? receipt.beforeCopper : receipt.afterCopper;
    const observed = actorCurrencyToCopper(actor);
    if (observed === after) return null;
    if (observed !== before) throw this.#inventoryReconciliationError("Craft currency changed outside the prepared receipt.");
    try {
      await this.#awaitCraftExecution(execution, () => actor.update(buildCurrencyUpdatePatch(reverse ? receipt.before : receipt.after)));
    }
    catch (error) {
      if (this.#isCraftExecutionContextError(error) || actorCurrencyToCopper(actor) !== after) throw error;
    }
    if (actorCurrencyToCopper(actor) !== after) throw this.#inventoryReconciliationError("Craft currency update was not observed.");
    return null;
  }

  #craftReceiptItem(actor, receipt) {
    return actor?.items?.get?.(receipt.itemId)
      ?? collectionValues(actor?.items).find((item) => item?.id === receipt.itemId)
      ?? null;
  }

  async #updateCraftItemQuantity(item, quantity, execution, state = null) {
    try {
      await this.#awaitCraftExecution(
        execution,
        () => item.update(state ? buildInventoryItemQuantityRestorePatch(state) : buildInventoryItemQuantityPatch(item.toObject(), roundStockQuantity(quantity)))
      );
    }
    catch (error) {
      if (this.#isCraftExecutionContextError(error)) {
        throw error;
      }
      if (!inventoryQuantitiesMatch(getRawQuantity(item.toObject()), quantity, item.toObject())) {
        throw error;
      }
    }
  }

  async #applyCraftDebitReceipt(actor, receipt, execution) {
    this.#assertCraftExecutionContext(execution);
    if (receipt.sourceType === "currency") return this.#applyCraftCurrencyReceipt(actor, receipt, execution);
    const item = this.#craftReceiptItem(actor, receipt);
    if (!item) {
      throw this.#inventoryReconciliationError("Craft reservation source item disappeared.");
    }
    const currentQuantity = getRawQuantity(item.toObject());
    if ((inventoryQuantitiesMatch(currentQuantity, receipt.afterQuantity, item.toObject()) && inventoryQuantityStateMatches(item.toObject(), receipt.afterQuantityState))) {
      return null;
    }
    if (!(inventoryQuantitiesMatch(currentQuantity, receipt.beforeQuantity, item.toObject()) && inventoryQuantityStateMatches(item.toObject(), receipt.beforeQuantityState))) {
      throw this.#inventoryReconciliationError("Craft reservation source quantity changed before debit.");
    }
    await this.#updateCraftItemQuantity(item, receipt.afterQuantity, execution, receipt.afterQuantityState);
    if (!(inventoryQuantitiesMatch(getRawQuantity(item.toObject()), receipt.afterQuantity, item.toObject()) && inventoryQuantityStateMatches(item.toObject(), receipt.afterQuantityState))) {
      throw this.#inventoryReconciliationError("Craft reservation debit was not observed.");
    }
    return null;
  }

  async #compensateCraftDebitReceipt(actor, receipt, execution) {
    this.#assertCraftExecutionContext(execution);
    if (receipt.sourceType === "currency") return this.#applyCraftCurrencyReceipt(actor, receipt, execution, true);
    const item = this.#craftReceiptItem(actor, receipt);
    if (!item) {
      throw this.#inventoryReconciliationError("Craft reservation source item disappeared before compensation.");
    }
    const currentQuantity = getRawQuantity(item.toObject());
    if ((inventoryQuantitiesMatch(currentQuantity, receipt.beforeQuantity, item.toObject()) && inventoryQuantityStateMatches(item.toObject(), receipt.beforeQuantityState))) {
      return;
    }
    if (!(inventoryQuantitiesMatch(currentQuantity, receipt.afterQuantity, item.toObject()) && inventoryQuantityStateMatches(item.toObject(), receipt.afterQuantityState))) {
      throw this.#inventoryReconciliationError("Craft reservation source changed before compensation.");
    }
    await this.#updateCraftItemQuantity(item, receipt.beforeQuantity, execution, receipt.beforeQuantityState);
    if (!(inventoryQuantitiesMatch(getRawQuantity(item.toObject()), receipt.beforeQuantity, item.toObject()) && inventoryQuantityStateMatches(item.toObject(), receipt.beforeQuantityState))) {
      throw this.#inventoryReconciliationError("Craft reservation compensation was not observed.");
    }
  }

  #findCraftMutationItem(actor, mutationId, receiptIndex) {
    return collectionValues(actor?.items).find((item) => {
      const marker = item?.getFlag?.(MODULE_ID, INVENTORY_MUTATION_FLAG)
        ?? item?.flags?.[MODULE_ID]?.[INVENTORY_MUTATION_FLAG]
        ?? {};
      return cleanId(marker.id) === mutationId && Number(marker.receiptIndex) === receiptIndex;
    }) ?? null;
  }

  async #prepareCraftCreditReceipts(actor, request, mutationId, execution) {
    const receipts = [];
    const receiptByTarget = new Map();

    const resources = request.materialAccountingVersion === 2 && request.materialLots ? request.materialLots : collectCraftMaterialResources(request);
    if (request.materialLots) {
      const expected = collectCraftMaterialResources(request);
      for (const resource of expected) {
        const total = roundStockQuantity(resources.filter(lot => lot.sourceId === resource.sourceId).reduce((sum, lot) => sum + lot.quantity, 0));
        if (!inventoryMaterialQuantitiesMatch(total, resource.quantity)) throw new Error("Craft refund lots do not match the unspent reservation.");
      }
      if (resources.some(lot => !expected.some(resource => resource.sourceId === lot.sourceId) || !isInventoryMaterialItemData(lot.itemData) || !(lot.quantity > 0))) throw new Error("Invalid craft refund lot.");
    }
    for (const resource of resources) {
      const originalItem = resource.itemData ? this.#craftReceiptItem(actor, resource) : null;
      const item = resource.itemData ? (originalItem && itemsCanMergeInInventory(originalItem, resource.itemData) ? originalItem : this.#findInventoryMergeCandidate(actor, resource.itemData)) : this.#findMaterialInventoryItem(actor, resource.sourceId);
      const targetKey = item ? `item:${item.id}` : `source:${resource.sourceId}:${resource.itemId ?? ""}`;
      const existing = receiptByTarget.get(targetKey);
      if (existing) {
        existing.quantity = roundStockQuantity(existing.quantity + resource.quantity);
        existing.delta = existing.quantity;
        existing.afterQuantity = roundStockQuantity(existing.beforeQuantity + existing.quantity);
        existing.components ??= [];
        existing.components.push(...(resource.components ?? []));
        if (existing.afterQuantityState) existing.afterQuantityState = captureInventoryItemQuantityState(withInventoryItemQuantity(item?.toObject() ?? existing.itemData, existing.afterQuantity));
        if (existing.itemData) {
          setInventoryItemQuantityData(existing.itemData, existing.afterQuantity);
        }
        continue;
      }

      const beforeQuantity = item ? roundStockQuantity(getRawQuantity(item.toObject())) : 0;
      const afterQuantity = roundStockQuantity(beforeQuantity + resource.quantity);
      let itemData = null;
      if (!item) {
        const receiptIndex = receipts.length;
        itemData = resource.itemData ? sanitizeEmbeddedItemData(resource.itemData) : await this.#awaitCraftExecution(
          execution,
          () => this.buildModelItemData("material", resource.sourceId, resource.quantity)
        );
        setInventoryItemQuantityData(itemData, afterQuantity);
        foundry.utils.setProperty(itemData, `flags.${MODULE_ID}.${INVENTORY_MUTATION_FLAG}`, {
          id: mutationId,
          kind: "craft-release",
          receiptIndex
        });
      }
      const receipt = {
        ...resource,
        sourceType: "material",
        itemId: item?.id ?? "",
        itemUuid: cleanId(item?.uuid),
        created: !item,
        itemData,
        beforeQuantity,
        afterQuantity,
        delta: resource.quantity,
        ...(request.materialAccountingVersion === 2 ? { beforeQuantityState: item ? captureInventoryItemQuantityState(item.toObject()) : null, afterQuantityState: captureInventoryItemQuantityState(withInventoryItemQuantity(item?.toObject() ?? itemData, afterQuantity)) } : {})
      };
      receipts.push(receipt);
      receiptByTarget.set(targetKey, receipt);
    }
    if (request.currencyCopper) receipts.push(this.#craftCurrencyReceipt(actor, request.currencyCopper));
    return receipts;
  }

  async #applyCraftCreditReceipt(actor, mutationId, receipt, receiptIndex, execution) {
    this.#assertCraftExecutionContext(execution);
    if (receipt.sourceType === "currency") return this.#applyCraftCurrencyReceipt(actor, receipt, execution);
    let item = receipt.created
      ? this.#findCraftMutationItem(actor, mutationId, receiptIndex)
      : this.#craftReceiptItem(actor, receipt);
    if (receipt.created) {
      if (!item) {
        try {
            [item] = await this.#awaitCraftExecution(
              execution,
              () => actor.createEmbeddedDocuments("Item", [receipt.itemData], { renderSheet: false })
            );
          }
          catch (error) {
            if (this.#isCraftExecutionContextError(error)) {
              throw error;
            }
          item = this.#findCraftMutationItem(actor, mutationId, receiptIndex);
          if (!item) {
            throw error;
          }
        }
      }
      if (!item || !(inventoryQuantitiesMatch(getRawQuantity(item.toObject()), receipt.afterQuantity, item.toObject()) && inventoryQuantityStateMatches(item.toObject(), receipt.afterQuantityState))) {
        throw this.#inventoryReconciliationError("Craft release item creation was not observed.");
      }
      return {
        itemId: item.id,
        itemUuid: cleanId(item.uuid)
      };
    }

    if (!item) {
      throw this.#inventoryReconciliationError("Craft release target item disappeared.");
    }
    const currentQuantity = getRawQuantity(item.toObject());
    if (!(inventoryQuantitiesMatch(currentQuantity, receipt.afterQuantity, item.toObject()) && inventoryQuantityStateMatches(item.toObject(), receipt.afterQuantityState))) {
      if (!(inventoryQuantitiesMatch(currentQuantity, receipt.beforeQuantity, item.toObject()) && inventoryQuantityStateMatches(item.toObject(), receipt.beforeQuantityState))) {
        throw this.#inventoryReconciliationError("Craft release target quantity changed before credit.");
      }
      await this.#updateCraftItemQuantity(item, receipt.afterQuantity, execution, receipt.afterQuantityState);
    }
    if (!(inventoryQuantitiesMatch(getRawQuantity(item.toObject()), receipt.afterQuantity, item.toObject()) && inventoryQuantityStateMatches(item.toObject(), receipt.afterQuantityState))) {
      throw this.#inventoryReconciliationError("Craft release credit was not observed.");
    }
    return null;
  }

  async #compensateCraftCreditReceipt(actor, mutationId, receipt, receiptIndex, execution) {
    this.#assertCraftExecutionContext(execution);
    if (receipt.sourceType === "currency") return this.#applyCraftCurrencyReceipt(actor, receipt, execution, true);
    const item = receipt.created
      ? this.#findCraftMutationItem(actor, mutationId, receiptIndex)
      : this.#craftReceiptItem(actor, receipt);
    if (receipt.created) {
      if (!item) {
        return;
      }
      if (!(inventoryQuantitiesMatch(getRawQuantity(item.toObject()), receipt.afterQuantity, item.toObject()) && inventoryQuantityStateMatches(item.toObject(), receipt.afterQuantityState))) {
        throw this.#inventoryReconciliationError("Created craft release item changed before compensation.");
      }
      try {
        await this.#awaitCraftExecution(execution, () => item.delete());
      }
      catch (error) {
        if (this.#isCraftExecutionContextError(error)) {
          throw error;
        }
        if (this.#findCraftMutationItem(actor, mutationId, receiptIndex)) {
          throw error;
        }
      }
      return;
    }

    if (!item) {
      throw this.#inventoryReconciliationError("Craft release target disappeared before compensation.");
    }
    const currentQuantity = getRawQuantity(item.toObject());
    if ((inventoryQuantitiesMatch(currentQuantity, receipt.beforeQuantity, item.toObject()) && inventoryQuantityStateMatches(item.toObject(), receipt.beforeQuantityState))) {
      return;
    }
    if (!(inventoryQuantitiesMatch(currentQuantity, receipt.afterQuantity, item.toObject()) && inventoryQuantityStateMatches(item.toObject(), receipt.afterQuantityState))) {
      throw this.#inventoryReconciliationError("Craft release target changed before compensation.");
    }
    await this.#updateCraftItemQuantity(item, receipt.beforeQuantity, execution, receipt.beforeQuantityState);
  }

  #craftReceiptAppliedCount(record) {
    if (record.phase === "prepared") {
      return 0;
    }
    if (record.phase === "committed") {
      return record.receipts.length;
    }
    const match = /^receipt-(\d+)-applied$/u.exec(record.phase);
    return match ? Number(match[1]) : null;
  }

  async #compensateAtomicCraftReceipts(actor, record, error, compensateReceipt, execution) {
    const originalError = error ?? Object.assign(
      new Error(record.failure?.message || "Craft inventory mutation failed."),
      { code: record.failure?.code || "craft-inventory-failed" }
    );
    if (record.phase === "compensated") {
      await this.#finishCraftMutationRecord(execution, record.id, {
        ok: false,
        code: originalError.code ?? "craft-inventory-failed",
        error: originalError.message
      });
      throw originalError;
    }

    try {
      if (record.phase !== "compensating") {
        record = await this.#checkpointCraftMutationRecord(execution, record.id, record.phase, "compensating", {
          failure: {
            code: originalError.code ?? "craft-inventory-failed",
            message: originalError.message
          }
        });
      }
      for (let index = record.receipts.length - 1; index >= 0; index -= 1) {
        await this.#awaitCraftExecution(
          execution,
          () => compensateReceipt(record.receipts[index], index)
        );
        record = await this.#checkpointCraftMutationRecord(execution, record.id, "compensating", "compensating", {
          compensatedThrough: index
        });
      }
      record = await this.#checkpointCraftMutationRecord(execution, record.id, "compensating", "compensated");
    }
    catch (compensationError) {
      if (this.#isCraftExecutionContextError(compensationError)) {
        throw compensationError;
      }
      try {
        await this.#checkpointCraftMutationRecord(execution, record.id, record.phase, "reconciliation-required", {
          compensationFailure: {
            code: compensationError.code ?? "craft-compensation-failed",
            message: compensationError.message
          }
        });
      }
      catch {
        // Preserve both document failures below.
      }
      throw new AggregateError([originalError, compensationError], "Craft inventory mutation and compensation both failed.");
    }

    await this.#finishCraftMutationRecord(execution, record.id, {
      ok: false,
      code: originalError.code ?? "craft-inventory-failed",
      error: originalError.message
    });
    throw originalError;
  }

  async #executeAtomicCraftReceipts(actor, record, execution, { applyReceipt, compensateReceipt }) {
    const terminal = this.#readInventoryTerminal(record);
    if (terminal.terminal) {
      return terminal.value;
    }
    if (record.phase === "reconciliation-required") {
      throw this.#inventoryReconciliationError("Craft inventory mutation requires reconciliation.");
    }
    if (record.phase === "compensating" || record.phase === "compensated") {
      return this.#compensateAtomicCraftReceipts(actor, record, null, compensateReceipt, execution);
    }

    let completedCount = this.#craftReceiptAppliedCount(record);
    if (completedCount === null || completedCount > record.receipts.length) {
      throw this.#inventoryReconciliationError("Craft inventory mutation has an unknown journal phase.");
    }
    try {
      while (completedCount < record.receipts.length) {
        const receiptIndex = completedCount;
        const receiptPatch = await this.#awaitCraftExecution(
          execution,
          () => applyReceipt(record.receipts[receiptIndex], receiptIndex)
        );
        const nextReceipts = foundry.utils.deepClone(record.receipts);
        if (receiptPatch) {
          nextReceipts[receiptIndex] = {
            ...nextReceipts[receiptIndex],
            ...receiptPatch
          };
        }
        record = await this.#checkpointCraftMutationRecord(
          execution,
          record.id,
          record.phase,
          `receipt-${receiptIndex + 1}-applied`,
          { receipts: nextReceipts }
        );
        completedCount += 1;
      }
    }
    catch (error) {
      if (this.#isCraftExecutionContextError(error)) {
        throw error;
      }
      return this.#compensateAtomicCraftReceipts(actor, record, error, compensateReceipt, execution);
    }

    if (record.phase !== "committed") {
      record = await this.#checkpointCraftMutationRecord(execution, record.id, record.phase, "committed");
    }
    const result = record.receipts.map(({ itemData, ...receipt }) => ({ ...receipt, ...(receipt.materialAccountingVersion === 2 ? { itemData } : {}) }));
    await this.#finishCraftMutationRecord(execution, record.id, { ok: true, value: result });
    return foundry.utils.deepClone(result);
  }

  #findCraftOutputItem(actor, mutationId, outputIndex) {
    return collectionValues(actor?.items).find((item) => {
      const marker = item?.getFlag?.(MODULE_ID, INVENTORY_MUTATION_FLAG)
        ?? item?.flags?.[MODULE_ID]?.[INVENTORY_MUTATION_FLAG]
        ?? {};
      return cleanId(marker.id) === mutationId
        && marker.kind === "craft-output"
        && Number(marker.outputIndex) === outputIndex;
    }) ?? null;
  }

  async #loadCraftGearSourceData(output, execution = null) {
    const run = (operation) => execution
      ? this.#awaitCraftExecution(execution, operation)
      : operation();
    const expectedSourceType = output.sourceType ?? "gear";
    const isMagic = expectedSourceType === "magicItem";
    const sourceKey = isMagic ? "magicItemId" : "gearId";
    const packId = `world.${isMagic ? MAGIC_ITEMS_COMPENDIUM_NAME : GEAR_COMPENDIUM_NAME}`;
    const pack = game.packs?.get?.(packId) ?? null;
    const actualPackId = cleanId(pack?.collection ?? pack?.metadata?.id);
    if (!pack || actualPackId !== packId) {
      throw new Error(`Craft gear requires the canonical managed ${packId} source.`);
    }

    let document = null;
    if (output.sourceDocumentId) {
      document = await run(() => pack.getDocument(output.sourceDocumentId));
      if (!document) {
        throw new Error(`Craft gear source document '${output.sourceDocumentId}' was not found in ${packId}.`);
      }
    }
    else {
      const index = await run(() => pack.getIndex({
        fields: [
          `flags.${MODULE_ID}.managed`,
          `flags.${MODULE_ID}.${sourceKey}`,
          `flags.${MODULE_ID}.sourceId`,
          `flags.${MODULE_ID}.sourceType`
        ]
      }));
      const entry = collectionValues(index).find((candidate) => {
        const flags = candidate?.flags?.[MODULE_ID] ?? {};
        const sourceType = normalizeInventorySourceType(flags.sourceType);
        const sourceIds = [flags[sourceKey], flags.sourceId].map(cleanId).filter(Boolean);
        return flags.managed === true
          && sourceType === expectedSourceType
          && sourceIds.length > 0
          && sourceIds.every((sourceId) => sourceId === output.sourceId);
      }) ?? null;
      document = entry ? await run(() => pack.getDocument(entry._id ?? entry.id)) : null;
    }
    if (!document) {
      throw new Error(`Craft gear '${output.sourceId}' was not found in ${packId}.`);
    }

    const sourceData = document.toObject?.() ?? null;
    const flags = foundry.utils.deepClone(sourceData?.flags?.[MODULE_ID] ?? {});
    const sourceIds = [flags[sourceKey], flags.sourceId].map(cleanId).filter(Boolean);
    const documentUuid = cleanId(document.uuid);
    if (!sourceData
      || flags.managed !== true
      || normalizeInventorySourceType(flags.sourceType) !== expectedSourceType
      || sourceIds.length === 0
      || sourceIds.some((sourceId) => sourceId !== output.sourceId)
      || (documentUuid && !documentUuid.startsWith(`Compendium.${packId}.`))) {
      throw new Error(`Craft gear '${output.sourceId}' requires a matching managed canonical source document.`);
    }
    if (!isMagic && isMagicalInventoryItem(sourceData)) {
      throw new Error("Magic items cannot be created as craft outputs.");
    }
    return preserveItemSourceUuid(sourceData, { sourceUuid: documentUuid });
  }

  #buildCraftOutputItemData(sourceData, output, mutationId, outputIndex) {
    if (!sourceData) {
      throw new Error(`Craft gear '${output.sourceId}' has no source document data.`);
    }
    const itemData = sanitizeEmbeddedItemData(sourceData);
    setInventoryItemQuantityData(itemData, output.quantity);
    foundry.utils.setProperty(itemData, "system.equipped", false);
    clearCraftOutputAttunement(itemData);
    itemData.flags = itemData.flags && typeof itemData.flags === "object" ? itemData.flags : {};
    const moduleFlags = {
      ...(itemData.flags[MODULE_ID] ?? {}),
      sourceType: output.sourceType,
      sourceId: output.sourceId,
      [output.sourceType === "magicItem" ? "magicItemId" : "gearId"]: output.sourceId,
      ...(output.materialId ? {predominantMaterialId:output.materialId, predominantMaterialName:output.materialName} : {}),
      crafted: true,
      [INVENTORY_MUTATION_FLAG]: {
        id: mutationId,
        kind: "craft-output",
        outputIndex
      }
    };
    delete moduleFlags.held;
    delete moduleFlags.isHeld;
    delete moduleFlags.heldHands;
    delete moduleFlags.versatileBaseDamageOriginal;
    delete moduleFlags.durability;
    itemData.flags[MODULE_ID] = moduleFlags;
    return itemData;
  }

  #resolveCraftOutputItems(actor, outputs) {
    return outputs.map((output, outputIndex) => {
      const item = this.#findCraftOutputItem(actor, output.mutationId, outputIndex)
        ?? this.#craftReceiptItem(actor, { itemId: output.itemId });
      if (!item) {
        throw this.#inventoryReconciliationError("Craft output item disappeared after creation.");
      }
      return item;
    });
  }

  #craftOutputCreatedCount(record) {
    if (record.phase === "prepared") {
      return 0;
    }
    if (record.phase === "committed") {
      return record.outputs.length;
    }
    const match = /^output-(\d+)-created$/u.exec(record.phase);
    return match ? Number(match[1]) : null;
  }

  async #compensateCreatedMutationItem(actor, mutationId, expectedQuantity, expectedQuantityState = null) {
    const created = this.#findMutationItem(actor, mutationId);
    if (!created) {
      return;
    }
    if (!inventoryQuantitiesMatch(getRawQuantity(created.toObject()), expectedQuantity, created.toObject()) || !inventoryQuantityStateMatches(created.toObject(), expectedQuantityState)) {
      throw this.#inventoryReconciliationError("Created inventory target changed before compensation.");
    }
    try {
      await created.delete();
    }
    catch (error) {
      if (this.#findMutationItem(actor, mutationId)) {
        throw error;
      }
    }
    if (this.#findMutationItem(actor, mutationId)) {
      throw this.#inventoryReconciliationError("Created inventory target still exists after compensation.");
    }
  }

  async #takeInventoryItemFromActor(inventoryActor, itemId, targetActor, quantity = 1, options = {}) {
    const operationId = createInventoryMutationId("inventory-take", options.mutationId);
    const fingerprint = this.#simpleMutationFingerprint("take", {
      sourceActorId: cleanId(inventoryActor?.id),
      sourceItemId: cleanId(itemId),
      targetActorId: cleanId(targetActor?.id),
      quantity: roundStockQuantity(toNumber(quantity, 1)),
      ...(options.expectedSourceQuantity != null ? { expectedSourceQuantity: options.expectedSourceQuantity } : {})
    });
    this.#claimSimpleMutationFingerprint(operationId, fingerprint);
    const record = await this.mutationJournal.find(operationId);
    if (record?.kind === INVENTORY_GRAPH_TRANSFER_KIND || isInventoryGraphItem(inventoryActor, inventoryActor.items.get(itemId))) {
      return this.mutationCoordinator.run("inventory", () => this.#executeTakeInventoryItem(inventoryActor, itemId, targetActor, quantity,
        { ...options, mutationId: operationId, fingerprint }));
    }
    return this.mutationCoordinator.runIdempotent(
      "inventory",
      `inventory-simple:take:${operationId}:${fingerprint}`,
      () => this.#executeTakeInventoryItem(inventoryActor, itemId, targetActor, quantity, {
        ...options,
        mutationId: operationId,
        fingerprint
      })
    );
  }

  async #executeTakeInventoryItem(inventoryActor, itemId, targetActor, quantity = 1, {
    mutationId = "",
    fingerprint = "",
    expectedSourceQuantity = null
  } = {}) {
    if (!isActorDocument(targetActor) || targetActor.type !== "character") {
      throw new Error("Предмет можно забрать только в лист персонажа.");
    }
    const operationId = createInventoryMutationId("inventory-take", mutationId);
    const existing = await this.mutationJournal.find(operationId);
    if (!existing && expectedSourceQuantity !== null) {
      this.#assertTransferStock(this.#getInventoryItem(inventoryActor, itemId), quantity, expectedSourceQuantity);
    }
    if (existing?.kind === INVENTORY_GRAPH_TRANSFER_KIND) {
      return transferInventoryGraph({ source: inventoryActor, target: targetActor, itemId, quantity, operationId, fingerprint,
        journal: this.mutationJournal, assertAuthority: () => this.#assertSourceDepletionAuthority(), record: existing });
    }
    if (existing?.kind !== "inventory-simple-v1") {
      if (existing) {
        return this.#executeLegacyTakeInventoryItem(
          inventoryActor,
          itemId,
          targetActor,
          quantity,
          { mutationId: operationId },
          existing
        );
      }
    }
    else {
      this.#assertSimpleMutationRecord(existing, fingerprint);
      const terminal = this.#readInventoryTerminal(existing);
      if (terminal.terminal) return terminal.value;
      throw this.#simpleTransferError(
        "transfer-manual-review",
        "Inventory transfer has an incomplete simple terminal record.",
        { operationId, sourceActorId: inventoryActor.id, targetActorId: targetActor.id }
      );
    }

    this.#assertSourceDepletionAuthority();
    const orphanedTarget = this.#findMutationItem(targetActor, operationId);
    if (orphanedTarget) {
      throw this.#simpleTransferError(
        "transfer-manual-review",
        "Inventory target exists without a terminal transfer outcome; verify source and recipient manually.",
        {
          operationId,
          sourceActorId: inventoryActor.id,
          targetActorId: targetActor.id,
          sourceItemId: cleanId(itemId),
          targetItemId: orphanedTarget.id
        }
      );
    }
    const item = this.#getInventoryItem(inventoryActor, itemId);
    const pendingGraphs = await this.mutationJournal.listPending();
    if (pendingGraphs.some(record => record.kind === INVENTORY_GRAPH_TRANSFER_KIND && record.sourceActorId === inventoryActor.id
      && record.graph.nodes.some(node => node._id === itemId))) throw this.#simpleTransferError("graph-manual-review", "Сначала завершите перенос дерева этого предмета.");
    if (item.flags?.[MODULE_ID]?.installedUpgrade?.hostItemId) throw this.#simpleTransferError("installed-upgrade", "Сначала снимите усовершенствование с предмета.");
    if (isInventoryGraphItem(inventoryActor, item)) {
      return transferInventoryGraph({ source: inventoryActor, target: targetActor, itemId, quantity, operationId, fingerprint,
        journal: this.mutationJournal, assertAuthority: () => this.#assertSourceDepletionAuthority() });
    }
    const itemData = sanitizeEmbeddedItemData(item.toObject());
    const beforeQuantity = getRawQuantity(itemData);
    if (beforeQuantity <= 0) {
      throw new Error("Inventory item quantity must be greater than zero to take it.");
    }
    const takeQuantity = isInventoryMaterialItemData(itemData) ? Math.min(beforeQuantity, roundStockQuantity(toNumber(quantity, 1))) : Math.max(0.01, Math.min(beforeQuantity, roundNumber(toNumber(quantity, 1), 2)));
    if (takeQuantity <= 0) throw new Error("Количество должно быть положительным.");
    const sourceReceipt = {
      itemId: item.id,
      beforeQuantity,
      afterQuantity: roundStockQuantity(beforeQuantity - takeQuantity),
      delta: takeQuantity,
      ...(isInventoryMaterialItemData(itemData) ? { beforeQuantityState: captureInventoryItemQuantityState(itemData), afterQuantityState: captureInventoryItemQuantityState(withInventoryItemQuantity(itemData, roundStockQuantity(beforeQuantity - takeQuantity))) } : {})
    };
    setInventoryItemQuantityData(itemData, takeQuantity);
    foundry.utils.setProperty(itemData, `flags.${MODULE_ID}.${INVENTORY_MUTATION_FLAG}`, {
      id: operationId,
      kind: "take"
    });
    const terminalRecord = {
      id: operationId,
      kind: "inventory-simple-v1",
      phase: "committed",
      fingerprint,
      operationType: "take",
      sourceActorId: inventoryActor.id,
      targetActorId: targetActor.id
    };

    let createdItem = this.#findMutationItem(targetActor, operationId);
    if (createdItem) {
      await this.#finishSimpleFailure(
        terminalRecord,
        this.#simpleTransferError(
          "transfer-manual-review",
          "Inventory target already exists without a terminal transfer outcome."
        ),
        {
          operationId,
          sourceActorId: inventoryActor.id,
          targetActorId: targetActor.id,
          sourceItemId: item.id,
          targetItemId: createdItem.id,
          expectedSourceQuantity: beforeQuantity,
          expectedTargetQuantity: takeQuantity
        }
      );
    }

    try {
      this.#assertSourceDepletionAuthority();
      [createdItem] = await targetActor.createEmbeddedDocuments("Item", [itemData], {
        renderSheet: false
      });
      this.#assertSourceDepletionAuthority();
    }
    catch (error) {
      this.#assertSourceDepletionAuthority();
      createdItem = this.#findMutationItem(targetActor, operationId);
      if (!createdItem) {
        await this.#finishSimpleFailure(terminalRecord, error, {
          operationId,
          sourceActorId: inventoryActor.id,
          targetActorId: targetActor.id,
          sourceItemId: item.id
        });
      }
    }
    if (!createdItem
      || !inventoryQuantitiesMatch(getRawQuantity(createdItem.toObject()), takeQuantity, createdItem.toObject())
      || (isInventoryMaterialItemData(itemData) && !inventoryQuantityStateMatches(createdItem.toObject(), captureInventoryItemQuantityState(itemData)))) {
      await this.#finishSimpleFailure(
        terminalRecord,
        this.#simpleTransferError(
          "transfer-manual-review",
          "Created inventory target could not be verified."
        ),
        {
          operationId,
          sourceActorId: inventoryActor.id,
          targetActorId: targetActor.id,
          sourceItemId: item.id,
          targetItemId: createdItem?.id ?? "",
          expectedTargetQuantity: takeQuantity
        }
      );
    }

    try {
      this.#assertSourceDepletionAuthority();
      await this.#applySourceReceipt(inventoryActor, sourceReceipt);
      this.#assertSourceDepletionAuthority();
    }
    catch (debitError) {
      const sourceState = this.#sourceReceiptState(inventoryActor, sourceReceipt);
      if (!sourceState.before) {
        await this.#finishSimpleFailure(
          terminalRecord,
          this.#simpleTransferError(
            "transfer-manual-review",
            "Inventory transfer requires manual review after source quantity drift."
          ),
          {
            operationId,
            sourceActorId: inventoryActor.id,
            targetActorId: targetActor.id,
            sourceItemId: item.id,
            targetItemId: createdItem.id,
            sourceBeforeQuantity: beforeQuantity,
            sourceAfterQuantity: sourceReceipt.afterQuantity,
            targetExpectedQuantity: takeQuantity,
            debitError: cleanId(debitError?.message)
          }
        );
      }
      try {
        this.#assertSourceDepletionAuthority();
        await this.#compensateCreatedMutationItem(targetActor, operationId, takeQuantity, isInventoryMaterialItemData(itemData) ? captureInventoryItemQuantityState(itemData) : null);
        this.#assertSourceDepletionAuthority();
      }
      catch (rollbackError) {
        await this.#finishSimpleFailure(
          terminalRecord,
          this.#simpleTransferError(
            "transfer-manual-review",
            "Inventory transfer requires manual review after source debit failure."
          ),
          {
            operationId,
            sourceActorId: inventoryActor.id,
            targetActorId: targetActor.id,
            sourceItemId: item.id,
            targetItemId: createdItem.id,
            sourceBeforeQuantity: beforeQuantity,
            sourceAfterQuantity: sourceReceipt.afterQuantity,
            targetExpectedQuantity: takeQuantity,
            debitError: cleanId(debitError?.message),
            rollbackError: cleanId(rollbackError?.message)
          }
        );
      }
      await this.#finishSimpleFailure(
        terminalRecord,
        this.#simpleTransferError(
          "transfer-failed-compensated",
          cleanId(debitError?.message) || "Inventory source debit failed and target credit was rolled back."
        ),
        {
          operationId,
          sourceActorId: inventoryActor.id,
          targetActorId: targetActor.id,
          sourceItemId: item.id,
          sourceBeforeQuantity: beforeQuantity,
          sourceAfterQuantity: sourceReceipt.afterQuantity,
          targetItemId: createdItem.id
        }
      );
    }

    const result = {
      itemName: item.name,
      quantity: takeQuantity,
      actorId: targetActor.id,
      sourceActorId: inventoryActor.id,
      createdItemId: createdItem.id,
      inventoryTransferMode: "simple"
    };
    const audit = await this.#recordSimpleTerminal(terminalRecord, { ok: true, value: result });
    if (!audit.auditPersisted) {
      return {
        ...foundry.utils.deepClone(result),
        auditPersisted: false,
        auditWarning: cleanId(audit.auditError?.message) || "Inventory audit outcome was not persisted."
      };
    }
    return foundry.utils.deepClone(result);
  }

  async #executeLegacyTakeInventoryItem(
    inventoryActor,
    itemId,
    targetActor,
    quantity = 1,
    { mutationId = "" } = {},
    existingRecord = null
  ) {
    const operationId = createInventoryMutationId("inventory-take", mutationId);
    let record = existingRecord;
    if (!record) {
      const item = this.#getInventoryItem(inventoryActor, itemId);
      const itemData = sanitizeEmbeddedItemData(item.toObject());
      const beforeQuantity = getRawQuantity(itemData);
      if (beforeQuantity <= 0) {
        throw new Error("Inventory item quantity must be greater than zero to take it.");
      }
      const takeQuantity = isInventoryMaterialItemData(itemData) ? Math.min(beforeQuantity, roundStockQuantity(toNumber(quantity, 1))) : Math.max(0.01, Math.min(beforeQuantity, roundNumber(toNumber(quantity, 1), 2)));
    if (takeQuantity <= 0) throw new Error("Количество должно быть положительным.");
      setInventoryItemQuantityData(itemData, takeQuantity);
      foundry.utils.setProperty(itemData, `flags.${MODULE_ID}.${INVENTORY_MUTATION_FLAG}`, {
        id: operationId,
        kind: "take"
      });
      record = await this.mutationJournal.start({
        id: operationId,
        kind: "take",
        phase: "prepared",
        sourceActorId: inventoryActor.id,
        targetActorId: targetActor.id,
        itemName: item.name,
        targetItemData: itemData,
        sourceReceipt: {
          itemId: item.id,
          beforeQuantity,
          afterQuantity: roundStockQuantity(beforeQuantity - takeQuantity),
          delta: takeQuantity
        }
      });
    }

    const terminal = this.#readInventoryTerminal(record);
    if (terminal.terminal) {
      return terminal.value;
    }
    if (record.phase === "prepared") {
      let createdItem = this.#findMutationItem(targetActor, operationId);
      if (!createdItem) {
        try {
          [createdItem] = await targetActor.createEmbeddedDocuments("Item", [record.targetItemData], {
            renderSheet: false
          });
        }
        catch (error) {
          createdItem = this.#findMutationItem(targetActor, operationId);
          if (!createdItem) throw error;
        }
      }
      if (!createdItem) {
        throw this.#inventoryReconciliationError("Created inventory target could not be resolved.");
      }
      record = await this.mutationJournal.checkpoint(operationId, "prepared", "target-created", {
        createdItemId: createdItem.id
      });
    }
    if (record.phase === "target-created") {
      try {
        await this.#applySourceReceipt(inventoryActor, record.sourceReceipt);
      }
      catch (error) {
        try {
          await this.#compensateCreatedMutationItem(
            targetActor,
            operationId,
            record.sourceReceipt.delta
          );
          record = await this.mutationJournal.checkpoint(operationId, "target-created", "compensated", {
            failure: { code: error.code ?? "source-debit-failed", message: error.message }
          });
          await this.mutationJournal.finish(operationId, {
            ok: false,
            code: error.code ?? "source-debit-failed",
            error: error.message
          });
        }
        catch (compensationError) {
          try {
            await this.mutationJournal.checkpoint(operationId, "target-created", "reconciliation-required", {
              failure: { code: error.code ?? "source-debit-failed", message: error.message },
              compensationFailure: { code: compensationError.code ?? "target-compensation-failed", message: compensationError.message }
            });
          }
          catch {
            // Preserve the compound failure below.
          }
          throw new AggregateError([error, compensationError], "Inventory take and compensation both failed.");
        }
        throw error;
      }
      record = await this.mutationJournal.checkpoint(operationId, "target-created", "source-debited");
    }
    if (record.phase === "source-debited") {
      record = await this.mutationJournal.checkpoint(operationId, "source-debited", "committed");
    }
    const createdItem = this.#findMutationItem(targetActor, operationId);
    const result = {
      itemName: record.itemName,
      quantity: record.sourceReceipt.delta,
      actorId: targetActor.id,
      createdItemId: createdItem?.id ?? record.createdItemId ?? ""
    };
    await this.mutationJournal.finish(operationId, { ok: true, value: result });
    return foundry.utils.deepClone(result);
  }

  async #deleteInventoryItemFromActor(inventoryActor, itemId) {
    const item = this.#getInventoryItem(inventoryActor, itemId);
    await item.delete();
    return {
      itemId,
      itemName: item.name
    };
  }

  #sellInventoryItemFromActor(inventoryActor, itemId, quantity = 1, options = {}) {
    return this.mutationCoordinator.run(
      "inventory",
      () => this.#executeSellInventoryItem(inventoryActor, itemId, quantity, options)
    );
  }

  async #executeSellInventoryItem(inventoryActor, itemId, quantity = 1, { mutationId = "" } = {}) {
    const operationId = createInventoryMutationId("inventory-sale", mutationId);
    let record = await this.mutationJournal.find(operationId);
    if (!record) {
      const item = this.#getInventoryItem(inventoryActor, itemId);
      const itemData = item.toObject();
      const quote = resolveInventorySaleQuote(itemData, quantity);
      if (!quote.eligible) {
        const error = new Error(quote.message);
        error.code = quote.code;
        throw error;
      }
      const currentQuantity = getRawQuantity(itemData);
      const sellQuantity = quote.quantity;
      const gainedCopper = quote.gainedCopper;
      const beforeCopper = actorCurrencyToCopper(inventoryActor);
      record = await this.mutationJournal.start({
        id: operationId,
        kind: "sale",
        phase: "prepared",
        actorId: inventoryActor.id,
        itemName: item.name,
        gainedCopper,
        sourceReceipt: {
          itemId: item.id,
          beforeQuantity: currentQuantity,
          afterQuantity: roundNumber(currentQuantity - sellQuantity, 2),
          delta: sellQuantity,
          rawItemData: itemData
        },
        currencyReceipt: {
          beforeCopper,
          afterCopper: beforeCopper + gainedCopper
        }
      });
    }

    const terminal = this.#readInventoryTerminal(record);
    if (terminal.terminal) {
      return terminal.value;
    }
    if (record.phase === "prepared") {
      const receipt = record.currencyReceipt;
      const currentCopper = actorCurrencyToCopper(inventoryActor);
      if (currentCopper !== receipt.afterCopper) {
        if (currentCopper !== receipt.beforeCopper) {
          throw this.#inventoryReconciliationError("Inventory sale currency no longer matches the prepared receipt.");
        }
        try {
          await inventoryActor.update(buildCurrencyUpdatePatch(copperToCurrency(receipt.afterCopper)));
        }
        catch (error) {
          if (actorCurrencyToCopper(inventoryActor) !== receipt.afterCopper) throw error;
        }
      }
      record = await this.mutationJournal.checkpoint(operationId, "prepared", "currency-credited");
    }
    if (record.phase === "currency-credited") {
      try {
        await this.#applySourceReceipt(inventoryActor, record.sourceReceipt);
      }
      catch (error) {
        try {
          const currentCopper = actorCurrencyToCopper(inventoryActor);
          if (currentCopper === record.currencyReceipt.afterCopper) {
            try {
              await inventoryActor.update(buildCurrencyUpdatePatch(copperToCurrency(record.currencyReceipt.beforeCopper)));
            }
            catch (compensationError) {
              if (actorCurrencyToCopper(inventoryActor) !== record.currencyReceipt.beforeCopper) {
                throw compensationError;
              }
            }
          }
          else if (currentCopper !== record.currencyReceipt.beforeCopper) {
            throw this.#inventoryReconciliationError("Inventory sale currency changed before compensation.");
          }
          if (actorCurrencyToCopper(inventoryActor) !== record.currencyReceipt.beforeCopper) {
            throw this.#inventoryReconciliationError("Inventory sale currency was not restored by compensation.");
          }
          record = await this.mutationJournal.checkpoint(operationId, "currency-credited", "compensated", {
            failure: { code: error.code ?? "source-debit-failed", message: error.message }
          });
          await this.mutationJournal.finish(operationId, {
            ok: false,
            code: error.code ?? "source-debit-failed",
            error: error.message
          });
        }
        catch (compensationError) {
          try {
            await this.mutationJournal.checkpoint(operationId, "currency-credited", "reconciliation-required", {
              failure: { code: error.code ?? "source-debit-failed", message: error.message },
              compensationFailure: { code: compensationError.code ?? "currency-compensation-failed", message: compensationError.message }
            });
          }
          catch {
            // Preserve the compound failure below.
          }
          throw new AggregateError([error, compensationError], "Inventory sale and compensation both failed.");
        }
        throw error;
      }
      record = await this.mutationJournal.checkpoint(operationId, "currency-credited", "source-debited");
    }
    if (record.phase === "source-debited") {
      record = await this.mutationJournal.checkpoint(operationId, "source-debited", "committed");
    }
    const result = {
      itemName: record.itemName,
      quantity: record.sourceReceipt.delta,
      gainedCopper: record.gainedCopper,
      currency: buildCurrencySnapshot(inventoryActor)
    };
    await this.mutationJournal.finish(operationId, { ok: true, value: result });
    return foundry.utils.deepClone(result);
  }

  async #applyDismantleTargetReceipt(actor, operationId, record) {
    const receipt = record.targetReceipt;
    const hasAcquisitionHistory = receipt.beforeAcquisitionHistory?.version === 1
      && receipt.afterAcquisitionHistory?.version === 1;
    const hasRecordedRouting = Object.hasOwn(record, "destinationFolderId");
    const destinationFolderId = normalizeInventoryFolderTarget(record.destinationFolderId);
    let folderState = null;
    if (hasRecordedRouting) {
      folderState = this.#readInventoryFolderState(actor);
      if ((destinationFolderId && !folderState.folders.some((folder) => folder.id === destinationFolderId))
        || normalizeInventoryFolderTarget(receipt?.folderId) !== destinationFolderId) {
        throw this.#inventoryReconciliationError("Inventory dismantle destination folder disappeared.");
      }
    }
    let item = receipt.created
      ? this.#findMutationItem(actor, operationId)
      : actor.items.get(receipt.itemId);
    if (receipt.created) {
      if (!item) {
        try {
          [item] = await actor.createEmbeddedDocuments("Item", [record.materialItemData]);
        }
        catch (error) {
          item = this.#findMutationItem(actor, operationId);
          if (!item) throw error;
        }
      }
    }
    else {
      if (!item) throw this.#inventoryReconciliationError("Inventory dismantle material target disappeared.");
      if (hasRecordedRouting
        && normalizeInventoryFolderTarget(folderState.itemFolderIds[item.id]) !== destinationFolderId) {
        throw this.#inventoryReconciliationError("Inventory dismantle material moved to another folder.");
      }
      const currentData = item.toObject();
      const currentQuantity = getRawQuantity(currentData);
      const currentHistory = readInventoryAcquisitionHistory(currentData);
      const quantityIsBefore = (inventoryQuantitiesMatch(currentQuantity, receipt.beforeQuantity, receipt.beforeQuantityState ? currentData : null) && inventoryQuantityStateMatches(currentData, receipt.beforeQuantityState));
      const quantityIsAfter = (inventoryQuantitiesMatch(currentQuantity, receipt.afterQuantity, receipt.afterQuantityState ? currentData : null) && inventoryQuantityStateMatches(currentData, receipt.afterQuantityState));
      const historyIsBefore = !hasAcquisitionHistory || inventoryAcquisitionHistoriesMatch(
        currentHistory,
        receipt.beforeAcquisitionHistory
      );
      const historyIsAfter = !hasAcquisitionHistory || inventoryAcquisitionHistoriesMatch(
        currentHistory,
        receipt.afterAcquisitionHistory
      );
      if (!(quantityIsAfter && historyIsAfter)) {
        if (!(quantityIsBefore && historyIsBefore)) {
          throw this.#inventoryReconciliationError("Inventory dismantle material quantity changed.");
        }
        const patch = inventoryReceiptQuantityPatch(item.toObject(), receipt, "after");
        if (hasAcquisitionHistory) {
          patch[`flags.${MODULE_ID}.inventoryAcquisitionHistory`] = receipt.afterAcquisitionHistory;
        }
        try {
          await item.update(patch);
        }
        catch (error) {
          const observed = item.toObject();
          if (!(inventoryQuantitiesMatch(getRawQuantity(observed), receipt.afterQuantity, receipt.afterQuantityState ? observed : null) && inventoryQuantityStateMatches(observed, receipt.afterQuantityState))
            || (hasAcquisitionHistory && !inventoryAcquisitionHistoriesMatch(
              readInventoryAcquisitionHistory(observed),
              receipt.afterAcquisitionHistory
            ))) throw error;
        }
      }
    }
    const observedTarget = item?.toObject?.() ?? {};
    if (!item
      || !(inventoryQuantitiesMatch(getRawQuantity(observedTarget), receipt.afterQuantity, receipt.afterQuantityState ? observedTarget : null) && inventoryQuantityStateMatches(observedTarget, receipt.afterQuantityState))
      || (hasAcquisitionHistory && !inventoryAcquisitionHistoriesMatch(
        readInventoryAcquisitionHistory(observedTarget),
        receipt.afterAcquisitionHistory
      ))) {
      throw this.#inventoryReconciliationError("Inventory dismantle material credit was not observed.");
    }
    if (hasRecordedRouting) {
      folderState = this.#readInventoryFolderState(actor);
      if (destinationFolderId && !folderState.folders.some((folder) => folder.id === destinationFolderId)) {
        throw this.#inventoryReconciliationError("Inventory dismantle destination folder disappeared.");
      }
      const currentFolderId = normalizeInventoryFolderTarget(folderState.itemFolderIds[item.id]);
      if (currentFolderId && currentFolderId !== destinationFolderId) {
        throw this.#inventoryReconciliationError("Inventory dismantle material moved to another folder.");
      }
      if (destinationFolderId && !currentFolderId) {
        const nextFolderState = moveInventoryItemToFolderState(folderState, {
          itemId: item.id,
          folderId: destinationFolderId
        });
        try {
          await this.#writeInventoryFolderState(actor, nextFolderState);
        }
        catch (error) {
          if (JSON.stringify(this.#readInventoryFolderState(actor)) !== JSON.stringify(nextFolderState)) throw error;
        }
      }
    }
    return item;
  }

  async #prepareDismantleRouting(inventoryActor, sourceItem, materialItemData, outputQuantity) {
    const folderState = this.#readInventoryFolderState(inventoryActor);
    const sourceFolderId = normalizeInventoryFolderTarget(folderState.itemFolderIds[cleanId(sourceItem?.id)]);

    const planner = this.moduleApi.inventoryIngressPlanner;
    if (!planner || typeof planner.preview !== "function") {
      throw this.#inventoryReconciliationError("Inventory dismantle routing planner is unavailable.");
    }
    const sourceKey = `dismantle:${cleanId(sourceItem.id)}`;
    const preview = await planner.preview({
      groupActorId: cleanId(inventoryActor.id),
      requestedFolderId: sourceFolderId,
      rows: [{
        sourceKey,
        quantity: outputQuantity,
        itemData: foundry.utils.deepClone(materialItemData),
        legacyFolderId: sourceFolderId,
        container: null
      }],
      batch: true
    });
    const rulesRevision = Number(preview?.rulesRevision);
    const row = Array.isArray(preview?.rows) && preview.rows.length === 1
      ? preview.rows[0]
      : null;
    const actionType = cleanId(row?.action?.type);
    if (cleanId(preview?.groupActorId) !== cleanId(inventoryActor.id)
      || cleanId(row?.sourceKey) !== sourceKey
      || !Number.isSafeInteger(rulesRevision)
      || rulesRevision < 0) {
      throw this.#inventoryReconciliationError("Inventory dismantle routing preview is invalid.");
    }

    let outcome = "";
    let destinationFolderId = null;
    if (actionType === "folder") {
      destinationFolderId = cleanId(row.action.folderId);
      outcome = "folder";
    }
    else if (actionType === "skip") {
      outcome = "skip";
    }
    else if (actionType === "legacy") {
      destinationFolderId = sourceFolderId;
      outcome = "fallback";
    }
    else {
      throw this.#inventoryReconciliationError("Inventory dismantle routing produced a forbidden action.");
    }
    if (destinationFolderId
      && !folderState.folders.some((folder) => folder.id === destinationFolderId)) {
      throw this.#inventoryReconciliationError("Inventory dismantle routing target folder was not found.");
    }
    return {
      sourceFolderId,
      rulesRevision,
      matchedRuleId: cleanId(row.matchedRuleId) || null,
      outcome,
      destinationFolderId
    };
  }

  async #compensateDismantleTargetReceipt(actor, operationId, record) {
    const receipt = record.targetReceipt;
    const hasAcquisitionHistory = receipt.beforeAcquisitionHistory?.version === 1
      && receipt.afterAcquisitionHistory?.version === 1;
    let item = receipt.created
      ? this.#findMutationItem(actor, operationId)
      : actor.items.get(receipt.itemId);
    if (!item) {
      if (receipt.created) return;
      throw this.#inventoryReconciliationError("Inventory dismantle material target disappeared before compensation.");
    }
    const currentData = item.toObject();
    const currentQuantity = getRawQuantity(currentData);
    const currentHistory = readInventoryAcquisitionHistory(currentData);
    if (receipt.created) {
      if (!(inventoryQuantitiesMatch(currentQuantity, receipt.afterQuantity, receipt.afterQuantityState ? currentData : null) && inventoryQuantityStateMatches(currentData, receipt.afterQuantityState))
        || (hasAcquisitionHistory && !inventoryAcquisitionHistoriesMatch(
          currentHistory,
          receipt.afterAcquisitionHistory
        ))) {
        throw this.#inventoryReconciliationError("Created dismantle material changed before compensation.");
      }
      try {
        await item.delete();
      }
      catch (error) {
        item = this.#findMutationItem(actor, operationId);
        if (item) throw error;
      }
      if (this.#findMutationItem(actor, operationId)) {
        throw this.#inventoryReconciliationError("Created dismantle material still exists after compensation.");
      }
      return;
    }
    const quantityIsBefore = (inventoryQuantitiesMatch(currentQuantity, receipt.beforeQuantity, receipt.beforeQuantityState ? currentData : null) && inventoryQuantityStateMatches(currentData, receipt.beforeQuantityState));
    const quantityIsAfter = (inventoryQuantitiesMatch(currentQuantity, receipt.afterQuantity, receipt.afterQuantityState ? currentData : null) && inventoryQuantityStateMatches(currentData, receipt.afterQuantityState));
    const historyIsBefore = !hasAcquisitionHistory || inventoryAcquisitionHistoriesMatch(
      currentHistory,
      receipt.beforeAcquisitionHistory
    );
    const historyIsAfter = !hasAcquisitionHistory || inventoryAcquisitionHistoriesMatch(
      currentHistory,
      receipt.afterAcquisitionHistory
    );
    if (quantityIsBefore && historyIsBefore) return;
    if (!(quantityIsAfter && historyIsAfter)) {
      throw this.#inventoryReconciliationError("Merged dismantle material changed before compensation.");
    }
    const patch = inventoryReceiptQuantityPatch(item.toObject(), receipt, "before");
    if (hasAcquisitionHistory) {
      patch[`flags.${MODULE_ID}.inventoryAcquisitionHistory`] = receipt.beforeAcquisitionHistory;
    }
    try {
      await item.update(patch);
    }
    catch (error) {
      const observed = item.toObject();
      if (!(inventoryQuantitiesMatch(getRawQuantity(observed), receipt.beforeQuantity, receipt.beforeQuantityState ? observed : null) && inventoryQuantityStateMatches(observed, receipt.beforeQuantityState))
        || (hasAcquisitionHistory && !inventoryAcquisitionHistoriesMatch(
          readInventoryAcquisitionHistory(observed),
          receipt.beforeAcquisitionHistory
        ))) throw error;
    }
    const observed = item.toObject();
    if (!(inventoryQuantitiesMatch(getRawQuantity(observed), receipt.beforeQuantity, receipt.beforeQuantityState ? observed : null) && inventoryQuantityStateMatches(observed, receipt.beforeQuantityState))
      || (hasAcquisitionHistory && !inventoryAcquisitionHistoriesMatch(
        readInventoryAcquisitionHistory(observed),
        receipt.beforeAcquisitionHistory
      ))) {
      throw this.#inventoryReconciliationError("Merged dismantle material was not restored by compensation.");
    }
  }

  async #repairLegacyFractionalDismantleMutations(actor) {
    const actorId = cleanId(actor?.id);
    const state = normalizeInventoryMutationJournal(
      game.settings.get(MODULE_ID, SETTINGS_KEYS.INVENTORY_MUTATION_JOURNAL)
    );
    const fractionalRecords = state.records.filter((record) => {
      const afterQuantity = Number(record?.targetReceipt?.afterQuantity);
      return record?.kind === "dismantle"
        && record?.materialAccountingVersion !== 2
        && record?.phase === "prepared"
        && cleanId(record?.actorId) === actorId
        && Number.isFinite(afterQuantity)
        && afterQuantity > 0
        && !Number.isSafeInteger(afterQuantity);
    });
    const records = fractionalRecords
      .filter((record) => record?.terminal !== true)
      .reverse();
    const missingMergeWasCreatedByLegacyCredit = (record) => {
      const receipt = record?.targetReceipt ?? {};
      const materialIdentity = inventoryStackIdentity(record?.materialItemData);
      if (!materialIdentity) return false;
      return fractionalRecords.some((candidate) => {
        const candidateReceipt = candidate?.targetReceipt ?? {};
        const candidateId = cleanId(candidate?.id);
        return candidateReceipt.created === true
          && candidateId
          && (candidate?.terminal !== true
            || candidate?.result?.code === "legacy-fractional-dismantle-repaired")
          && cleanId(candidate?.request?.actorId) === actorId
          && cleanId(candidate?.request?.itemId) === cleanId(record?.request?.itemId)
          && Number(candidate?.request?.quantity) === Number(record?.request?.quantity)
          && cleanId(candidate?.sourceReceipt?.itemId) === cleanId(record?.sourceReceipt?.itemId)
          && inventoryQuantitiesMatch(
            candidate?.sourceReceipt?.beforeQuantity,
            record?.sourceReceipt?.beforeQuantity
          )
          && inventoryQuantitiesMatch(
            candidate?.sourceReceipt?.afterQuantity,
            record?.sourceReceipt?.afterQuantity
          )
          && inventoryQuantitiesMatch(candidate?.sourceReceipt?.delta, record?.sourceReceipt?.delta)
          && inventoryStackIdentity(candidate?.materialItemData) === materialIdentity
          && inventoryQuantitiesMatch(
            Math.max(0, Math.round(Number(candidateReceipt.afterQuantity))),
            receipt.beforeQuantity
          )
          && !this.#findMutationItem(actor, candidateId);
      });
    };

    for (const record of records) {
      const recordId = cleanId(record.id);
      if (!recordId
        || cleanId(record.request?.actorId) !== actorId
        || cleanId(record.request?.itemId) !== cleanId(record.sourceReceipt?.itemId)) {
        throw this.#inventoryReconciliationError("Legacy fractional dismantle record has an invalid request scope.");
      }
      const sourceState = this.#sourceReceiptState(actor, record.sourceReceipt);
      if (!sourceState.before) {
        throw this.#inventoryReconciliationError(
          `Legacy fractional dismantle '${recordId}' source changed before repair.`
        );
      }

      const receipt = record.targetReceipt;
      const coercedAfterQuantity = Math.max(0, Math.round(Number(receipt.afterQuantity)));
      let targetItem = receipt.created
        ? this.#findMutationItem(actor, recordId)
        : actor.items.get(cleanId(receipt.itemId));
      if (receipt.created) {
        if (targetItem) {
          if (!inventoryQuantitiesMatch(getRawQuantity(targetItem.toObject()), coercedAfterQuantity, targetItem.toObject())) {
            throw this.#inventoryReconciliationError(
              `Legacy fractional dismantle '${record.id}' created target changed before repair.`
            );
          }
          try {
            await targetItem.delete();
          }
          catch (error) {
            targetItem = this.#findMutationItem(actor, recordId);
            if (targetItem) throw error;
          }
          if (this.#findMutationItem(actor, recordId)) {
            throw this.#inventoryReconciliationError(
              `Legacy fractional dismantle '${record.id}' created target still exists after repair.`
            );
          }
        }
      }
      else {
        if (!targetItem) {
          if (!missingMergeWasCreatedByLegacyCredit(record)) {
            throw this.#inventoryReconciliationError(
              `Legacy fractional dismantle '${record.id}' merge target disappeared before repair.`
            );
          }
        }
        else {
          const currentQuantity = getRawQuantity(targetItem.toObject());
          if (!inventoryQuantitiesMatch(currentQuantity, receipt.beforeQuantity)) {
            if (!inventoryQuantitiesMatch(currentQuantity, coercedAfterQuantity)) {
              throw this.#inventoryReconciliationError(
                `Legacy fractional dismantle '${record.id}' merge target changed before repair.`
              );
            }
            try {
              await targetItem.update({ "system.quantity": receipt.beforeQuantity });
            }
            catch (error) {
              if (!inventoryQuantitiesMatch(getRawQuantity(targetItem.toObject()), receipt.beforeQuantity, targetItem.toObject())) throw error;
            }
            if (!inventoryQuantitiesMatch(getRawQuantity(targetItem.toObject()), receipt.beforeQuantity, targetItem.toObject())) {
              throw this.#inventoryReconciliationError(
                `Legacy fractional dismantle '${record.id}' merge target was not restored.`
              );
            }
          }
        }
      }

      await this.mutationJournal.finish(recordId, {
        ok: false,
        code: "legacy-fractional-dismantle-repaired",
        error: "Legacy fractional dismantle credit was compensated before retry."
      });
    }
  }

  #dismantleInventoryItemFromActor(inventoryActor, itemId, quantity = 1, options = {}) {
    return this.mutationCoordinator.run(
      "inventory",
      async () => {
        await this.#repairLegacyFractionalDismantleMutations(inventoryActor);
        return this.#executeDismantleInventoryItem(inventoryActor, itemId, quantity, options);
      }
    );
  }

  async #executeDismantleInventoryItem(inventoryActor, itemId, quantity = 1, { mutationId = "" } = {}) {
    const operationId = createInventoryMutationId("inventory-dismantle", mutationId);
    const requestedQuantity = Math.max(1, Math.floor(toNumber(quantity, 1)));
    const request = {
      actorId: cleanId(inventoryActor?.id),
      itemId: cleanId(itemId),
      quantity: requestedQuantity
    };
    let record = await this.mutationJournal.find(operationId);
    if (record && JSON.stringify(record.request ?? null) !== JSON.stringify(request)) {
      throw new Error("Inventory dismantle mutation ID was reused with a different request.");
    }
    if (!record) {
      const item = this.#getInventoryItem(inventoryActor, itemId);
      const model = await this.moduleApi.getModel();
      const itemData = item.toObject();
      const blockReason = getInventoryDismantleBlockReason(itemData);
      if (blockReason) throw new Error(blockReason);
      const currentQuantity = getRawQuantity(itemData);
      if (currentQuantity <= 0) throw new Error("Inventory dismantle source quantity must be greater than zero.");
      const breakQuantity = Math.max(1, Math.min(currentQuantity, requestedQuantity));
      const minimumQuantity = resolveInventoryDismantleMinimumQuantity(itemData, { model });
      if (minimumQuantity === null) throw new Error("Для этого предмета не найден подходящий материал или представимый выход.");
      if (breakQuantity < minimumQuantity) {
        throw new Error(
          `Из выбранного количества не получается целой единицы материала. Нужно разобрать минимум ${minimumQuantity} шт.`
        );
      }
      const [output] = resolveInventoryDismantleOutputs(itemData, breakQuantity, { model });
      const material = output
        ? model.materialById?.get(output.sourceId) ?? null
        : null;
      if (!output || !material) {
        throw new Error("Для этого предмета не найден подходящий материал.");
      }
      let materialItemData = await this.#applyCatalogItemIcon(
        this.#buildMaterialItemData(material, output.quantity)
      );
      const routing = await this.#prepareDismantleRouting(
        inventoryActor,
        item,
        materialItemData,
        output.quantity
      );
      if (routing.outcome === "skip") {
        record = await this.mutationJournal.start({
          id: operationId,
          kind: "dismantle",
          materialAccountingVersion: 2,
          phase: "committed",
          request,
          actorId: inventoryActor.id,
          itemName: item.name,
          materialName: material.name,
          materialWeight: 0,
          sourceFolderId: routing.sourceFolderId,
          rulesRevision: routing.rulesRevision,
          matchedRuleId: routing.matchedRuleId,
          routingOutcome: routing.outcome,
          destinationFolderId: null,
          materialItemData,
          sourceReceipt: {
            itemId: item.id,
            beforeQuantity: currentQuantity,
            afterQuantity: currentQuantity,
            delta: 0
          },
          targetReceipt: null
        });
        const skippedResult = {
          itemName: record.itemName,
          breakQuantity: 0,
          materialName: record.materialName,
          materialWeight: 0,
          skipped: true,
          code: "ingress-skip"
        };
        await this.mutationJournal.finish(operationId, { ok: true, value: skippedResult });
        return foundry.utils.deepClone(skippedResult);
      }
      const folderState = this.#readInventoryFolderState(inventoryActor);
      if (normalizeInventoryFolderTarget(folderState.itemFolderIds[item.id]) !== routing.sourceFolderId
        || (routing.destinationFolderId
          && !folderState.folders.some((folder) => folder.id === routing.destinationFolderId))) {
        throw this.#inventoryReconciliationError("Inventory dismantle folder state changed during preparation.");
      }
      const target = this.#findInventoryMergeCandidate(inventoryActor, materialItemData, {
        folderState,
        folderId: routing.destinationFolderId,
        scoped: true
      });
      const targetBeforeQuantity = target ? getRawQuantity(target.toObject()) : 0;
      const beforeAcquisitionHistory = readInventoryAcquisitionHistory(target?.toObject?.() ?? {});
      const afterAcquisitionHistory = appendInventoryAcquisitionEntry(
        beforeAcquisitionHistory,
        this.#buildDismantleAcquisitionEntry(itemData, item.id, item.name, output.quantity)
      );
      materialItemData = writeInventoryAcquisitionHistory(materialItemData, afterAcquisitionHistory);
      if (!target) {
        foundry.utils.setProperty(materialItemData, `flags.${MODULE_ID}.${INVENTORY_MUTATION_FLAG}`, {
          id: operationId,
          kind: "dismantle"
        });
      }
      record = await this.mutationJournal.start({
        id: operationId,
        kind: "dismantle",
        materialAccountingVersion: 2,
        phase: "prepared",
        request,
        actorId: inventoryActor.id,
        itemName: item.name,
        materialName: material.name,
        materialWeight: readInventoryItemUnitWeight(itemData) * breakQuantity * 0.5,
        sourceFolderId: routing.sourceFolderId,
        rulesRevision: routing.rulesRevision,
        matchedRuleId: routing.matchedRuleId,
        routingOutcome: routing.outcome,
        destinationFolderId: target ? normalizeInventoryFolderTarget(folderState.itemFolderIds[target.id]) : routing.destinationFolderId,
        materialItemData,
        sourceReceipt: {
          itemId: item.id,
          beforeQuantity: currentQuantity,
          afterQuantity: roundNumber(currentQuantity - breakQuantity, 2),
          delta: breakQuantity
        },
        targetReceipt: {
          itemId: target?.id ?? "",
          created: !target,
          beforeQuantity: targetBeforeQuantity,
          afterQuantity: roundStockQuantity(targetBeforeQuantity + output.quantity),
          delta: output.quantity,
          beforeQuantityState: target ? captureInventoryItemQuantityState(target.toObject()) : null,
          afterQuantityState: captureInventoryItemQuantityState(
            withInventoryItemQuantity(target?.toObject?.() ?? materialItemData, targetBeforeQuantity + output.quantity)
          ),
          folderId: target ? normalizeInventoryFolderTarget(folderState.itemFolderIds[target.id]) : routing.destinationFolderId,
          beforeAcquisitionHistory,
          afterAcquisitionHistory
        }
      });
    }

    const terminal = this.#readInventoryTerminal(record);
    if (terminal.terminal) return terminal.value;
    if (record.phase === "prepared") {
      const targetItem = await this.#applyDismantleTargetReceipt(inventoryActor, operationId, record);
      record = await this.mutationJournal.checkpoint(operationId, "prepared", "target-credited", {
        targetItemId: targetItem.id
      });
    }
    if (record.phase === "target-credited") {
      await this.#applyDismantleTargetReceipt(inventoryActor, operationId, record);
      try {
        await this.#applySourceReceipt(inventoryActor, record.sourceReceipt);
      }
      catch (error) {
        try {
          await this.#compensateDismantleTargetReceipt(inventoryActor, operationId, record);
          record = await this.mutationJournal.checkpoint(operationId, "target-credited", "compensated", {
            failure: { code: error.code ?? "source-debit-failed", message: error.message }
          });
          await this.mutationJournal.finish(operationId, {
            ok: false,
            code: error.code ?? "source-debit-failed",
            error: error.message
          });
        }
        catch (compensationError) {
          try {
            await this.mutationJournal.checkpoint(operationId, "target-credited", "reconciliation-required", {
              failure: { code: error.code ?? "source-debit-failed", message: error.message },
              compensationFailure: {
                code: compensationError.code ?? "target-compensation-failed",
                message: compensationError.message
              }
            });
          }
          catch {
            // Preserve the compound failure below.
          }
          throw new AggregateError([error, compensationError], "Inventory dismantle and compensation both failed.");
        }
        throw error;
      }
      record = await this.mutationJournal.checkpoint(operationId, "target-credited", "source-debited");
    }
    if (record.phase === "source-debited") {
      record = await this.mutationJournal.checkpoint(operationId, "source-debited", "committed");
    }
    const result = {
      itemName: record.itemName,
      breakQuantity: record.sourceReceipt.delta,
      materialName: record.materialName,
      materialWeight: record.materialWeight
    };
    await this.mutationJournal.finish(operationId, { ok: true, value: result });
    return foundry.utils.deepClone(result);
  }

  async #writeState(mutator, { guard, inventoryActor = null } = {}) {
    guard?.();
    if (!this.canManagePartyInventory(inventoryActor)) {
      throw new Error("Партийным инвентарём управляют владельцы склада.");
    }

    const state = this.#getState();
    const result = await mutator(state);
    guard?.();
    await this.#setState(state);
    guard?.();
    return result;
  }

  #findSupplyItem(actor, resourceKey) {
    return actor.items.contents.find((item) => {
      const itemResourceKey = item.getFlag(MODULE_ID, "resourceKey");
      if (itemResourceKey === resourceKey) {
        return true;
      }

      const itemName = normalizeText(item.name);
      return resourceKey === "food"
        ? itemName === normalizeText(FOOD_ITEM_NAME)
        : itemName === normalizeText(WATER_ITEM_NAME);
    }) ?? null;
  }

  async #ensureSupplyItem(actor, resourceKey) {
    const existing = this.#findSupplyItem(actor, resourceKey);
    if (existing) {
      return existing;
    }

    const [created] = await actor.createEmbeddedDocuments("Item", [buildSupplyItemData(resourceKey, 0)]);
    return created ?? null;
  }

  #isNativeGroupInventoryActor(actor) {
    return actor?.type === "group";
  }

  #buildPartyMemberRows(state, inventoryActor) {
    if (this.#isNativeGroupInventoryActor(inventoryActor)) {
      const scopedMemberState = this.#getNativeGroupState(inventoryActor)?.memberStateByActorId ?? {};
      return getGroupMemberActors(inventoryActor)
        .map((actorDocument) => {
          const actorId = String(actorDocument?.id ?? "").trim();
          if (!actorId) {
            return null;
          }

          return {
            actorId,
            actor: actorDocument,
            memberState: this.#normalizeMemberState(
              scopedMemberState[actorId]
              ?? state.members?.[actorId]
              ?? buildDefaultMemberState("member")
            )
          };
        })
        .filter((row) => row);
    }

    return Object.entries(state.members)
      .map(([actorId, memberState]) => ({
        actorId,
        actor: game.actors.get(actorId) ?? null,
        memberState: this.#normalizeMemberState(memberState)
      }));
  }

  #assertLegacyPartyMembershipMutable() {
    if (this.#getGroupInventoryActor()) {
      throw new Error(NATIVE_GROUP_MEMBERSHIP_MESSAGE);
    }
  }

  #findInventoryMergeCandidate(actor, itemData, {
    folderState = null,
    folderId = null,
    scoped = false
  } = {}) {
    if (itemData?.flags?.[MODULE_ID]?.[RUNTIME_ITEM_GRAPH_FLAG]) return null;
    const normalizedFolderId = normalizeInventoryFolderTarget(folderId);
    return actor?.items?.contents?.find((candidate) => {
      if (!itemsCanMergeInInventory(candidate, itemData)) return false;
      if (!scoped || isInventoryMaterialItemData(itemData)) return true;
      const candidateFolderId = cleanId(folderState?.itemFolderIds?.[cleanId(candidate?.id)]) || null;
      return candidateFolderId === normalizedFolderId;
    }) ?? null;
  }

  #findInventoryIngressMutationItem(actor, mutationId, sourceKey, outputIndex = undefined) {
    return actor?.items?.contents?.find((item) => {
      const marker = item?.getFlag?.(MODULE_ID, INVENTORY_MUTATION_FLAG)
        ?? item?.flags?.[MODULE_ID]?.[INVENTORY_MUTATION_FLAG]
        ?? {};
      return cleanId(marker.id) === mutationId
        && marker.kind === "ingress"
        && cleanId(marker.sourceKey) === sourceKey
        && (outputIndex === undefined || Number(marker.outputIndex) === outputIndex);
    }) ?? null;
  }

  #assertInventoryIngressBatchRecord(record, fingerprint) {
    if (record?.kind !== "ingress-batch" || record?.fingerprint !== fingerprint) {
      throw new InventoryIngressRuleError(
        "mutation-conflict",
        `Inventory ingress batch '${record?.id ?? ""}' has a different request.`
      );
    }
  }

  #buildInventoryAcquisitionEntry({ sourceOrigin, sourceRow, quantity, context = {} }) {
    const methodByOrigin = {
      lootgen: "lootgen",
      storage: "storage",
      import: "transfer",
      "public-model": "manual",
      "manual-entry": "manual"
    };
    const method = methodByOrigin[sourceOrigin] ?? "other";
    const manual = method === "manual";
    const worldTime = Number(globalThis.game?.time?.worldTime);
    return {
      recordedAt: Date.now(),
      worldTime: Number.isFinite(worldTime) ? worldTime : null,
      quantity,
      method,
      sceneId: cleanId(context.sceneId),
      sceneName: cleanId(context.sceneName),
      sourceType: manual ? "user" : cleanId(context.sourceType || sourceOrigin),
      sourceId: manual
        ? cleanId(context.userId)
        : cleanId(context.sourceId || sourceRow?.sourceKey),
      sourceName: manual
        ? "Ручное добавление"
        : cleanId(context.sourceName || sourceRow?.itemData?.name || sourceOrigin),
      detail: manual ? cleanId(context.userName) : cleanId(context.detail)
    };
  }

  #buildDismantleAcquisitionEntry(sourceItemData, sourceItemId, sourceItemName, quantity) {
    const inherited = readInventoryAcquisitionHistory(sourceItemData).entries[0] ?? null;
    const detail = [inherited?.sceneName, inherited?.sourceName]
      .map(cleanId)
      .filter(Boolean)
      .join(" — ");
    const worldTime = Number(globalThis.game?.time?.worldTime);
    return {
      recordedAt: Date.now(),
      worldTime: Number.isFinite(worldTime) ? worldTime : null,
      quantity,
      method: "dismantle",
      sceneId: cleanId(inherited?.sceneId),
      sceneName: cleanId(inherited?.sceneName),
      sourceType: "item",
      sourceId: cleanId(sourceItemId),
      sourceName: `Разбор — ${cleanId(sourceItemName)}`,
      detail
    };
  }

  #inventoryIngressDerivedRow(previewRow, sourceRow, overrideToRoot, sourceOrigin, acquisitionContext) {
    const action = previewRow.action;
    const effectiveType = overrideToRoot ? "root" : action.type;
    const derivedFolderId = effectiveType === "folder" || effectiveType === "legacy"
      ? normalizeInventoryFolderTarget(action.folderId)
      : null;
    return {
      sourceKey: previewRow.sourceKey,
      sourceIdentity: foundry.utils.deepClone(previewRow.identity),
      itemData: foundry.utils.deepClone(sourceRow.itemData),
      ...(this.#nativeImportRows.has(sourceRow) ? { nativeImportSource: foundry.utils.deepClone(this.#nativeImportRows.get(sourceRow)) } : {}),
      container: foundry.utils.deepClone(sourceRow.container),
      quantity: previewRow.quantity,
      acquisition: this.#buildInventoryAcquisitionEntry({
        sourceOrigin,
        sourceRow,
        quantity: previewRow.quantity,
        context: acquisitionContext
      }),
      matchedRuleId: previewRow.matchedRuleId,
      overrideToRoot,
      action: foundry.utils.deepClone(action),
      effectiveType,
      derivedFolderId,
      dismantlePreview: foundry.utils.deepClone(previewRow.dismantlePreview ?? []),
      phase: effectiveType === "skip" ? "committed" : "prepared",
      targetReceipts: []
    };
  }

  async #prepareInventoryIngressTargetReceipts(actor, folderState, record, row, model) {
    const operationId = record.id;
    if (row.itemData?.flags?.[MODULE_ID]?.[RUNTIME_ITEM_GRAPH_FLAG] && row.effectiveType === "dismantle") {
      throw new InventoryIngressRuleError("dismantle-unavailable", "Составной предмет нельзя разобрать при подборе. Выберите перенос целиком.");
    }
    if (row.container && row.effectiveType === "dismantle" && row.dismantlePreview.length === 0) {
      throw new InventoryIngressRuleError(
        "dismantle-unavailable",
        `Portable container '${row.sourceKey}' cannot be dismantled.`
      );
    }
    const targetRows = row.effectiveType === "dismantle"
      ? row.dismantlePreview.map((output) => {
          const material = model?.materialById?.get?.(cleanId(output.sourceId)) ?? null;
          if (!material) {
            throw this.#inventoryReconciliationError(
              `Inventory ingress material '${cleanId(output.sourceId)}' is no longer available.`
            );
          }
          return {
            itemData: this.#buildMaterialItemData(material, output.quantity),
            quantity: output.quantity,
            folderId: null,
            scoped: true,
            acquisition: this.#buildDismantleAcquisitionEntry(
              row.itemData,
              row.itemData?._id ?? row.itemData?.id ?? row.sourceKey,
              row.itemData?.name,
              output.quantity
            )
          };
        })
      : row.container
        ? [{
          container: foundry.utils.deepClone(row.container),
          quantity: 1,
          folderId: row.derivedFolderId,
          scoped: row.effectiveType !== "legacy",
          acquisition: foundry.utils.deepClone(row.acquisition)
        }]
        : [{
          itemData: foundry.utils.deepClone(row.itemData),
          quantity: row.quantity,
          folderId: row.derivedFolderId,
          scoped: row.effectiveType !== "legacy",
          acquisition: foundry.utils.deepClone(row.acquisition)
        }];

    for (const target of targetRows) {
      if (target.itemData) {
        target.itemData = await this.#applyCatalogItemIcon(target.itemData);
      }
    }

    return targetRows.map((target, outputIndex) => {
      if (target.container) {
        const beforeAcquisitionHistory = readInventoryAcquisitionHistory({});
        const afterAcquisitionHistory = appendInventoryAcquisitionEntry(
          beforeAcquisitionHistory,
          { ...target.acquisition, quantity: 1 }
        );
        return {
          outputIndex,
          container: foundry.utils.deepClone(target.container),
          itemId: "",
          created: true,
          beforeQuantity: 0,
          afterQuantity: 1,
          delta: 1,
          beforeAcquisitionHistory,
          afterAcquisitionHistory,
          folderId: target.folderId,
          scoped: target.scoped
        };
      }
      let itemData = sanitizeEmbeddedItemData(target.itemData);
      setInventoryItemQuantityData(itemData, target.quantity);
      const candidate = this.#findInventoryMergeCandidate(actor, itemData, {
        folderState,
        folderId: target.folderId,
        scoped: target.scoped
      });
      const beforeQuantity = candidate ? getRawQuantity(candidate.toObject()) : 0;
      const beforeAcquisitionHistory = readInventoryAcquisitionHistory(candidate?.toObject?.() ?? {});
      const afterAcquisitionHistory = appendInventoryAcquisitionEntry(
        beforeAcquisitionHistory,
        { ...target.acquisition, quantity: target.quantity }
      );
      itemData = writeInventoryAcquisitionHistory(itemData, afterAcquisitionHistory);
      if (!candidate) {
        foundry.utils.setProperty(itemData, `flags.${MODULE_ID}.${INVENTORY_MUTATION_FLAG}`, {
          id: operationId,
          kind: "ingress",
          sourceKey: row.sourceKey,
          outputIndex
        });
      }
      const runtimeGraph = itemData.flags?.[MODULE_ID]?.[RUNTIME_ITEM_GRAPH_FLAG];
      const graphItemIds = runtimeGraph
        ? buildRuntimeGraphDocuments(runtimeGraph, `${operationId}:${row.sourceKey}:${outputIndex}`, itemData, { actorId: actor.id }).documents.map(data => data._id)
        : null;
      return {
        outputIndex,
        itemData,
        ...(graphItemIds ? { graphItemIds } : {}),
        itemId: candidate?.id ?? "",
        created: !candidate,
        beforeQuantity,
        afterQuantity: roundStockQuantity(beforeQuantity + target.quantity),
        ...(isInventoryMaterialItemData(itemData) ? {
          beforeQuantityState: candidate ? captureInventoryItemQuantityState(candidate.toObject()) : null,
          afterQuantityState: captureInventoryItemQuantityState(withInventoryItemQuantity(candidate?.toObject?.() ?? itemData, beforeQuantity + target.quantity))
        } : {}),
        delta: target.quantity,
        beforeAcquisitionHistory,
        afterAcquisitionHistory,
        folderId: candidate && isInventoryMaterialItemData(itemData)
          ? normalizeInventoryFolderTarget(folderState.itemFolderIds[candidate.id]) : target.folderId,
        scoped: target.scoped
      };
    });
  }

  async #applyInventoryIngressTargetReceipt(actor, record, row, receipt, grantContainer = null) {
    const runtimeGraph = receipt.itemData?.flags?.[MODULE_ID]?.[RUNTIME_ITEM_GRAPH_FLAG];
    if (runtimeGraph) {
      const graphOperationId = `${record.id}:${row.sourceKey}:${receipt.outputIndex}`;
      if (receipt.graphItemIds) {
        const expectedIds = buildRuntimeGraphDocuments(runtimeGraph, graphOperationId, receipt.itemData, { actorId: actor.id }).documents.map(data => data._id);
        if (JSON.stringify(receipt.graphItemIds) !== JSON.stringify(expectedIds)) throw this.#inventoryReconciliationError("Prepared graph document IDs changed.");
      }
      const recoverMissing = (record.sourceOrigin === "lootgen" && record.allowPreparedLootgenGraph === true
        && Boolean(readLootgenPreparedComposition(receipt.itemData)))
        || (record.sourceOrigin === "import" && Boolean(row.nativeImportSource));
      const root = await materializeRuntimeItemGraph(actor, runtimeGraph, graphOperationId, receipt.itemData, { recoverMissing });
      if (record.native === true) receipt.nativeGraphSnapshot = captureRuntimeItemGraph(actor, root).nodes;
      return root.id;
    }
    if (receipt.container) {
      if (typeof grantContainer !== "function") {
        throw new InventoryIngressRuleError(
          "container-grant-unavailable",
          "Portable inventory ingress requires a container grant adapter."
        );
      }
      const root = await grantContainer({
        actor,
        container: foundry.utils.deepClone(receipt.container),
        sourceKey: row.sourceKey,
        mutationId: `${record.id}:${row.sourceKey}`,
        folderId: receipt.folderId
      });
      const itemId = cleanId(root?.id);
      if (!itemId) throw this.#inventoryReconciliationError("Portable container root was not observed.");
      const rootHistory = readInventoryAcquisitionHistory(root?.toObject?.() ?? {});
      if (!inventoryAcquisitionHistoriesMatch(rootHistory, receipt.afterAcquisitionHistory)) {
        if (!inventoryAcquisitionHistoriesMatch(rootHistory, receipt.beforeAcquisitionHistory)
          || typeof root?.update !== "function") {
          throw this.#inventoryReconciliationError("Portable container acquisition history changed.");
        }
        try {
          await root.update({
            [`flags.${MODULE_ID}.inventoryAcquisitionHistory`]: receipt.afterAcquisitionHistory
          });
        }
        catch (error) {
          if (!inventoryAcquisitionHistoriesMatch(
            readInventoryAcquisitionHistory(root?.toObject?.() ?? {}),
            receipt.afterAcquisitionHistory
          )) throw error;
        }
      }
      return itemId;
    }
    let item = receipt.created
      ? this.#findInventoryIngressMutationItem(actor, record.id, row.sourceKey, receipt.outputIndex)
      : actor.items.get(receipt.itemId);
    const hasAcquisitionHistory = receipt.beforeAcquisitionHistory?.version === 1
      && receipt.afterAcquisitionHistory?.version === 1;
    if (receipt.created) {
      if (!item) {
        try {
          [item] = await actor.createEmbeddedDocuments("Item", [receipt.itemData]);
        }
        catch (error) {
          item = this.#findInventoryIngressMutationItem(actor, record.id, row.sourceKey, receipt.outputIndex);
          if (!item) throw error;
        }
      }
      const itemData = item?.toObject?.() ?? {};
      if (!(inventoryQuantitiesMatch(getRawQuantity(itemData), receipt.afterQuantity, receipt.afterQuantityState ? itemData : null) && inventoryQuantityStateMatches(itemData, receipt.afterQuantityState))
        || (hasAcquisitionHistory && !inventoryAcquisitionHistoriesMatch(
          readInventoryAcquisitionHistory(itemData),
          receipt.afterAcquisitionHistory
        ))) {
        throw this.#inventoryReconciliationError("Inventory ingress created target quantity changed.");
      }
    }
    else {
      if (!item) throw this.#inventoryReconciliationError("Inventory ingress merge target disappeared.");
      const currentData = item.toObject();
      const currentQuantity = getRawQuantity(currentData);
      const quantityIsBefore = (inventoryQuantitiesMatch(currentQuantity, receipt.beforeQuantity, receipt.beforeQuantityState ? currentData : null) && inventoryQuantityStateMatches(currentData, receipt.beforeQuantityState));
      const quantityIsAfter = (inventoryQuantitiesMatch(currentQuantity, receipt.afterQuantity, receipt.afterQuantityState ? currentData : null) && inventoryQuantityStateMatches(currentData, receipt.afterQuantityState));
      const currentHistory = readInventoryAcquisitionHistory(currentData);
      const historyIsBefore = !hasAcquisitionHistory || inventoryAcquisitionHistoriesMatch(
        currentHistory,
        receipt.beforeAcquisitionHistory
      );
      const historyIsAfter = !hasAcquisitionHistory || inventoryAcquisitionHistoriesMatch(
        currentHistory,
        receipt.afterAcquisitionHistory
      );
      if (!(quantityIsAfter && historyIsAfter)) {
        if (!(quantityIsBefore && historyIsBefore)) {
          throw this.#inventoryReconciliationError("Inventory ingress merge target quantity changed.");
        }
        const patch = inventoryReceiptQuantityPatch(item.toObject(), receipt, "after");
        if (hasAcquisitionHistory) {
          patch[`flags.${MODULE_ID}.inventoryAcquisitionHistory`] = receipt.afterAcquisitionHistory;
        }
        try {
          await item.update(patch);
        }
        catch (error) {
          const observed = item.toObject();
          if (!(inventoryQuantitiesMatch(getRawQuantity(observed), receipt.afterQuantity, receipt.afterQuantityState ? observed : null) && inventoryQuantityStateMatches(observed, receipt.afterQuantityState))
            || (hasAcquisitionHistory && !inventoryAcquisitionHistoriesMatch(
              readInventoryAcquisitionHistory(observed),
              receipt.afterAcquisitionHistory
            ))) throw error;
        }
      }
    }
    if (!item) throw this.#inventoryReconciliationError("Inventory ingress target was not observed.");
    return item.id;
  }

  #nativeImportRows = new WeakMap();

  #assertInventoryIngressGraphSource(rows, sourceOrigin, allowPreparedLootgenGraph) {
    for (const row of rows) {
      if (!row.itemData?.flags?.[MODULE_ID]?.[RUNTIME_ITEM_GRAPH_FLAG]) continue;
      if (sourceOrigin === "storage") continue;
      if (sourceOrigin === "import" && this.#nativeImportRows.has(row)) continue;
      if (sourceOrigin === "lootgen" && allowPreparedLootgenGraph === true && readLootgenPreparedComposition(row.itemData)) continue;
      throw new InventoryIngressRuleError("invalid-runtime-graph", "Составной предмет принимается только от доверенного источника хранилища или лута.");
    }
  }

  async commitInventoryIngressBatch(request, {
    resolveRows,
    debitRow,
    grantContainer = null,
    allowPreparedLootgenGraph = false,
    acquisitionContext = {}
  } = {}) {
    const exactKeys = ["groupActorId", "batchMutationId", "sourceOrigin", "serializedPlan",
      ...(Object.hasOwn(request ?? {}, "sourceExpectation") ? ["sourceExpectation"] : [])];
    if (!request || typeof request !== "object" || Array.isArray(request)
      || Object.keys(request).length !== exactKeys.length
      || !exactKeys.every((key) => Object.hasOwn(request, key))) {
      throw new InventoryIngressRuleError("invalid-batch", "Inventory ingress batch request has an invalid shape.");
    }
    const groupActorId = cleanId(request.groupActorId);
    const batchMutationId = cleanId(request.batchMutationId);
    const sourceOrigin = cleanId(request.sourceOrigin);
    if (!groupActorId || !batchMutationId
      || !new Set(["lootgen", "storage", "import", "public-model", "manual-entry"]).has(sourceOrigin)
      || typeof resolveRows !== "function" || typeof debitRow !== "function") {
      throw new InventoryIngressRuleError("invalid-batch", "Inventory ingress batch dependencies or identity are invalid.");
    }
    if (grantContainer !== null && typeof grantContainer !== "function") {
      throw new InventoryIngressRuleError("invalid-batch", "Inventory ingress container grant must be a function.");
    }
    const planner = this.moduleApi.inventoryIngressPlanner;
    if (!planner || typeof planner.preview !== "function" || typeof planner.assertParity !== "function") {
      throw new InventoryIngressRuleError("planner-unavailable", "Inventory ingress planner is unavailable.");
    }
    const serializedPlan = foundry.utils.deepClone(request.serializedPlan);
    const fingerprint = JSON.stringify({ groupActorId, batchMutationId, sourceOrigin, serializedPlan,
      ...(request.sourceExpectation ? { sourceExpectation: request.sourceExpectation } : {}) });
    const operationId = `inventory-ingress:${batchMutationId}`;
    const nativeActor = await this.getInventoryActor({ create: false, groupActorId });
    if (this.canUseNativeInventory(nativeActor) && ["import", "public-model", "manual-entry"].includes(sourceOrigin)) {
      const sourceRows = await resolveRows({ groupActorId, batchMutationId, sourceOrigin, recovering: false, serializedPlan });
      this.#assertInventoryIngressGraphSource(sourceRows, sourceOrigin, false);
      if (sourceRows.every(row => !row.container && (!row.itemData?.flags?.[MODULE_ID]?.[RUNTIME_ITEM_GRAPH_FLAG]
        || (sourceOrigin === "import" && this.#nativeImportRows.has(row))))) {
        return this.#runNativeIntent(operationId, request, () => this.#commitNativeInventoryIngress(nativeActor, request, sourceRows, debitRow, acquisitionContext));
      }
    }
    const existing = await this.mutationJournal.find(operationId);
    if (existing?.kind === "inventory-simple-v1") {
      this.#assertSimpleMutationRecord(existing, fingerprint);
      const terminal = this.#readInventoryTerminal(existing);
      if (terminal.terminal) return terminal.value;
      throw this.#simpleTransferError(
        "transfer-manual-review",
        "Inventory ingress has an incomplete simple terminal record.",
        { operationId, groupActorId }
      );
    }
    if (existing) {
      return this.#commitLegacyInventoryIngressBatch(request, {
        resolveRows, debitRow, grantContainer, allowPreparedLootgenGraph, acquisitionContext
      });
    }

    this.#claimSimpleMutationFingerprint(operationId, fingerprint);
    const cachedExecution = this.simpleIngressExecutions.get(operationId);
    if (cachedExecution) {
      if (cachedExecution.fingerprint !== fingerprint) {
        throw this.#simpleTransferError(
          "mutation-conflict",
          `Inventory mutation '${operationId}' conflicts with another request.`
        );
      }
      const cachedDecision = await cachedExecution.promise;
      if (cachedDecision.mode === "legacy") {
        return this.#commitLegacyInventoryIngressBatch(request, {
          resolveRows, debitRow, grantContainer, allowPreparedLootgenGraph, acquisitionContext
        });
      }
      return cachedDecision.value;
    }
    const execution = this.mutationCoordinator.run(
      "inventory",
      async () => {
        const queuedExisting = await this.mutationJournal.find(operationId);
        if (queuedExisting?.kind === "inventory-simple-v1") {
          this.#assertSimpleMutationRecord(queuedExisting, fingerprint);
          const terminal = this.#readInventoryTerminal(queuedExisting);
          if (terminal.terminal) return { mode: "simple", value: terminal.value };
          throw this.#simpleTransferError(
            "transfer-manual-review",
            "Inventory ingress has an incomplete simple terminal record.",
            { operationId, groupActorId }
          );
        }
        if (queuedExisting) return { mode: "legacy" };

        const sourceRows = await resolveRows({
          groupActorId,
          batchMutationId,
          sourceOrigin,
          recovering: false,
          serializedPlan: foundry.utils.deepClone(serializedPlan)
        });
        this.#assertInventoryIngressGraphSource(sourceRows, sourceOrigin, allowPreparedLootgenGraph);
        const authoritativePreview = await planner.preview({
          groupActorId,
          requestedFolderId: serializedPlan?.requestedFolderId ?? null,
          rows: sourceRows,
          batch: Array.isArray(sourceRows) && sourceRows.length > 1
        });
        planner.assertParity(serializedPlan, authoritativePreview);
        const sourceByKey = new Map(sourceRows.map((row) => [cleanId(row.sourceKey), row]));
        const overrideKeys = new Set(serializedPlan.rootOverrideSourceKeys ?? []);
        const simpleEligible = authoritativePreview.rows.every((previewRow) => {
          const sourceRow = sourceByKey.get(previewRow.sourceKey);
          const effectiveType = overrideKeys.has(previewRow.sourceKey) ? "root" : previewRow.action.type;
          return !sourceRow?.container && !sourceRow?.itemData?.flags?.[MODULE_ID]?.[RUNTIME_ITEM_GRAPH_FLAG] && effectiveType !== "dismantle";
        });
        if (!simpleEligible) return { mode: "legacy" };

        return {
          mode: "simple",
          value: await this.#commitSimpleInventoryIngressBatch(request, {
            debitRow,
            fingerprint,
            sourceRows,
            authoritativePreview,
            acquisitionContext
          })
        };
      }
    );
    const executionEntry = { fingerprint, promise: execution, settled: false };
    this.simpleIngressExecutions.set(operationId, executionEntry);
    const rememberSettlement = () => {
      if (this.simpleIngressExecutions.get(operationId) !== executionEntry) return;
      executionEntry.settled = true;
      let settledCount = [...this.simpleIngressExecutions.values()]
        .filter((entry) => entry.settled === true)
        .length;
      if (settledCount <= 256) return;
      for (const [cachedOperationId, cachedEntry] of this.simpleIngressExecutions) {
        if (cachedEntry.settled !== true) continue;
        this.simpleIngressExecutions.delete(cachedOperationId);
        settledCount -= 1;
        if (settledCount <= 256) break;
      }
    };
    const discardExecution = () => {
      if (this.simpleIngressExecutions.get(operationId) === executionEntry) {
        this.simpleIngressExecutions.delete(operationId);
      }
    };
    execution.then(
      (settledDecision) => settledDecision?.mode === "simple"
        ? rememberSettlement()
        : discardExecution(),
      (error) => error?.inventoryTransferMode === "simple"
        ? rememberSettlement()
        : discardExecution()
    );
    let decision;
    try {
      decision = await execution;
    }
    catch (error) {
      if (error?.inventoryTransferMode !== "simple") {
        this.simpleIngressExecutions.delete(operationId);
      }
      throw error;
    }
    if (decision.mode === "legacy") {
      this.simpleIngressExecutions.delete(operationId);
      return this.#commitLegacyInventoryIngressBatch(request, {
        resolveRows, debitRow, grantContainer, allowPreparedLootgenGraph, acquisitionContext
      });
    }
    return decision.value;
  }

  async #rollbackSimpleInventoryIngressTarget(actor, record, row, receipt) {
    const graph = receipt.itemData?.flags?.[MODULE_ID]?.[RUNTIME_ITEM_GRAPH_FLAG];
    if (graph && receipt.created) {
      return rollbackRuntimeItemGraph(actor, graph, `${record.id}:${row.sourceKey}:${receipt.outputIndex}`, receipt.itemData, receipt.nativeGraphSnapshot);
    }
    const hasAcquisitionHistory = receipt.beforeAcquisitionHistory?.version === 1
      && receipt.afterAcquisitionHistory?.version === 1;
    if (receipt.created) {
      let item = this.#findInventoryIngressMutationItem(actor, record.id, row.sourceKey, receipt.outputIndex);
      if (!item) return;
      const itemData = item.toObject();
      if (!(inventoryQuantitiesMatch(getRawQuantity(itemData), receipt.afterQuantity, receipt.afterQuantityState ? itemData : null) && inventoryQuantityStateMatches(itemData, receipt.afterQuantityState))
        || (hasAcquisitionHistory && !inventoryAcquisitionHistoriesMatch(
          readInventoryAcquisitionHistory(itemData),
          receipt.afterAcquisitionHistory
        ))) {
        throw this.#inventoryReconciliationError("Inventory ingress created target changed before rollback.");
      }
      try {
        await item.delete();
      }
      catch (error) {
        item = this.#findInventoryIngressMutationItem(actor, record.id, row.sourceKey, receipt.outputIndex);
        if (item) throw error;
      }
      if (this.#findInventoryIngressMutationItem(actor, record.id, row.sourceKey, receipt.outputIndex)) {
        throw this.#inventoryReconciliationError("Inventory ingress created target still exists after rollback.");
      }
      return;
    }

    const item = actor.items.get(receipt.itemId);
    if (!item) {
      throw this.#inventoryReconciliationError("Inventory ingress merge target disappeared before rollback.");
    }
    const currentData = item.toObject();
    const currentQuantity = getRawQuantity(currentData);
    const currentHistory = readInventoryAcquisitionHistory(currentData);
    const quantityIsBefore = (inventoryQuantitiesMatch(currentQuantity, receipt.beforeQuantity, receipt.beforeQuantityState ? currentData : null) && inventoryQuantityStateMatches(currentData, receipt.beforeQuantityState));
    const quantityIsAfter = (inventoryQuantitiesMatch(currentQuantity, receipt.afterQuantity, receipt.afterQuantityState ? currentData : null) && inventoryQuantityStateMatches(currentData, receipt.afterQuantityState));
    const historyIsBefore = !hasAcquisitionHistory || inventoryAcquisitionHistoriesMatch(
      currentHistory,
      receipt.beforeAcquisitionHistory
    );
    const historyIsAfter = !hasAcquisitionHistory || inventoryAcquisitionHistoriesMatch(
      currentHistory,
      receipt.afterAcquisitionHistory
    );
    if (quantityIsBefore && historyIsBefore) return;
    if (!(quantityIsAfter && historyIsAfter)) {
      throw this.#inventoryReconciliationError("Inventory ingress merge target changed before rollback.");
    }
    const patch = inventoryReceiptQuantityPatch(item.toObject(), receipt, "before");
    if (hasAcquisitionHistory) {
      patch[`flags.${MODULE_ID}.inventoryAcquisitionHistory`] = receipt.beforeAcquisitionHistory;
    }
    try {
      await item.update(patch);
    }
    catch (error) {
      const observed = item.toObject();
      if (!(inventoryQuantitiesMatch(getRawQuantity(observed), receipt.beforeQuantity, receipt.beforeQuantityState ? observed : null) && inventoryQuantityStateMatches(observed, receipt.beforeQuantityState))
        || (hasAcquisitionHistory && !inventoryAcquisitionHistoriesMatch(
          readInventoryAcquisitionHistory(observed),
          receipt.beforeAcquisitionHistory
        ))) throw error;
    }
    const observed = item.toObject();
    if (!(inventoryQuantitiesMatch(getRawQuantity(observed), receipt.beforeQuantity, receipt.beforeQuantityState ? observed : null) && inventoryQuantityStateMatches(observed, receipt.beforeQuantityState))
      || (hasAcquisitionHistory && !inventoryAcquisitionHistoriesMatch(
        readInventoryAcquisitionHistory(observed),
        receipt.beforeAcquisitionHistory
      ))) {
      throw this.#inventoryReconciliationError("Inventory ingress merge target was not restored.");
    }
  }

  #inventoryIngressResultRow(row) {
    let filterOutcome = null;
    if (row.matchedRuleId && row.overrideToRoot) {
      filterOutcome = { type: "root" };
    }
    else if (row.matchedRuleId && row.effectiveType === "folder") {
      filterOutcome = {
        type: "folder",
        folderId: row.derivedFolderId,
        folderName: cleanId(row.derivedFolderName) || row.derivedFolderId
      };
    }
    return {
      sourceKey: row.sourceKey,
      matchedRuleId: row.matchedRuleId,
      action: foundry.utils.deepClone(row.action),
      overrideToRoot: row.overrideToRoot,
      derivedFolderId: row.derivedFolderId,
      changed: row.effectiveType !== "skip",
      targetItemIds: row.targetReceipts.map((receipt) => receipt.itemId),
      filterOutcome
    };
  }

  async #commitSimpleInventoryIngressBatch(request, {
    debitRow,
    fingerprint,
    sourceRows,
    authoritativePreview,
    acquisitionContext
  }) {
    const groupActorId = cleanId(request.groupActorId);
    const batchMutationId = cleanId(request.batchMutationId);
    const sourceOrigin = cleanId(request.sourceOrigin);
    const serializedPlan = foundry.utils.deepClone(request.serializedPlan);
    const operationId = `inventory-ingress:${batchMutationId}`;
    const planner = this.moduleApi.inventoryIngressPlanner;

    return this.#runInventoryOrganizationMutation(groupActorId, async (actor) => {
      this.#assertSourceDepletionAuthority();
      const existing = await this.mutationJournal.find(operationId);
      if (existing) {
        this.#assertSimpleMutationRecord(existing, fingerprint);
        const terminal = this.#readInventoryTerminal(existing);
        if (terminal.terminal) return terminal.value;
      }

      planner.assertParity(serializedPlan, authoritativePreview);

      const sourceByKey = new Map(sourceRows.map((row) => [cleanId(row.sourceKey), row]));
      const overrideKeys = new Set(serializedPlan.rootOverrideSourceKeys ?? []);
      let folderState = this.#readInventoryFolderState(actor);
      const folderIds = new Set(folderState.folders.map((folder) => folder.id));
      const rows = authoritativePreview.rows.map((previewRow) => this.#inventoryIngressDerivedRow(
        previewRow,
        sourceByKey.get(previewRow.sourceKey),
        overrideKeys.has(previewRow.sourceKey),
        sourceOrigin,
        acquisitionContext
      ));
      if (rows.some((row) => row.container || row.effectiveType === "dismantle")) {
        throw new InventoryIngressRuleError(
          "plan-stale",
          "Inventory ingress became ineligible for the simple transfer path."
        );
      }
      const missingFolder = rows.find((row) => row.derivedFolderId !== null && !folderIds.has(row.derivedFolderId));
      if (missingFolder) {
        throw new InventoryFolderStateError("folder-not-found", "Inventory ingress target folder was not found.");
      }
      for (const row of rows) {
        const folder = folderState.folders.find((entry) => entry.id === row.derivedFolderId);
        row.derivedFolderName = cleanId(folder?.name);
      }

      const inMemoryRecord = { id: operationId, rows };
      const completedSourceKeys = [];
      const skippedSourceKeys = [];
      const resultRows = [];
      let failedSourceKey = "";
      let failure = null;
      let rollbackFailure = null;

      for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
        const row = rows[rowIndex];
        if (row.effectiveType === "skip") {
          skippedSourceKeys.push(row.sourceKey);
          resultRows.push(this.#inventoryIngressResultRow(row));
          continue;
        }
        if (this.#findInventoryIngressMutationItem(actor, inMemoryRecord.id, row.sourceKey)) {
          failedSourceKey = row.sourceKey;
          failure = this.#simpleTransferError(
            "transfer-manual-review",
            "Inventory ingress has target value without a terminal outcome; manual review is required."
          );
          rollbackFailure = failure;
          break;
        }
        row.targetReceipts = await this.#prepareInventoryIngressTargetReceipts(
          actor,
          folderState,
          inMemoryRecord,
          row,
          null
        );
        try {
          for (const receipt of row.targetReceipts) {
            this.#assertSourceDepletionAuthority();
            receipt.itemId = await this.#applyInventoryIngressTargetReceipt(actor, inMemoryRecord, row, receipt, null);
            this.#assertSourceDepletionAuthority();
            if (receipt.created) {
              folderState = moveInventoryItemToFolderState(folderState, {
                itemId: receipt.itemId,
                folderId: receipt.folderId
              });
            }
          }
          await debitRow(sourceByKey.get(row.sourceKey), {
            groupActorId,
            batchMutationId,
            sourceOrigin,
            sourceKey: row.sourceKey,
            targetReceipts: foundry.utils.deepClone(row.targetReceipts)
          });
          this.#assertSourceDepletionAuthority();
          completedSourceKeys.push(row.sourceKey);
          resultRows.push(this.#inventoryIngressResultRow(row));
        }
        catch (error) {
          failedSourceKey = row.sourceKey;
          failure = error;
          if (error.inventorySourceDebitUncertain === true) {
            rollbackFailure = error;
            break;
          }
          try {
            for (const receipt of [...row.targetReceipts].reverse()) {
              this.#assertSourceDepletionAuthority();
              await this.#rollbackSimpleInventoryIngressTarget(actor, inMemoryRecord, row, receipt);
              this.#assertSourceDepletionAuthority();
              if (receipt.created) {
                folderState = moveInventoryItemToFolderState(folderState, {
                  itemId: receipt.itemId,
                  folderId: null
                });
              }
            }
          }
          catch (errorDuringRollback) {
            rollbackFailure = errorDuringRollback;
          }
          break;
        }
      }

      const folderStateBeforeWrite = this.#readInventoryFolderState(actor);
      if (JSON.stringify(folderStateBeforeWrite) !== JSON.stringify(folderState)) {
        try {
          this.#assertSourceDepletionAuthority();
          await this.#writeInventoryFolderState(actor, folderState);
          this.#assertSourceDepletionAuthority();
        }
        catch (folderError) {
          if (JSON.stringify(this.#readInventoryFolderState(actor)) !== JSON.stringify(folderState)) {
            failure ??= folderError;
            rollbackFailure ??= folderError;
          }
        }
      }

      const unprocessedSourceKeys = failedSourceKey
        ? rows.slice(rows.findIndex((row) => row.sourceKey === failedSourceKey) + 1).map((row) => row.sourceKey)
        : [];
      const partialDetails = {
        actorId: actor.id,
        batchMutationId,
        changed: completedSourceKeys.length > 0,
        completedSourceKeys,
        skippedSourceKeys,
        failedSourceKey,
        unprocessedSourceKeys,
        rows: resultRows
      };
      const terminalRecord = {
        id: operationId,
        kind: "inventory-simple-v1",
        phase: "committed",
        fingerprint,
        operationType: "ingress-batch",
        groupActorId: actor.id
      };

      if (failure) {
        const manualReview = Boolean(rollbackFailure);
        const code = manualReview ? "transfer-manual-review" : "inventory-ingress-partial";
        await this.#finishSimpleFailure(
          terminalRecord,
          this.#simpleTransferError(code, cleanId(failure.message) || "Inventory ingress stopped after a row failure."),
          {
            ...partialDetails,
            code,
            failure: cleanId(failure.message),
            ...(rollbackFailure ? { rollbackFailure: cleanId(rollbackFailure.message) } : {})
          }
        );
      }

      const result = {
        actorId: actor.id,
        batchMutationId,
        changed: completedSourceKeys.length > 0,
        completedSourceKeys,
        skippedSourceKeys,
        failedSourceKey: "",
        unprocessedSourceKeys: [],
        rows: resultRows,
        inventoryTransferMode: "simple"
      };
      const audit = await this.#recordSimpleTerminal(terminalRecord, { ok: true, value: result });
      if (!audit.auditPersisted) {
        return {
          ...foundry.utils.deepClone(result),
          auditPersisted: false,
          auditWarning: cleanId(audit.auditError?.message) || "Inventory audit outcome was not persisted."
        };
      }
      return foundry.utils.deepClone(result);
    });
  }

  async #commitLegacyInventoryIngressBatch(request, {
    resolveRows,
    debitRow,
    grantContainer = null,
    allowPreparedLootgenGraph = false,
    acquisitionContext = {}
  } = {}) {
    const exactKeys = ["groupActorId", "batchMutationId", "sourceOrigin", "serializedPlan",
      ...(Object.hasOwn(request ?? {}, "sourceExpectation") ? ["sourceExpectation"] : [])];
    if (!request || typeof request !== "object" || Array.isArray(request)
      || Object.keys(request).length !== exactKeys.length
      || !exactKeys.every((key) => Object.hasOwn(request, key))) {
      throw new InventoryIngressRuleError("invalid-batch", "Inventory ingress batch request has an invalid shape.");
    }
    const groupActorId = cleanId(request.groupActorId);
    const batchMutationId = cleanId(request.batchMutationId);
    const sourceOrigin = cleanId(request.sourceOrigin);
    if (!groupActorId || !batchMutationId
      || !new Set(["lootgen", "storage", "import", "public-model", "manual-entry"]).has(sourceOrigin)
      || typeof resolveRows !== "function" || typeof debitRow !== "function") {
      throw new InventoryIngressRuleError("invalid-batch", "Inventory ingress batch dependencies or identity are invalid.");
    }
    if (grantContainer !== null && typeof grantContainer !== "function") {
      throw new InventoryIngressRuleError("invalid-batch", "Inventory ingress container grant must be a function.");
    }
    const planner = this.moduleApi.inventoryIngressPlanner;
    if (!planner || typeof planner.preview !== "function" || typeof planner.assertParity !== "function") {
      throw new InventoryIngressRuleError("planner-unavailable", "Inventory ingress planner is unavailable.");
    }
    const serializedPlan = foundry.utils.deepClone(request.serializedPlan);
    const fingerprint = JSON.stringify({ groupActorId, batchMutationId, sourceOrigin, serializedPlan,
      ...(request.sourceExpectation ? { sourceExpectation: request.sourceExpectation } : {}) });
    const operationId = `inventory-ingress:${batchMutationId}`;

    return this.#runInventoryOrganizationMutation(groupActorId, async (actor) => {
      let record = await this.mutationJournal.find(operationId);
      if (record) {
        this.#assertInventoryIngressBatchRecord(record, fingerprint);
        const terminal = this.#readInventoryTerminal(record);
        if (terminal.terminal) return terminal.value;
      }

      const sourceRows = await resolveRows({
        groupActorId,
        batchMutationId,
        sourceOrigin,
        recovering: Boolean(record),
        serializedPlan: foundry.utils.deepClone(serializedPlan)
      });
      this.#assertInventoryIngressGraphSource(sourceRows, sourceOrigin, allowPreparedLootgenGraph);
      const authoritativePreview = await planner.preview({
        groupActorId,
        requestedFolderId: serializedPlan?.requestedFolderId ?? null,
        rows: sourceRows,
        batch: Array.isArray(sourceRows) && sourceRows.length > 1
      });
      try {
        planner.assertParity(serializedPlan, authoritativePreview);
      }
      catch (error) {
        if (record) {
          throw this.#inventoryReconciliationError("Inventory ingress plan changed during recovery.");
        }
        throw error;
      }

      let folderState = this.#readInventoryFolderState(actor);
      const folderIds = new Set(folderState.folders.map((folder) => folder.id));
      if (!record) {
        const overrideKeys = new Set(serializedPlan.rootOverrideSourceKeys ?? []);
        const sourceByKey = new Map(sourceRows.map((row) => [cleanId(row.sourceKey), row]));
        const rows = authoritativePreview.rows.map((previewRow) => this.#inventoryIngressDerivedRow(
          previewRow,
          sourceByKey.get(previewRow.sourceKey),
          overrideKeys.has(previewRow.sourceKey),
          sourceOrigin,
          acquisitionContext
        ));
        const missingFolder = rows.find((row) => row.derivedFolderId !== null && !folderIds.has(row.derivedFolderId));
        if (missingFolder) {
          throw new InventoryFolderStateError("folder-not-found", "Inventory ingress target folder was not found.");
        }
        record = await this.mutationJournal.start({
          id: operationId,
          kind: "ingress-batch",
          phase: "prepared",
          groupActorId,
          sourceOrigin,
          allowPreparedLootgenGraph: sourceOrigin === "lootgen" && allowPreparedLootgenGraph === true,
          fingerprint,
          rulesRevision: authoritativePreview.rulesRevision,
          requestedFolderId: authoritativePreview.requestedFolderId,
          rows
        });
      }
      else {
        const previewsByKey = new Map(authoritativePreview.rows.map((row) => [row.sourceKey, row]));
        for (const row of record.rows) {
          const previewRow = previewsByKey.get(row.sourceKey);
          if (JSON.stringify(row.dismantlePreview ?? []) !== JSON.stringify(previewRow?.dismantlePreview ?? [])) {
            throw this.#inventoryReconciliationError("Inventory ingress dismantle outputs changed during recovery.");
          }
          if (row.derivedFolderId !== null && !folderIds.has(row.derivedFolderId)) {
            throw this.#inventoryReconciliationError("Inventory ingress target folder disappeared during recovery.");
          }
        }
      }

      const needsModel = record.rows.some((row) => row.effectiveType === "dismantle");
      const model = needsModel ? await this.moduleApi.getModel() : null;
      for (let rowIndex = 0; rowIndex < record.rows.length; rowIndex += 1) {
        let row = record.rows[rowIndex];
        if (row.phase === "committed" || row.phase === "source-debited" || row.phase === "folder-assigned") continue;
        if (row.targetReceipts.length === 0) {
          const targetReceipts = await this.#prepareInventoryIngressTargetReceipts(actor, folderState, record, row, model);
          const rows = record.rows.map((entry, index) => index === rowIndex ? { ...entry, targetReceipts } : entry);
          record = await this.mutationJournal.checkpoint(operationId, "prepared", "prepared", { rows });
          row = record.rows[rowIndex];
        }
        const targetReceipts = [];
        for (const receipt of row.targetReceipts) {
          const itemId = await this.#applyInventoryIngressTargetReceipt(actor, record, row, receipt, grantContainer);
          targetReceipts.push({ ...receipt, itemId });
        }
        const rows = record.rows.map((entry, index) => index === rowIndex
          ? { ...entry, phase: "target-created", targetReceipts }
          : entry);
        record = await this.mutationJournal.checkpoint(operationId, "prepared", "prepared", { rows });
        for (const receipt of targetReceipts) {
          if (receipt.created) {
            folderState = moveInventoryItemToFolderState(folderState, {
              itemId: receipt.itemId,
              folderId: receipt.folderId
            });
          }
        }
      }

      let nextFolderState = folderState;
      for (const row of record.rows) {
        if (row.phase !== "target-created") continue;
        for (const receipt of row.targetReceipts) {
          if (receipt.created) {
            nextFolderState = moveInventoryItemToFolderState(nextFolderState, {
              itemId: receipt.itemId,
              folderId: receipt.folderId
            });
          }
        }
      }
      const liveFolderState = this.#readInventoryFolderState(actor);
      if (JSON.stringify(liveFolderState) !== JSON.stringify(nextFolderState)) {
        try {
          await this.#writeInventoryFolderState(actor, nextFolderState);
        }
        catch (error) {
          if (JSON.stringify(this.#readInventoryFolderState(actor)) !== JSON.stringify(nextFolderState)) throw error;
        }
      }
      if (record.rows.some((row) => row.phase === "target-created")) {
        const rows = record.rows.map((row) => row.phase === "target-created"
          ? { ...row, phase: "folder-assigned" }
          : row);
        record = await this.mutationJournal.checkpoint(operationId, "prepared", "prepared", { rows });
      }

      const liveRowByKey = new Map(sourceRows.map((row) => [cleanId(row.sourceKey), row]));
      for (let rowIndex = 0; rowIndex < record.rows.length; rowIndex += 1) {
        const row = record.rows[rowIndex];
        if (row.phase === "committed") continue;
        if (row.phase === "folder-assigned") {
          await debitRow(liveRowByKey.get(row.sourceKey), {
            groupActorId,
            batchMutationId,
            sourceOrigin,
            sourceKey: row.sourceKey,
            targetReceipts: foundry.utils.deepClone(row.targetReceipts)
          });
          const debitedRows = record.rows.map((entry, index) => index === rowIndex
            ? { ...entry, phase: "source-debited" }
            : entry);
          record = await this.mutationJournal.checkpoint(operationId, "prepared", "prepared", { rows: debitedRows });
        }
        if (record.rows[rowIndex].phase === "source-debited") {
          const committedRows = record.rows.map((entry, index) => index === rowIndex
            ? { ...entry, phase: "committed" }
            : entry);
          record = await this.mutationJournal.checkpoint(operationId, "prepared", "prepared", { rows: committedRows });
        }
      }

      const result = {
        actorId: actor.id,
        batchMutationId,
        changed: record.rows.some((row) => row.effectiveType !== "skip"),
        rows: record.rows.map((row) => {
          let filterOutcome = null;
          if (row.matchedRuleId && row.overrideToRoot) {
            filterOutcome = { type: "root" };
          }
          else if (row.matchedRuleId && row.effectiveType === "folder") {
            const folder = folderState.folders.find((entry) => entry.id === row.derivedFolderId);
            filterOutcome = {
              type: "folder",
              folderId: row.derivedFolderId,
              folderName: cleanId(folder?.name) || row.derivedFolderId
            };
          }
          else if (row.matchedRuleId && row.effectiveType === "dismantle") {
            filterOutcome = {
              type: "dismantle",
              outputs: foundry.utils.deepClone(row.dismantlePreview)
            };
          }
          return {
            sourceKey: row.sourceKey,
            matchedRuleId: row.matchedRuleId,
            action: foundry.utils.deepClone(row.action),
            overrideToRoot: row.overrideToRoot,
            derivedFolderId: row.derivedFolderId,
            changed: row.effectiveType !== "skip",
            targetItemIds: row.targetReceipts.map((receipt) => receipt.itemId),
            filterOutcome
          };
        })
      };
      await this.mutationJournal.finish(operationId, { ok: true, value: result });
      return foundry.utils.deepClone(result);
    });
  }

  async #upsertInventoryItem(actor, itemData, quantity = null) {
    if (!(actor instanceof Actor)) {
      throw new Error("Не удалось определить актёра партийного инвентаря.");
    }

    const source = await this.#applyCatalogItemIcon(sanitizeEmbeddedItemData(itemData));
    const targetQuantity = quantity === null
      ? Math.max(0, getRawQuantity(source))
      : Math.max(0, isInventoryMaterialItemData(source) ? roundStockQuantity(toNumber(quantity, 0)) : roundNumber(toNumber(quantity, 0), 2));
    if (targetQuantity <= 0) {
      return null;
    }

    const mergeCandidate = this.#findInventoryMergeCandidate(actor, source);

    if (mergeCandidate) {
      const nextQuantity = roundStockQuantity(getRawQuantity(mergeCandidate.toObject()) + targetQuantity);
      await mergeCandidate.update(buildInventoryItemQuantityPatch(mergeCandidate.toObject(), nextQuantity));
      return mergeCandidate;
    }

    setInventoryItemQuantityData(source, targetQuantity);
    const [created] = await actor.createEmbeddedDocuments("Item", [source]);
    return created ?? null;
  }

  #buildMaterialItemData(material, quantity) {
    return withInventoryItemQuantity({
      name: material.name,
      type: "loot",
      img: material.img || "icons/commodities/materials/slime-thick-blue.webp",
      system: {
        description: {
          value: material.description ? `<p>${foundry.utils.escapeHTML(material.description)}</p>` : "",
          chat: ""
        },
        unidentified: {
          description: ""
        },
        quantity: 1,
        price: {
          value: Math.max(0, toNumber(material.priceGold, 0)),
          denomination: "gp"
        },
        weight: {
          value: toNumber(material.weight, 0),
          units: "lb"
        },
        type: {
          value: "trade",
          subtype: material.type || "Материал"
        }
      },
      flags: {
        [MODULE_ID]: {
          sourceType: "material",
          sourceId: material.id,
          materialId: material.id,
          linkedGoodId: material.linkedGoodId ?? null,
          predominantMaterialId: material.id,
          predominantMaterialName: material.name
        }
      }
    }, quantity);
  }

  #buildGearItemData(gearItem, quantity) {
    return {
      name: gearItem.name,
      type: "loot",
      img: "icons/svg/item-bag.svg",
      system: {
        description: {
          value: gearItem.description ? `<p>${foundry.utils.escapeHTML(gearItem.description)}</p>` : "",
          chat: ""
        },
        unidentified: {
          description: ""
        },
        quantity: Math.max(0.01, roundNumber(quantity, 2)),
        price: {
          value: Math.max(0, roundNumber(toNumber(gearItem.priceGoldEquivalent, toNumber(gearItem.priceValue, 0)), 2)),
          denomination: "gp"
        },
        weight: {
          value: Math.max(0, roundNumber(toNumber(gearItem.weight, 0), 2)),
          units: "lb"
        },
        type: {
          value: "loot",
          subtype: gearItem.equipmentType || "Снаряжение"
        }
      },
      flags: {
        [MODULE_ID]: {
          sourceType: "gear",
          sourceId: gearItem.id,
          gearId: gearItem.id,
          linkedTool: gearItem.linkedTool ?? "",
          predominantMaterialId: gearItem.predominantMaterialId ?? null,
          predominantMaterialName: gearItem.predominantMaterialName ?? "",
          rank: gearItem.rank ?? 0
        }
      }
    };
  }

  #findUniqueCatalogName(catalog, normalizedName) {
    if (!catalog) return null;

    let index = this.#catalogNameIndexes.get(catalog);
    if (!index) {
      index = new Map();
      for (const entry of catalog) {
        const name = normalizeText(entry.name);
        index.set(name, index.has(name) ? null : entry);
      }
      this.#catalogNameIndexes.set(catalog, index);
    }
    return index.get(normalizedName) ?? null;
  }

  #matchInventorySource(model, item) {
    const sourceFlags = foundry.utils.deepClone(item.flags?.[MODULE_ID] ?? {});
    const itemName = normalizeText(item.name);
    const normalizedSourceType = normalizeInventorySourceType(sourceFlags.sourceType);
    const isManualSource = normalizedSourceType === "manual"
      || Number(sourceFlags.manualEntry?.version) === 1;
    const isMagicFlag = normalizedSourceType === "magicItem"
      || Boolean(sourceFlags.magicItemId)
      || Boolean(sourceFlags.magicId)
      || normalizeInventorySourceType(sourceFlags.itemType) === "magicItem"
      || normalizeInventorySourceType(sourceFlags.magicItemType) === "magicItem"
      || Boolean(sourceFlags.magical);
    const matchedMaterial = model.materialById?.get(sourceFlags.materialId)
      ?? model.materialById?.get(sourceFlags.sourceId)
      ?? model.materialByGoodId?.get(sourceFlags.linkedGoodId)
      ?? (isManualSource ? null : this.#findUniqueCatalogName(model.materials, itemName));
    const matchedGear = model.gearById?.get(sourceFlags.gearId)
      ?? model.gearById?.get(sourceFlags.sourceId)
      ?? (isManualSource ? null : this.#findUniqueCatalogName(model.gear, itemName));
    const resourceKey = String(sourceFlags.resourceKey ?? "").trim().toLowerCase();
    let sourceType = normalizedSourceType;
    if (!sourceType) {
      if (resourceKey) {
        sourceType = "supply";
      }
      else if (isMagicFlag) {
        sourceType = "magicItem";
      }
      else if (matchedMaterial) {
        sourceType = "material";
      }
      else if (matchedGear) {
        sourceType = "gear";
      }
      else {
        sourceType = "custom";
      }
    }

    return {
      sourceFlags,
      sourceType,
      sourceId: sourceFlags.sourceId
        ?? sourceFlags.magicItemId
        ?? sourceFlags.magicId
        ?? matchedMaterial?.id
        ?? matchedGear?.id
        ?? item.id,
      matchedMaterial,
      matchedGear,
      resourceKey
    };
  }

  #buildInventoryEntry(model, item) {
    const itemData = item.toObject();
    const material = isInventoryMaterialItemData(itemData);
    const quantity = material ? getRawQuantity(itemData) : roundNumber(getRawQuantity(itemData), 2);
    const weightEach = material ? getItemWeight(itemData) : roundNumber(getItemWeight(itemData), 2);
    const totalWeight = roundNumber(quantity * weightEach, material ? 12 : 2);
    let {
      sourceFlags,
      sourceType,
      sourceId,
      matchedMaterial,
      matchedGear,
      resourceKey
    } = this.#matchInventorySource(model, item);
    if (item.type === DOWNTIME_ITEM_TYPE) {
      sourceType = "downtime";
    }

    const isFood = resourceKey === "food" || normalizeText(item.name) === normalizeText(FOOD_ITEM_NAME);
    const isWater = resourceKey === "water" || normalizeText(item.name) === normalizeText(WATER_ITEM_NAME);
    const itemTypeLabel = item.type === DOWNTIME_ITEM_TYPE
      ? "Простой"
      : (matchedMaterial?.type
      ?? matchedGear?.equipmentType
      ?? sourceFlags.itemType
      ?? sourceFlags.magicItemType
      ?? String(foundry.utils.getProperty(itemData, "system.type.subtype") || item.type || "Предмет"));
    const sourceTypeLabel = sourceType === "material"
      ? "Материал"
      : (sourceType === "gear"
        ? "Снаряжение"
        : (sourceType === "magicItem"
          ? "Магический предмет"
          : (sourceType === "supply"
            ? "Запасы"
            : (sourceType === "downtime" ? "Простой" : "Прочее"))));
    const materialLabel = matchedMaterial?.name
      ?? matchedGear?.predominantMaterialName
      ?? sourceFlags.predominantMaterialName
      ?? "";
    const transport = buildTransportProfileFromInventoryItem(itemData, {
      itemId: item.id,
      itemUuid: item.uuid,
      itemTypeLabel,
      sourceTypeLabel,
      sourceFlags,
      matchedGear,
      quantity
    });

    const unitPrice = readInventoryItemUnitPrice(itemData);
    const priceCopper = priceToCopper(unitPrice);
    const dismantleMinQuantity = resolveInventoryDismantleMinimumQuantity(itemData, { model });

    return {
      itemId: item.id,
      itemUuid: item.uuid,
      name: item.name,
      img: isUsableInventoryIcon(item.img)
        ? normalizeInventoryIconPath(item.img)
        : (matchedGear ? resolveGearItemIcon(matchedGear) : normalizeInventoryIconPath(item.img)),
      quantity,
      isMaterial: material,
      weightEach,
      totalWeight,
      weightUnits: material ? "lb" : itemData.system?.weight?.units ?? "lb",
      priceLabel: formatPriceLabel(unitPrice),
      priceCopper,
      sourceType,
      sourceTypeLabel,
      sourceId,
      sourceName: item.name,
      acquisitionHistory: readInventoryAcquisitionHistory(itemData),
      canOpenEntry: true,
      isJournalRecord: isJournalRecordItem(item),
      isImplant: isImplantItem(item),
      itemTypeLabel,
      materialLabel,
      transport,
      isFood,
      isWater,
      canDismantle: dismantleMinQuantity !== null,
      dismantleMinQuantity,
      canSell: !isMagicalInventoryItem(itemData) && priceCopper > 0
    };
  }

  async getInventoryActor({ create = false, groupActorId = "" } = {}) {
    const requestedGroupActorId = cleanId(groupActorId);
    if (requestedGroupActorId) {
      this.lastGroupContextError = "";
      const context = this.moduleApi.groupContextService?.resolveForGroup?.(requestedGroupActorId);
      const resolvedActor = context?.groupActor ?? null;
      if (
        !resolvedActor
        || resolvedActor.type !== "group"
        || cleanId(resolvedActor.id) !== requestedGroupActorId
      ) {
        throw new Error("Не удалось разрешить указанный групповой инвентарь.");
      }
      return resolvedActor;
    }

    const groupActor = this.#getGroupInventoryActor();
    if (groupActor) {
      return groupActor;
    }

    if (!create && this.lastGroupContextError) {
      return null;
    }

    const state = this.#getState();
    const existingActor = state.inventoryActorId ? game.actors.get(state.inventoryActorId) ?? null : null;
    if (existingActor) {
      return existingActor;
    }

    if (!create || !game.user?.isGM) {
      return null;
    }

    const actor = await Actor.create({
      name: DEFAULT_PARTY_ACTOR_NAME,
      type: "npc",
      img: DEFAULT_PARTY_ACTOR_IMAGE,
      ownership: {
        default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER
      },
      flags: {
        [MODULE_ID]: {
          managedPartyInventory: true
        }
      }
    }, {
      renderSheet: false
    });

    await this.#writeState((nextState) => {
      nextState.inventoryActorId = actor.id;
    });

    return actor;
  }

  #readInventoryFolderState(actor) {
    return normalizeInventoryFolderState(
      actor?.getFlag?.(MODULE_ID, "inventoryFolders"),
      {
        itemIds: Array.isArray(actor?.items?.contents)
          ? actor.items.contents.map((item) => cleanId(item?.id)).filter(Boolean)
          : []
      }
    );
  }

  #writeInventoryFolderState(actor, nextState) {
    return actor.setFlag(MODULE_ID, "==inventoryFolders", nextState);
  }

  #readInventoryIngressRuleState(actor) {
    return normalizeInventoryIngressRuleState(actor?.getFlag?.(MODULE_ID, "inventoryIngressRules"));
  }

  #writeInventoryIngressRuleState(actor, nextState) {
    return actor.setFlag(MODULE_ID, "==inventoryIngressRules", nextState);
  }

  canUseNativeInventory(actor) {
    return isManagedPartyGroup(actor) && actor.canUserModify?.(globalThis.game?.user, "update") === true;
  }

  #nativeIntents = new Map();

  async #commitNativeInventoryIngress(actor, request, sourceRows, debitRow, acquisitionContext) {
    const { groupActorId, batchMutationId, sourceOrigin, serializedPlan } = request;
    const planner = this.moduleApi.inventoryIngressPlanner;
    const preview = await planner.preview({ groupActorId, requestedFolderId: serializedPlan.requestedFolderId ?? null,
      rows: sourceRows, batch: sourceRows.length > 1 });
    planner.assertParity(serializedPlan, preview);
    const sourceByKey = new Map(sourceRows.map(row => [row.sourceKey, row]));
    const overrides = new Set(serializedPlan.rootOverrideSourceKeys ?? []);
    const rows = preview.rows.map(row => this.#inventoryIngressDerivedRow(row, sourceByKey.get(row.sourceKey),
      overrides.has(row.sourceKey), sourceOrigin, acquisitionContext));
    const model = rows.some(row => row.effectiveType === "dismantle") ? await this.moduleApi.getModel() : null;
    const record = { id: `inventory-ingress:${batchMutationId}`, sourceOrigin, rows, native: true };
    const resultRows = [];
    for (const row of rows) {
      if (row.effectiveType === "skip") { resultRows.push(this.#inventoryIngressResultRow(row)); continue; }
      let folderState = this.#readInventoryFolderState(actor);
      const folder = folderState.folders.find(entry => entry.id === row.derivedFolderId);
      if (row.derivedFolderId && !folder) throw new Error("Папка назначения больше не существует.");
      row.derivedFolderName = cleanId(folder?.name);
      row.targetReceipts = await this.#prepareInventoryIngressTargetReceipts(actor, folderState, record, row, model);
      try {
        for (const receipt of row.targetReceipts) {
          receipt.itemId = await this.#applyInventoryIngressTargetReceipt(actor, record, row, receipt);
          if (receipt.created) folderState = moveInventoryItemToFolderState(folderState, { itemId: receipt.itemId, folderId: receipt.folderId });
        }
        // Placement belongs to the target phase; a failed write leaves the source untouched.
        if (JSON.stringify(this.#readInventoryFolderState(actor)) !== JSON.stringify(folderState)) await this.#writeInventoryFolderState(actor, folderState);
        if (JSON.stringify(this.#readInventoryFolderState(actor)) !== JSON.stringify(folderState)) throw new Error("Папка назначения не подтверждена. Перенос отменён.");
        await debitRow(sourceByKey.get(row.sourceKey), { groupActorId, batchMutationId, sourceOrigin, sourceKey: row.sourceKey,
          targetReceipts: foundry.utils.deepClone(row.targetReceipts) });
      } catch (error) {
        if (!error.inventorySourceDebitUncertain) {
          for (const receipt of [...row.targetReceipts].reverse()) await this.#rollbackSimpleInventoryIngressTarget(actor, record, row, receipt);
        }
        throw error;
      }
      resultRows.push(this.#inventoryIngressResultRow(row));
    }
    return { actorId: actor.id, batchMutationId, changed: resultRows.some(row => row.changed), rows: resultRows,
      completedSourceKeys: resultRows.filter(row => row.changed).map(row => row.sourceKey),
      skippedSourceKeys: resultRows.filter(row => !row.changed).map(row => row.sourceKey), inventoryTransferMode: "simple" };
  }

  #runNativeIntent(key, request, operation) {
    if (key.endsWith(":")) return operation();
    const fingerprint = itemInstanceFingerprint(request);
    const previous = this.#nativeIntents.get(key);
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw new Error("Этот ID уже использован для другой операции.");
      return previous.promise;
    }
    const promise = Promise.resolve().then(operation);
    this.#nativeIntents.set(key, { fingerprint, promise });
    if (this.#nativeIntents.size > 128) this.#nativeIntents.delete(this.#nativeIntents.keys().next().value);
    return promise;
  }

  #nativeSourceReceipt(item, quantity, expectedSourceQuantity = null) {
    const data = item.toObject(), beforeQuantity = getRawQuantity(data);
    if (expectedSourceQuantity !== null && !inventoryQuantitiesMatch(beforeQuantity, expectedSourceQuantity, data)) {
      throw new Error("Количество предмета изменилось. Повторите перенос.");
    }
    if (!Number.isFinite(Number(quantity)) || Number(quantity) <= 0 || beforeQuantity <= 0) throw new Error("Количество должно быть положительным.");
    const delta = Math.min(beforeQuantity, isInventoryMaterialItemData(data) ? roundStockQuantity(Number(quantity)) : roundNumber(Number(quantity), 2));
    if (delta <= 0) throw new Error("Количество должно быть положительным.");
    const afterQuantity = roundStockQuantity(beforeQuantity - delta);
    return { itemId: item.id, beforeQuantity, afterQuantity, delta,
      beforeQuantityState: captureInventoryItemQuantityState(data),
      afterQuantityState: captureInventoryItemQuantityState(withInventoryItemQuantity(data, afterQuantity)) };
  }

  async #validateNativeSplit(item, quantity) {
    const actor = item.parent;
    const source = await new ItemInstanceDocuments().readSource({ sourceItemId: item.id }, { sourceActor: actor, targetActor: actor });
    if (source.step !== 1e-12) source.step = 0.01;
    planItemInstanceMutation({ source, quantity, sameActor: false, sameFolder: false, forHeroSlot: false });
  }

  async #takeNativeInventoryItem(actor, itemId, target, quantity, expectedSourceQuantity) {
    const item = this.#getInventoryItem(actor, itemId);
    if (item.flags?.[MODULE_ID]?.installedUpgrade?.hostItemId) throw new Error("Сначала снимите усовершенствование с предмета.");
    const receipt = this.#nativeSourceReceipt(item, quantity, expectedSourceQuantity);
    await this.#validateNativeSplit(item, receipt.delta);
    const itemData = withInventoryItemQuantity(sanitizeEmbeddedItemData(item.toObject()), receipt.delta);
    const operationId = createInventoryMutationId("native-take");
    foundry.utils.setProperty(itemData, `flags.${MODULE_ID}.${INVENTORY_MUTATION_FLAG}`, { id: operationId, kind: "take" });
    let created;
    try {
      [created] = await target.createEmbeddedDocuments("Item", [itemData]);
      created = this.#findMutationItem(target, operationId);
      if (!created || !inventoryQuantitiesMatch(getRawQuantity(created.toObject()), receipt.delta, itemData)
        || !inventoryQuantityStateMatches(created.toObject(), captureInventoryItemQuantityState(itemData))) {
        throw new Error("Создание предмета у получателя не подтверждено.");
      }
      await this.#applySourceReceipt(actor, receipt);
    } catch (error) {
      if (!this.#sourceReceiptState(actor, receipt).applied) {
        await this.#compensateCreatedMutationItem(target, operationId, receipt.delta, captureInventoryItemQuantityState(itemData));
      }
      throw error;
    }
    return { itemName: item.name, quantity: receipt.delta, actorId: target.id, sourceActorId: actor.id,
      createdItemId: created.id, inventoryTransferMode: "simple" };
  }

  async #sellNativeInventoryItem(actor, itemId, quantity) {
    const item = this.#getInventoryItem(actor, itemId), quote = resolveInventorySaleQuote(item.toObject(), quantity);
    if (!quote.eligible) throw Object.assign(new Error(quote.message), { code: quote.code });
    const receipt = this.#nativeSourceReceipt(item, quote.quantity);
    const before = buildCurrencySnapshot(actor), afterCopper = actorCurrencyToCopper(actor) + quote.gainedCopper;
    try {
      await actor.update(buildCurrencyUpdatePatch(copperToCurrency(afterCopper)));
      if (actorCurrencyToCopper(actor) !== afterCopper) throw new Error("Зачисление монет за продажу не подтверждено.");
      await this.#applySourceReceipt(actor, receipt);
    } catch (error) {
      if (!this.#sourceReceiptState(actor, receipt).applied && actorCurrencyToCopper(actor) === afterCopper) {
        await actor.update(buildCurrencyUpdatePatch(before));
      }
      throw error;
    }
    return { itemName: item.name, quantity: receipt.delta, gainedCopper: quote.gainedCopper, currency: buildCurrencySnapshot(actor) };
  }

  async #dismantleNativeInventoryItem(actor, itemId, quantity) {
    const item = this.#getInventoryItem(actor, itemId), data = item.toObject(), model = await this.moduleApi.getModel();
    const blockReason = getInventoryDismantleBlockReason(data);
    if (blockReason) throw new Error(blockReason);
    const minimum = resolveInventoryDismantleMinimumQuantity(data, { model });
    const receipt = this.#nativeSourceReceipt(item, Math.max(1, Math.floor(toNumber(quantity, 1))));
    if (minimum === null || receipt.delta < minimum) throw new Error(`Нужно разобрать минимум ${minimum ?? 1} шт.`);
    const [output] = resolveInventoryDismantleOutputs(data, receipt.delta, { model });
    const material = model.materialById.get(output?.sourceId);
    if (!material) throw new Error("Для предмета не найден подходящий материал.");
    const itemData = this.#buildMaterialItemData(material, output.quantity);
    const routing = await this.#prepareDismantleRouting(actor, item, itemData, output.quantity);
    if (routing.outcome === "skip") return { itemName: item.name, breakQuantity: 0, materialName: material.name,
      materialWeight: 0, skipped: true, code: "ingress-skip" };
    const row = { sourceKey: "material", itemData, quantity: output.quantity, effectiveType: "folder",
      derivedFolderId: routing.destinationFolderId, acquisition: this.#buildDismantleAcquisitionEntry(data, item.id, item.name, output.quantity) };
    const record = { id: createInventoryMutationId("native-dismantle") };
    let folderState = this.#readInventoryFolderState(actor);
    row.targetReceipts = await this.#prepareInventoryIngressTargetReceipts(actor, folderState, record, row, model);
    try {
      for (const target of row.targetReceipts) {
        target.itemId = await this.#applyInventoryIngressTargetReceipt(actor, record, row, target);
        if (target.created) folderState = moveInventoryItemToFolderState(folderState, { itemId: target.itemId, folderId: target.folderId });
      }
      if (JSON.stringify(this.#readInventoryFolderState(actor)) !== JSON.stringify(folderState)) await this.#writeInventoryFolderState(actor, folderState);
      await this.#applySourceReceipt(actor, receipt);
    } catch (error) {
      if (this.#sourceReceiptState(actor, receipt).before) {
        for (const target of [...row.targetReceipts].reverse()) await this.#rollbackSimpleInventoryIngressTarget(actor, record, row, target);
      }
      throw error;
    }
    return { itemName: item.name, breakQuantity: receipt.delta, materialName: material.name,
      materialWeight: readInventoryItemUnitWeight(data) * receipt.delta * 0.5 };
  }

  async #runInventoryOrganizationMutation(groupActorId, operation) {
    const actorId = cleanId(groupActorId);
    if (!actorId) throw new Error("Не указан групповой инвентарь.");
    if (this.canUseNativeInventory(game.actors?.get?.(actorId))) {
      return operation(await this.getInventoryActor({ create: false, groupActorId: actorId }));
    }
    return this.mutationCoordinator.run(
      `inventory-organization:${actorId}`,
      async () => {
        const actor = await this.getInventoryActor({ create: false, groupActorId: actorId });
        return operation(actor);
      }
    );
  }

  #mutateInventoryFolderState(groupActorId, operation) {
    return this.#runInventoryOrganizationMutation(
      groupActorId,
      async (actor) => {
        const rawState = actor?.getFlag?.(MODULE_ID, "inventoryFolders");
        const currentState = this.#readInventoryFolderState(actor);
        const operationResult = await operation({ actor, state: currentState });
        const nextState = operationResult?.state ?? currentState;
        const changed = JSON.stringify(rawState ?? null) !== JSON.stringify(nextState);
        if (changed) {
          await this.#writeInventoryFolderState(actor, nextState);
        }
        const resultFolderId = operationResult?.folderId == null
          ? null
          : cleanId(operationResult.folderId);
        return {
          actorId: actor.id,
          folderId: resultFolderId,
          changed,
          deletedFolderId: cleanId(operationResult?.deletedFolderId),
          ...(cleanId(operationResult?.itemId) ? { itemId: cleanId(operationResult.itemId) } : {})
        };
      }
    );
  }

  createInventoryFolder({ groupActorId, folderId, name, parentId = null }) {
    return this.#mutateInventoryFolderState(groupActorId, ({ state }) => ({
      state: createInventoryFolderState(state, { folderId, name, parentId }),
      folderId
    }));
  }

  setInventoryFolderColor({ groupActorId, folderId, color }) {
    return this.#mutateInventoryFolderState(groupActorId, ({ state }) => ({
      state: setInventoryFolderColorState(state, { folderId, color }),
      folderId
    }));
  }

  renameInventoryFolder({ groupActorId, folderId, name }) {
    return this.#mutateInventoryFolderState(groupActorId, ({ state }) => ({
      state: renameInventoryFolderState(state, { folderId, name }),
      folderId
    }));
  }

  moveInventoryFolder({ groupActorId, folderId, parentId = null }) {
    return this.#mutateInventoryFolderState(groupActorId, ({ state }) => ({
      state: moveInventoryFolderState(state, { folderId, parentId }),
      folderId
    }));
  }

  deleteInventoryFolder({ groupActorId, folderId }) {
    return this.#mutateInventoryFolderState(groupActorId, ({ actor, state }) => {
      const normalizedFolderId = cleanId(folderId);
      const dependentRules = this.#readInventoryIngressRuleState(actor).rules
        .filter((rule) => rule.action.type === "folder" && rule.action.folderId === normalizedFolderId);
      if (dependentRules.length > 0) {
        const names = dependentRules.map((rule) => rule.name).join(", ");
        throw new InventoryIngressRuleError(
          "folder-in-use",
          `Папка используется правилами входящего лута: ${names}.`,
          { folderId: normalizedFolderId, ruleIds: dependentRules.map((rule) => rule.id) }
        );
      }
      const existed = state.folders.some((folder) => folder.id === normalizedFolderId);
      return {
        state: deleteInventoryFolderState(state, { folderId: normalizedFolderId }),
        folderId: normalizedFolderId,
        deletedFolderId: existed ? normalizedFolderId : ""
      };
    });
  }

  #assignInventoryItemFolder({ groupActorId, itemId, folderId = null }) {
    return this.#mutateInventoryFolderState(groupActorId, ({ actor, state }) => {
      const normalizedItemId = cleanId(itemId);
      const item = actor?.items?.get?.(normalizedItemId)
        ?? actor?.items?.contents?.find?.((entry) => cleanId(entry?.id) === normalizedItemId)
        ?? null;
      if (!item) {
        throw new InventoryFolderStateError("item-not-found", "Предмет не найден в партийном инвентаре.");
      }
      return {
        state: moveInventoryItemToFolderState(state, { itemId: normalizedItemId, folderId }),
        folderId,
        itemId: normalizedItemId
      };
    });
  }

  async moveInventoryItemToFolder({ groupActorId, itemId, folderId = null, quantity, operationId, expectedSourceQuantity }, { sender = globalThis.game?.user } = {}) {
    if (quantity === undefined) return this.#assignInventoryItemFolder({ groupActorId, itemId, folderId });
    const actorUuid = `Actor.${groupActorId}`;
    const documents = new ItemInstanceDocuments({
      resolveActor: uuid => this.getInventoryActor({ create: false, groupActorId: uuid.slice(6) })
    });
    const workflow = new ItemInstanceWorkflow({ journal: this.mutationJournal, coordinator: this.mutationCoordinator, documents });
    const actor = await this.getInventoryActor({ create: false, groupActorId });
    const native = this.canUseNativeInventory(actor);
    const intent = { operationId, sourceActorUuid: actorUuid, sourceItemId: itemId,
      destinationActorUuid: actorUuid, quantity, targetFolderId: folderId, heroSlotId: null,
      expectedSourceQuantity: expectedSourceQuantity ?? null };
    const context = {
      sender,
      assertAuthority: () => {
        if (native) { if (!this.canUseNativeInventory(actor)) throw new Error("Недостаточно прав на склад."); }
        else this.#assertSourceDepletionAuthority();
      },
      authorize: ({ sourceActor }) => {
        const context = native ? {} : this.moduleApi.groupContextService.resolveForGroup(sourceActor.id);
        const owner = actor => actor?.testUserPermission?.(sender, "OWNER") || actor?.ownership?.[sender?.id] >= 3;
        if (!sender?.isGM && !owner(sourceActor) && !(context.members ?? []).some(owner)) {
          throw new Error("Недостаточно прав для организации инвентаря группы.");
        }
        const folders = this.#readInventoryFolderState(sourceActor);
        if (folderId !== null && !folders.folders.some(folder => folder.id === folderId)) throw new Error("Папка назначения больше не существует.");
      },
      preparePlacement: ({ sourceActor, itemId: targetId }) => {
        const path = `flags.${MODULE_ID}.inventoryFolders.itemFolderIds.${targetId}`;
        const before = sourceActor.getFlag(MODULE_ID, "inventoryFolders")?.itemFolderIds?.[targetId] ?? null;
        return [{ actor: "source", before: { [path]: before }, after: { [path]: folderId } }];
      }
    };
    const run = () => workflow[native ? "runNative" : "run"](intent, context);
    const result = await (native ? this.#runNativeIntent(`folder:${operationId ?? ""}`, intent, run) : run());
    return { ...result, actorId: groupActorId, folderId };
  }

  assignInventoryGrantFolder({ groupActorId, itemId, folderId = null }) {
    return this.#assignInventoryItemFolder({ groupActorId, itemId, folderId });
  }

  async getInventoryIngressRuleState({ groupActorId } = {}) {
    const actor = await this.getInventoryActor({ create: false, groupActorId });
    return this.#readInventoryIngressRuleState(actor);
  }

  #assertInventoryIngressRuleFolders(rules, folderState) {
    const folderIds = new Set(folderState.folders.map((folder) => folder.id));
    const missingRule = rules.find((rule) => (
      rule.action.type === "folder" && !folderIds.has(rule.action.folderId)
    ));
    if (missingRule) {
      throw new InventoryIngressRuleError(
        "folder-not-found",
        `Папка правила «${missingRule.name}» не найдена.`,
        { ruleId: missingRule.id, folderId: missingRule.action.folderId }
      );
    }
  }

  #buildInventoryIngressRuleMutation(kind, currentState, request, folderState) {
    if (!Number.isSafeInteger(request.expectedRevision) || request.expectedRevision < 0) {
      throw new InventoryIngressRuleError("invalid-revision", "Ожидаемая ревизия правил некорректна.");
    }
    if (currentState.revision !== request.expectedRevision) {
      throw new InventoryIngressRuleError(
        "stale-revision",
        `Правила входящего лута изменились (revision ${currentState.revision}).`,
        { expectedRevision: request.expectedRevision, actualRevision: currentState.revision }
      );
    }
    let rules = currentState.rules.map((rule) => foundry.utils.deepClone(rule));
    let changed = false;
    if (kind === "create") {
      const rule = normalizeInventoryIngressRule(request.rule);
      const existing = rules.find((entry) => entry.id === rule.id) ?? null;
      if (existing) {
        if (JSON.stringify(existing) !== JSON.stringify(rule)) {
          throw new InventoryIngressRuleError("duplicate-rule-id", `Правило ${rule.id} уже существует.`, {
            ruleId: rule.id
          });
        }
      }
      else {
        rules.push(rule);
        changed = true;
      }
    }
    else if (kind === "update") {
      const rule = normalizeInventoryIngressRule(request.rule);
      const index = rules.findIndex((entry) => entry.id === rule.id);
      if (index < 0) {
        throw new InventoryIngressRuleError("rule-not-found", `Правило ${rule.id} не найдено.`, {
          ruleId: rule.id
        });
      }
      if (JSON.stringify(rules[index]) !== JSON.stringify(rule)) {
        rules[index] = rule;
        changed = true;
      }
    }
    else {
      const ruleId = cleanId(request.ruleId);
      if (!ruleId) throw new InventoryIngressRuleError("invalid-rule-id", "Не указан ID правила.");
      const nextRules = rules.filter((rule) => rule.id !== ruleId);
      changed = nextRules.length !== rules.length;
      rules = nextRules;
    }
    const nextState = normalizeInventoryIngressRuleState({
      version: currentState.version,
      revision: currentState.revision + (changed ? 1 : 0),
      rules
    });
    this.#assertInventoryIngressRuleFolders(nextState.rules, folderState);
    const conflicts = findInventoryIngressRuleConflicts(nextState.rules);
    if (conflicts.length > 0) {
      const nameById = new Map(nextState.rules.map((rule) => [rule.id, rule.name]));
      const summary = conflicts.map((conflict) => (
        `«${nameById.get(conflict.leftRuleId) ?? conflict.leftRuleId}» ↔ `
        + `«${nameById.get(conflict.rightRuleId) ?? conflict.rightRuleId}»: `
        + conflict.intersectingFields.join(", ")
      )).join("; ");
      throw new InventoryIngressRuleError("rule-conflict", `Правила входящего лута пересекаются: ${summary}.`, {
        conflicts
      });
    }
    return {
      nextState,
      outcome: {
        actorId: cleanId(request.groupActorId),
        operationId: cleanId(request.operationId),
        changed,
        state: nextState
      }
    };
  }

  #assertInventoryIngressRuleRecord(record, fingerprint) {
    if (record?.kind !== "inventory-ingress-rule" || record?.fingerprint !== fingerprint) {
      throw new InventoryIngressRuleError(
        "mutation-conflict",
        `Inventory ingress rule operation '${record?.id ?? ""}' has a different request.`
      );
    }
  }

  async #mutateInventoryIngressRule(kind, request) {
    const groupActorId = cleanId(request?.groupActorId);
    const operationId = cleanId(request?.operationId);
    if (!groupActorId || !operationId) {
      throw new InventoryIngressRuleError("invalid-operation", "Не указаны группа или operation ID.");
    }
    const canonicalRequest = kind === "delete"
      ? { groupActorId, operationId, expectedRevision: request.expectedRevision, ruleId: cleanId(request.ruleId) }
      : {
          groupActorId,
          operationId,
          expectedRevision: request.expectedRevision,
          rule: normalizeInventoryIngressRule(request.rule)
        };
    const fingerprint = JSON.stringify({ kind, ...canonicalRequest });
    const recordId = `inventory-rule:${groupActorId}:${operationId}`;
    return this.#runInventoryOrganizationMutation(groupActorId, async (actor) => {
      if (this.canUseNativeInventory(actor)) {
        return this.#runNativeIntent(recordId, { kind, ...canonicalRequest }, async () => {
          const { nextState, outcome } = this.#buildInventoryIngressRuleMutation(kind,
            this.#readInventoryIngressRuleState(actor), canonicalRequest, this.#readInventoryFolderState(actor));
          if (outcome.changed) await this.#writeInventoryIngressRuleState(actor, nextState);
          return outcome;
        });
      }
      let record = await this.mutationJournal.find(recordId);
      if (record) {
        this.#assertInventoryIngressRuleRecord(record, fingerprint);
        if (record.terminal === true) {
          if (record.result?.ok === false) throw new Error(record.result.error || "Rule mutation failed.");
          return foundry.utils.deepClone(record.result?.value);
        }
      }
      const liveState = this.#readInventoryIngressRuleState(actor);
      if (!record) {
        const { nextState, outcome } = this.#buildInventoryIngressRuleMutation(
          kind,
          liveState,
          canonicalRequest,
          this.#readInventoryFolderState(actor)
        );
        record = await this.mutationJournal.start({
          id: recordId,
          kind: "inventory-ingress-rule",
          phase: "prepared",
          fingerprint,
          groupActorId,
          beforeState: liveState,
          afterState: nextState,
          outcome
        });
        this.#assertInventoryIngressRuleRecord(record, fingerprint);
      }
      const liveMatchesBefore = JSON.stringify(liveState) === JSON.stringify(record.beforeState);
      const liveMatchesAfter = JSON.stringify(liveState) === JSON.stringify(record.afterState);
      if (!liveMatchesBefore && !liveMatchesAfter) {
        throw new InventoryIngressRuleError(
          "reconciliation-required",
          "Состояние правил не совпадает с prepared mutation record."
        );
      }
      if (record.phase === "prepared" && !liveMatchesAfter) {
        try {
          await this.#writeInventoryIngressRuleState(actor, record.afterState);
        }
        catch (error) {
          const durableState = this.#readInventoryIngressRuleState(actor);
          if (JSON.stringify(durableState) !== JSON.stringify(record.afterState)) throw error;
        }
      }
      if (record.phase === "prepared") {
        record = await this.mutationJournal.checkpoint(recordId, "prepared", "actor-written");
      }
      const result = foundry.utils.deepClone(record.outcome);
      await this.mutationJournal.finish(recordId, { ok: true, value: result });
      return result;
    });
  }

  createInventoryIngressRule(request) {
    return this.#mutateInventoryIngressRule("create", request);
  }

  updateInventoryIngressRule(request) {
    return this.#mutateInventoryIngressRule("update", request);
  }

  deleteInventoryIngressRule(request) {
    return this.#mutateInventoryIngressRule("delete", request);
  }

  #readInventoryFolderUiGroup(rawState, actorId, folderIds) {
    const isV1 = rawState?.version === 1;
    const isV2 = rawState?.version === INVENTORY_FOLDER_UI_STATE_VERSION;
    const group = isV1 || isV2 ? rawState?.groups?.[actorId] : null;
    return {
      expandedFolderIds: normalizeExpandedFolderIds(group?.expandedFolderIds, { folderIds }),
      pinnedFolderIds: normalizePinnedFolderIds(isV2 ? group?.pinnedFolderIds : [], { folderIds })
    };
  }

  getInventoryFolderUiState(groupActorId, folderIds = []) {
    const actorId = cleanId(groupActorId);
    if (!actorId) {
      throw new Error("Не указан групповой инвентарь для состояния папок.");
    }
    const rawState = game.user?.getFlag?.(MODULE_ID, INVENTORY_FOLDER_UI_FLAG);
    const group = this.#readInventoryFolderUiGroup(rawState, actorId, folderIds);
    return {
      version: INVENTORY_FOLDER_UI_STATE_VERSION,
      groupActorId: actorId,
      ...group
    };
  }

  #setInventoryFolderUiValue(groupActorId, folderId, enabled, field) {
    const actorId = cleanId(groupActorId);
    const normalizedFolderId = cleanId(folderId);
    const user = game.user ?? null;
    const userId = cleanId(user?.id);
    if (!actorId || !normalizedFolderId || typeof enabled !== "boolean" || !userId) {
      throw new Error("Некорректное личное состояние папки инвентаря.");
    }
    if (typeof user?.getFlag !== "function" || typeof user?.setFlag !== "function") {
      throw new Error("Пользовательское хранилище состояния папок недоступно.");
    }
    return this.mutationCoordinator.run(
      `inventory-folder-ui:${userId}`,
      async () => {
        const actor = await this.getInventoryActor({ create: false, groupActorId: actorId });
        const folderIds = this.#readInventoryFolderState(actor).folders.map((folder) => folder.id);
        if (enabled && !folderIds.includes(normalizedFolderId)) {
          throw new InventoryFolderStateError("folder-not-found", "Папка инвентаря не найдена.");
        }
        const rawState = user.getFlag(MODULE_ID, INVENTORY_FOLDER_UI_FLAG);
        const current = this.#readInventoryFolderUiGroup(rawState, actorId, folderIds);
        const values = new Set(current[field]);
        if (enabled) values.add(normalizedFolderId);
        else values.delete(normalizedFolderId);
        current[field] = field === "expandedFolderIds"
          ? normalizeExpandedFolderIds(Array.from(values), { folderIds })
          : normalizePinnedFolderIds(Array.from(values), { folderIds });
        const groups = (rawState?.version === 1 || rawState?.version === INVENTORY_FOLDER_UI_STATE_VERSION)
          && rawState.groups
          && typeof rawState.groups === "object"
          && !Array.isArray(rawState.groups)
          ? foundry.utils.deepClone(rawState.groups)
          : {};
        groups[actorId] = current;
        await user.setFlag(MODULE_ID, INVENTORY_FOLDER_UI_FLAG, {
          version: INVENTORY_FOLDER_UI_STATE_VERSION,
          groups
        });
        return {
          version: INVENTORY_FOLDER_UI_STATE_VERSION,
          groupActorId: actorId,
          ...current
        };
      }
    );
  }

  setInventoryFolderExpanded(groupActorId, folderId, expanded) {
    return this.#setInventoryFolderUiValue(groupActorId, folderId, expanded, "expandedFolderIds");
  }

  setInventoryFolderPinned(groupActorId, folderId, pinned) {
    return this.#setInventoryFolderUiValue(groupActorId, folderId, pinned, "pinnedFolderIds");
  }

  async mergeLegacyInventoryIntoGroup(groupActorId) {
    if (!game.user?.isGM) {
      throw new Error("Legacy inventory merge can be run only by a GM.");
    }

    const context = this.moduleApi.groupContextService?.resolveForGroup?.(groupActorId);
    const groupActor = context?.groupActor ?? null;
    if (!groupActor || groupActor.type !== "group") {
      throw new Error("Target actor must be a dnd5e group.");
    }

    const registry = this.moduleApi.groupContextService?.getRegistry?.();
    if (!isManagedPartyGroup(groupActor) || !registry?.groupsById?.[groupActor.id]) {
      throw new Error("Target group must be registered as a Rebreya party group before merging legacy inventory.");
    }

    const state = this.#getState();
    const legacyInventoryActorId = state.inventoryActorId;
    const baseResult = {
      mergedItems: 0,
      createdItems: 0,
      mergedCurrency: {
        pp: 0,
        gp: 0,
        sp: 0,
        cp: 0
      },
      legacyInventoryActorId,
      groupActorId: groupActor.id,
      noop: true
    };

    const legacyActor = legacyInventoryActorId ? game.actors.get(legacyInventoryActorId) ?? null : null;
    if (!legacyActor || legacyActor.id === groupActor.id) {
      return baseResult;
    }

    const pairKey = getLegacyInventoryPairKey(legacyActor.id, groupActor.id);
    const pairState = getLegacyInventoryMergePairState(context.groupState, pairKey);
    const migrationState = context.groupState?.migration ?? {};
    if (
      (migrationState.legacyInventoryActorId === legacyActor.id && Number(migrationState.legacyInventoryMergedAt) > 0)
      || hasLegacyInventoryCompletionMarker(context.groupState, legacyActor, pairKey)
    ) {
      return baseResult;
    }

    const persistPairProgress = async (mutator) => {
      return this.moduleApi.groupContextService.mutateGroupState(groupActor.id, (groupState) => {
        groupState.groupActorId = groupActor.id;
        groupState.migration = groupState.migration && typeof groupState.migration === "object" ? groupState.migration : {};
        groupState.migration.legacyInventoryMergePairs = groupState.migration.legacyInventoryMergePairs
          && typeof groupState.migration.legacyInventoryMergePairs === "object"
          ? groupState.migration.legacyInventoryMergePairs
          : {};
        const nextPairState = {
          legacyInventoryActorId: legacyActor.id,
          groupActorId: groupActor.id,
          currencyAppliedAt: 0,
          completedAt: 0,
          itemsByKey: {},
          ...(groupState.migration.legacyInventoryMergePairs[pairKey] ?? {})
        };
        nextPairState.itemsByKey = nextPairState.itemsByKey && typeof nextPairState.itemsByKey === "object"
          ? nextPairState.itemsByKey
          : {};
        mutator(nextPairState);
        groupState.migration.legacyInventoryMergePairs[pairKey] = nextPairState;
        if (Number(nextPairState.completedAt) > 0) {
          groupState.migration.legacyInventoryMergedAt = nextPairState.completedAt;
          groupState.migration.legacyInventoryActorId = legacyActor.id;
        }
        return nextPairState;
      });
    };

    const sourceMergeGroups = buildLegacyInventorySourceMergeGroups(legacyActor);
    const sourceCurrency = buildCurrencySnapshot(legacyActor);
    const currencyAlreadyApplied = Number(pairState.currencyAppliedAt) > 0
      || Number(getLegacyInventoryCurrencyPairState(groupActor, pairKey).appliedAt) > 0;
    if (!currencyAlreadyApplied) {
      const targetCurrency = buildCurrencySnapshot(groupActor);
      const mergedCurrency = {
        pp: Math.max(0, Math.floor(targetCurrency.pp + sourceCurrency.pp)),
        gp: Math.max(0, Math.floor(targetCurrency.gp + sourceCurrency.gp)),
        sp: Math.max(0, Math.floor(targetCurrency.sp + sourceCurrency.sp)),
        cp: Math.max(0, Math.floor(targetCurrency.cp + sourceCurrency.cp))
      };
      const currencyAppliedAt = Date.now();
      const currencyPairs = foundry.utils.deepClone(groupActor.flags?.[MODULE_ID]?.legacyInventoryCurrencyMergePairs ?? {});
      currencyPairs[pairKey] = {
        legacyInventoryActorId: legacyActor.id,
        groupActorId: groupActor.id,
        appliedAt: currencyAppliedAt
      };

      await groupActor.update({
        ...buildCurrencyUpdatePatch(mergedCurrency),
        [`flags.${MODULE_ID}.legacyInventoryCurrencyMergePairs`]: currencyPairs
      });
      await persistPairProgress((nextPairState) => {
        nextPairState.currencyAppliedAt = currencyAppliedAt;
      });
    }

    const mergeIndex = buildInventoryMergeIndex(groupActor);
    let mergedItems = 0;
    let createdItems = 0;

    for (const { key, itemData: sourceItemData, quantity: sourceTotalQuantity } of sourceMergeGroups.values()) {
      let targetItem = mergeIndex.get(key) ?? null;
      if (isInventoryMaterialItemData(sourceItemData)) {
        const candidates = collectionValues(groupActor.items).filter(item => getLegacyInventoryMergeKey(item.toObject()) === key && itemsCanMergeInInventory(item, sourceItemData));
        targetItem = candidates.find(item => toNumber(getLegacyInventoryItemPairState(item, pairKey, key).quantityApplied, 0) > 0) ?? candidates[0] ?? null;
      }
      const appliedQuantity = Math.max(
        toNumber(getLegacyInventoryMergePairState(context.groupState, pairKey).itemsByKey?.[key]?.quantityApplied, 0),
        toNumber(targetItem ? getLegacyInventoryItemPairState(targetItem, pairKey, key).quantityApplied : 0, 0)
      );
      const remainingQuantity = isInventoryMaterialItemData(sourceItemData) ? roundStockQuantity(sourceTotalQuantity - appliedQuantity) : roundNumber(sourceTotalQuantity - appliedQuantity, 2);
      if (remainingQuantity <= 0) {
        continue;
      }

      const itemAppliedAt = Date.now();
      if (targetItem) {
        const nextQuantity = isInventoryMaterialItemData(sourceItemData) ? roundStockQuantity(getRawQuantity(targetItem.toObject?.() ?? targetItem) + remainingQuantity) : roundNumber(getRawQuantity(targetItem.toObject?.() ?? targetItem) + remainingQuantity, 2);
        const itemPairs = foundry.utils.deepClone(targetItem.flags?.[MODULE_ID]?.legacyInventoryItemMergePairs ?? {});
        itemPairs[pairKey] = {
          ...(itemPairs[pairKey] ?? {}),
          [key]: {
            quantityApplied: sourceTotalQuantity,
            appliedAt: itemAppliedAt,
            targetItemId: targetItem.id ?? ""
          }
        };
        await targetItem.update({
          ...buildInventoryItemQuantityPatch(targetItem.toObject(), nextQuantity),
          [`flags.${MODULE_ID}.legacyInventoryItemMergePairs`]: itemPairs
        });
        await persistPairProgress((nextPairState) => {
          nextPairState.itemsByKey[key] = {
            quantityApplied: sourceTotalQuantity,
            targetItemId: targetItem.id ?? "",
            created: false,
            appliedAt: itemAppliedAt
          };
        });
        mergedItems += 1;
        continue;
      }

      setInventoryItemQuantityData(sourceItemData, remainingQuantity);
      sourceItemData.flags = sourceItemData.flags && typeof sourceItemData.flags === "object" ? sourceItemData.flags : {};
      sourceItemData.flags[MODULE_ID] = sourceItemData.flags[MODULE_ID] && typeof sourceItemData.flags[MODULE_ID] === "object"
        ? sourceItemData.flags[MODULE_ID]
        : {};
      sourceItemData.flags[MODULE_ID].legacyInventoryItemMergePairs = {
        ...(sourceItemData.flags[MODULE_ID].legacyInventoryItemMergePairs ?? {}),
        [pairKey]: {
          [key]: {
            quantityApplied: sourceTotalQuantity,
            appliedAt: itemAppliedAt,
            targetItemId: ""
          }
        }
      };
      const [created] = await groupActor.createEmbeddedDocuments("Item", [sourceItemData], { renderSheet: false });
      if (created) {
        mergeIndex.set(key, created);
        await persistPairProgress((nextPairState) => {
          nextPairState.itemsByKey[key] = {
            quantityApplied: sourceTotalQuantity,
            targetItemId: created.id ?? "",
            created: true,
            appliedAt: itemAppliedAt
          };
        });
        createdItems += 1;
      }
    }

    const mergedAt = Date.now();
    await persistPairProgress((nextPairState) => {
      nextPairState.completedAt = mergedAt;
      nextPairState.currencyAppliedAt = Number(nextPairState.currencyAppliedAt) || mergedAt;
    });

    const legacyFlag = foundry.utils.deepClone(legacyActor.getFlag?.(MODULE_ID, "legacyInventoryMergedIntoGroup") ?? {});
    await legacyActor.setFlag?.(MODULE_ID, "legacyInventoryMergedIntoGroup", {
      ...legacyFlag,
      groupActorId: groupActor.id,
      mergedAt,
      pairs: {
        ...(legacyFlag.pairs ?? {}),
        [pairKey]: {
          groupActorId: groupActor.id,
          completedAt: mergedAt
        }
      }
    });

    return {
      mergedItems,
      createdItems,
      mergedCurrency: sourceCurrency,
      legacyInventoryActorId: legacyActor.id,
      groupActorId: groupActor.id,
      noop: false
    };
  }

  async openInventoryActorSheet() {
    const actor = await this.getInventoryActor({ create: true });
    if (!actor) {
      throw new Error("Не удалось получить актёра партийного инвентаря.");
    }

    await actor.sheet?.render?.(true);
    return actor;
  }

  async getLootgenChatActor({ create = false } = {}) {
    const existingActor = game.actors.contents.find((actor) => actor.getFlag(MODULE_ID, "managedLootgenChatActor")) ?? null;
    if (existingActor) {
      return existingActor;
    }

    if (!create || !game.user?.isGM) {
      return null;
    }

    return Actor.create({
      name: LOOTGEN_CHAT_ACTOR_NAME,
      type: "npc",
      img: "icons/containers/chest/chest-reinforced-steel-brown.webp",
      ownership: {
        default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER
      },
      flags: {
        [MODULE_ID]: {
          managedLootgenChatActor: true
        }
      }
    }, {
      renderSheet: false
    });
  }

  async getInventoryAddCatalog() {
    const model = await this.moduleApi.getModel();
    const indexFor = async (packName, fields) => {
      const pack = game.packs.get(`world.${packName}`) ?? null;
      if (!pack) return [];
      try {
        return Array.from(await pack.getIndex({ fields }));
      }
      catch (error) {
        console.warn(`${MODULE_ID} | Failed to read inventory add catalog '${packName}'.`, error);
        return [];
      }
    };
    const [materialIndex, gearIndex, magicIndex] = await Promise.all([
      indexFor(MATERIALS_COMPENDIUM_NAME, [`flags.${MODULE_ID}.materialId`]),
      indexFor(GEAR_COMPENDIUM_NAME, [
        `flags.${MODULE_ID}.gearId`,
        `flags.${MODULE_ID}.sourceId`
      ]),
      indexFor(MAGIC_ITEMS_COMPENDIUM_NAME, [
        `flags.${MODULE_ID}.magicItemId`,
        `flags.${MODULE_ID}.magicItemType`,
        `flags.${MODULE_ID}.predominantMaterialName`,
        "system.price",
        "system.type",
        "system.weight"
      ])
    ]);
    const indexedIcon = (index, flagNames, sourceId, fallbackName, fallbackIcon) => {
      const matched = index.find((entry) => flagNames.some((flagName) => (
        cleanId(foundry.utils.getProperty(entry, `flags.${MODULE_ID}.${flagName}`)) === cleanId(sourceId)
      ))) ?? index.find((entry) => normalizeText(entry?.name) === normalizeText(fallbackName));
      return normalizeInventoryIconPath(matched?.img) || fallbackIcon;
    };
    const modelRows = [
      ...(model.materials ?? []).map((material) => ({
        id: `material:${material.id}`,
        sourceType: "material",
        sourceId: material.id,
        name: material.name,
        img: indexedIcon(
          materialIndex,
          ["materialId"],
          material.id,
          material.name,
          "icons/commodities/materials/slime-thick-blue.webp"
        ),
        itemTypeLabel: material.type || "Материал",
        materialLabel: material.name,
        unitWeight: Math.max(0, roundNumber(toNumber(material.weight, 0), 5)),
        unitPriceValue: Math.max(0, roundNumber(toNumber(material.priceGold, 0), 5)),
        unitPriceDenomination: "gp"
      })),
      ...(model.gear ?? []).map((gearItem) => ({
        id: `gear:${gearItem.id}`,
        sourceType: "gear",
        sourceId: gearItem.id,
        name: gearItem.name,
        img: indexedIcon(
          gearIndex,
          ["gearId", "sourceId"],
          gearItem.id,
          gearItem.name,
          resolveGearItemIcon(gearItem)
        ),
        itemTypeLabel: gearItem.equipmentType || "Снаряжение",
        materialLabel: gearItem.predominantMaterialName || "",
        unitWeight: Math.max(0, roundNumber(toNumber(gearItem.weight, 0), 5)),
        unitPriceValue: Math.max(0, roundNumber(
          toNumber(gearItem.priceGoldEquivalent, toNumber(gearItem.priceValue, 0)),
          5
        )),
        unitPriceDenomination: "gp"
      }))
    ];
    const magicRows = magicIndex.map((entry) => {
      const sourceId = cleanId(foundry.utils.getProperty(entry, `flags.${MODULE_ID}.magicItemId`));
      const price = foundry.utils.getProperty(entry, "system.price") ?? {};
      return {
        id: `magicItem:${sourceId}`,
        sourceType: "magicItem",
        sourceId,
        name: cleanId(entry?.name),
        img: normalizeInventoryIconPath(entry?.img) || "icons/svg/item-bag.svg",
        itemTypeLabel: cleanId(foundry.utils.getProperty(entry, `flags.${MODULE_ID}.magicItemType`))
          || cleanId(foundry.utils.getProperty(entry, "system.type.subtype"))
          || "Магический предмет",
        materialLabel: cleanId(foundry.utils.getProperty(entry, `flags.${MODULE_ID}.predominantMaterialName`)),
        unitWeight: Math.max(0, roundNumber(getItemWeight(entry), 5)),
        unitPriceValue: Math.max(0, roundNumber(toNumber(price?.value, 0), 5)),
        unitPriceDenomination: new Set(["pp", "gp", "sp", "cp"]).has(cleanId(price?.denomination).toLowerCase())
          ? cleanId(price.denomination).toLowerCase()
          : "gp"
      };
    }).filter((entry) => entry.sourceId && entry.name);
    return [...modelRows, ...magicRows]
      .sort((left, right) => left.name.localeCompare(right.name, "ru", { sensitivity: "base", numeric: true }))
      .map((entry) => foundry.utils.deepClone(entry));
  }

  buildManualInventoryItemData(manualEntry, quantity = 1) {
    const exactKeys = [
      "itemType", "manualEntryId", "material", "name", "unitPriceDenomination", "unitPriceValue", "unitWeight"
    ];
    if (!manualEntry || typeof manualEntry !== "object" || Array.isArray(manualEntry)
      || Object.keys(manualEntry).length !== exactKeys.length
      || !exactKeys.every((key) => Object.hasOwn(manualEntry, key))) {
      throw new Error("Ручная запись предмета имеет неверный формат.");
    }
    const manualEntryId = cleanId(manualEntry.manualEntryId);
    const name = cleanId(manualEntry.name);
    const itemType = cleanId(manualEntry.itemType) || "Прочее";
    const material = cleanId(manualEntry.material);
    const safeQuantity = Number(quantity);
    const unitWeight = Number(manualEntry.unitWeight);
    const unitPriceValue = Number(manualEntry.unitPriceValue);
    const unitPriceDenomination = cleanId(manualEntry.unitPriceDenomination).toLowerCase();
    if (!manualEntryId || !name || !Number.isSafeInteger(safeQuantity) || safeQuantity <= 0
      || !Number.isFinite(unitWeight) || unitWeight < 0
      || !Number.isFinite(unitPriceValue) || unitPriceValue < 0
      || !new Set(["pp", "gp", "sp", "cp"]).has(unitPriceDenomination)) {
      throw new Error("Проверьте поля ручной записи предмета.");
    }
    return {
      name,
      type: "loot",
      img: "icons/svg/item-bag.svg",
      system: {
        description: { value: "", chat: "" },
        unidentified: { description: "" },
        quantity: safeQuantity,
        price: { value: roundNumber(unitPriceValue, 5), denomination: unitPriceDenomination },
        weight: { value: roundNumber(unitWeight, 5), units: "lb" },
        type: { value: "loot", subtype: itemType }
      },
      flags: {
        [MODULE_ID]: {
          sourceType: "manual",
          sourceId: manualEntryId,
          itemType,
          predominantMaterialName: material,
          manualEntry: {
            version: 1,
            manualEntryId,
            unitWeight: roundNumber(unitWeight, 5),
            unitPriceValue: roundNumber(unitPriceValue, 5),
            unitPriceDenomination,
            itemType,
            material
          }
        }
      }
    };
  }

  async buildModelItemData(sourceType, sourceId, quantity = 1) {
    const model = await this.moduleApi.getModel();
    const normalizedSourceType = normalizeInventorySourceType(sourceType);
    const safeQuantity = normalizedSourceType === "material"
      ? roundStockQuantity(toNumber(quantity, 1)) : Math.max(0.01, roundNumber(toNumber(quantity, 1), 2));

    if (normalizedSourceType === "material") {
      const material = model.materialById?.get(sourceId) ?? null;
      if (!material) {
        throw new Error("Материал не найден в данных модуля.");
      }

      return this.#applyCatalogItemIcon(this.#buildMaterialItemData(material, safeQuantity));
    }

    if (normalizedSourceType === "gear") {
      const gearItem = model.gearById?.get(sourceId) ?? null;
      if (!gearItem) {
        throw new Error("Предмет снаряжения не найден в данных модуля.");
      }

      return this.#applyCatalogItemIcon(this.#buildGearItemData(gearItem, safeQuantity));
    }

    if (normalizedSourceType === "magicItem") {
      const pack = game.packs.get(`world.${MAGIC_ITEMS_COMPENDIUM_NAME}`) ?? null;
      const document = await this.moduleApi.magicItemsCompendium.getMagicItemDocument(sourceId);
      if (!pack || !document) {
        throw new Error("Магический предмет не найден в компендиуме.");
      }

      const itemData = sanitizeEmbeddedItemData(document.toObject(), { sourceUuid: document.uuid });
      setInventoryItemQuantityData(itemData, safeQuantity);
      itemData.flags = itemData.flags && typeof itemData.flags === "object" ? itemData.flags : {};
      itemData.flags[MODULE_ID] = {
        ...(itemData.flags[MODULE_ID] ?? {}),
        sourceType: "magicItem",
        sourceId,
        magicItemId: sourceId,
        magical: true
      };
      return itemData;
    }

    throw new Error("Неизвестный тип предмета для добавления в склад.");
  }

  async #resolveManagedCompendiumIcon(packName, flagNames, sourceId, fallbackIcon) {
    const fallback = String(fallbackIcon ?? "icons/svg/item-bag.svg").trim() || "icons/svg/item-bag.svg";
    const pack = game.packs.get(`world.${packName}`) ?? null;
    if (!pack) {
      return fallback;
    }

    const safeSourceId = String(sourceId ?? "").trim();
    const safeFlagNames = Array.isArray(flagNames) ? flagNames.filter(Boolean) : [];
    const fields = safeFlagNames.map((flagName) => `flags.${MODULE_ID}.${flagName}`);

    try {
      const index = await pack.getIndex({ fields });
      const indexEntry = safeSourceId
        ? index.find((entry) => {
          for (const flagName of safeFlagNames) {
            if (String(foundry.utils.getProperty(entry, `flags.${MODULE_ID}.${flagName}`) ?? "").trim() === safeSourceId) {
              return true;
            }
          }
          return false;
        }) ?? null
        : null;

      const document = indexEntry
        ? await pack.getDocument(indexEntry._id ?? indexEntry.id)
        : null;
      return String(document?.img ?? "").trim() || fallback;
    }
    catch (error) {
      console.warn(`${MODULE_ID} | Failed to resolve compendium icon for '${safeSourceId}'.`, error);
      return fallback;
    }
  }

  async #applyCatalogItemIcon(itemData) {
    const source = itemData && typeof itemData === "object" ? itemData : {};
    const flags = source.flags?.[MODULE_ID] ?? {};
    const sourceType = normalizeInventorySourceType(flags.sourceType);
    const definitions = {
      material: {
        packName: MATERIALS_COMPENDIUM_NAME,
        flagNames: ["materialId"],
        sourceId: cleanId(flags.materialId ?? flags.sourceId)
      },
      gear: {
        packName: GEAR_COMPENDIUM_NAME,
        flagNames: ["gearId", "sourceId"],
        sourceId: cleanId(flags.gearId ?? flags.sourceId)
      },
      magicItem: {
        packName: MAGIC_ITEMS_COMPENDIUM_NAME,
        flagNames: ["magicItemId"],
        sourceId: cleanId(flags.magicItemId ?? flags.magicId ?? flags.sourceId)
      }
    };
    const definition = definitions[sourceType] ?? null;
    if (!definition?.sourceId) {
      return source;
    }

    source.img = await this.#resolveManagedCompendiumIcon(
      definition.packName,
      definition.flagNames,
      definition.sourceId,
      source.img
    );
    return source;
  }

  async buildLootgenChatItemData(row, lootMeta = {}) {
    if (!game.user?.isGM) {
      throw new Error("Отправлять лут в чат может только ГМ.");
    }

    const itemData = await this.buildLootgenItemData(row);
    itemData.flags = itemData.flags && typeof itemData.flags === "object" ? itemData.flags : {};
    itemData.flags[MODULE_ID] = {
      ...(itemData.flags[MODULE_ID] ?? {}),
      lootgenChat: {
        lootId: String(lootMeta.lootId ?? ""),
        rowId: String(lootMeta.rowId ?? ""),
        appKey: String(lootMeta.appKey ?? ""),
        rowIndex: Number.isFinite(Number(lootMeta.rowIndex)) ? Number(lootMeta.rowIndex) : null
      }
    };

    return itemData;
  }

  async buildLootgenItemData(row = {}, { allowPersistedItemData = false } = {}) {
    if(row.descriptor?.container!=null){
      const prepared=allowPersistedItemData?readLootgenPreparedComposition(row.itemData):null;
      if(!prepared || itemInstanceFingerprint(prepared.descriptor)!==itemInstanceFingerprint(row.descriptor)
        || itemInstanceFingerprint(row.runtimeGraph)!==itemInstanceFingerprint(row.itemData.flags[MODULE_ID][RUNTIME_ITEM_GRAPH_FLAG]))throw new Error("Выдача контейнера требует подготовки полного дерева предметов.");
    }
    const narrativeRow = cleanId(row.narrativeVariantId) !== "";
    const safeQuantity = narrativeRow || hasLootgenNarrative(row.itemData)
      ? 1
      : row.sourceType === "material" || isInventoryMaterialItemData(row.itemData) ? roundStockQuantity(toNumber(row.quantity, 1)) : Math.max(0.01, roundNumber(toNumber(row.quantity, 1), 2));
    if (allowPersistedItemData && row.itemData && typeof row.itemData === "object") {
      const persistedItemData = sanitizeEmbeddedItemData(row.itemData);
      if (persistedItemData.flags?.[MODULE_ID]) delete persistedItemData.flags[MODULE_ID][RUNTIME_ITEM_GRAPH_FLAG];
      if (row.runtimeGraph) foundry.utils.setProperty(persistedItemData, `flags.${MODULE_ID}.${RUNTIME_ITEM_GRAPH_FLAG}`, foundry.utils.deepClone(row.runtimeGraph));
      setInventoryItemQuantityData(persistedItemData, safeQuantity);
      persistedItemData.name = formatDurabilityItemName(
        persistedItemData.name,
        persistedItemData.flags?.[MODULE_ID]?.durability
      );
      return persistedItemData;
    }

    let itemData;
    if (normalizeInventorySourceType(row.sourceType) === "gear") {
      const sourceData = await this.#loadCraftGearSourceData({
        sourceId: cleanId(row.sourceId),
        sourceDocumentId: cleanId(row.sourceDocumentId)
      });
      itemData = sanitizeEmbeddedItemData(sourceData);
      setInventoryItemQuantityData(itemData, safeQuantity);
      foundry.utils.setProperty(itemData, "system.equipped", false);
      clearCraftOutputAttunement(itemData);
      itemData.flags = itemData.flags && typeof itemData.flags === "object" ? itemData.flags : {};
      itemData.flags[MODULE_ID] = {
        ...(itemData.flags[MODULE_ID] ?? {}),
        sourceType: "gear",
        sourceId: cleanId(row.sourceId),
        gearId: cleanId(row.sourceId)
      };
      delete itemData.flags[MODULE_ID].held;
      delete itemData.flags[MODULE_ID].isHeld;
      delete itemData.flags[MODULE_ID].heldHands;
      delete itemData.flags[MODULE_ID].versatileBaseDamageOriginal;
      delete itemData.flags[MODULE_ID].durability;
      delete itemData.flags[MODULE_ID][INVENTORY_MUTATION_FLAG];
    }
    else {
      itemData = await this.buildModelItemData(row.sourceType, row.sourceId, safeQuantity);
    }
    if (narrativeRow) {
      const gearId = cleanId(row.narrativeGearId);
      const sourceId = cleanId(row.sourceId);
      if (!gearId || gearId !== sourceId || typeof row.narrativeTitle !== "string" || typeof row.narrativeDescription !== "string") {
        throw new Error("Invalid lootgen narrative row");
      }
      itemData = applyLootgenNarrativeVariant(itemData, {
        variantId: cleanId(row.narrativeVariantId),
        gearId,
        title: row.narrativeTitle,
        description: row.narrativeDescription
      });
    }
    if (row.isBroken !== true || normalizeInventorySourceType(row.sourceType) !== "gear") {
      return itemData;
    }

    const model = await this.moduleApi.getModel();
    return applyLootgenRowDurability(itemData, row, {
      model,
      updatedAt: new Date().toISOString()
    });
  }

  async createLootgenChatItem(row, lootMeta = {}) {
    if (!game.user?.isGM) {
      throw new Error("Отправлять лут в чат может только ГМ.");
    }

    const actor = await this.getLootgenChatActor({ create: true });
    if (!actor) {
      throw new Error("Не удалось подготовить актёра чат-лута.");
    }

    const itemData = await this.buildLootgenChatItemData(row, lootMeta);
    const [created] = await actor.createEmbeddedDocuments("Item", [itemData], { renderSheet: false });
    return created ?? null;
  }

  async deleteLootgenChatItem(itemUuid) {
    if (!game.user?.isGM || !itemUuid) {
      return false;
    }

    let itemDocument = null;
    try {
      itemDocument = await fromUuid(itemUuid);
    }
    catch (error) {
      if (String(error?.message ?? "").includes("does not exist")) {
        return false;
      }

      throw error;
    }

    if (!(itemDocument instanceof Item)) {
      return false;
    }

    const parentActor = itemDocument.parent;
    if (!(parentActor instanceof Actor) || !parentActor.getFlag(MODULE_ID, "managedLootgenChatActor")) {
      return false;
    }

    try {
      await itemDocument.delete();
    }
    catch (error) {
      if (String(error?.message ?? "").includes("does not exist")) {
        return false;
      }

      throw error;
    }
    return true;
  }

  async getPartySnapshot({ actor = null, groupActorId = "" } = {}) {
    const state = this.#getState();
    const requestedGroupId = cleanId(groupActorId);
    const inventoryActor = actor ?? (requestedGroupId
      ? this.#resolveSupplyConsumptionActor(requestedGroupId)
      : await this.getInventoryActor({ create: false }));
    const coverage = this.#getSupplyCoverage(state, inventoryActor);
    const partyWeightSnapshot = buildActorInventoryWeightSnapshot(inventoryActor);
    const partyInventoryWeight = partyWeightSnapshot.weightLb;
    const model = inventoryActor ? await this.moduleApi.getModel() : null;

    const membershipManagedByNativeGroup = this.#isNativeGroupInventoryActor(inventoryActor);
    const seenActorIds = new Set([inventoryActor?.id]);
    const partyMembers = this.#buildPartyMemberRows(state, inventoryActor)
      .filter(({ actorId }) => {
        if (seenActorIds.has(actorId)) return false;
        seenActorIds.add(actorId);
        return true;
      })
      .map(({ actorId, actor: actorDocument, memberState }) => {
        const weightSnapshot = buildActorInventoryWeightSnapshot(actorDocument);
        const inventoryWeight = weightSnapshot.weightLb;
        const effectiveStrength = memberState.strOverride ?? getActorStrength(actorDocument);
        const capacityMultiplier = (memberState.capModOverride ?? state.defaultCapMod)
          + getMechanizedClothingBonuses(actorDocument).capacityMultiplierBonus;
        const legacyCapacityLb = memberState.role === "transport"
          ? roundNumber(memberState.capBonusLb, 2)
          : roundNumber((effectiveStrength * capacityMultiplier) + memberState.capBonusLb, 2);
        const transportProfile = buildTransportProfileFromActor(actorDocument, memberState, {
          memberCapacityLb: legacyCapacityLb,
          memberRole: memberState.role,
          groupActorId: inventoryActor?.id
        });
        const explicitVehicleCapacity = transportProfile?.hasExplicitCargoCapacity
          ? Math.max(0, Number(transportProfile.cargoCapacityLb) || 0)
          : 0;
        const capacityLb = (
          ["transport", "mount"].includes(memberState.role)
          && explicitVehicleCapacity > 0
        )
          ? roundNumber(explicitVehicleCapacity + memberState.capBonusLb, 2)
          : legacyCapacityLb;
        const energyState = clampEnergyCurrent(memberState, actorDocument);
        const conModEffective = memberState.conModOverride ?? getActorConMod(actorDocument);
        const toolEntries = REBREYA_TOOLS.map((tool) => {
          const currentToolState = normalizeToolState(memberState.tools?.[tool.id]);
          return {
            toolId: tool.id,
            label: tool.label,
            owned: currentToolState.owned,
            prof: currentToolState.prof,
            mod: currentToolState.mod,
            rank: currentToolState.rank
          };
        });

        return {
          actorId,
          actorName: actorDocument?.name ?? actorId,
          actorImg: actorDocument?.img ?? "icons/svg/mystery-man.svg",
          actorType: actorDocument?.type ?? "",
          isVehicle: actorDocument?.type === "vehicle",
          transport: transportProfile,
          isMissing: !actorDocument,
          role: memberState.role,
          roleLabel: getRoleLabel(memberState.role),
          inventoryWeight,
          magicalContainers: weightSnapshot.magicalContainers,
          storage: buildInventoryStorageProfile([weightSnapshot], capacityLb),
          strength: effectiveStrength,
          strengthSource: memberState.strOverride !== null ? "Ручная" : "Лист",
          capacityMultiplier,
          capacityLb,
          currencyGp: roundNumber(actorCurrencyToCopper(actorDocument) / CURRENCY_MULTIPLIERS.gp, 2),
          capBonusLb: memberState.capBonusLb,
          foodPerDay: memberState.foodPerDay,
          waterGalPerDay: memberState.waterGalPerDay,
          conMod: conModEffective,
          conModSource: memberState.conModOverride !== null ? "Ручной" : "Лист",
          conModOverride: memberState.conModOverride === null ? "" : String(memberState.conModOverride),
          energyCurrent: energyState.current,
          energyMax: energyState.max,
          energyPercent: energyState.max > 0
            ? Math.max(0, Math.min(100, roundNumber((energyState.current / energyState.max) * 100, 0)))
            : 0,
          strOverride: memberState.strOverride === null ? "" : String(memberState.strOverride),
          capModOverride: memberState.capModOverride === null ? "" : String(memberState.capModOverride),
          tools: toolEntries,
          roleOptions: ["member", "mount", "transport"].map((value) => ({
            value,
            label: getRoleLabel(value),
            selected: value === memberState.role
          }))
        };
      })
      .sort((left, right) => left.actorName.localeCompare(right.actorName, "ru"));

    const memberInventoryWeight = roundNumber(partyMembers.reduce((sum, member) => sum + member.inventoryWeight, 0), 2);
    const inventoryWeight = roundNumber(partyInventoryWeight + memberInventoryWeight, 2);
    const totalCapacityLb = roundNumber(partyMembers.reduce((sum, member) => sum + member.capacityLb, 0), 2);
    const foodRequiredPerDay = roundNumber(partyMembers.reduce((sum, member) => sum + member.foodPerDay, 0), 2);
    const waterRequiredPerDay = roundNumber(partyMembers.reduce((sum, member) => sum + member.waterGalPerDay, 0), 2);
    const totalFoodPerDay = coverage.coverFoodExpenses ? 0 : foodRequiredPerDay;
    const totalWaterGalPerDay = coverage.coverWaterExpenses ? 0 : waterRequiredPerDay;
    const totalEnergyCurrent = roundNumber(partyMembers.reduce((sum, member) => sum + member.energyCurrent, 0), 0);
    const totalEnergyMax = roundNumber(partyMembers.reduce((sum, member) => sum + member.energyMax, 0), 0);
    const availableActors = membershipManagedByNativeGroup
      ? []
      : game.actors.contents
        .filter((actorDocument) => {
          if (!actorDocument?.isOwner) {
            return false;
          }

          if (actorDocument.id === state.inventoryActorId) {
            return false;
          }

          if (actorDocument.getFlag(MODULE_ID, "managedTrader")) {
            return false;
          }

          return !state.members[actorDocument.id];
        })
        .sort((left, right) => left.name.localeCompare(right.name, "ru"))
        .map((actorDocument) => ({
          id: actorDocument.id,
          name: actorDocument.name
        }));

    const inventoryEntries = inventoryActor && model
      ? inventoryActor.items.contents.map((item) => this.#buildInventoryEntry(model, item))
      : [];
    const foodLb = roundNumber(inventoryEntries.reduce((sum, entry) => sum + (entry.isFood ? entry.quantity : 0), 0), 2);
    const waterGal = roundNumber(inventoryEntries.reduce((sum, entry) => sum + (entry.isWater ? entry.quantity : 0), 0), 2);

    return {
      defaultCapMod: state.defaultCapMod,
      ...coverage,
      members: partyMembers,
      memberCount: partyMembers.length,
      emptyMembers: partyMembers.length === 0,
      availableActors,
      membershipManagedByNativeGroup,
      totalCapacityLb,
      storage: buildInventoryStorageProfile([partyWeightSnapshot, ...partyMembers.map((member) => ({
        weightLb: member.inventoryWeight, magicalContainers: member.magicalContainers
      }))], totalCapacityLb),
      totalFoodPerDay,
      totalWaterGalPerDay,
      totalEnergyCurrent,
      totalEnergyMax,
      partyInventoryWeight,
      memberInventoryWeight,
      inventoryWeight,
      freeCapacityLb: roundNumber(totalCapacityLb - inventoryWeight, 2),
      foodLb,
      waterGal,
      foodDaysLeft: totalFoodPerDay > 0 ? roundNumber(foodLb / totalFoodPerDay, 1) : null,
      waterDaysLeft: totalWaterGalPerDay > 0 ? roundNumber(waterGal / totalWaterGalPerDay, 1) : null,
      canManage: this.canManagePartyInventory(inventoryActor),
      canDropInventoryItems: this.canDropInventoryItems(inventoryActor)
    };
  }

  replaceGroupTransportState(groupActorId, nextState) {
    if (!this.moduleApi.groupContextService?.mutateGroupState) {
      throw new Error("Group context service is unavailable.");
    }

    const transportState = normalizeGroupTransportState(nextState);
    return this.moduleApi.groupContextService.mutateGroupState(groupActorId, (groupState) => {
      groupState.transportState = foundry.utils.deepClone(transportState);
      return transportState;
    });
  }

  async getTransportSnapshot({
    partySnapshot = null,
    inventorySnapshot = null,
    transportState = null,
    context = null
  } = {}) {
    let groupContext = context;
    if (!groupContext) {
      try {
        groupContext = this.moduleApi.groupContextService?.resolveForCurrentUser?.() ?? null;
      }
      catch (error) {
        if (!GROUP_CONTEXT_FALLBACK_ERRORS.has(error?.message)) {
          throw error;
        }

        return buildEmptyTransportSnapshot({
          warning: error.message || "Группа для транспорта не выбрана.",
          canManage: false
        });
      }
    }

    const resolvedPartySnapshot = partySnapshot ?? await this.getPartySnapshot();
    const resolvedInventorySnapshot = inventorySnapshot ?? await this.getInventorySnapshot({
      createActor: false
    });
    const state = normalizeGroupTransportState(
      transportState ?? groupContext?.groupState?.transportState ?? {}
    );
    const canManage = Boolean(
      groupContext?.canManage
      || resolvedPartySnapshot?.canManage
      || resolvedInventorySnapshot?.actor?.canEdit
      || resolvedInventorySnapshot?.canDropInventoryItems
    );
    const vehiclesById = new Map();
    const addVehicle = (vehicle) => {
      if (!vehicle?.id || !vehicle.isTransport || vehicle.isConcreteInstance !== true) {
        return;
      }
      if (!vehiclesById.has(vehicle.id)) {
        vehiclesById.set(vehicle.id, vehicle);
      }
    };

    for (const member of resolvedPartySnapshot?.members ?? []) {
      addVehicle(buildTransportProfileFromPartyMember(member));
    }

    const vehicles = [...vehiclesById.values()]
      .sort((left, right) => {
        const sourceSort = String(left.sourceKind).localeCompare(String(right.sourceKind), "ru");
        return sourceSort || left.name.localeCompare(right.name, "ru");
      });
    const requestedActive = state.activeTransportId ? vehiclesById.get(state.activeTransportId) ?? null : null;
    const activeVehicle = requestedActive ?? (vehicles.length === 1 ? vehicles[0] : null);
    const activeTransportId = activeVehicle?.id ?? "";
    const effectiveSpeedMph = activeVehicle?.speedMph > 0
      ? roundNumber(activeVehicle.speedMph, 2)
      : DEFAULT_TRAVEL_SPEED_MPH;
    const cargoCapacityLb = Math.max(0, toNumber(activeVehicle?.cargoCapacityLb, 0));
    const cargoUsedLb = roundNumber(toNumber(resolvedPartySnapshot?.inventoryWeight, 0), 2);
    const cargoFreeLb = roundNumber(cargoCapacityLb - cargoUsedLb, 2);
    const vehicleRows = vehicles
      .map((vehicle) => ({
        ...vehicle,
        active: Boolean(activeVehicle && vehicle.id === activeVehicle.id),
        fuel: buildTransportFuelSnapshot(vehicle, groupContext?.groupActor)
      }))
      .sort((left, right) => Number(right.active) - Number(left.active));
    const activeVehicleRow = vehicleRows.find((vehicle) => vehicle.active) ?? null;
    const fuel = activeVehicleRow?.fuel ?? buildTransportFuelSnapshot(null, groupContext?.groupActor);

    return {
      available: true,
      warning: "",
      canManage,
      vehicles: vehicleRows,
      hasVehicles: vehicleRows.length > 0,
      activeTransportId,
      activeVehicle: activeVehicleRow,
      fuel,
      effectiveSpeedMph,
      speedLabel: formatTransportSpeedLabel(effectiveSpeedMph),
      speedSourceLabel: activeVehicle?.name ?? "Пешком",
      cargoCapacityLb,
      cargoUsedLb,
      cargoFreeLb,
      cargoLabel: activeVehicle ? formatPoundLabel(cargoCapacityLb) : "-",
      cargoUsageLabel: activeVehicle && cargoCapacityLb > 0
        ? `${formatPoundLabel(cargoUsedLb)} / ${formatPoundLabel(cargoCapacityLb)}`
        : "-",
      cargoFreeLabel: activeVehicle && cargoCapacityLb > 0 ? formatPoundLabel(cargoFreeLb) : "-",
      cargoOverloaded: activeVehicle && cargoCapacityLb > 0 && cargoFreeLb < 0,
      durabilityLabel: activeVehicle?.durabilityLabel ?? "-",
      fallbackSpeedMph: DEFAULT_TRAVEL_SPEED_MPH,
      fallbackSpeedLabel: formatTransportSpeedLabel(DEFAULT_TRAVEL_SPEED_MPH)
    };
  }

  async getActiveTransportSpeedMeta({ context = null } = {}) {
    const snapshot = await this.getTransportSnapshot({ context });
    return {
      speedMph: snapshot.effectiveSpeedMph,
      label: snapshot.speedLabel,
      sourceLabel: snapshot.speedSourceLabel
    };
  }

  async getInventorySnapshot({
    search = "",
    typeFilter = "all",
    createActor = true,
    groupActorId = ""
  } = {}) {
    const actor = await this.getInventoryActor({ create: createActor, groupActorId });
    if (!actor) {
      return {
        actor: null,
        hasActor: false,
        folders: [],
        folderStateVersion: INVENTORY_FOLDER_STATE_VERSION,
        inventoryIngressRules: normalizeInventoryIngressRuleState(null),
        items: [],
        allItems: [],
        emptyInventory: true,
        canDropInventoryItems: false,
        groupContextError: this.lastGroupContextError || "",
        summary: {
          distinctCount: 0,
          totalQuantity: 0,
          totalWeight: 0,
          foodLb: 0,
          waterGal: 0,
          currencyLabel: `0 ${COIN_LABELS.cp}`
        }
      };
    }

    const model = await this.moduleApi.getModel();
    const currency = buildCurrencySnapshot(actor);
    const folderState = this.#readInventoryFolderState(actor);
    const inventoryIngressRules = this.#readInventoryIngressRuleState(actor);
    const allItems = actor.items.contents
      .map((item) => {
        const entry = this.#buildInventoryEntry(model, item);
        return {
          ...entry,
          folderId: folderState.itemFolderIds[entry.itemId] ?? null
        };
      })
      .sort((left, right) => left.name.localeCompare(right.name, "ru"));
    const normalizedSearch = normalizeText(search);
    const filteredItems = allItems.filter((entry) => {
      if (!itemMatchesType(entry, typeFilter)) {
        return false;
      }

      if (!normalizedSearch) {
        return true;
      }

      return normalizeText([
        entry.name,
        entry.itemTypeLabel,
        entry.materialLabel,
        entry.sourceTypeLabel
      ].join(" ")).includes(normalizedSearch);
    });

    const summary = {
      distinctCount: allItems.length,
      totalQuantity: roundNumber(allItems.reduce((sum, entry) => sum + entry.quantity, 0), 2),
      totalWeight: buildActorInventoryWeightSnapshot(actor).weightLb,
      foodLb: roundNumber(allItems.reduce((sum, entry) => sum + (entry.isFood ? entry.quantity : 0), 0), 2),
      waterGal: roundNumber(allItems.reduce((sum, entry) => sum + (entry.isWater ? entry.quantity : 0), 0), 2),
      currencyLabel: currency.label,
      currency
    };

    return {
      actor: {
        id: actor.id,
        type: actor.type,
        name: actor.name,
        img: actor.img,
        currencyLabel: currency.label,
        currency,
        canEdit: actor.isOwner
      },
      hasActor: true,
      folders: folderState.folders,
      folderStateVersion: folderState.version,
      inventoryIngressRules,
      items: filteredItems,
      allItems,
      emptyInventory: filteredItems.length === 0,
      canDropInventoryItems: this.canDropInventoryItems(actor),
      summary
    };
  }

  async updateItemQuantity(itemId, nextQuantity, { groupActorId = "", expectedSourceQuantity = null } = {}) {
    const actor = await this.getInventoryActor({ create: true, groupActorId });
    if (!this.canDropInventoryItems(actor)) this.#assertCanManagePartyInventory(actor);
    const item = actor?.items.get(itemId) ?? null;
    if (!item) {
      throw new Error("Предмет не найден в партийном инвентаре.");
    }

    if (!Number.isFinite(nextQuantity) || nextQuantity < 0) throw new Error("Некорректное количество предмета.");
    if (isManagedPartyGroup(actor) && !this.canUseNativeInventory(actor)) {
      const payload = {
        groupActorId: actor.id, itemId: cleanId(itemId), nextQuantity,
        expectedSourceQuantity: expectedSourceQuantity ?? getRawQuantity(item.toObject())
      };
      await this.moduleApi.executeItemQuantityMutation(payload);
      return nextQuantity <= 0 ? null : actor.items.get(itemId) ?? null;
    }
    if (expectedSourceQuantity !== null && !inventoryQuantitiesMatch(getRawQuantity(item.toObject()), expectedSourceQuantity, item.toObject())) {
      throw new Error("Количество предмета изменилось. Откройте редактирование заново.");
    }
    return this.#writeItemQuantity(item, nextQuantity);
  }

  async executeItemQuantityMutation({ groupActorId, itemId, nextQuantity, expectedSourceQuantity }) {
    const actor = await this.getInventoryActor({ create: false, groupActorId });
    if (this.canUseNativeInventory(actor)) {
      await this.updateItemQuantity(itemId, nextQuantity, { groupActorId, expectedSourceQuantity });
      return { actorId: actor.id, itemId, quantity: nextQuantity };
    }
    this.#assertSourceDepletionAuthority();
    return this.#runInventoryOrganizationMutation(groupActorId, async actor => {
      this.#assertSourceDepletionAuthority();
      const item = actor?.items.get(itemId);
      if (!item) throw new Error("Предмет не найден в партийном инвентаре.");
      if (!Number.isFinite(nextQuantity) || nextQuantity < 0) throw new Error("Некорректное количество предмета.");
      if (!inventoryQuantitiesMatch(getRawQuantity(item.toObject()), expectedSourceQuantity, item.toObject())) {
        throw new Error("Количество предмета изменилось. Откройте редактирование заново.");
      }
      await this.#writeItemQuantity(item, nextQuantity);
      return { actorId: actor.id, itemId, quantity: nextQuantity };
    });
  }

  async #writeItemQuantity(item, nextQuantity) {
    const safeQuantity = isInventoryMaterialItemData(item.toObject())
      ? roundStockQuantity(toNumber(nextQuantity, 0)) : roundNumber(toNumber(nextQuantity, 0), 2);
    if (safeQuantity <= 0) {
      await item.delete();
      return null;
    }

    await item.update(buildInventoryItemQuantityPatch(item.toObject(), safeQuantity));

    return item;
  }

  async deleteItem(itemId) {
    const actor = await this.getInventoryActor({ create: true });
    if (!actor) {
      throw new Error("Не удалось получить партийный инвентарь.");
    }

    if (!this.canManagePartyInventory(actor)) {
      this.#assertInventoryActionSocketAvailable(actor);
      this.#emitInventoryItemActionRequest("delete", {
        inventoryActorUuid: actor.uuid,
        itemId: cleanId(itemId)
      });
      return {
        requested: true,
        action: "delete",
        itemId: cleanId(itemId)
      };
    }

    return this.#deleteInventoryItemFromActor(actor, itemId);
  }

  async takeInventoryItemToCharacter(itemId, { actorId = "", quantity = 1, mutationId = "", groupActorId = "", expectedSourceQuantity = null } = {}) {
    const actor = await this.getInventoryActor({ create: true, groupActorId });
    if (!actor) {
      throw new Error("Не удалось получить партийный инвентарь.");
    }

    const targetActor = this.#resolveRecipientCharacter(actorId, actor);
    if (this.canUseNativeInventory(actor) && targetActor.canUserModify?.(game.user, "update") === true) {
      return this.#runNativeIntent(`take:${mutationId}`, { itemId, quantity, actorId: actor.id, targetActorId: targetActor.id, expectedSourceQuantity },
        () => isInventoryGraphItem(actor, actor.items.get(itemId))
          ? transferInventoryGraphNative({ source: actor, target: targetActor, itemId, quantity, expectedSourceQuantity,
              operationId: createInventoryMutationId("native-tree-take", mutationId), assertAuthority: () => {
                if (!this.canUseNativeInventory(actor) || targetActor.canUserModify?.(game.user, "update") !== true) throw new Error("Недостаточно прав на перенос предметов.");
              } })
          : this.#takeNativeInventoryItem(actor, itemId, targetActor, quantity, expectedSourceQuantity));
    }
    let operationId = createInventoryMutationId("inventory-take", mutationId);
    if (!mutationId) {
      const pending = (await this.mutationJournal.listPending()).find(record => record.kind === INVENTORY_GRAPH_TRANSFER_KIND
        && record.sourceActorId === actor.id && record.graph.rootId === itemId);
      if (pending) {
        if (pending.targetActorId !== targetActor.id || Number(quantity) !== 1) throw this.#simpleTransferError("graph-manual-review", "Незавершённое дерево нужно передать прежнему получателю целиком.");
        operationId = pending.id;
      }
    }
    if (!game.user?.isGM && typeof this.moduleApi.socketCommandBus?.request === "function") {
      return this.moduleApi.socketCommandBus.request(INVENTORY_TAKE_COMMAND, {
        inventoryActorId: actor.id,
        itemId: cleanId(itemId),
        mutationId: operationId,
        quantity: roundStockQuantity(toNumber(quantity, 1)),
        ...(expectedSourceQuantity !== null ? { expectedSourceQuantity } : {}),
        targetActorId: targetActor.id
      });
    }
    if (!this.canManagePartyInventory(actor)) {
      this.#assertInventoryActionSocketAvailable(actor);
      if (!cleanId(targetActor.uuid)) {
        throw new Error("Не удалось определить персонажа для получения предмета.");
      }

      this.#emitInventoryItemActionRequest("take", {
        inventoryActorUuid: actor.uuid,
        itemId: cleanId(itemId),
        targetActorUuid: targetActor.uuid,
        quantity: roundStockQuantity(toNumber(quantity, 1))
      });
      return {
        requested: true,
        action: "take",
        itemId: cleanId(itemId),
        actorId: targetActor.id
      };
    }

    return this.#takeInventoryItemFromActor(actor, itemId, targetActor, quantity, { mutationId: operationId, expectedSourceQuantity });
  }

  async sellInventoryItem(itemId, quantity = 1, { mutationId = "" } = {}) {
    const actor = await this.getInventoryActor({ create: true });
    if (!actor) {
      throw new Error("Не удалось получить партийный инвентарь.");
    }

    const operationId = createInventoryMutationId("inventory-sale", mutationId);
    if (this.canUseNativeInventory(actor)) return this.#runNativeIntent(`sale:${mutationId}`,
      { actorId: actor.id, itemId, quantity }, () => this.#sellNativeInventoryItem(actor, itemId, quantity));
    if (!game.user?.isGM && typeof this.moduleApi.socketCommandBus?.request === "function") {
      return this.moduleApi.socketCommandBus.request(INVENTORY_SALE_COMMAND, {
        inventoryActorId: actor.id,
        itemId: cleanId(itemId),
        mutationId: operationId,
        quantity: roundStockQuantity(toNumber(quantity, 1))
      });
    }
    if (!this.canManagePartyInventory(actor)) {
      this.#assertInventoryActionSocketAvailable(actor);
      this.#emitInventoryItemActionRequest("sell", {
        inventoryActorUuid: actor.uuid,
        itemId: cleanId(itemId),
        quantity: roundStockQuantity(toNumber(quantity, 1))
      });
      return {
        requested: true,
        action: "sell",
        itemId: cleanId(itemId)
      };
    }

    return this.#sellInventoryItemFromActor(actor, itemId, quantity, { mutationId: operationId });
  }

  async addSupply(resourceKey, quantity) {
    const normalizedKey = resourceKey === "water" ? "water" : "food";
    const quantityDelta = roundNumber(toNumber(quantity, 0), 2);
    const actor = await this.getInventoryActor({ create: true });
    this.#assertCanManagePartyInventory(actor);
    const item = await this.#ensureSupplyItem(actor, normalizedKey);
    if (!item) {
      throw new Error("Не удалось подготовить предмет запасов.");
    }

    const currentQuantity = getRawQuantity(item.toObject());
    const nextQuantity = Math.max(0, roundNumber(currentQuantity + quantityDelta, 2));
    await item.update({
      "system.quantity": nextQuantity,
      "system.weight.value": normalizedKey === "water" ? WATER_LB_PER_GALLON : 1
    });

    return item;
  }

  async updateCurrency(values = {}) {
    const actor = await this.getInventoryActor({ create: true });
    if (!actor) {
      throw new Error("Не удалось получить партийный инвентарь.");
    }

    const currentCurrency = buildCurrencySnapshot(actor);
    const nextCurrency = buildNextCurrency(values, currentCurrency);
    if (!this.canUseNativeInventory(actor) && !game.user?.isGM && typeof this.moduleApi.socketCommandBus?.request === "function") {
      return this.moduleApi.socketCommandBus.request(INVENTORY_CURRENCY_UPDATE_COMMAND, {
        inventoryActorId: actor.id,
        values: nextCurrency
      });
    }

    this.#assertCanManagePartyInventory(actor);
    return this.#updateCurrencyOnActor(actor, nextCurrency);
  }

  async convertCurrency(mode = "normalized") {
    const actor = await this.getInventoryActor({ create: true });
    if (!actor) {
      throw new Error("Не удалось получить партийный инвентарь.");
    }

    const safeMode = normalizeCurrencyMode(mode);
    if (!this.canUseNativeInventory(actor) && !game.user?.isGM && typeof this.moduleApi.socketCommandBus?.request === "function") {
      return this.moduleApi.socketCommandBus.request(INVENTORY_CURRENCY_CONVERT_COMMAND, {
        inventoryActorId: actor.id,
        mode: safeMode
      });
    }

    this.#assertCanManagePartyInventory(actor);
    return this.#convertCurrencyOnActor(actor, safeMode);
  }

  async #updateCurrencyOnActor(actor, values = {}) {
    const currentCurrency = buildCurrencySnapshot(actor);
    const nextCurrency = buildNextCurrency(values, currentCurrency);
    await actor.update(buildCurrencyUpdatePatch(nextCurrency));
    return buildCurrencySnapshot(actor);
  }

  async #convertCurrencyOnActor(actor, mode = "normalized") {
    const totalCopper = actorCurrencyToCopper(actor);
    await actor.update(buildCurrencyUpdatePatch(copperToCurrency(totalCopper, normalizeCurrencyMode(mode))));
    return {
      ...buildCurrencySnapshot(actor),
      totalCopper
    };
  }

  async executeCurrencyUpdateMutation(payload = {}) {
    const inventoryActor = game.actors?.get?.(cleanId(payload.inventoryActorId)) ?? null;
    if (!isManagedPartyGroup(inventoryActor)) {
      throw new Error("Некорректный партийный склад для изменения монет.");
    }

    return this.#updateCurrencyOnActor(inventoryActor, payload.values ?? {});
  }

  async executeCurrencyConvertMutation(payload = {}) {
    const inventoryActor = game.actors?.get?.(cleanId(payload.inventoryActorId)) ?? null;
    if (!isManagedPartyGroup(inventoryActor)) {
      throw new Error("Некорректный партийный склад для конвертации монет.");
    }

    return this.#convertCurrencyOnActor(inventoryActor, payload.mode);
  }

  async #commitDirectInventoryIngress({
    actor,
    itemData,
    quantity,
    folderId = null,
    batchMutationId,
    sourceOrigin
  }) {
    if (actor?.type !== "group") {
      return this.#upsertInventoryItem(actor, itemData, quantity);
    }
    const row = {
      sourceKey: "item",
      quantity,
      itemData: foundry.utils.deepClone(itemData),
      legacyFolderId: normalizeInventoryFolderTarget(folderId),
      container: null
    };
    const preview = await this.moduleApi.inventoryIngressPlanner.preview({
      groupActorId: actor.id,
      requestedFolderId: row.legacyFolderId,
      rows: [row],
      batch: false
    });
    const choices = await this.moduleApi.inventoryIngressPlanner.collectChoices(preview);
    if (choices === null) {
      return { actorId: actor.id, batchMutationId, cancelled: true, changed: false, rows: [] };
    }
    const serializedPlan = this.moduleApi.inventoryIngressPlanner.serialize(preview, choices);
    return this.commitInventoryIngressBatch({
      groupActorId: actor.id,
      batchMutationId,
      sourceOrigin,
      serializedPlan
    }, {
      resolveRows: async () => [foundry.utils.deepClone(row)],
      debitRow: async () => {},
      acquisitionContext: new Set(["public-model", "manual-entry"]).has(sourceOrigin)
        ? {
            userId: cleanId(globalThis.game?.user?.id),
            userName: cleanId(globalThis.game?.user?.name ?? globalThis.game?.user?.id)
          }
        : { sourceType: "lootgen", sourceName: "Lootgen" }
    });
  }

  async addModelItemToInventory(sourceType, sourceId, quantity = 1, {
    groupActorId = "",
    folderId = null,
    batchMutationId = ""
  } = {}) {
    const normalizedGroupActorId = cleanId(groupActorId);
    const actor = await this.getInventoryActor({ create: true, groupActorId: normalizedGroupActorId });
    this.#assertCanManagePartyInventory(actor);
    if (!actor) {
      throw new Error("Не удалось получить партийный инвентарь.");
    }

    const safeQuantity = sourceType === "material" ? roundStockQuantity(toNumber(quantity, 1)) : Math.max(0.01, roundNumber(toNumber(quantity, 1), 2));
    const itemData = await this.buildModelItemData(sourceType, sourceId, safeQuantity);
    return this.#commitDirectInventoryIngress({
      actor,
      itemData,
      quantity: safeQuantity,
      folderId,
      batchMutationId: createInventoryMutationId("inventory-model", batchMutationId),
      sourceOrigin: "public-model"
    });
  }

  async addLootgenRowToInventory(row = {}) {
    const actor = await this.getInventoryActor({ create: true });
    this.#assertCanManagePartyInventory(actor);
    if (!actor) {
      throw new Error("Не удалось получить партийный инвентарь.");
    }

    const safeQuantity = row.sourceType === "material" || isInventoryMaterialItemData(row.itemData) ? roundStockQuantity(toNumber(row.quantity, 1)) : Math.max(0.01, roundNumber(toNumber(row.quantity, 1), 2));
    const itemData = await this.buildLootgenItemData(row);
    return this.#commitDirectInventoryIngress({
      actor,
      itemData,
      quantity: safeQuantity,
      batchMutationId: createInventoryMutationId("inventory-lootgen", row.directGrantId),
      sourceOrigin: "lootgen"
    });
  }

  addModelItemToInventoryOnce(sourceType, sourceId, quantity, mutationId) {
    return this.mutationCoordinator.run(
      "inventory",
      () => this.#executeAddModelItemOnce(sourceType, sourceId, quantity, mutationId)
    );
  }

  addLootgenRowToInventoryOnce(
    row,
    mutationId,
    { allowPersistedItemData = false, groupActorId = "", folderId = null } = {}
  ) {
    const frozenRow = foundry.utils.deepClone(row ?? {});
    const frozenGroupActorId = cleanId(groupActorId);
    const frozenFolderId = normalizeInventoryFolderTarget(folderId);
    return this.mutationCoordinator.run(
      "inventory",
      () => {
        if (allowPersistedItemData && !isActiveGmClient()) {
          throw new Error("Only the active GM can grant persisted storage items.");
        }
        return this.#executeInventoryGrantOnce({
          quantity: frozenRow.quantity,
          mutationId,
          groupActorId: frozenGroupActorId,
          folderId: frozenFolderId,
          buildItemData: () => this.buildLootgenItemData(frozenRow, { allowPersistedItemData })
        });
      }
    );
  }

  addLootgenChatRowToInventoryOnce(row, mutationId) {
    const frozenRow = foundry.utils.deepClone(row ?? {});
    return this.mutationCoordinator.run(
      "inventory",
      () => {
        if (!isActiveGmClient()) {
          throw new Error("Only the active GM can grant persisted Lootgen chat items.");
        }
        return this.#executeInventoryGrantOnce({
          quantity: frozenRow.quantity,
          mutationId,
          buildItemData: () => this.buildLootgenItemData(frozenRow, { allowPersistedItemData: true })
        });
      }
    );
  }

  addLootgenRowToCharacterOnce(row, actor, mutationId, {allowPreparedLootgenGraph=false,beforePrepare=null}={}) {
    const frozenRow = foundry.utils.deepClone(row ?? {});
    return this.mutationCoordinator.run(
      "inventory",
      () => {
        if (!isActiveGmClient()) {
          throw new Error("Only the active GM can grant storage loot to a character.");
        }
        if (!isActorDocument(actor) || actor.type !== "character") {
          throw new Error("Лут из хранилища можно выдать только персонажу.");
        }
        if (beforePrepare !== null && typeof beforePrepare !== "function") throw new TypeError("beforePrepare must be a function");
        const composition = readLootgenPreparedComposition(frozenRow.itemData);
        if (composition && allowPreparedLootgenGraph !== true) {
          throw Object.assign(new Error("Подготовленный лут требует доверенного маршрута выдачи."),{code:"invalid-prepared-lootgen-item"});
        }
        return this.#executeInventoryGrantOnce({
          actor,
          quantity: frozenRow.quantity,
          mutationId,
          beforePrepare,
          preparedLootgenFingerprint: allowPreparedLootgenGraph === true
            ? itemInstanceFingerprint({actorUuid:actor.uuid ?? actor.id,quantity:frozenRow.quantity,itemData:frozenRow.itemData}) : null,
          buildItemData: async () => {
            const itemData = await this.buildLootgenItemData(composition
              ? {...frozenRow,runtimeGraph:frozenRow.itemData.flags[MODULE_ID][RUNTIME_ITEM_GRAPH_FLAG]}
              : frozenRow, {allowPersistedItemData:true});
            if (allowPreparedLootgenGraph === true && itemData.flags?.[MODULE_ID]) delete itemData.flags[MODULE_ID].lootgenChat;
            return itemData;
          }
        });
      }
    );
  }

  async #executeAddModelItemOnce(sourceType, sourceId, quantity, mutationId) {
    return this.#executeInventoryGrantOnce({
      quantity,
      mutationId,
      buildItemData: (safeQuantity) => this.buildModelItemData(sourceType, sourceId, safeQuantity)
    });
  }

  async #executeInventoryGrantOnce({
    actor: requestedActor = null,
    quantity,
    mutationId,
    groupActorId = "",
    folderId = null,
    beforePrepare = null,
    preparedLootgenFingerprint = null,
    buildItemData
  }) {
    const operationId = createInventoryMutationId("inventory-grant", mutationId);
    let record = await this.mutationJournal.find(operationId);
    const normalizedGroupActorId = cleanId(groupActorId);
    const normalizedFolderId = normalizeInventoryFolderTarget(folderId);
    if (normalizedFolderId !== null && !normalizedGroupActorId) {
      throw new Error("Inventory folder target requires an explicit group Actor.");
    }
    const actor = requestedActor ?? await this.getInventoryActor({
      create: true,
      groupActorId: normalizedGroupActorId
    });
    if (!requestedActor) {
      this.#assertCanManagePartyInventory(actor);
    }
    if (!actor) throw new Error("Не удалось получить инвентарь для выдачи лута.");
    if (record && (record.kind !== "grant" || record.actorId !== actor.id || (record.actorUuid && record.actorUuid !== (actor.uuid ?? actor.id)))) {
      throw new Error("Inventory mutation ID was reused with a different actor target.");
    }
    if (record && (record.preparedLootgenFingerprint ?? null) !== preparedLootgenFingerprint) {
      throw new Error("Prepared lootgen grant conflicts with the saved source or destination.");
    }
    if (record && (
      cleanId(record.groupActorId) !== normalizedGroupActorId
      || normalizeInventoryFolderTarget(record.folderId) !== normalizedFolderId
    )) {
      throw new Error("Inventory mutation ID was reused with a different folder target.");
    }
    if (!record) {
      if (beforePrepare) await beforePrepare();
      const requestedQuantity = roundStockQuantity(toNumber(quantity, 1));
      const itemData = await buildItemData(requestedQuantity);
      const safeQuantity = hasLootgenNarrative(itemData) ? 1 : isInventoryMaterialItemData(itemData) ? getRawQuantity(itemData) : Math.max(0.01, roundNumber(requestedQuantity, 2));
      if (hasLootgenNarrative(itemData)) setInventoryItemQuantityData(itemData, 1);
      const composition = preparedLootgenFingerprint ? readLootgenPreparedComposition(itemData) : null;
      if (composition && safeQuantity !== 1) throw new Error("Prepared lootgen graph quantity must be one.");
      const candidate = this.#findInventoryMergeCandidate(actor, itemData);
      if (!candidate) {
        foundry.utils.setProperty(itemData, `flags.${MODULE_ID}.${INVENTORY_MUTATION_FLAG}`, {
          id: operationId,
          kind: "grant"
        });
      }
      const beforeQuantity = candidate ? getRawQuantity(candidate.toObject()) : 0;
      record = await this.mutationJournal.start({
        id: operationId,
        kind: "grant",
        phase: "prepared",
        actorId: actor.id,
        actorUuid: actor.uuid ?? actor.id,
        ...(preparedLootgenFingerprint ? {preparedLootgenFingerprint} : {}),
        groupActorId: normalizedGroupActorId,
        folderId: normalizedFolderId,
        itemData,
        targetReceipt: {
          ...(composition ? {graphItemIds:buildRuntimeGraphDocuments(itemData.flags[MODULE_ID][RUNTIME_ITEM_GRAPH_FLAG],operationId,itemData,{actorId:actor.id}).documents.map(data=>data._id)} : {}),
          itemId: candidate?.id ?? "",
          created: !candidate,
          beforeQuantity,
          afterQuantity: roundStockQuantity(beforeQuantity + safeQuantity),
          delta: safeQuantity
        }
      });
    }
    const terminal = this.#readInventoryTerminal(record);
    if (terminal.terminal) return terminal.value;
    if (record.phase === "prepared") {
      let item = record.targetReceipt.created
        ? this.#findMutationItem(actor, operationId)
        : actor.items.get(record.targetReceipt.itemId);
      const runtimeGraph = record.itemData?.flags?.[MODULE_ID]?.[RUNTIME_ITEM_GRAPH_FLAG];
      if (runtimeGraph) {
        const recoverMissing = Boolean(record.preparedLootgenFingerprint && readLootgenPreparedComposition(record.itemData));
        if (recoverMissing) {
          const expectedIds = buildRuntimeGraphDocuments(runtimeGraph,operationId,record.itemData,{actorId:actor.id}).documents.map(data=>data._id);
          if (JSON.stringify(record.targetReceipt.graphItemIds)!==JSON.stringify(expectedIds)) throw this.#inventoryReconciliationError("Prepared graph document IDs changed.");
        }
        item = await materializeRuntimeItemGraph(actor, runtimeGraph, operationId, record.itemData, {recoverMissing});
      }
      if (record.targetReceipt.created) {
        if (!item) {
          try {
            [item] = await actor.createEmbeddedDocuments("Item", [record.itemData]);
          }
          catch (error) {
            item = this.#findMutationItem(actor, operationId);
            if (!item) throw error;
          }
        }
      }
      else {
        if (!item) throw this.#inventoryReconciliationError("Inventory grant target disappeared.");
        const current = getRawQuantity(item.toObject());
        if (!inventoryQuantitiesMatch(current, record.targetReceipt.afterQuantity)) {
          if (!inventoryQuantitiesMatch(current, record.targetReceipt.beforeQuantity)) {
            throw this.#inventoryReconciliationError("Inventory grant target quantity changed.");
          }
          try {
            await item.update(buildInventoryItemQuantityPatch(item.toObject(), record.targetReceipt.afterQuantity));
          }
          catch (error) {
            if (!inventoryQuantitiesMatch(getRawQuantity(item.toObject()), record.targetReceipt.afterQuantity, item.toObject())) throw error;
          }
        }
      }
      if (!item) throw this.#inventoryReconciliationError("Inventory grant target was not observed.");
      record = await this.mutationJournal.checkpoint(operationId, "prepared", "target-created", {
        targetItemId: item.id
      });
    }
    if (record.phase === "target-created") {
      if (record.targetReceipt.created && record.folderId !== null) {
        await this.assignInventoryGrantFolder({
          groupActorId: record.groupActorId,
          itemId: record.targetItemId,
          folderId: record.folderId
        });
      }
      record = await this.mutationJournal.checkpoint(operationId, "target-created", "folder-assigned");
    }
    if (record.phase === "folder-assigned") {
      record = await this.mutationJournal.checkpoint(operationId, "folder-assigned", "committed");
    }
    const result = {
      actorId: actor.id,
      itemId: record.targetItemId ?? record.targetReceipt.itemId,
      quantity: record.targetReceipt.delta
    };
    await this.mutationJournal.finish(operationId, { ok: true, value: result });
    return foundry.utils.deepClone(result);
  }

  async addCurrencyToInventoryOnce(coins = {}, mutationId = "", { groupActorId = "", native = false } = {}) {
    if (native) {
      const actor = await this.getInventoryActor({ create: false, groupActorId });
      if (!this.canUseNativeInventory(actor)) throw new Error("Недостаточно прав на склад.");
      return this.#runNativeIntent(`currency:${mutationId}`, { groupActorId: actor.id, coins }, async () => {
        const before = buildCurrencySnapshot(actor), after = { ...before };
        for (const key of ["pp", "gp", "ep", "sp", "cp"]) after[key] += Math.max(0, Math.floor(toNumber(coins[key], 0)));
        return this.#updateCurrencyOnActor(actor, after);
      });
    }
    const frozenCoins = foundry.utils.deepClone(coins ?? {});
    const requestedGroupActorId = cleanId(groupActorId);
    return this.mutationCoordinator.run(
      "inventory",
      () => this.#executeAddCurrencyOnce(frozenCoins, mutationId, { groupActorId: requestedGroupActorId })
    );
  }

  addCurrencyToCharacterOnce(coins = {}, actor, mutationId = "") {
    const frozenCoins = foundry.utils.deepClone(coins ?? {});
    return this.mutationCoordinator.run(
      "inventory",
      () => {
        if (!isActiveGmClient()) {
          throw new Error("Only the active GM can grant storage currency to a character.");
        }
        if (!isActorDocument(actor) || actor.type !== "character") {
          throw new Error("Монеты из хранилища можно выдать только персонажу.");
        }
        return this.#executeAddCurrencyOnce(frozenCoins, mutationId, { actor });
      }
    );
  }

  async #executeAddCurrencyOnce(coins, mutationId, {
    actor: requestedActor = null,
    groupActorId = ""
  } = {}) {
    const operationId = createInventoryMutationId("inventory-currency-grant", mutationId);
    let record = await this.mutationJournal.find(operationId);
    const requestedGroupActorId = cleanId(groupActorId);
    const actor = requestedActor ?? await this.getInventoryActor({
      create: !requestedGroupActorId,
      groupActorId: requestedGroupActorId
    });
    if (!requestedActor && !requestedGroupActorId) {
      this.#assertCanManagePartyInventory(actor);
    }
    if (requestedGroupActorId && !isManagedPartyGroup(actor)) {
      throw new Error("Указанный групповой инвентарь не управляется Rebreya.");
    }
    if (!actor) throw new Error("Не удалось получить инвентарь для выдачи монет.");
    if (record && cleanId(record.actorId) !== cleanId(actor.id)) {
      throw this.#inventoryReconciliationError("Inventory currency grant target actor changed.");
    }
    if (!record) {
      const before = buildCurrencySnapshot(actor);
      const after = {
        pp: before.pp + Math.max(0, Math.floor(toNumber(coins.pp, 0))),
        gp: before.gp + Math.max(0, Math.floor(toNumber(coins.gp, 0))),
        sp: before.sp + Math.max(0, Math.floor(toNumber(coins.sp, 0))),
        cp: before.cp + Math.max(0, Math.floor(toNumber(coins.cp, 0)))
      };
      record = await this.mutationJournal.start({
        id: operationId,
        kind: "currency-grant",
        phase: "prepared",
        actorId: actor.id,
        before: { pp: before.pp, gp: before.gp, sp: before.sp, cp: before.cp },
        after
      });
    }
    const terminal = this.#readInventoryTerminal(record);
    if (terminal.terminal) return terminal.value;
    if (record.phase === "prepared") {
      const current = buildCurrencySnapshot(actor);
      const keys = ["pp", "gp", "sp", "cp"];
      const matches = (expected) => keys.every((key) => current[key] === expected[key]);
      if (!matches(record.after)) {
        if (!matches(record.before)) {
          throw this.#inventoryReconciliationError("Inventory currency changed before loot grant.");
        }
        try {
          await actor.update(buildCurrencyUpdatePatch(record.after));
        }
        catch (error) {
          const observed = buildCurrencySnapshot(actor);
          if (!keys.every((key) => observed[key] === record.after[key])) throw error;
        }
      }
      record = await this.mutationJournal.checkpoint(operationId, "prepared", "currency-credited");
    }
    if (record.phase === "currency-credited") {
      record = await this.mutationJournal.checkpoint(operationId, "currency-credited", "committed");
    }
    const result = buildCurrencySnapshot(actor);
    await this.mutationJournal.finish(operationId, { ok: true, value: result });
    return foundry.utils.deepClone(result);
  }

  reserveCraftResourcesOnce(quote, mutationId, options = {}) {
    return this.mutationCoordinator.run(
      "inventory",
      () => this.#executeReserveCraftResourcesOnce(quote, mutationId, options)
    );
  }

  async #craftStockRequest(request, rawRequest, record, actor) {
    if (record) return record.accountingBasis ?? request;
    if (request.materialAccountingVersion === 2) return request;
    const nested = rawRequest.reservation ?? rawRequest.materialReservation ?? rawRequest;
    if (nested.materialAccountingVersion === 1 || rawRequest.materialAccountingVersion === 1) return request;
    const model = await this.moduleApi.getModel?.();
    const weight = id => Number(model?.materialById?.get?.(id)?.weightLb ?? model?.materialById?.get?.(id)?.weight
      ?? model?.materials?.find(row => row.id === id)?.weightLb ?? model?.materials?.find(row => row.id === id)?.weight
      ?? (this.#findMaterialInventoryItem(actor, id) ? readInventoryItemUnitWeight(this.#findMaterialInventoryItem(actor, id).toObject()) : 1));
    return { ...request, materialAccountingVersion: 2, predominantUnitWeightLb: weight(request.predominantMaterialId), baseRawUnitWeightLb: weight(request.baseRawMaterialId) };
  }

  async getCraftResourceAvailability(request = {}) {
    const normalizedRequest = normalizeCraftResourceRequest(request, { requireProjectId: false });
    const requestedGroupId = cleanId(request?.groupId);
    const actor = requestedGroupId
      ? this.moduleApi.groupContextService?.resolveForGroup?.(requestedGroupId)?.groupActor ?? null
      : await this.getInventoryActor({ create: false });
    const stockRequest = await this.#craftStockRequest(normalizedRequest, request, null, actor);
    const rows = collectCraftMaterialResources(stockRequest).map((resource) => {
      const unitWeight = craftMaterialWeight(stockRequest, resource.sourceId);
      const available = actor
        ? this.#findMaterialInventoryItems(actor, resource.sourceId).filter(item => stockRequest.materialAccountingVersion !== 2 || !(unitWeight > 0) || readInventoryItemUnitWeight(item.toObject()) === unitWeight).reduce((total, item) => (
          roundStockQuantity(total + Math.max(0, getRawQuantity(item.toObject())))
        ), 0)
        : 0;
      return {
        sourceId: resource.sourceId,
        required: resource.quantity,
        available,
        sufficient: available >= resource.quantity,
        components: foundry.utils.deepClone(resource.components)
      };
    });
    return {
      sufficient: rows.every((row) => row.sufficient) && (normalizedRequest.currencyCopper ?? 0) <= actorCurrencyToCopper(actor),
      ...(normalizedRequest.currencyCopper ? { currencyCopper: actorCurrencyToCopper(actor) } : {}),
      inventoryActorId: cleanId(actor?.id),
      rows
    };
  }

  async #executeReserveCraftResourcesOnce(quote, mutationId, options) {
    const execution = this.#resolveCraftExecutionContext(options);
    const stableMutationId = requireCraftMutationId(mutationId);
    const request = normalizeCraftResourceRequest(quote);
    const operationId = createInventoryMutationId("craft-reservation", stableMutationId);
    let record = await this.#findCraftMutationRecord(execution, operationId);
    const actor = execution.actor;
    this.#assertCanManagePartyInventory(actor);
    if (!actor) {
      throw new Error("Party inventory is unavailable for craft reservation.");
    }

    if (record) {
      this.#assertCraftMutationIdentity(record, "craft-reservation", request);
      this.#assertCraftMutationScope(record, execution, "Craft reservation");
    }
    else {
      const stockRequest = await this.#craftStockRequest(request, quote, null, actor);
      options.beforeReservation?.(actor);
      const receipts = this.#prepareCraftDebitReceipts(actor, stockRequest);
      record = await this.#startCraftMutationRecord(execution, {
        id: operationId,
        kind: "craft-reservation",
        materialAccountingVersion: stockRequest.materialAccountingVersion ?? 1,
        accountingBasis: stockRequest,
        phase: "prepared",
        actorId: actor.id,
        groupId: execution.groupId,
        projectId: request.projectId,
        request,
        receipts
      });
    }

    return this.#executeAtomicCraftReceipts(actor, record, execution, {
      applyReceipt: (receipt) => this.#applyCraftDebitReceipt(actor, receipt, execution),
      compensateReceipt: (receipt) => this.#compensateCraftDebitReceipt(actor, receipt, execution)
    });
  }

  spendCraftReservationOnce(projectId, spend, mutationId, options = {}) {
    return this.mutationCoordinator.run(
      "inventory",
      () => this.#executeSpendCraftReservationOnce(projectId, spend, mutationId, options)
    );
  }

  async #executeSpendCraftReservationOnce(projectId, spend, mutationId, options) {
    const execution = this.#resolveCraftExecutionContext(options);
    const stableMutationId = requireCraftMutationId(mutationId);
    const request = normalizeCraftSpendRequest(projectId, spend);
    if (!request.projectId) {
      throw new Error("Craft project ID is required.");
    }
    const operationId = createInventoryMutationId("craft-spend", stableMutationId);
    let record = await this.#findCraftMutationRecord(execution, operationId);
    if (record) {
      this.#assertCraftMutationIdentity(record, "craft-spend", request);
      this.#assertCraftMutationScope(record, execution, "Craft spend");
    }
    else {
      record = await this.#startCraftMutationRecord(execution, {
        id: operationId,
        kind: "craft-spend",
        phase: "prepared",
        actorId: execution.actorId,
        groupId: execution.groupId,
        projectId: request.projectId,
        request
      });
    }

    const terminal = this.#readInventoryTerminal(record);
    if (terminal.terminal) {
      return terminal.value;
    }
    if (record.phase === "prepared") {
      record = await this.#checkpointCraftMutationRecord(execution, operationId, "prepared", "committed");
    }
    if (record.phase !== "committed") {
      throw this.#inventoryReconciliationError("Craft spend mutation has an unknown journal phase.");
    }
    const result = foundry.utils.deepClone(request);
    await this.#finishCraftMutationRecord(execution, operationId, { ok: true, value: result });
    return result;
  }

  async #writeMemberStates(actorIds, mutator, { guard, inventoryActor } = {}) {
    const ids = [...new Set((actorIds ?? []).map(cleanId).filter(Boolean))];
    const capturedActor = inventoryActor === undefined ? this.#getGroupInventoryActor() : inventoryActor;
    const writeLegacyState = () => this.#writeState((state) => {
      const members = new Map(ids.map((actorId) => [
        actorId,
        this.#normalizeMemberState(state.members[actorId] ?? buildDefaultMemberState("member"))
      ]));
      const result = mutator(members);
      for (const [actorId, memberState] of members) {
        state.members[actorId] = this.#normalizeMemberState(memberState, memberState.role);
      }
      return result;
    }, { guard, inventoryActor: capturedActor });
    const groupActor = this.#isNativeGroupInventoryActor(capturedActor) ? capturedActor : null;
    if (!groupActor) {
      if (!capturedActor && !game.user?.isGM) throw new Error("Партийным инвентарём управляют владельцы склада.");
      return writeLegacyState();
    }

    const assertScope = () => {
      guard?.();
      let currentActor = groupActor;
      if (this.moduleApi.groupContextService?.resolveForGroup) {
        currentActor = this.moduleApi.groupContextService.resolveForGroup(groupActor.id)?.groupActor;
        if (currentActor?.id !== groupActor.id || currentActor.type !== "group") throw new Error("Групповой инвентарь больше недоступен.");
      }
      const nativeMemberIds = new Set(getGroupMemberActors(currentActor).map(actor => cleanId(actor?.id)).filter(Boolean));
      if (ids.some(actorId => !nativeMemberIds.has(actorId))) throw new Error("Участник группы не найден в листе dnd5e группы.");
      if (!this.canManagePartyInventory(currentActor)) throw new Error("Партийным инвентарём управляют владельцы склада.");
    };
    assertScope();
    if (typeof this.moduleApi.groupContextService?.mutateGroupState !== "function") {
      return writeLegacyState();
    }
    const legacyMembers = this.#getState().members;
    const result = await this.moduleApi.groupContextService.mutateGroupState(groupActor.id, (groupState) => {
      assertScope();
      groupState.memberStateByActorId = groupState.memberStateByActorId
        && typeof groupState.memberStateByActorId === "object"
        ? groupState.memberStateByActorId
        : {};
      const members = new Map(ids.map((actorId) => [
        actorId,
        this.#normalizeMemberState({
          ...(legacyMembers[actorId] ?? {}),
          ...(groupState.memberStateByActorId[actorId] ?? {})
        })
      ]));
      const mutationResult = mutator(members);
      for (const [actorId, memberState] of members) {
        groupState.memberStateByActorId[actorId] = this.#normalizeMemberState(
          memberState,
          memberState.role
        );
      }
      return mutationResult;
    });
    guard?.();
    return result;
  }

  releaseCraftReservationOnce(projectId, remaining, mutationId, options = {}) {
    return this.mutationCoordinator.run(
      "inventory",
      () => this.#executeReleaseCraftReservationOnce(projectId, remaining, mutationId, options)
    );
  }

  async #executeReleaseCraftReservationOnce(projectId, remaining, mutationId, options) {
    const execution = this.#resolveCraftExecutionContext(options);
    const stableMutationId = requireCraftMutationId(mutationId);
    const source = remaining && typeof remaining === "object" ? remaining : {};
    const request = normalizeCraftResourceRequest({
      ...source,
      projectId
    });
    const operationId = createInventoryMutationId("craft-release", stableMutationId);
    let record = await this.#findCraftMutationRecord(execution, operationId);
    const actor = execution.actor;
    this.#assertCanManagePartyInventory(actor);
    if (!actor) {
      throw new Error("Party inventory is unavailable for craft release.");
    }

    if (record) {
      this.#assertCraftMutationIdentity(record, "craft-release", request);
      this.#assertCraftMutationScope(record, execution, "Craft release");
    }
    else {
      const stockRequest = await this.#craftStockRequest(request, source, null, actor);
      const receipts = await this.#prepareCraftCreditReceipts(actor, stockRequest, operationId, execution);
      record = await this.#startCraftMutationRecord(execution, {
        id: operationId,
        kind: "craft-release",
        materialAccountingVersion: stockRequest.materialAccountingVersion ?? 1,
        accountingBasis: stockRequest,
        phase: "prepared",
        actorId: actor.id,
        groupId: execution.groupId,
        projectId: request.projectId,
        request,
        receipts
      });
    }

    return this.#executeAtomicCraftReceipts(actor, record, execution, {
      applyReceipt: (receipt, receiptIndex) => this.#applyCraftCreditReceipt(
        actor,
        operationId,
        receipt,
        receiptIndex,
        execution
      ),
      compensateReceipt: (receipt, receiptIndex) => this.#compensateCraftCreditReceipt(
        actor,
        operationId,
        receipt,
        receiptIndex,
        execution
      )
    });
  }

  createCraftOutputsOnce(outputs, mutationId, options = {}) {
    return this.mutationCoordinator.run(
      "inventory",
      () => this.#executeCreateCraftOutputsOnce(outputs, mutationId, options)
    );
  }

  async #executeCreateCraftOutputsOnce(outputs, mutationId, options) {
    const execution = this.#resolveCraftExecutionContext(options);
    const stableMutationId = requireCraftMutationId(mutationId);
    const request = normalizeCraftOutputs(outputs, options.allowMagic === true);
    const operationId = createInventoryMutationId("craft-output", stableMutationId);
    let record = await this.#findCraftMutationRecord(execution, operationId);
    const actor = execution.actor;
    if (execution.actorId === execution.groupActorId) this.#assertCanManagePartyInventory(actor);
    if (!actor) {
      throw new Error("Party inventory is unavailable for craft output.");
    }

    if (record) {
      this.#assertCraftMutationIdentity(record, "craft-output", request);
      this.#assertCraftMutationScope(record, execution, "Craft output");
    }
    else {
      const preparedOutputs = [];
      for (const [outputIndex, output] of request.entries()) {
        const sourceData = await this.#loadCraftGearSourceData(output, execution);
        preparedOutputs.push({
          ...output,
          itemId: "",
          itemUuid: "",
          itemData: this.#buildCraftOutputItemData(sourceData, output, operationId, outputIndex)
        });
      }
      record = await this.#startCraftMutationRecord(execution, {
        id: operationId,
        kind: "craft-output",
        phase: "prepared",
        actorId: actor.id,
        groupId: execution.groupId,
        request,
        outputs: preparedOutputs
      });
    }

    const terminal = this.#readInventoryTerminal(record);
    if (terminal.terminal) {
      return this.#resolveCraftOutputItems(actor, terminal.value);
    }
    if (record.phase === "reconciliation-required") {
      throw this.#inventoryReconciliationError("Craft output mutation requires reconciliation.");
    }

    let createdCount = this.#craftOutputCreatedCount(record);
    if (createdCount === null || createdCount > record.outputs.length) {
      throw this.#inventoryReconciliationError("Craft output mutation has an unknown journal phase.");
    }
    while (createdCount < record.outputs.length) {
      const outputIndex = createdCount;
      const output = record.outputs[outputIndex];
      let item = this.#findCraftOutputItem(actor, operationId, outputIndex);
      if (!item) {
        try {
          [item] = await this.#awaitCraftExecution(
            execution,
            () => actor.createEmbeddedDocuments("Item", [output.itemData], { renderSheet: false })
          );
        }
        catch (error) {
          if (this.#isCraftExecutionContextError(error)) {
            throw error;
          }
          item = this.#findCraftOutputItem(actor, operationId, outputIndex);
          if (!item) {
            throw error;
          }
        }
      }
      if (!item || !inventoryQuantitiesMatch(getRawQuantity(item.toObject()), output.quantity, item.toObject())) {
        throw this.#inventoryReconciliationError("Craft output creation was not observed.");
      }

      const durability = item.flags?.[MODULE_ID]?.durability ?? null;
      const durabilityIsIntact = durability?.state === "intact"
        && inventoryQuantitiesMatch(durability?.hp?.value, durability?.hp?.max);
      if (!durabilityIsIntact && typeof this.moduleApi.durabilityService?.initializeItem === "function") {
        await this.#awaitCraftExecution(
          execution,
          () => this.moduleApi.durabilityService.initializeItem(item, {
            force: true,
            guard: () => this.#assertCraftExecutionContext(execution),
            assertExecutionContext: () => this.#assertCraftExecutionContext(execution)
          })
        );
      }

      const nextOutputs = foundry.utils.deepClone(record.outputs);
      nextOutputs[outputIndex] = {
        ...nextOutputs[outputIndex],
        itemId: item.id,
        itemUuid: cleanId(item.uuid)
      };
      record = await this.#checkpointCraftMutationRecord(
        execution,
        operationId,
        record.phase,
        `output-${outputIndex + 1}-created`,
        { outputs: nextOutputs }
      );
      createdCount += 1;
    }

    if (record.phase !== "committed") {
      record = await this.#checkpointCraftMutationRecord(execution, operationId, record.phase, "committed");
    }
    const result = record.outputs.map(({ itemData: _itemData, sourceDocumentId: _sourceDocumentId, ...output }) => ({
      ...output,
      mutationId: operationId
    }));
    await this.#finishCraftMutationRecord(execution, operationId, { ok: true, value: result });
    return this.#resolveCraftOutputItems(actor, result);
  }

  async breakItemToMaterial(itemId, quantity = 1, { mutationId = "" } = {}) {
    const actor = await this.getInventoryActor({ create: true });
    if (this.canUseNativeInventory(actor)) return this.#runNativeIntent(`dismantle:${mutationId}`,
      { actorId: actor.id, itemId, quantity }, () => this.#dismantleNativeInventoryItem(actor, itemId, quantity));
    const operationId = createInventoryMutationId("inventory-dismantle", mutationId);
    const safeQuantity = Math.max(1, Math.floor(toNumber(quantity, 1)));
    if (!game.user?.isGM && typeof this.moduleApi.socketCommandBus?.request === "function") {
      return this.moduleApi.socketCommandBus.request(INVENTORY_DISMANTLE_COMMAND, {
        inventoryActorId: actor.id,
        itemId: cleanId(itemId),
        mutationId: operationId,
        quantity: safeQuantity
      });
    }
    this.#assertCanManagePartyInventory(actor);
    return this.#dismantleInventoryItemFromActor(actor, itemId, safeQuantity, { mutationId: operationId });
  }

  async addPartyMember(actorId) {
    if (!actorId) {
      throw new Error("Не выбран актёр для добавления в группу.");
    }

    this.#assertLegacyPartyMembershipMutable();

    return this.#writeState((state) => {
      state.members[actorId] = state.members[actorId] ?? buildDefaultMemberState("member");
      state.members[actorId] = this.#normalizeMemberState(state.members[actorId]);
      return foundry.utils.deepClone(state.members[actorId]);
    });
  }

  async removePartyMember(actorId) {
    if (!actorId) {
      return false;
    }

    this.#assertLegacyPartyMembershipMutable();

    return this.#writeState((state) => {
      delete state.members[actorId];
      return true;
    });
  }

  async updatePartyDefaults(patch = {}, { groupActorId = "", guard } = {}) {
    const requestedGroupId = cleanId(groupActorId);
    const groupActor = requestedGroupId
      ? this.#resolveSupplyConsumptionActor(requestedGroupId)
      : this.#getGroupInventoryActor();
    if (groupActor && !this.moduleApi.groupContextService.getRegistry().groupsById[groupActor.id]) {
      throw new Error(GROUP_CONTEXT_ERRORS.GROUP_NOT_FOUND);
    }
    guard?.();
    this.#assertCanManagePartyInventory(groupActor);
    const writeLegacy = () => this.#writeState((state) => {
      if (patch.defaultCapMod !== undefined) {
        const nextValue = Math.max(1, roundNumber(toNumber(patch.defaultCapMod, state.defaultCapMod), 2));
        state.defaultCapMod = nextValue;
      }
      if (!groupActor && patch.coverFoodExpenses !== undefined) {
        state.coverFoodExpenses = patch.coverFoodExpenses === true;
      }
      if (!groupActor && patch.coverWaterExpenses !== undefined) {
        state.coverWaterExpenses = patch.coverWaterExpenses === true;
      }
      return foundry.utils.deepClone(state);
    }, { guard, inventoryActor: groupActor });
    if (!groupActor) return writeLegacy();
    if (patch.coverFoodExpenses !== undefined || patch.coverWaterExpenses !== undefined) {
      const legacyState = this.#getState();
      await this.moduleApi.groupContextService.mutateGroupState(groupActor.id, (groupState) => {
        guard?.();
        this.#resolveSupplyConsumptionActor(groupActor.id);
        groupState.supplyCoverage = {
          coverFoodExpenses: legacyState.coverFoodExpenses,
          coverWaterExpenses: legacyState.coverWaterExpenses,
          ...normalizeGroupSupplyCoverage(groupState.supplyCoverage)
        };
        for (const key of ["coverFoodExpenses", "coverWaterExpenses"]) {
          if (patch[key] !== undefined) groupState.supplyCoverage[key] = patch[key] === true;
        }
      });
      guard?.();
    }
    if (patch.defaultCapMod !== undefined) await writeLegacy();
    const state = this.#getState();
    return { ...state, ...this.#getSupplyCoverage(state, groupActor) };
  }

  async updatePartyMember(actorId, patch = {}, { groupActorId = "", guard, inventoryActor } = {}) {
    if (!actorId) {
      throw new Error("Не выбран участник группы.");
    }

    const capturedActor = cleanId(groupActorId) ? this.#resolveSupplyConsumptionActor(cleanId(groupActorId)) : inventoryActor;
    return this.#writeMemberStates([actorId], (members) => {
      const currentState = members.get(actorId);
      const nextRole = patch.role !== undefined ? normalizeRole(patch.role) : currentState.role;
      const roleChanged = nextRole !== currentState.role;
      const roleDefaults = PARTY_ROLE_DEFAULTS[nextRole] ?? PARTY_ROLE_DEFAULTS.member;

      const nextMember = {
        ...currentState,
        role: nextRole,
        foodPerDay: patch.foodPerDay !== undefined
          ? Math.max(0, roundNumber(toNumber(patch.foodPerDay, currentState.foodPerDay), 2))
          : (roleChanged ? roleDefaults.foodPerDay : currentState.foodPerDay),
        waterGalPerDay: patch.waterGalPerDay !== undefined
          ? Math.max(0, roundNumber(toNumber(patch.waterGalPerDay, currentState.waterGalPerDay), 2))
          : (roleChanged ? roleDefaults.waterGalPerDay : currentState.waterGalPerDay),
        strOverride: patch.strOverride !== undefined
          ? (String(patch.strOverride).trim() === "" ? null : Math.max(0, Math.floor(toNumber(patch.strOverride, 0))))
          : currentState.strOverride,
        capModOverride: patch.capModOverride !== undefined
          ? (String(patch.capModOverride).trim() === "" ? null : Math.max(1, roundNumber(toNumber(patch.capModOverride, 1), 2)))
          : currentState.capModOverride,
        capBonusLb: patch.capBonusLb !== undefined
          ? Math.max(0, roundNumber(toNumber(patch.capBonusLb, currentState.capBonusLb), 2))
          : currentState.capBonusLb,
        conModOverride: patch.conModOverride !== undefined
          ? (String(patch.conModOverride).trim() === "" ? null : Math.floor(toNumber(patch.conModOverride, 0)))
          : currentState.conModOverride,
        energyCurrent: patch.energyCurrent !== undefined
          ? (String(patch.energyCurrent).trim() === "" ? null : Math.max(0, Math.floor(toNumber(patch.energyCurrent, 0))))
          : currentState.energyCurrent,
        tools: patch.tools !== undefined
          ? normalizeToolsMap(patch.tools)
          : normalizeToolsMap(currentState.tools)
      };

      const normalized = this.#normalizeMemberState(nextMember, nextRole);
      members.set(actorId, normalized);
      return foundry.utils.deepClone(normalized);
    }, { guard, inventoryActor: capturedActor });
  }

  async updatePartyMemberTool(actorId, toolId, patch = {}) {
    if (!actorId) {
      throw new Error("Не выбран участник группы.");
    }

    const normalizedToolId = normalizeToolId(toolId);
    if (!normalizedToolId) {
      throw new Error("Инструмент Rebreya не найден.");
    }

    return this.#writeMemberStates([actorId], (members) => {
      const memberState = members.get(actorId);
      const currentToolState = normalizeToolState(memberState.tools?.[normalizedToolId]);
      const nextToolState = normalizeToolState({
        ...currentToolState,
        ...patch
      });

      memberState.tools = normalizeToolsMap(memberState.tools);
      memberState.tools[normalizedToolId] = nextToolState;
      members.set(actorId, memberState);
      return foundry.utils.deepClone(nextToolState);
    });
  }

  async setMemberEnergy(actorId, currentEnergy) {
    if (!actorId) {
      throw new Error("Не выбран участник группы.");
    }

    return this.#writeMemberStates([actorId], (members) => {
      const memberState = members.get(actorId);
      memberState.energyCurrent = Math.max(0, Math.floor(toNumber(currentEnergy, 0)));
      members.set(actorId, memberState);
      return foundry.utils.deepClone(memberState);
    });
  }

  async restoreMemberEnergy(actorId, days = 1) {
    if (!actorId) {
      throw new Error("Не выбран участник группы.");
    }

    const actor = await this.getInventoryActor({ create: true });
    this.#assertCanManagePartyInventory(actor);
    if (!actor) {
      throw new Error("Не удалось получить партийный инвентарь.");
    }

    const partySnapshot = await this.getPartySnapshot({ actor });
    const member = partySnapshot.members.find((entry) => entry.actorId === actorId);
    if (!member) {
      throw new Error("Участник группы не найден.");
    }

    const restoreDays = Math.max(1, Math.floor(toNumber(days, 1)));
    const foodNeeded = roundNumber(member.foodPerDay * restoreDays, 2);
    const waterNeeded = roundNumber(member.waterGalPerDay * restoreDays, 2);
    const foodItem = this.#findSupplyItem(actor, "food");
    const waterItem = this.#findSupplyItem(actor, "water");
    const currentFood = foodItem ? getRawQuantity(foodItem.toObject()) : 0;
    const currentWater = waterItem ? getRawQuantity(waterItem.toObject()) : 0;

    if (currentFood + 1e-9 < foodNeeded || currentWater + 1e-9 < waterNeeded) {
      throw new Error("Не хватает еды или воды для восстановления энергии.");
    }

    const nextFood = roundNumber(currentFood - foodNeeded, 2);
    const nextWater = roundNumber(currentWater - waterNeeded, 2);

    if (foodItem) {
      if (nextFood <= 0) {
        await foodItem.delete();
      }
      else {
        await foodItem.update({ "system.quantity": nextFood });
      }
    }

    if (waterItem) {
      if (nextWater <= 0) {
        await waterItem.delete();
      }
      else {
        await waterItem.update({ "system.quantity": nextWater });
      }
    }

    const result = await this.#writeMemberStates([actorId], (members) => {
      const memberState = members.get(actorId);
      const actorDocument = game.actors.get(actorId) ?? null;
      const energyState = clampEnergyCurrent(memberState, actorDocument);
      memberState.energyCurrent = Math.min(energyState.max, energyState.current + restoreDays);
      members.set(actorId, memberState);
      return {
        actorId,
        energyCurrent: memberState.energyCurrent
      };
    }, { inventoryActor: actor });

    return {
      ...result,
      foodSpent: foodNeeded,
      waterSpent: waterNeeded,
      nextFood,
      nextWater
    };
  }

  #resolveSupplyConsumptionActor(requestedGroupId) {
    if (requestedGroupId) {
      const context = this.moduleApi.groupContextService?.resolveForGroup?.(requestedGroupId);
      const groupActor = context?.groupActor ?? null;
      if (
        cleanId(context?.groupId) !== requestedGroupId
        || cleanId(groupActor?.id) !== requestedGroupId
        || groupActor?.type !== "group"
      ) {
        throw new Error("Calendar supply mutation group does not match its captured group.");
      }
      return groupActor;
    }

    return null;
  }

  #buildSupplyConsumptionSnapshot(state, inventoryActor) {
    const coverage = this.#getSupplyCoverage(state, inventoryActor);
    const members = this.#buildPartyMemberRows(state, inventoryActor)
      .map(({ actorId, actor: actorDocument, memberState }) => {
        const normalizedMember = this.#normalizeMemberState(memberState);
        const energyState = clampEnergyCurrent(normalizedMember, actorDocument);
        return {
          actorId,
          actor: actorDocument,
          actorName: actorDocument?.name ?? actorId,
          memberState: normalizedMember,
          energyCurrent: energyState.current,
          energyMax: energyState.max,
          foodPerDay: normalizedMember.foodPerDay,
          waterGalPerDay: normalizedMember.waterGalPerDay
        };
      })
      .sort((left, right) => String(left.actorName).localeCompare(String(right.actorName), "ru"));
    const foodRequiredPerDay = roundNumber(members.reduce((sum, member) => sum + member.foodPerDay, 0), 2);
    const waterRequiredPerDay = roundNumber(members.reduce((sum, member) => sum + member.waterGalPerDay, 0), 2);

    return {
      ...coverage,
      members,
      memberCount: members.length,
      totalFoodPerDay: coverage.coverFoodExpenses ? 0 : foodRequiredPerDay,
      totalWaterGalPerDay: coverage.coverWaterExpenses ? 0 : waterRequiredPerDay
    };
  }

  async consumeSuppliesDays(days = 1, options = {}) {
    const { applyEnergy = true } = options;
    const safeDays = Math.max(0, Math.floor(toNumber(days, 0)));
    const guard = options.guard ?? options.assertExecutionContext;
    if (guard !== undefined && typeof guard !== "function") {
      throw new TypeError("calendar execution guard must be a function");
    }
    if (safeDays <= 0) {
      return {
        days: 0,
        supplies: [],
        supplyTotals: {
          foodSpent: 0,
          waterSpent: 0,
          foodShortage: 0,
          waterShortage: 0
        }
      };
    }

    const requestedGroupId = cleanId(options.groupId);
    guard?.();
    const actor = requestedGroupId
      ? this.#resolveSupplyConsumptionActor(requestedGroupId)
      : await this.getInventoryActor({ create: true });
    guard?.();
    this.#assertCanManagePartyInventory(actor);
    if (!actor) {
      throw new Error("Не удалось получить партийный инвентарь.");
    }

    const partySnapshot = this.#buildSupplyConsumptionSnapshot(this.#getState(), actor);
    guard?.();
    const foodItem = this.#findSupplyItem(actor, "food");
    const waterItem = this.#findSupplyItem(actor, "water");
    const initialFood = foodItem ? getRawQuantity(foodItem.toObject()) : 0;
    const initialWater = waterItem ? getRawQuantity(waterItem.toObject()) : 0;
    let remainingFood = initialFood;
    let remainingWater = initialWater;
    const currentEnergyByActorId = new Map(partySnapshot.members.map((member) => [
      member.actorId,
      member.energyCurrent
    ]));
    const supplies = [];

    for (let dayIndex = 0; dayIndex < safeDays; dayIndex += 1) {
      const dayFoodStart = remainingFood;
      const dayWaterStart = remainingWater;
      const foodSpent = Math.min(dayFoodStart, partySnapshot.totalFoodPerDay);
      const waterSpent = Math.min(dayWaterStart, partySnapshot.totalWaterGalPerDay);
      remainingFood = roundNumber(dayFoodStart - foodSpent, 2);
      remainingWater = roundNumber(dayWaterStart - waterSpent, 2);
      const energyUpdates = [];

      if (applyEnergy && partySnapshot.memberCount > 0) {
        let availableFood = dayFoodStart;
        let availableWater = dayWaterStart;

        for (const member of partySnapshot.members) {
          const foodNeed = partySnapshot.coverFoodExpenses
            ? 0
            : Math.max(0, roundNumber(toNumber(member.memberState.foodPerDay, 0), 2));
          const waterNeed = partySnapshot.coverWaterExpenses
            ? 0
            : Math.max(0, roundNumber(toNumber(member.memberState.waterGalPerDay, 0), 2));
          const foodCovered = Math.min(availableFood, foodNeed);
          const waterCovered = Math.min(availableWater, waterNeed);
          availableFood = roundNumber(availableFood - foodCovered, 2);
          availableWater = roundNumber(availableWater - waterCovered, 2);
          const isHungry = foodCovered + 1e-9 < foodNeed || waterCovered + 1e-9 < waterNeed;
          const currentEnergy = currentEnergyByActorId.get(member.actorId) ?? member.energyCurrent;
          const nextEnergy = isHungry
            ? Math.max(0, currentEnergy - 1)
            : Math.min(member.energyMax, currentEnergy);
          currentEnergyByActorId.set(member.actorId, nextEnergy);

          energyUpdates.push({
            actorId: member.actorId,
            actorName: member.actorName,
            hungry: isHungry,
            foodNeed,
            waterNeed,
            foodCovered,
            waterCovered,
            energyCurrent: nextEnergy,
            energyMax: member.energyMax
          });
        }
      }

      supplies.push({
        memberCount: partySnapshot.memberCount,
        foodRequired: partySnapshot.totalFoodPerDay,
        waterRequired: partySnapshot.totalWaterGalPerDay,
        foodSpent,
        waterSpent,
        foodShortage: roundNumber(Math.max(0, partySnapshot.totalFoodPerDay - foodSpent), 2),
        waterShortage: roundNumber(Math.max(0, partySnapshot.totalWaterGalPerDay - waterSpent), 2),
        nextFood: remainingFood,
        nextWater: remainingWater,
        energyUpdates
      });
    }

    if (foodItem && !inventoryQuantitiesMatch(initialFood, remainingFood)) {
      guard?.();
      if (remainingFood <= 0) {
        await foodItem.delete();
      }
      else {
        await foodItem.update({ "system.quantity": remainingFood });
      }
      guard?.();
    }

    if (waterItem && !inventoryQuantitiesMatch(initialWater, remainingWater)) {
      guard?.();
      if (remainingWater <= 0) {
        await waterItem.delete();
      }
      else {
        await waterItem.update({ "system.quantity": remainingWater });
      }
      guard?.();
    }

    if (applyEnergy && partySnapshot.memberCount > 0) {
      await this.#writeMemberStates(
        partySnapshot.members.map((member) => member.actorId),
        (members) => {
          for (const member of partySnapshot.members) {
            const memberState = members.get(member.actorId);
            memberState.energyCurrent = currentEnergyByActorId.get(member.actorId) ?? member.energyCurrent;
            members.set(member.actorId, memberState);
          }
        },
        { guard, inventoryActor: actor }
      );
    }

    guard?.();

    return {
      days: safeDays,
      supplies,
      supplyTotals: supplies.reduce((totals, row) => ({
        foodSpent: roundNumber(totals.foodSpent + Number(row.foodSpent ?? 0), 2),
        waterSpent: roundNumber(totals.waterSpent + Number(row.waterSpent ?? 0), 2),
        foodShortage: roundNumber(totals.foodShortage + Number(row.foodShortage ?? 0), 2),
        waterShortage: roundNumber(totals.waterShortage + Number(row.waterShortage ?? 0), 2)
      }), {
        foodSpent: 0,
        waterSpent: 0,
        foodShortage: 0,
        waterShortage: 0
      })
    };
  }

  async consumeSuppliesOneDay(options = {}) {
    const result = await this.consumeSuppliesDays(1, options);
    return result.supplies[0] ?? {
      memberCount: 0,
      foodRequired: 0,
      waterRequired: 0,
      foodSpent: 0,
      waterSpent: 0,
      foodShortage: 0,
      waterShortage: 0,
      nextFood: 0,
      nextWater: 0,
      energyUpdates: []
    };
  }

  getRebreyaToolCatalog() {
    return REBREYA_TOOLS.map((tool) => ({
      ...tool
    }));
  }

  resolveRebreyaToolId(value) {
    return normalizeToolId(value);
  }

  async listCraftToolChoices(actorId, toolId) {
    const safeActorId = cleanId(actorId);
    const required = this.resolveRebreyaToolId(toolId);
    if (!safeActorId) return [];
    const actor = game.actors?.get?.(safeActorId)
      ?? collectionValues(game.actors).find((candidate) => candidate?.id === safeActorId);
    const choices = [];
    for (const item of collectionValues(actor?.items)) {
      if (item?.type !== "tool") continue;
      const flags = item.flags?.[MODULE_ID] ?? {};
      const state = normalizeText(flags.durability?.state);
      if (["broken", "destroyed"].includes(state) || getRawQuantity(item) <= 0) continue;
      const family = this.resolveRebreyaToolId(flags.rebreyaToolId)
        || this.resolveRebreyaToolId(flags.rebreyaToolLabel)
        || getRebreyaCraftToolFamily(flags.gearId || flags.sourceId, item.system?.type?.baseItem)
        || this.resolveRebreyaToolId(flags.linkedTool);
      if (!family || (required && family !== required)) continue;
      choices.push({
        itemId: cleanId(item.id ?? item._id), itemUuid: cleanId(item.uuid),
        name: String(item.name ?? ""), toolId: family, source: "item",
        rank: Math.max(0, Math.floor(toNumber(flags.rank, 0)))
      });
    }
    return choices.sort((left, right) => right.rank - left.rank);
  }

  async resolveMemberToolAccess(actorId, toolId) {
    const safeActorId = cleanId(actorId);
    const normalizedToolId = this.resolveRebreyaToolId(toolId);
    if (!safeActorId || !normalizedToolId) return null;
    const [best] = await this.listCraftToolChoices(safeActorId, normalizedToolId);
    if (best) {
      return { rank: best.rank, source: best.source, itemUuid: best.itemUuid };
    }

    const memberTool = normalizeToolState(this.#getState().members?.[safeActorId]?.tools?.[normalizedToolId]);
    if (!memberTool.owned) {
      return null;
    }
    return {
      rank: memberTool.rank,
      source: "manual",
      itemUuid: ""
    };
  }

  getRebreyaToolLabel(toolId) {
    const normalizedToolId = normalizeToolId(toolId);
    return REBREYA_TOOL_LABEL_BY_ID.get(normalizedToolId) ?? "";
  }

  getRationFoodConversion(item) {
    const itemData = item?.toObject?.() ?? item ?? {};
    const itemName = String(item?.name ?? itemData.name ?? "").trim();
    if (!isRationItemName(itemName)) {
      return null;
    }

    const itemFlags = foundry.utils.deepClone(itemData.flags?.[MODULE_ID] ?? {});
    const resourceKey = String(item?.getFlag?.(MODULE_ID, "resourceKey") ?? itemFlags.resourceKey ?? "").trim().toLowerCase();
    if (resourceKey) {
      return null;
    }

    const quantity = roundNumber(getRawQuantity(itemData), 2);
    if (quantity <= 0) {
      return null;
    }

    const weightEach = roundNumber(Math.max(getItemWeight(itemData), 1), 2);
    const foodLb = roundNumber(quantity * weightEach, 2);
    if (foodLb <= 0) {
      return null;
    }

    return {
      itemName: itemName || FOOD_ITEM_NAME,
      quantity,
      weightEach,
      foodLb
    };
  }

  async convertRationItemToFoodSupply(item) {
    const conversion = this.getRationFoodConversion(item);
    if (!conversion) {
      throw new Error("Этот предмет не похож на пайки или рационы.");
    }

    const sourceActor = item?.parent ?? item?.actor ?? null;
    if (!(sourceActor instanceof Actor)) {
      throw new Error("Предмет должен находиться в чарнике.");
    }
    if (sourceActor.isOwner === false) {
      throw new Error("У вас нет прав на исходный предмет.");
    }

    await this.addSupply("food", conversion.foodLb);

    if (typeof item?.delete === "function") {
      await item.delete();
    }

    return {
      itemName: conversion.itemName,
      foodLb: conversion.foodLb
    };
  }

  async importDroppedItem(dropData, {
    groupActorId = "",
    folderId = null,
    ingressPlan = null,
    quantity = undefined,
    expectedSourceQuantity = null
  } = {}) {
    const normalizedGroupActorId = cleanId(groupActorId);
    const normalizedFolderId = normalizeInventoryFolderTarget(folderId);
    const actor = await this.getInventoryActor({
      create: true,
      groupActorId: normalizedGroupActorId
    });
    if (!actor) {
      throw new Error("Не удалось получить партийный инвентарь.");
    }

    const lootgenClaim = getLootgenChatClaimFromDropData(dropData);
    if (!dropData?.uuid && lootgenClaim) {
      if (typeof this.moduleApi.claimLootgenChatRowToInventory !== "function") {
        throw new Error("Текущая версия склада не поддерживает перенос добычи из чата.");
      }
      return this.moduleApi.claimLootgenChatRowToInventory(lootgenClaim.lootId, lootgenClaim.rowId);
    }

    if (this.canUseNativeInventory(actor) && dropData?.uuid) {
      const nativeRequest = { groupActorId: actor.id, uuid: dropData.uuid,
        quantity, expectedSourceQuantity, folderId: normalizedFolderId, ingressPlan };
      const nativeKey = `import:${dropData.mutationId ?? ""}`;
      if (dropData.mutationId && this.#nativeIntents.has(nativeKey)) return this.#runNativeIntent(nativeKey, nativeRequest, () => {});
      const item = await resolveUuid(dropData.uuid);
      const source = isActorDocument(item?.parent) ? item.parent : null;
      if (isItemDocument(item) && (!source || source.canUserModify?.(game.user, "update") === true)) {
        assertPhysicalInventoryItem(item);
        if (source?.id === actor.id) return this.moveInventoryItemToFolder({ groupActorId: actor.id,
          itemId: item.id, folderId: normalizedFolderId, ...(quantity !== undefined ? { quantity, expectedSourceQuantity,
            operationId: createInventoryMutationId("inventory-folder-drop", dropData.mutationId) } : {}) });
        return this.#runNativeIntent(nativeKey, nativeRequest, async () => {
          const receipt = source ? this.#nativeSourceReceipt(item, quantity ?? getRawQuantity(item.toObject()), expectedSourceQuantity) : null;
          if (receipt) await this.#validateNativeSplit(item, receipt.delta);
          const operationId = createInventoryMutationId("inventory-import", dropData.mutationId);
          const prepared = await this.#prepareImportedItemIngress(actor, item, { folderId: normalizedFolderId,
            serializedPlan: ingressPlan, operationId, quantity, expectedSourceQuantity, native: true });
          if (prepared.cancelled) return prepared.result;
          return this.commitInventoryIngressBatch({ groupActorId: actor.id, batchMutationId: operationId, sourceOrigin: "import",
            serializedPlan: prepared.serializedPlan }, { resolveRows: async () => [prepared.row], debitRow: async (_row, context) => {
              if (!source) return;
              const graph = prepared.row.itemData.flags?.[MODULE_ID]?.[RUNTIME_ITEM_GRAPH_FLAG];
              if (graph) {
                try {
                  for (const target of context.targetReceipts) {
                    if (!target.graphItemIds?.length || target.graphItemIds.some(id => !actor.items.get(id))) throw new Error("Создание полного дерева у получателя не подтверждено.");
                    await materializeRuntimeItemGraph(actor, graph, `inventory-ingress:${operationId}:${context.sourceKey}:${target.outputIndex}`, target.itemData, { recoverMissing: true });
                  }
                  await deleteRuntimeItemGraph(source, graph, { assertAuthority: () => {
                    if (!this.canUseNativeInventory(actor) || source.canUserModify?.(game.user, "update") !== true) throw new Error("Недостаточно прав на перенос предметов.");
                  } });
                }
                catch (error) { if (!runtimeItemGraphMatchesSource(source, graph)) error.inventorySourceDebitUncertain = true; throw error; }
                return;
              }
              try { await this.#applySourceReceipt(source, receipt); }
              catch (error) { if (!this.#sourceReceiptState(source, receipt).before) error.inventorySourceDebitUncertain = true; throw error; }
            }, acquisitionContext: { sourceType: "actor", sourceId: source?.id ?? "", sourceName: source?.name ?? "" } });
        });
      }
    }
    const previousImport = await this.#readSelectedImportRecord({
      groupActorId: actor.id, itemUuid: dropData?.uuid, mutationId: dropData?.mutationId,
      quantity, expectedSourceQuantity, folderId: normalizedFolderId
    }, ingressPlan);
    if (previousImport) {
      if (!this.canDropInventoryItems(actor)) throw new Error("Недостаточно прав на групповой инвентарь.");
      const terminal = this.#readInventoryTerminal(previousImport);
      if (terminal.terminal) return terminal.value;
    }
    const itemDocument = dropData?.uuid ? await resolveUuid(dropData.uuid) : null;
    if (!isItemDocument(itemDocument)) {
      throw new Error("Перетащите предмет из листа персонажа или компендиума.");
    }
    assertPhysicalInventoryItem(itemDocument);

    const sourceActor = isActorDocument(itemDocument.parent) ? itemDocument.parent : null;
    if (sourceActor && sourceActor.isOwner === false) {
      throw new Error("У вас нет прав на исходный предмет.");
    }
    if (quantity !== undefined && expectedSourceQuantity === null) expectedSourceQuantity = getRawQuantity(itemDocument.toObject());

    if (sourceActor?.id === actor.id) {
      return this.moveInventoryItemToFolder({
        groupActorId: actor.id,
        itemId: itemDocument.id,
        folderId: normalizedFolderId,
        ...(quantity !== undefined ? { quantity, expectedSourceQuantity, operationId: createInventoryMutationId("inventory-folder-drop", dropData?.mutationId) } : {})
      });
    }

    const operationId = await this.#resolveNativeImportMutationId(itemDocument, actor, normalizedFolderId, dropData?.mutationId);
    const prepared = await this.#prepareImportedItemIngress(actor, itemDocument, {
      folderId: normalizedFolderId,
      serializedPlan: ingressPlan,
      operationId, quantity, expectedSourceQuantity
    });
    if (prepared.cancelled) return prepared.result;
    if (!game.user?.isGM && typeof this.moduleApi.socketCommandBus?.request === "function") {
      return this.moduleApi.socketCommandBus.request(INVENTORY_IMPORT_COMMAND, {
        inventoryActorId: actor.id,
        itemUuid: itemDocument.uuid,
        mutationId: operationId,
        folderId: normalizedFolderId,
        ...(quantity !== undefined ? { quantity, expectedSourceQuantity } : {}),
        ingressPlan: prepared.serializedPlan
      });
    }

    if (!this.canManagePartyInventory(actor)) {
      if (!this.canDropInventoryItems(actor) || !sourceActor) {
        throw new Error("У вас нет прав на добавление предметов в партийный склад.");
      }

      if (!cleanId(actor.uuid) || !cleanId(itemDocument.uuid) || typeof game.socket?.emit !== "function") {
        throw new Error("Не удалось отправить перенос предмета мастеру.");
      }

      game.socket.emit(SOCKET_CHANNEL, {
        type: SOCKET_EVENT_INVENTORY_IMPORT_REQUEST,
        payload: {
          itemUuid: itemDocument.uuid,
          targetActorUuid: actor.uuid
        },
        senderId: game.user?.id ?? ""
      });
      return actor;
    }

    return this.#importItemDocument(actor, itemDocument, {
      mutationId: operationId,
      groupActorId: actor.id,
      folderId: normalizedFolderId,
      serializedPlan: prepared.serializedPlan,
      quantity, expectedSourceQuantity
    });
  }

  async #readSelectedImportRecord({ groupActorId, itemUuid, mutationId, folderId, quantity, expectedSourceQuantity }, serializedPlan = null) {
    if (quantity === undefined || !cleanId(mutationId)) return null;
    const record = await this.mutationJournal.find(`inventory-ingress:${cleanId(mutationId)}`);
    if (!record) return null;
    const saved = JSON.parse(record.fingerprint ?? "null");
    const expectation = saved?.sourceExpectation;
    const legacyGraph = !expectation && record.rows?.find(row => row.nativeImportSource?.itemUuid === itemUuid && row.quantity === quantity);
    if (legacyGraph && saved?.sourceOrigin === "import" && saved.groupActorId === groupActorId
      && saved.serializedPlan?.requestedFolderId === folderId
      && (expectedSourceQuantity == null || expectedSourceQuantity === legacyGraph.quantity)
      && (!serializedPlan || JSON.stringify(serializedPlan) === JSON.stringify(saved.serializedPlan))) return record;
    if (saved?.sourceOrigin !== "import" || saved.groupActorId !== groupActorId
      || saved.serializedPlan?.requestedFolderId !== folderId || expectation?.itemUuid !== itemUuid
      || expectation.quantity !== quantity
      || (expectedSourceQuantity != null && expectation.expectedSourceQuantity !== expectedSourceQuantity)
      || (serializedPlan && JSON.stringify(serializedPlan) !== JSON.stringify(saved.serializedPlan))) {
      throw this.#simpleTransferError("mutation-conflict", "Запрос переноса отличается от сохранённой операции.");
    }
    return record;
  }

  async #resolveNativeImportMutationId(itemDocument, actor, folderId, mutationId) {
    const pending = (await this.mutationJournal.listPending()).find(record => record.sourceOrigin === "import"
      && record.rows?.some(row => row.nativeImportSource?.itemUuid === itemDocument.uuid));
    if (pending) {
      const id = pending.id.slice("inventory-ingress:".length);
      if (pending.groupActorId !== actor.id || pending.requestedFolderId !== folderId || (mutationId && mutationId !== id)) {
        throw this.#simpleTransferError("graph-manual-review", "Сначала завершите прежний перенос предмета в ту же папку и группу.");
      }
      return id;
    }
    return createInventoryMutationId("inventory-import", mutationId);
  }

  async #prepareImportedItemIngress(actor, itemDocument, {
    folderId = null,
    serializedPlan = null,
    operationId = "",
    quantity: selectedQuantity = undefined,
    expectedSourceQuantity = null,
    native = false
  } = {}) {
    const sourceActor = isActorDocument(itemDocument.parent) ? itemDocument.parent : null;
    const existing = operationId && !native ? await this.mutationJournal.find(`inventory-ingress:${operationId}`) : null;
    if (selectedQuantity !== undefined && existing) {
      await this.#readSelectedImportRecord({ groupActorId: actor.id, itemUuid: itemDocument.uuid, mutationId: operationId,
        folderId, quantity: selectedQuantity, expectedSourceQuantity }, serializedPlan);
      const terminal = this.#readInventoryTerminal(existing);
      if (terminal.terminal) return { cancelled: true, result: terminal.value };
    }
    const saved = existing?.rows?.find(row => row.nativeImportSource || (selectedQuantity !== undefined && row.sourceKey === "item"));
    if (saved?.nativeImportSource && (existing.groupActorId !== actor.id || saved.nativeImportSource.itemUuid !== itemDocument.uuid
      || saved.nativeImportSource.actorUuid !== sourceActor?.uuid || existing.requestedFolderId !== normalizeInventoryFolderTarget(folderId))) {
      throw this.#simpleTransferError("graph-manual-review", "Источник или назначение переноса изменились.");
    }
    let itemData = saved ? foundry.utils.deepClone(saved.itemData) : sanitizeEmbeddedItemData(itemDocument.toObject(), { sourceUuid: itemDocument.uuid });
    if (selectedQuantity !== undefined && !saved) {
      this.#assertTransferStock(itemDocument, selectedQuantity, expectedSourceQuantity);
      itemData = withInventoryItemQuantity(itemData, selectedQuantity);
    }
    let nativeImportSource = saved?.nativeImportSource ?? null;
    if (sourceActor && !saved) {
      if (itemDocument.flags?.[MODULE_ID]?.installedUpgrade?.hostItemId) throw new Error("Сначала снимите усовершенствование с предмета.");
      if (isInventoryGraphItem(sourceActor, itemDocument)) {
        if (Number(itemDocument.system.quantity) !== 1) throw new Error("Предмет с содержимым или усовершенствованиями переносится по одному экземпляру.");
        if (itemDocument.system.equipped || itemDocument.flags?.[MODULE_ID]?.heldHands?.length) throw new Error("Сначала освободите руки и снимите переносимый предмет.");
        const graph = captureRuntimeItemGraph(sourceActor, itemDocument);
        foundry.utils.setProperty(itemData, `flags.${MODULE_ID}.${RUNTIME_ITEM_GRAPH_FLAG}`, graph);
        nativeImportSource = { actorUuid: sourceActor.uuid, itemUuid: itemDocument.uuid };
      }
    }
    if (sourceActor && !native) {
      const sourceIds = new Set(itemData.flags?.[MODULE_ID]?.[RUNTIME_ITEM_GRAPH_FLAG]?.nodes?.map(node => node._id) ?? [itemDocument.id]);
      const conflict = (await this.mutationJournal.listPending()).some(record => record.id !== `inventory-ingress:${operationId}`
        && record.rows?.some(row => row.nativeImportSource?.actorUuid === sourceActor.uuid
          && row.itemData?.flags?.[MODULE_ID]?.[RUNTIME_ITEM_GRAPH_FLAG]?.nodes?.some(node => sourceIds.has(node._id))));
      if (conflict) throw this.#simpleTransferError("graph-manual-review", "Предмет участвует в незавершённом переносе.");
    }
    const quantity = Math.max(0, getRawQuantity(itemData));
    if (quantity <= 0) throw new Error("У предмета нет количества для переноса.");
    const row = {
      sourceKey: "item",
      quantity,
      itemData,
      legacyFolderId: normalizeInventoryFolderTarget(folderId),
      container: null
    };
    if (nativeImportSource) {
      this.#nativeImportRows.set(row, foundry.utils.deepClone(nativeImportSource));
      if (saved && !serializedPlan) serializedPlan = JSON.parse(existing.fingerprint).serializedPlan;
    }
    if (serializedPlan) {
      return { row, serializedPlan: foundry.utils.deepClone(serializedPlan), cancelled: false };
    }
    const preview = await this.moduleApi.inventoryIngressPlanner.preview({
      groupActorId: actor.id,
      requestedFolderId: row.legacyFolderId,
      rows: [row],
      batch: false
    });
    const choices = await this.moduleApi.inventoryIngressPlanner.collectChoices(preview);
    if (choices === null) {
      return {
        row,
        serializedPlan: null,
        cancelled: true,
        result: { actorId: actor.id, cancelled: true, changed: false, rows: [] }
      };
    }
    return {
      row,
      serializedPlan: this.moduleApi.inventoryIngressPlanner.serialize(preview, choices),
      cancelled: false
    };
  }

  async executeTakeMutation(payload = {}) {
    const inventoryActor = game.actors?.get?.(cleanId(payload.inventoryActorId)) ?? null;
    const targetActor = game.actors?.get?.(cleanId(payload.targetActorId)) ?? null;
    if (!isManagedPartyGroup(inventoryActor) || !isActorDocument(targetActor) || targetActor.type !== "character") {
      throw new Error("Некорректные документы переноса предмета.");
    }
    return this.#takeInventoryItemFromActor(
      inventoryActor,
      cleanId(payload.itemId),
      targetActor,
      payload.quantity,
      { mutationId: cleanId(payload.mutationId), expectedSourceQuantity: payload.expectedSourceQuantity ?? null }
    );
  }

  #inventoryFolderBatchChildMutationId(operationId, action, itemId) {
    const identity = JSON.stringify([cleanId(operationId), cleanId(action), cleanId(itemId)]);
    const hash = (seed) => {
      let value = seed >>> 0;
      for (let index = 0; index < identity.length; index += 1) {
        value ^= identity.charCodeAt(index);
        value = Math.imul(value, 0x01000193) >>> 0;
      }
      return value.toString(36);
    };
    return `inventory-folder-batch:${action}:${hash(0x811c9dc5)}-${hash(0x9e3779b9)}`;
  }

  async executeInventoryFolderBatch(payload = {}) {
    const groupActorId = cleanId(payload.groupActorId);
    const folderId = cleanId(payload.folderId);
    const action = cleanId(payload.action);
    const includeDescendants = payload.includeDescendants === true;
    const operationId = cleanId(payload.operationId);
    const actor = await this.getInventoryActor({ create: false, groupActorId });
    if (!isManagedPartyGroup(actor)) {
      throw new Error("Некорректный партийный склад для пакетного действия.");
    }
    this.#assertCanManagePartyInventory(actor);
    if (!folderId || !new Set(["sell", "dismantle"]).has(action) || !operationId) {
      throw new TypeError("Inventory folder batch payload is invalid.");
    }

    const compareItems = (left, right) => (
      String(left?.name ?? "").localeCompare(String(right?.name ?? ""), "ru", {
        sensitivity: "base",
        numeric: true
      }) || cleanId(left?.id).localeCompare(cleanId(right?.id))
    );
    const initialFolderState = this.#readInventoryFolderState(actor);
    const selectedItemIds = selectInventoryFolderItemIds({
      state: initialFolderState,
      items: actor.items?.contents ?? [],
      folderId,
      includeDescendants,
      compareItems
    });
    const report = {
      action,
      folderId,
      includeDescendants,
      processed: [],
      skipped: [],
      failed: [],
      stopped: false,
      totals: { gainedCopper: 0, materials: [] }
    };
    let model = null;
    const materialTotals = new Map();
    const skip = (itemId, itemName, code, message) => {
      report.skipped.push({ itemId, itemName, code, message });
    };

    for (const itemId of selectedItemIds) {
      const item = actor.items?.get?.(itemId)
        ?? actor.items?.contents?.find?.((candidate) => cleanId(candidate?.id) === itemId)
        ?? null;
      if (!item) {
        skip(itemId, "", "item-missing", "Предмет больше не существует.");
        continue;
      }
      const itemName = cleanId(item.name);
      let stillInScope = false;
      try {
        stillInScope = selectInventoryFolderItemIds({
          state: this.#readInventoryFolderState(actor),
          items: actor.items?.contents ?? [],
          folderId,
          includeDescendants,
          compareItems
        }).includes(itemId);
      }
      catch (error) {
        if (error?.code !== "folder-not-found") throw error;
      }
      if (!stillInScope) {
        skip(itemId, itemName, "item-moved", "Предмет больше не находится в выбранной области папки.");
        continue;
      }

      const itemData = item.toObject();
      const quantity = getRawQuantity(itemData);
      if (action === "sell") {
        const quote = resolveInventorySaleQuote(itemData, quantity);
        if (!quote.eligible) {
          skip(itemId, itemName, quote.code, quote.message);
          continue;
        }
      }
      else {
        model ??= await this.moduleApi.getModel();
        const blockReason = getInventoryDismantleBlockReason(itemData);
        const minimumQuantity = resolveInventoryDismantleMinimumQuantity(itemData, { model });
        if (blockReason || minimumQuantity === null || quantity < minimumQuantity) {
          skip(itemId, itemName, "not-dismantlable", blockReason || "Предмет нельзя разобрать на материал.");
          continue;
        }
      }

      const mutationId = this.#inventoryFolderBatchChildMutationId(operationId, action, itemId);
      try {
        const result = this.canUseNativeInventory(actor)
          ? await this.#runNativeIntent(`folder-${action}:${mutationId}`, { groupActorId, itemId, quantity },
              () => action === "sell" ? this.#sellNativeInventoryItem(actor, itemId, quantity) : this.#dismantleNativeInventoryItem(actor, itemId, quantity))
          : action === "sell"
          ? await this.executeSaleMutation({
              inventoryActorId: groupActorId,
              itemId,
              quantity,
              mutationId
            })
          : await this.executeDismantleMutation({
              inventoryActorId: groupActorId,
              itemId,
              quantity,
              mutationId
            });
        report.processed.push({ itemId, itemName, ...foundry.utils.deepClone(result) });
        if (action === "sell") {
          report.totals.gainedCopper += Math.max(0, Math.round(toNumber(result?.gainedCopper, 0)));
        }
        else if (result?.skipped === true) {
          report.processed.pop();
          skip(itemId, itemName, cleanId(result.code) || "not-dismantlable", "Материал был пропущен входящим фильтром.");
        }
        else {
          const materialName = cleanId(result?.materialName);
          const materialQuantity = Math.max(0, toNumber(result?.materialWeight, 0));
          if (materialName && materialQuantity > 0) {
            materialTotals.set(materialName, roundStockQuantity((materialTotals.get(materialName) ?? 0) + materialQuantity));
          }
        }
      }
      catch (error) {
        const code = cleanId(error?.code) || "item-failed";
        if (new Set(["unauthorized", "unknown-sender", "sender-mismatch"]).has(code)) throw error;
        if (code === "folder-required") {
          skip(itemId, itemName, code, cleanId(error?.message));
          continue;
        }
        report.failed.push({
          itemId,
          itemName,
          code,
          message: cleanId(error?.message) || "Не удалось обработать предмет."
        });
        if (code === "reconciliation-required" || code === "mutation-conflict" || /invariant/iu.test(error?.message ?? "")) {
          report.stopped = true;
          break;
        }
      }
    }

    report.totals.materials = [...materialTotals].map(([name, quantity]) => ({ name, quantity }));
    return foundry.utils.deepClone(report);
  }

  async executeSaleMutation(payload = {}) {
    const inventoryActor = game.actors?.get?.(cleanId(payload.inventoryActorId)) ?? null;
    if (!isManagedPartyGroup(inventoryActor)) {
      throw new Error("Некорректный партийный склад для продажи.");
    }
    return this.#sellInventoryItemFromActor(
      inventoryActor,
      cleanId(payload.itemId),
      payload.quantity,
      { mutationId: cleanId(payload.mutationId) }
    );
  }

  async executeDismantleMutation(payload = {}) {
    const inventoryActor = game.actors?.get?.(cleanId(payload.inventoryActorId)) ?? null;
    if (!isManagedPartyGroup(inventoryActor)) {
      throw new Error("Некорректный партийный склад для разбора предмета.");
    }
    return this.#dismantleInventoryItemFromActor(
      inventoryActor,
      cleanId(payload.itemId),
      payload.quantity,
      { mutationId: cleanId(payload.mutationId) }
    );
  }

  async executeImportMutation(payload = {}) {
    const groupActorId = cleanId(payload.inventoryActorId);
    const inventoryActor = await this.getInventoryActor({ create: false, groupActorId });
    const previousImport = await this.#readSelectedImportRecord({
      groupActorId, itemUuid: payload.itemUuid, mutationId: payload.mutationId, folderId: payload.folderId,
      quantity: payload.quantity, expectedSourceQuantity: payload.expectedSourceQuantity
    }, payload.ingressPlan);
    if (previousImport) {
      const terminal = this.#readInventoryTerminal(previousImport);
      if (terminal.terminal) return { ...terminal.value, actorId: inventoryActor.id, itemUuid: cleanId(payload.itemUuid) };
    }
    const itemDocument = await resolveUuid(payload.itemUuid);
    if (!isManagedPartyGroup(inventoryActor) || !(itemDocument instanceof Item)) {
      throw new Error("Некорректные документы импорта предмета.");
    }
    assertPhysicalInventoryItem(itemDocument);
    const importResult = await this.#importItemDocument(inventoryActor, itemDocument, {
      mutationId: cleanId(payload.mutationId),
      groupActorId,
      folderId: normalizeInventoryFolderTarget(payload.folderId),
      serializedPlan: payload.ingressPlan,
      quantity: payload.quantity,
      expectedSourceQuantity: payload.expectedSourceQuantity ?? null
    });
    return {
      ...foundry.utils.deepClone(importResult),
      actorId: inventoryActor.id,
      itemUuid: cleanId(payload.itemUuid)
    };
  }

  async handleImportDroppedItemSocketRequest(payload = {}, { senderId = "" } = {}) {
    if (!isActiveGmClient()) {
      return false;
    }

    const sender = getSocketUser(senderId);
    const itemDocument = await resolveUuid(payload.itemUuid);
    const targetActor = await resolveUuid(payload.targetActorUuid);
    if (!sender || !(itemDocument instanceof Item) || !isActorDocument(targetActor)) {
      throw new Error("Некорректный запрос на перенос предмета.");
    }
    assertPhysicalInventoryItem(itemDocument);

    if (!isManagedPartyGroup(targetActor)) {
      throw new Error("Цель переноса не является партийным складом.");
    }

    const sourceActor = isActorDocument(itemDocument.parent) ? itemDocument.parent : null;
    if (!sourceActor || !userOwnsActor(sourceActor, sender)) {
      throw new Error("Игрок не владеет исходным предметом.");
    }

    const context = this.moduleApi.groupContextService?.resolveForGroup?.(targetActor.id);
    const members = context?.members ?? getGroupMemberActors(targetActor);
    const ownedSourceMember = members.some((memberActor) => (
      memberActor?.id === sourceActor.id && userOwnsActor(memberActor, sender)
    ));
    if (!ownedSourceMember) {
      throw new Error("Исходный персонаж не входит в эту группу.");
    }

    return this.#importItemDocument(targetActor, itemDocument, {
      mutationId: cleanId(payload.mutationId),
      groupActorId: targetActor.id,
      folderId: normalizeInventoryFolderTarget(payload.folderId),
      serializedPlan: payload.ingressPlan ?? null
    });
  }

  async handleAcceptedPartyInventoryItem(itemDocument, {
    sourceItemUuid = "",
    transferId = "",
    targetItemUuid = "",
    expectedIdentity = null,
    expectedQuantity = 0,
    targetReceipt = null
  } = {}) {
    if (!isItemDocument(itemDocument)) {
      return {
        handled: false,
        reason: "acceptedItemMissing"
      };
    }

    const targetActor = isActorDocument(itemDocument.parent) ? itemDocument.parent : null;
    if (targetActor?.type !== "character") {
      return {
        handled: false,
        reason: "targetActorNotCharacter"
      };
    }

    const safeSourceItemUuid = cleanId(sourceItemUuid);
    const safeTransferId = cleanId(transferId);
    const safeTargetItemUuid = cleanId(targetItemUuid);
    const normalizedIdentity = normalizeInventoryTransferIdentity(expectedIdentity);
    const safeExpectedQuantity = roundStockQuantity(Number(expectedQuantity));
    const normalizedTargetReceipt = normalizeInventoryTransferTargetReceipt(
      targetReceipt,
      safeTargetItemUuid,
      safeExpectedQuantity
    );
    if (!safeSourceItemUuid
      || !safeTransferId
      || !safeTargetItemUuid
      || safeTargetItemUuid !== cleanId(itemDocument.uuid)
      || !normalizedIdentity
      || !Number.isFinite(safeExpectedQuantity)
      || safeExpectedQuantity <= 0
      || !normalizedTargetReceipt) {
      return {
        handled: false,
        reason: "capturedTransferMissing"
      };
    }

    const sourceItem = await resolveUuid(safeSourceItemUuid);
    if (!isItemDocument(sourceItem)) {
      return {
        handled: false,
        reason: "sourceItemMissing"
      };
    }

    const sourceActor = isActorDocument(sourceItem.parent) ? sourceItem.parent : null;
    if (!isManagedPartyGroup(sourceActor)) {
      return {
        handled: false,
        reason: "sourceNotPartyInventory"
      };
    }

    if (!itemsCanRepresentSameTransfer(sourceItem, itemDocument)) {
      return {
        handled: false,
        reason: "itemMismatch"
      };
    }
    if (!inventoryTransferIdentityMatches(sourceItem, normalizedIdentity)
      || !inventoryTransferIdentityMatches(itemDocument, normalizedIdentity)
      || !inventoryQuantitiesMatch(getRawQuantity(sourceItem.toObject()), safeExpectedQuantity, sourceItem.toObject())
      || !inventoryQuantitiesMatch(getRawQuantity(itemDocument.toObject()), normalizedTargetReceipt.afterQuantity, itemDocument.toObject())) {
      return {
        handled: false,
        reason: "capturedTransferMismatch"
      };
    }

    const requestPayload = {
      transferId: safeTransferId,
      sourceItemUuid: safeSourceItemUuid,
      targetItemUuid: safeTargetItemUuid,
      targetActorUuid: cleanId(targetActor.uuid),
      expectedIdentity: normalizedIdentity,
      expectedQuantity: safeExpectedQuantity,
      targetReceipt: normalizedTargetReceipt
    };

    if (!isExplicitActiveGmClient()) {
      if (!getActiveGm()?.id || getActiveGm()?.active === false || typeof game.socket?.emit !== "function") {
        throw new Error("Не удалось отправить запрос на удаление исходного предмета мастеру.");
      }

      game.socket.emit(SOCKET_CHANNEL, {
        type: SOCKET_EVENT_INVENTORY_SOURCE_DEPLETION_REQUEST,
        payload: requestPayload,
        senderId: game.user?.id ?? ""
      });
      return {
        handled: true,
        requested: true,
        actorId: sourceActor.id,
        targetActorId: targetActor.id,
        transferId: safeTransferId,
        sourceItemUuid: sourceItem.uuid,
        targetItemUuid: itemDocument.uuid,
        targetReceipt: normalizedTargetReceipt,
        inventoryTransferMode: "simple"
      };
    }

    const result = await this.handlePartyInventorySourceDepletionSocketRequest(requestPayload, {
      senderId: game.user?.id ?? ""
    });
    if (!result) {
      throw new Error("Only the active GM can deplete a party inventory source item.");
    }
    return {
      ...result,
      requested: false,
      targetReceipt: normalizedTargetReceipt
    };
  }

  #sourceDepletionAuthorityError() {
    return new Error("Only the active GM can complete party inventory source depletion.");
  }

  #assertSourceDepletionAuthority() {
    if (!isExplicitActiveGmClient()) {
      throw this.#sourceDepletionAuthorityError();
    }
  }

  async #awaitSourceDepletionAuthority(operation) {
    this.#assertSourceDepletionAuthority();
    let result;
    try {
      result = await operation();
    }
    catch (error) {
      this.#assertSourceDepletionAuthority();
      throw error;
    }
    this.#assertSourceDepletionAuthority();
    return result;
  }

  #normalizeSourceDepletionRequest(payload, senderId) {
    const transferId = cleanId(payload?.transferId);
    const sourceItemUuid = cleanId(payload?.sourceItemUuid);
    const targetItemUuid = cleanId(payload?.targetItemUuid);
    const targetActorUuid = cleanId(payload?.targetActorUuid);
    const safeSenderId = cleanId(senderId);
    const expectedIdentity = normalizeInventoryTransferIdentity(payload?.expectedIdentity);
    const expectedQuantity = roundStockQuantity(Number(payload?.expectedQuantity));
    const targetReceipt = normalizeInventoryTransferTargetReceipt(
      payload?.targetReceipt,
      targetItemUuid,
      expectedQuantity
    );
    if (!transferId
      || !sourceItemUuid
      || !targetItemUuid
      || !targetActorUuid
      || !safeSenderId
      || !expectedIdentity
      || !Number.isFinite(expectedQuantity)
      || expectedQuantity <= 0
      || !targetReceipt) {
      throw new Error("Party inventory source depletion requires a captured identity and quantity receipt.");
    }
    return {
      transferId,
      senderId: safeSenderId,
      sourceItemUuid,
      targetItemUuid,
      targetActorUuid,
      expectedIdentity,
      expectedQuantity,
      targetReceipt
    };
  }

  #assertSourceDepletionMutationIdentity(record, request) {
    if (record?.kind === "party-inventory-source-depletion"
      && JSON.stringify(record.request) === JSON.stringify(request)) {
      return;
    }
    const error = new Error(`Inventory transfer '${request.transferId}' conflicts with the durable source-depletion record.`);
    error.code = "mutation-conflict";
    throw error;
  }

  async #resolveSourceDepletionParticipants(request, sourceActorId = "") {
    const sender = getSocketUser(request.senderId);
    const targetItem = await resolveUuid(request.targetItemUuid);
    const targetActor = isActorDocument(targetItem?.parent)
      ? targetItem.parent
      : await resolveUuid(request.targetActorUuid);
    const sourceActor = cleanId(sourceActorId)
      ? game.actors?.get?.(cleanId(sourceActorId)) ?? null
      : null;
    if (!sender
      || !isItemDocument(targetItem)
      || !isActorDocument(targetActor)
      || cleanId(targetItem.uuid) !== request.targetItemUuid
      || cleanId(targetActor.uuid) !== request.targetActorUuid
      || (sourceActorId && !isManagedPartyGroup(sourceActor))) {
      throw new Error("Некорректный запрос на удаление исходного предмета.");
    }
    if (targetActor.type !== "character" || !userOwnsActor(targetActor, sender)) {
      throw new Error("Игрок не владеет персонажем, получившим предмет.");
    }
    if (sourceActor) {
      const context = this.moduleApi.groupContextService?.resolveForGroup?.(sourceActor.id);
      const members = context?.members ?? getGroupMemberActors(sourceActor);
      if (!members.some((memberActor) => memberActor?.id === targetActor.id)) {
        throw new Error("Персонаж, получивший предмет, не входит в эту группу.");
      }
    }
    return { sender, sourceActor, targetActor, targetItem };
  }

  async #prepareSourceDepletionRecord(request) {
    const sourceItem = await resolveUuid(request.sourceItemUuid);
    if (!isItemDocument(sourceItem)) {
      throw new Error("Исходный предмет партийного склада не найден.");
    }
    const sourceActor = isActorDocument(sourceItem.parent) ? sourceItem.parent : null;
    if (!sourceActor || !isManagedPartyGroup(sourceActor)) {
      throw new Error("Исходный предмет не находится в партийном складе.");
    }
    const { targetItem } = await this.#resolveSourceDepletionParticipants(request, sourceActor.id);
    if (!itemsCanRepresentSameTransfer(sourceItem, targetItem)
      || !inventoryTransferIdentityMatches(sourceItem, request.expectedIdentity)
      || !inventoryTransferIdentityMatches(targetItem, request.expectedIdentity) || (isInventoryMaterialItemData(sourceItem.toObject()) && !itemsCanMergeInInventory(sourceItem, targetItem))
      || !inventoryQuantitiesMatch(getRawQuantity(sourceItem.toObject()), request.expectedQuantity, sourceItem.toObject())
      || !inventoryQuantitiesMatch(getRawQuantity(targetItem.toObject()), request.targetReceipt.afterQuantity, targetItem.toObject())) {
      throw new Error("Полученный предмет не совпадает с captured identity или quantity исходного предмета склада.");
    }
    return this.#awaitSourceDepletionAuthority(() => this.mutationJournal.start({
      id: request.transferId,
      kind: "party-inventory-source-depletion",
      phase: "prepared",
      request,
      sourceActorId: sourceActor.id,
      targetActorId: targetItem.parent.id
    }));
  }

  async #executePartyInventorySourceDepletion(request) {
    this.#assertSourceDepletionAuthority();
    const fingerprint = this.#simpleMutationFingerprint("party-source-depletion", request);
    const existing = await this.#awaitSourceDepletionAuthority(
      () => this.mutationJournal.find(request.transferId)
    );
    if (existing?.kind !== "inventory-simple-v1") {
      if (existing) return this.#executeLegacyPartyInventorySourceDepletion(request, existing);
    }
    else {
      this.#assertSimpleMutationRecord(existing, fingerprint);
      const terminal = this.#readInventoryTerminal(existing);
      if (terminal.terminal) return terminal.value;
      throw this.#simpleTransferError(
        "transfer-manual-review",
        "Party inventory source depletion has an incomplete simple terminal record.",
        { operationId: request.transferId }
      );
    }

    const sourceItem = await resolveUuid(request.sourceItemUuid);
    if (!isItemDocument(sourceItem)) {
      throw this.#simpleTransferError(
        "transfer-manual-review",
        "Party inventory source is missing without a terminal transfer outcome.",
        {
          operationId: request.transferId,
          sourceItemUuid: request.sourceItemUuid,
          targetItemUuid: request.targetItemUuid
        }
      );
    }
    const sourceActor = isActorDocument(sourceItem.parent) ? sourceItem.parent : null;
    if (!isManagedPartyGroup(sourceActor)) {
      throw new Error("Исходный предмет не находится в партийном складе.");
    }
    const { targetActor, targetItem } = await this.#resolveSourceDepletionParticipants(request, sourceActor.id);
    if (!itemsCanRepresentSameTransfer(sourceItem, targetItem)
      || !inventoryTransferIdentityMatches(sourceItem, request.expectedIdentity)
      || !inventoryTransferIdentityMatches(targetItem, request.expectedIdentity) || (isInventoryMaterialItemData(sourceItem.toObject()) && !itemsCanMergeInInventory(sourceItem, targetItem))
      || !inventoryQuantitiesMatch(getRawQuantity(sourceItem.toObject()), request.expectedQuantity, sourceItem.toObject())
      || !inventoryQuantitiesMatch(getRawQuantity(targetItem.toObject()), request.targetReceipt.afterQuantity, targetItem.toObject())) {
      throw this.#simpleTransferError(
        "transfer-manual-review",
        "Received item no longer matches the captured source transfer.",
        {
          operationId: request.transferId,
          sourceActorId: sourceActor.id,
          targetActorId: targetActor.id,
          sourceItemUuid: request.sourceItemUuid,
          targetItemUuid: request.targetItemUuid
        }
      );
    }

    const terminalRecord = {
      id: request.transferId,
      kind: "inventory-simple-v1",
      phase: "committed",
      fingerprint,
      operationType: "party-source-depletion",
      sourceActorId: sourceActor.id,
      targetActorId: targetActor.id
    };
    try {
      this.#assertSourceDepletionAuthority();
      await this.#applySourceReceipt(sourceActor, {
        itemId: sourceItem.id,
        beforeQuantity: request.expectedQuantity,
        afterQuantity: 0,
        delta: request.expectedQuantity
      });
      this.#assertSourceDepletionAuthority();
    }
    catch (error) {
      const sourceState = this.#sourceReceiptState(sourceActor, {
        itemId: sourceItem.id,
        beforeQuantity: request.expectedQuantity,
        afterQuantity: 0
      });
      const code = sourceState.before ? "source-debit-failed" : "transfer-manual-review";
      await this.#finishSimpleFailure(
        terminalRecord,
        this.#simpleTransferError(code, cleanId(error?.message) || "Party inventory source debit failed."),
        {
          operationId: request.transferId,
          sourceActorId: sourceActor.id,
          targetActorId: targetActor.id,
          sourceItemUuid: request.sourceItemUuid,
          targetItemUuid: request.targetItemUuid,
          expectedSourceQuantity: request.expectedQuantity
        }
      );
    }

    const result = {
      handled: true,
      actorId: sourceActor.id,
      targetActorId: targetActor.id,
      transferId: request.transferId,
      sourceItemUuid: request.sourceItemUuid,
      targetItemUuid: request.targetItemUuid,
      targetReceipt: request.targetReceipt,
      inventoryTransferMode: "simple"
    };
    const audit = await this.#recordSimpleTerminal(terminalRecord, { ok: true, value: result });
    if (!audit.auditPersisted) {
      return {
        ...foundry.utils.deepClone(result),
        auditPersisted: false,
        auditWarning: cleanId(audit.auditError?.message) || "Inventory audit outcome was not persisted."
      };
    }
    return foundry.utils.deepClone(result);
  }

  async #executeLegacyPartyInventorySourceDepletion(request, existingRecord = null) {
    this.#assertSourceDepletionAuthority();
    let record = existingRecord;
    if (!record) {
      record = await this.#prepareSourceDepletionRecord(request);
    }
    this.#assertSourceDepletionMutationIdentity(record, request);
    const terminal = this.#readInventoryTerminal(record);
    if (terminal.terminal) {
      return terminal.value;
    }
    if (!["prepared", "source-depleted"].includes(record.phase)) {
      throw this.#inventoryReconciliationError("Party inventory source depletion requires reconciliation.");
    }

    await this.#resolveSourceDepletionParticipants(request, record.sourceActorId);
    if (record.phase === "prepared") {
      const sourceItem = await resolveUuid(request.sourceItemUuid);
      if (sourceItem) {
        const sourceActor = isActorDocument(sourceItem.parent) ? sourceItem.parent : null;
        if (!isItemDocument(sourceItem)
          || cleanId(sourceActor?.id) !== cleanId(record.sourceActorId)
          || !inventoryTransferIdentityMatches(sourceItem, request.expectedIdentity)
          || !inventoryQuantitiesMatch(getRawQuantity(sourceItem.toObject()), request.expectedQuantity, sourceItem.toObject())) {
          throw this.#inventoryReconciliationError("Party inventory source changed after depletion was prepared.");
        }
        try {
          await sourceItem.delete();
        }
        catch (error) {
          this.#assertSourceDepletionAuthority();
          if (await resolveUuid(request.sourceItemUuid)) {
            throw error;
          }
        }
        this.#assertSourceDepletionAuthority();
      }
      if (await resolveUuid(request.sourceItemUuid)) {
        throw this.#inventoryReconciliationError("Party inventory source deletion was not observed.");
      }
      record = await this.#awaitSourceDepletionAuthority(
        () => this.mutationJournal.checkpoint(request.transferId, "prepared", "source-depleted")
      );
    }

    const result = {
      handled: true,
      actorId: record.sourceActorId,
      targetActorId: record.targetActorId,
      transferId: request.transferId,
      sourceItemUuid: request.sourceItemUuid,
      targetItemUuid: request.targetItemUuid,
      targetReceipt: request.targetReceipt
    };
    await this.#awaitSourceDepletionAuthority(
      () => this.mutationJournal.finish(request.transferId, { ok: true, value: result })
    );
    return foundry.utils.deepClone(result);
  }

  async handlePartyInventorySourceDepletionSocketRequest(payload = {}, { senderId = "" } = {}) {
    if (!isExplicitActiveGmClient()) {
      return false;
    }
    const request = this.#normalizeSourceDepletionRequest(payload, senderId);
    const fingerprint = this.#simpleMutationFingerprint("party-source-depletion", request);
    const existing = await this.mutationJournal.find(request.transferId);
    if (existing?.kind !== "inventory-simple-v1") {
      if (existing) {
        return this.mutationCoordinator.run(
          "inventory",
          async () => this.#executeLegacyPartyInventorySourceDepletion(
            request,
            await this.mutationJournal.find(request.transferId)
          )
        );
      }
    }
    else {
      this.#assertSimpleMutationRecord(existing, fingerprint);
      const terminal = this.#readInventoryTerminal(existing);
      if (terminal.terminal) return terminal.value;
    }
    this.#claimSimpleMutationFingerprint(request.transferId, fingerprint);
    return this.mutationCoordinator.runIdempotent(
      "inventory",
      `inventory-simple:party-source-depletion:${request.transferId}:${fingerprint}`,
      () => this.#executePartyInventorySourceDepletion(request)
    );
  }

  async handleInventoryItemActionSocketRequest(payload = {}, { senderId = "" } = {}) {
    if (!isActiveGmClient()) {
      return false;
    }

    const sender = getSocketUser(senderId);
    const inventoryActor = await resolveUuid(payload.inventoryActorUuid);
    if (!sender || !isActorDocument(inventoryActor)) {
      throw new Error("Некорректный запрос действия со складом.");
    }

    if (!isManagedPartyGroup(inventoryActor)) {
      throw new Error("Цель действия не является партийным складом.");
    }

    const context = this.moduleApi.groupContextService?.resolveForGroup?.(inventoryActor.id);
    const members = context?.members ?? getGroupMemberActors(inventoryActor);
    const senderCanManageGroup = Boolean(context?.canManage)
      || members.some((memberActor) => userOwnsActor(memberActor, sender));
    if (!senderCanManageGroup) {
      throw new Error("Игрок не может управлять этим партийным складом.");
    }

    const action = cleanId(payload.action);
    const itemId = cleanId(payload.itemId);
    const quantity = roundStockQuantity(toNumber(payload.quantity, 1));
    if (action === "delete") {
      return this.#deleteInventoryItemFromActor(inventoryActor, itemId);
    }

    if (action === "sell") {
      return this.#sellInventoryItemFromActor(inventoryActor, itemId, quantity, {
        mutationId: cleanId(payload.mutationId)
      });
    }

    if (action === "take") {
      const targetActor = await resolveUuid(payload.targetActorUuid);
      if (!isActorDocument(targetActor) || targetActor.type !== "character" || !userOwnsActor(targetActor, sender)) {
        throw new Error("Игрок не владеет персонажем, который получает предмет.");
      }

      const targetIsGroupMember = members.some((memberActor) => memberActor?.id === targetActor.id);
      if (!targetIsGroupMember) {
        throw new Error("Персонаж, получающий предмет, не входит в эту группу.");
      }

      return this.#takeInventoryItemFromActor(inventoryActor, itemId, targetActor, quantity, {
        mutationId: cleanId(payload.mutationId)
      });
    }

    throw new Error("Неизвестное действие со складом.");
  }

  async #importItemDocument(actor, itemDocument, {
    mutationId = "",
    groupActorId = "",
    folderId = null,
    serializedPlan = null,
    quantity = undefined,
    expectedSourceQuantity = null
  } = {}) {
    assertPhysicalInventoryItem(itemDocument);
    const operationId = await this.#resolveNativeImportMutationId(itemDocument, actor, normalizeInventoryFolderTarget(folderId), mutationId);
    const previous = await this.#readSelectedImportRecord({ groupActorId: actor.id, itemUuid: itemDocument.uuid,
      mutationId: operationId, folderId, quantity, expectedSourceQuantity }, serializedPlan);
    if (previous && !JSON.parse(previous.fingerprint).sourceExpectation) {
      quantity = undefined;
      expectedSourceQuantity = null;
    }
    const prepared = await this.#prepareImportedItemIngress(actor, itemDocument, {
      folderId,
      serializedPlan,
      operationId, quantity, expectedSourceQuantity
    });
    if (prepared.cancelled) return prepared.result;
    const sourceActor = isActorDocument(itemDocument.parent) ? itemDocument.parent : null;
    const sourceToken = sourceActor?.isToken === true ? sourceActor.token ?? null : null;
    const sourceScene = sourceToken?.parent ?? sourceToken?.scene ?? null;
    return this.commitInventoryIngressBatch({
      groupActorId: cleanId(groupActorId || actor?.id),
      batchMutationId: operationId,
      sourceOrigin: "import",
      serializedPlan: prepared.serializedPlan,
      ...(quantity !== undefined ? { sourceExpectation: { itemUuid: itemDocument.uuid, quantity, expectedSourceQuantity, sourceActorUuid: sourceActor?.uuid ?? "" } } : {})
    }, {
      resolveRows: async () => {
        const livePrepared = await this.#prepareImportedItemIngress(actor, itemDocument, {
          folderId,
          serializedPlan: prepared.serializedPlan,
          operationId, quantity, expectedSourceQuantity
        });
        return [livePrepared.row];
      },
      debitRow: async (row, context) => {
        if (!sourceActor) return;
        if (this.#nativeImportRows.has(row)) {
          return this.#debitNativeImportGraph(sourceActor, actor, row, context);
        }
        if (quantity !== undefined) return this.#debitImportedStack(itemDocument, quantity, expectedSourceQuantity, captureInventoryTransferIdentity(row.itemData), context);
        const sourceStillExists = () => sourceActor.items?.get?.(itemDocument.id)
          ?? sourceActor.items?.contents?.find?.((candidate) => candidate.id === itemDocument.id)
          ?? null;
        try {
          if (sourceStillExists()) await itemDocument.delete();
        }
        catch (error) {
          if (sourceStillExists()) throw error;
        }
      },
      acquisitionContext: {
        sceneId: cleanId(sourceScene?.id),
        sceneName: cleanId(sourceScene?.name),
        sourceType: sourceToken ? "token" : "actor",
        sourceId: cleanId(sourceToken?.id ?? sourceActor?.id),
        sourceName: cleanId(sourceToken?.name ?? sourceActor?.name)
      }
    });
  }

  #assertTransferStock(item, quantity, expectedSourceQuantity = null) {
    const data = item?.toObject?.();
    const available = data ? getRawQuantity(data) : 0;
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > available
      || (expectedSourceQuantity !== null && (!Number.isFinite(expectedSourceQuantity)
        || !inventoryQuantitiesMatch(available, expectedSourceQuantity, data)))) {
      throw new Error("Количество исходного предмета изменилось. Повторите перенос.");
    }
    return available;
  }

  async #debitImportedStack(item, quantity, expectedSourceQuantity, expectedIdentity, context) {
    this.#assertSourceDepletionAuthority();
    const record = await this.mutationJournal.find(`inventory-ingress:${context.batchMutationId}`);
    this.#assertSourceDepletionAuthority();
    if (!inventoryTransferIdentityMatches(item, expectedIdentity)) throw new Error("Исходный предмет изменился. Повторите перенос.");
    const data = item.toObject();
    const saved = record?.kind === "ingress-batch" ? record.rows.find(row => row.sourceKey === context.sourceKey) : null;
    let receipt = saved?.sourceDebitReceipt;
    if (!receipt) {
      const before = this.#assertTransferStock(item, quantity, expectedSourceQuantity);
      const after = roundStockQuantity(before - quantity);
      receipt = { before, after, beforeState: captureInventoryItemQuantityState(data),
        afterState: after > 0 ? captureInventoryItemQuantityState(withInventoryItemQuantity(data, after)) : null };
      if (saved) {
        await this.mutationJournal.checkpoint(record.id, "prepared", "prepared", {
          rows: record.rows.map(row => row.sourceKey === context.sourceKey ? { ...row, sourceDebitReceipt: receipt } : row)
        });
        this.#assertSourceDepletionAuthority();
      }
    }
    const { before, after } = receipt;
    const live = () => item.parent?.items?.get?.(item.id) ?? null;
    const matches = (value, state) => {
      try { return value ? Boolean(live()) && inventoryQuantitiesMatch(getRawQuantity(live().toObject()), value, data)
        && inventoryQuantityStateMatches(live().toObject(), state) : !live(); }
      catch { return false; }
    };
    if (saved?.sourceDebitReceipt && matches(after, receipt.afterState)) return;
    if (!matches(before, receipt.beforeState)) {
      const error = this.#simpleTransferError("transfer-manual-review", "Сохранённое количество источника изменилось.");
      error.inventorySourceDebitUncertain = true;
      throw error;
    }
    try {
      if (after > 0) await item.update(buildInventoryItemQuantityPatch(data, after));
      else await item.delete();
      this.#assertSourceDepletionAuthority();
      if (!matches(after, receipt.afterState)) throw new Error("Списание исходного предмета не подтверждено.");
    } catch (error) {
      if (matches(after, receipt.afterState)) return;
      if (matches(before, receipt.beforeState)) throw error;
      const uncertain = this.#simpleTransferError("transfer-manual-review", "Количество источника после переноса требует ручной сверки.");
      uncertain.inventorySourceDebitUncertain = true;
      throw uncertain;
    }
  }

  async #debitNativeImportGraph(sourceActor, targetActor, row, { batchMutationId, targetReceipts }) {
    const operationId = `inventory-ingress:${batchMutationId}`;
    let record = await this.mutationJournal.find(operationId);
    const saved = record?.rows?.find(entry => entry.sourceKey === row.sourceKey);
    if (!saved?.nativeImportSource || saved.nativeImportSource.actorUuid !== sourceActor.uuid) {
      throw this.#simpleTransferError("graph-manual-review", "Не найден исходный состав переносимого предмета.");
    }
    const graph = saved.itemData.flags[MODULE_ID][RUNTIME_ITEM_GRAPH_FLAG];
    const expected = new Map(graph.nodes.map(data => [data._id, data]));
    const snapshotKey = data => { const copy = foundry.utils.deepClone(data); delete copy._stats; return itemInstanceFingerprint(copy); };
    const verifySource = allowMissing => {
      for (const [id, data] of expected) {
        const item = sourceActor.items.get(id);
        if (!item && allowMissing) continue;
        if (!item || snapshotKey(item.toObject()) !== snapshotKey(data)) throw this.#simpleTransferError("graph-manual-review", "Исходный состав предмета изменился во время переноса.");
      }
      for (const item of sourceActor.items.contents ?? sourceActor.items.values()) {
        if (!expected.has(item.id) && (expected.has(item.system?.container) || expected.has(item.flags?.[MODULE_ID]?.installedUpgrade?.hostItemId))) {
          throw this.#simpleTransferError("graph-manual-review", "В переносимый предмет добавлено новое содержимое.");
        }
      }
    };
    verifySource(saved.sourceDebitStarted === true);
    for (const receipt of targetReceipts) {
      if (!receipt.graphItemIds?.length || receipt.graphItemIds.some(id => !targetActor.items.get(id))) {
        throw this.#simpleTransferError("graph-manual-review", "Полученный предмет или содержимое отсутствуют; повторная выдача запрещена.");
      }
      await this.#awaitSourceDepletionAuthority(() => materializeRuntimeItemGraph(targetActor, graph,
        `${operationId}:${row.sourceKey}:${receipt.outputIndex}`, receipt.itemData, { recoverMissing: true }));
    }
    if (!saved.sourceDebitStarted) {
      record = await this.#awaitSourceDepletionAuthority(() => this.mutationJournal.checkpoint(operationId, "prepared", "prepared", {
        rows: record.rows.map(entry => entry.sourceKey === row.sourceKey ? { ...entry, sourceDebitStarted: true } : entry)
      }));
    }
    for (const id of [...expected.keys()].reverse()) {
      verifySource(true);
      const item = sourceActor.items.get(id);
      if (!item) continue;
      try { await this.#awaitSourceDepletionAuthority(() => item.delete()); }
      catch (error) { if (sourceActor.items.get(id)) throw error; }
    }
    this.#assertSourceDepletionAuthority();
    if ([...expected.keys()].some(id => sourceActor.items.get(id))) throw this.#simpleTransferError("graph-manual-review", "Не подтверждено удаление исходного содержимого.");
  }

}


import { getMechanizedClothingBonuses } from "./mechanized-clothing.js?v=1.5.29";
