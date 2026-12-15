import { isInventoryMaterialItemData, readInventoryItemQuantity, withInventoryItemQuantity } from "./inventory-material-quantity.js?v=1.4.377";
import { MODULE_ID } from "../constants.js";
import { storageRowsCanStack } from "./storage-row-stacking.js?v=1.4.396";
import { normalizeLootgenForm } from "./lootgen-generator.js?v=1.4.396";
import {
  markDurabilityBroken,
  markDurabilityIntact
} from "./durability-rules.js?v=1.4.195-storage-row-broken";
import {
  CORPSE_MATERIALIZATION_VERSION,
  isDeadNpcStorageTarget
} from "./storage-corpse-target.js?v=1.5.19";
import {
  buildStorageContainerSnapshot,
  collectStorageContainerIds,
  isStorageContainerRow,
  isStorageJournalRow,
  resolveStorageContainerPath,
  updateStorageContainerPath
} from "./storage-container-snapshot.js?v=1.4.396";
import {
  normalizeStorageTriggerState,
  validateStorageTriggerDefinitions
} from "./storage-trigger-service.js?v=1.4.197-door-trigger-target";

export const STORAGE_ACTOR_FLAG = "storage";
export const STORAGE_TOKEN_FLAG = "storage";
export const STORAGE_UPDATED_HOOK = `${MODULE_ID}.storageUpdated`;
const STORAGE_VERSION = 1;
const STORAGE_STATES = new Set(["unopened", "opened", "empty"]);
export const STORAGE_TEXTURE_MODES = Object.freeze(["unopened", "opened", "empty"]);
const STORAGE_TEXTURE_MODE_SET = new Set(STORAGE_TEXTURE_MODES);
export const STORAGE_COIN_DENOMINATIONS = Object.freeze(["pp", "gp", "sp", "cp"]);
const STORAGE_COIN_DENOMINATION_SET = new Set(STORAGE_COIN_DENOMINATIONS);
const COIN_KEYS = STORAGE_COIN_DENOMINATIONS;
const STORAGE_KINDS = new Set(["chest", "bag", "pile"]);
const STORAGE_DEPOSIT_PRESENTATIONS = new Set(["gameplay", "administrative"]);
const MAX_PENDING_BULK_CLAIM_MUTATIONS = 100;
const MAX_COMPLETE_BULK_CLAIM_MUTATIONS = 100;
const NIGHT_GOGGLES_ICON = "modules/rebreya-main/templates/icons/Magic%20Items/%D0%9D%D0%BE%D1%87%D0%BD%D1%8B%D0%B5%20%D0%BE%D1%87%D0%BA%D0%B8.webp";

export function readStorageCoinDenomination(item) {
  const flag = typeof item?.getFlag === "function"
    ? item.getFlag(MODULE_ID, "storageCoinTemplate")
    : item?.flags?.[MODULE_ID]?.storageCoinTemplate;
  if (flag?.version !== 1) return null;
  const denomination = String(flag?.denomination ?? "").trim().toLowerCase();
  return STORAGE_COIN_DENOMINATION_SET.has(denomination) ? denomination : null;
}

export function storageCoinRowDenomination(rowId) {
  const match = /^__coins:(pp|gp|sp|cp)$/u.exec(String(rowId ?? ""));
  return match?.[1] ?? null;
}

export function pendingStorageCoinTransfer(state) {
  return state?.bulkClaimMutations?.find(entry => entry.status === "pending" && entry.mutationKey.startsWith("coin-transfer:")) ?? null;
}

export function assertStorageCoinTransferAvailable(state, mutationKey = "") {
  const pending = pendingStorageCoinTransfer(state);
  if (pending && pending.mutationKey !== `coin-transfer:${mutationKey}`) {
    throw new Error("Перенос монет не завершён. Повторите исходный перенос перед другой выдачей монет.");
  }
}

export function buildStorageCoinRow(state, rowId) {
  const denomination = storageCoinRowDenomination(rowId);
  if (!denomination || state?.coinsClaimed === true) return null;
  const quantity = Number(state?.manualCoins?.[denomination] ?? 0) + Number(state?.generatedCoins?.[denomination] ?? 0);
  if (!Number.isSafeInteger(quantity) || quantity <= 0) return null;
  const sources = { pp: ["platinovaya-moneta", "Платиновая монета"], gp: ["zolotaya-moneta", "Золотая монета"], sp: ["serebryannaya-moneta", "Серебряная монета"], cp: ["mednaya-moneta", "Медная монета"] };
  const [sourceId, name] = sources[denomination];
  const img = `modules/${MODULE_ID}/assets/top-down/items/gear/${sourceId}.webp`;
  return { rowId, rowKind: "item", sourceType: "gear", sourceId, name, img, quantity, denomination,
    itemData: { name, img, type: "loot", system: { quantity }, flags: { [MODULE_ID]: {
      managed: true, sourceType: "gear", gearId: sourceId,
      storageCoinTemplate: { version: 1, denomination }
    } } }
  };
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function addManualCoinsChecked(left, right) {
  const merged = mergeCoins(left, right);
  if (Object.values(merged).some(value => !Number.isSafeInteger(value))) {
    throw new Error("Coin balance exceeds safe integer range.");
  }
  return merged;
}

export function splitLegacyCoinRows(rows, claimedRowIds) {
  const claimed = new Set(claimedRowIds ?? []);
  const keptRows = [];
  let convertedCoins = normalizeCoins({});
  let convertedRows = 0;
  const removedRowIds = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const denomination = readStorageCoinDenomination(row?.itemData ?? row);
    if (!denomination) {
      keptRows.push(clone(row));
      continue;
    }
    const rowId = cleanId(row?.rowId);
    removedRowIds.push(rowId);
    convertedRows += 1;
    if (claimed.has(rowId)) continue;
    const quantity = Number(row?.quantity ?? row?.itemData?.system?.quantity);
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      throw new Error("Количество managed Coin Item в наземной куче должно быть положительным безопасным целым числом.");
    }
    convertedCoins = addManualCoinsChecked(convertedCoins, { [denomination]: quantity });
  }
  return { rows: keptRows, convertedCoins, convertedRows, removedRowIds };
}

export function migrateLegacyCoinRowsInState(state) {
  const claimedRowIds = state?.claimedRowIds ?? [];
  const manual = splitLegacyCoinRows(state?.manualRows, claimedRowIds);
  const generated = splitLegacyCoinRows(state?.generatedRows, claimedRowIds);
  const convertedRows = manual.convertedRows + generated.convertedRows;
  if (convertedRows === 0) return null;
  const convertedCoins = addManualCoinsChecked(manual.convertedCoins, generated.convertedCoins);
  const hasConvertedCoins = COIN_KEYS.some(key => convertedCoins[key] > 0);
  const discardClaimedBalances = hasConvertedCoins && state?.coinsClaimed === true;
  const removed = new Set([...manual.removedRowIds, ...generated.removedRowIds].filter(Boolean));
  return {
    state: {
      ...state,
      manualRows: manual.rows,
      generatedRows: generated.rows,
      claimedRowIds: claimedRowIds.filter((rowId) => !removed.has(cleanId(rowId))),
      manualCoins: addManualCoinsChecked(discardClaimedBalances ? {} : state?.manualCoins, convertedCoins),
      generatedCoins: discardClaimedBalances ? normalizeCoins({}) : state?.generatedCoins,
      coinsClaimed: hasConvertedCoins ? false : state?.coinsClaimed
    },
    convertedRows
  };
}

export function migrateSyntheticCoinPileRowsInState(state) {
  if ((state?.bulkClaimMutations ?? []).some(entry => entry.status === "pending")) return null;
  const claimed = new Set(state?.claimedRowIds ?? []);
  const removed = new Set();
  let coins = normalizeCoins({});
  const keep = row => {
    const snapshot = row?.container;
    const nested = snapshot?.state;
    const presentation = snapshot?.presentation ?? {};
    const texture = String(presentation.tokenData?.texture?.src ?? "");
    if (row?.sourceType !== "container" || snapshot?.storageKind !== "pile" || nested?.state !== "opened"
      || presentation.itemIdentity || presentation.itemData || presentation.itemSystem
      || row.composition || nested.lootgenComposition
      || [...(nested.manualRows ?? []), ...(nested.generatedRows ?? [])].length
      || (nested.bulkClaimMutations ?? []).some(entry => entry.status === "pending")
      || Object.values(nested.triggers?.chainsByEvent ?? {}).some(chains => chains.length)
      || Object.keys(nested.triggers?.variables ?? {}).length
      || Object.values(nested.triggers?.executionState ?? {}).some(value => Object.keys(value ?? {}).length)
      || !/^modules\/rebreya-main\/(?:assets\/top-down\/items\/coins\/(?:pp|gp|sp|cp)-(?:\d{2}|pile)\.webp|assets\/storage\/piles\/coins\.png)$/u.test(texture)) return true;
    removed.add(cleanId(row.rowId));
    if (!claimed.has(row.rowId) && nested.coinsClaimed !== true) {
      for (const balance of [nested.manualCoins, nested.generatedCoins]) {
        if (Object.values(balance ?? {}).some(amount => !Number.isSafeInteger(amount) || amount < 0)) {
          throw new Error("Некорректный баланс монет вложенной кучи.");
        }
        coins = addManualCoinsChecked(coins, balance);
      }
    }
    return false;
  };
  const manualRows = (state?.manualRows ?? []).filter(keep);
  const generatedRows = (state?.generatedRows ?? []).filter(keep);
  if (!removed.size) return null;
  const credited = COIN_KEYS.some(key => coins[key] > 0);
  const discardClaimed = credited && state.coinsClaimed === true;
  const manualCoins = addManualCoinsChecked(discardClaimed ? {} : state.manualCoins, coins);
  const generatedCoins = discardClaimed ? normalizeCoins({}) : clone(state.generatedCoins);
  addManualCoinsChecked(manualCoins, generatedCoins);
  return {
    convertedRows: removed.size,
    state: {
      ...clone(state), manualRows: clone(manualRows), generatedRows: clone(generatedRows),
      claimedRowIds: (state.claimedRowIds ?? []).filter(id => !removed.has(id)),
      manualCoins,
      generatedCoins,
      coinsClaimed: credited ? false : state.coinsClaimed
    }
  };
}

function cleanName(value, fallback = "Хранилище") {
  const name = String(value ?? "").trim().replace(/\s+/gu, " ");
  return name || fallback;
}

function resolveDocument(token) {
  return token?.document ?? token ?? null;
}

function readFlag(document, key) {
  if (typeof document?.getFlag === "function") {
    return document.getFlag(MODULE_ID, key);
  }
  return document?.flags?.[MODULE_ID]?.[key];
}

function cleanId(value) {
  return String(value ?? "").trim();
}

function normalizeStorageItemIcon(value) {
  const path = cleanId(value).replace(/\\/gu, "/");
  return path.toLowerCase().endsWith("goggles-of-night.webp")
    ? NIGHT_GOGGLES_ICON
    : path;
}

function storageKindForDocument(document, stored = null) {
  const explicit = cleanId(stored?.storageKind);
  if (STORAGE_KINDS.has(explicit)) return explicit;
  return readFlag(document, "groundPile")?.enabled === true ? "pile" : "chest";
}

function storageContainerIdForDocument(document, stored = null) {
  const explicit = cleanId(stored?.containerId);
  if (explicit) return explicit;
  const identity = cleanId(document?.uuid ?? document?.id);
  return identity ? `scene-storage:${identity}` : `scene-storage:${createDepositRowId()}`;
}

function normalizeRows(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => row && typeof row === "object")
    .map((row) => {
      const normalized = clone(row);
      if (isStorageJournalRow(normalized)) {
        normalized.sourceDocumentName = cleanId(normalized.sourceDocumentName) === "JournalEntryPage"
          ? "JournalEntryPage"
          : "JournalEntry";
      }
      if (Object.hasOwn(normalized, "img")) {
        normalized.img = normalizeStorageItemIcon(normalized.img);
      }
      if (normalized.itemData && typeof normalized.itemData === "object" && Object.hasOwn(normalized.itemData, "img")) {
        normalized.itemData.img = normalizeStorageItemIcon(normalized.itemData.img);
      }
      return normalized;
    });
}

function normalizeCoins(coins) {
  const result = {};
  for (const key of COIN_KEYS) {
    const amount = Number(coins?.[key] ?? 0);
    result[key] = Number.isFinite(amount) ? Math.max(0, Math.trunc(amount)) : 0;
  }
  return result;
}

function mergeCoins(...sources) {
  return sources.reduce((total, source) => {
    const coins = normalizeCoins(source);
    for (const key of COIN_KEYS) {
      total[key] += coins[key];
    }
    return total;
  }, normalizeCoins());
}

function normalizeTemplate(template) {
  if (!template || typeof template !== "object") {
    return null;
  }
  const name = String(template.name ?? "").trim();
  if (!name || !template.form || typeof template.form !== "object" || Array.isArray(template.form)) return null;
  const form = normalizeLootgenForm(template.form);
  if (template.version === 2) {
    const sourceUuid = String(template.sourceUuid ?? "").trim();
    const assignedAt = Number(template.assignedAt);
    if (!sourceUuid || !Number.isSafeInteger(assignedAt) || assignedAt < 0) return null;
    return {
      version: 2,
      name,
      img: String(template.img ?? "").trim(),
      form,
      sourceUuid,
      assignedAt
    };
  }
  return { name, form };
}

function visibleRows(state) {
  return [
    ...normalizeRows(state.manualRows),
    ...normalizeRows(state.generatedRows)
  ];
}

function normalizeClaimedRowIds(value) {
  return Array.from(new Set((Array.isArray(value) ? value : [])
    .map((rowId) => String(rowId ?? "").trim())
    .filter(Boolean)));
}

function normalizeRowClaimMutations(value) {
  const byMutationId = new Map();
  for (const entry of Array.isArray(value) ? value : []) {
    const mutationId = cleanId(entry?.mutationId);
    const rowId = cleanId(entry?.rowId);
    const quantity = Number(entry?.quantity);
    if (!mutationId || !rowId || !Number.isFinite(quantity) || quantity <= 0 || quantity > 1e9 || Number(quantity.toFixed(12)) !== quantity) continue;
    byMutationId.set(mutationId, { mutationId, rowId, quantity });
  }
  return Array.from(byMutationId.values());
}

function normalizeReadJournalRowIds(value, rows) {
  const journalRowIds = new Set(rows
    .filter((row) => row?.rowKind === "journal" && cleanId(row?.sourceId))
    .map((row) => cleanId(row?.rowId))
    .filter(Boolean));
  return Array.from(new Set((Array.isArray(value) ? value : [])
    .map(cleanId)
    .filter((rowId) => journalRowIds.has(rowId))));
}

function normalizeTextures(value) {
  if (!value || typeof value !== "object") return null;
  const textures = Object.fromEntries(STORAGE_TEXTURE_MODES.map((mode) => [
    mode,
    String(value[mode] ?? "").trim()
  ]));
  return STORAGE_TEXTURE_MODES.every((mode) => textures[mode]) ? textures : null;
}

function normalizeCorpseMaterialization(value) {
  if (!value || typeof value !== "object") return null;
  const sourceActorUuid = cleanId(value.sourceActorUuid);
  const sourceActorId = cleanId(value.sourceActorId);
  if (value.version !== CORPSE_MATERIALIZATION_VERSION
    || value.status !== "complete"
    || !sourceActorUuid
    || !sourceActorId) {
    return null;
  }
  return {
    version: CORPSE_MATERIALIZATION_VERSION,
    status: "complete",
    sourceActorUuid,
    sourceActorId
  };
}

function normalizeBulkClaimMutations(value) {
  const pending = [];
  const complete = [];
  const seen = new Set();
  for (const entry of Array.isArray(value) ? value : []) {
    const mutationKey = cleanId(entry?.mutationKey);
    const fingerprint = cleanId(entry?.fingerprint);
    const status = entry?.status === "complete" ? "complete" : "pending";
    if (!mutationKey || mutationKey.length > 2048
      || !fingerprint || fingerprint.length > 8192
      || seen.has(mutationKey)) {
      continue;
    }
    seen.add(mutationKey);
    (status === "complete" ? complete : pending).push({ mutationKey, fingerprint, status });
  }
  return [
    ...pending.slice(-MAX_PENDING_BULK_CLAIM_MUTATIONS),
    ...complete.slice(-MAX_COMPLETE_BULK_CLAIM_MUTATIONS)
  ];
}

function bulkClaimMutationConflict(message) {
  const error = new Error(message);
  error.code = "STORAGE_MUTATION_CONFLICT";
  return error;
}

function hasUnclaimedContent(state) {
  const rows = visibleRows(state);
  const hasRows = rows.some((row, index) => !state.claimedRowIds.includes(String(row.rowId ?? index)));
  const coins = mergeCoins(state.manualCoins, state.generatedCoins);
  const hasCoins = !state.coinsClaimed && COIN_KEYS.some((key) => coins[key] > 0);
  return hasRows || hasCoins;
}

function hasUnclaimedManualContent(state) {
  const hasRows = normalizeRows(state.manualRows)
    .some((row, index) => !state.claimedRowIds.includes(String(row.rowId ?? index)));
  const coins = normalizeCoins(state.manualCoins);
  const hasCoins = !state.coinsClaimed && COIN_KEYS.some((key) => coins[key] > 0);
  return hasRows || hasCoins;
}

function requirePositiveQuantity(value, itemData = null) {
  const quantity = Number(value);
  if (isInventoryMaterialItemData(itemData) ? !Number.isFinite(quantity) || quantity <= 0 || quantity > 1e9 || Number(quantity.toFixed(12)) !== quantity : !Number.isSafeInteger(quantity) || quantity < 1) {
    throw new Error("Количество должно быть целым числом не меньше 1.");
  }
  return quantity;
}

function cleanStackKey(value) {
  return String(value ?? "").trim();
}

function storageRowStackKey(row) {
  return cleanStackKey(row?.stackKey ?? row?.sourceId);
}

function setStorageRowQuantity(row, quantity) {
  const next = clone(row) ?? {};
  next.quantity = quantity;
  next.itemData ??= {};
  next.itemData.system ??= {};
  next.itemData = withInventoryItemQuantity(next.itemData, quantity);
  return next;
}

function createDepositRowId() {
  const random = globalThis.foundry?.utils?.randomID?.()
    ?? globalThis.crypto?.randomUUID?.()
    ?? Math.random().toString(36).slice(2);
  return `deposit-${random}`;
}

function mergeDepositIntoRows(rows, claimedRowIds, row, stackKey, quantity) {
  const nextRows = normalizeRows(rows);
  const index = stackKey
    ? nextRows.findIndex((entry) => (
        !claimedRowIds.has(String(entry?.rowId ?? "").trim())
        && storageRowStackKey(entry) === stackKey
        && storageRowsCanStack(entry, row)
      ))
    : -1;
  if (index < 0) return { rows: nextRows, merged: false, rowId: "" };

  const currentQuantity = requirePositiveQuantity(
    nextRows[index]?.quantity ?? readInventoryItemQuantity(nextRows[index]?.itemData), nextRows[index]?.itemData
  );
  nextRows[index] = setStorageRowQuantity(nextRows[index], Number((currentQuantity + quantity).toFixed(12)));
  return {
    rows: nextRows,
    merged: true,
    rowId: String(nextRows[index].rowId ?? "").trim()
  };
}

export function buildStorageTokenState(input = {}) {
  const source = input && typeof input === "object" ? input : {};
  const state = STORAGE_STATES.has(source.state) ? source.state : "unopened";
  const textures = normalizeTextures(source.textures);
  const displayMode = textures && STORAGE_TEXTURE_MODE_SET.has(source.displayMode)
    ? source.displayMode
    : state;
  const manualRows = normalizeRows(source.manualRows);
  const generatedRows = normalizeRows(source.generatedRows);
  return {
    version: STORAGE_VERSION,
    containerId: cleanId(source.containerId),
    storageKind: STORAGE_KINDS.has(cleanId(source.storageKind)) ? cleanId(source.storageKind) : "chest",
    baseName: cleanName(source.baseName),
    template: normalizeTemplate(source.template),
    mixGeneratedLoot: source.mixGeneratedLoot === true,
    manualRows,
    manualCoins: normalizeCoins(source.manualCoins),
    generatedRows,
    generatedCoins: normalizeCoins(source.generatedCoins),
    claimedRowIds: normalizeClaimedRowIds(source.claimedRowIds),
    rowClaimMutations: normalizeRowClaimMutations(source.rowClaimMutations),
    readJournalRowIds: normalizeReadJournalRowIds(source.readJournalRowIds, [...manualRows, ...generatedRows]),
    coinsClaimed: source.coinsClaimed === true,
    corpseMaterialization: normalizeCorpseMaterialization(source.corpseMaterialization),
    ...(cleanId(source.corpseHarvestReceipt) ? { corpseHarvestReceipt: cleanId(source.corpseHarvestReceipt) } : {}),
    bulkClaimMutations: normalizeBulkClaimMutations(source.bulkClaimMutations),
    triggers: normalizeStorageTriggerState(source.triggers),
    state,
    textures,
    displayMode
  };
}

export function isStorageActor(actor) {
  const data = readFlag(actor, STORAGE_ACTOR_FLAG);
  return data?.enabled === true;
}

export function readStorageState(token) {
  const document = resolveDocument(token);
  const stored = readFlag(document, STORAGE_TOKEN_FLAG);
  return buildStorageTokenState({
    containerId: storageContainerIdForDocument(document, stored),
    storageKind: storageKindForDocument(document, stored),
    baseName: stored?.baseName ?? document?.name ?? token?.name,
    ...stored
  });
}

function storageSnapshotForToken(token) {
  const document = resolveDocument(token);
  const state = readStorageState(token);
  const texturePath = cleanId(state.textures?.[state.displayMode] ?? document?.texture?.src ?? token?.texture?.src);
  return buildStorageContainerSnapshot({
    containerId: state.containerId,
    storageKind: state.storageKind,
    name: state.baseName,
    img: texturePath,
    state,
    presentation: {
      tokenName: cleanId(document?.name ?? token?.name),
      texture: texturePath,
      width: Number(document?.width ?? token?.width) || 1,
      height: Number(document?.height ?? token?.height) || 1
    }
  });
}

function normalizeStoragePath(path) {
  return (Array.isArray(path) ? path : []).map(cleanId).filter(Boolean);
}

export function readStorageStateAtPath(token, path = []) {
  const normalizedPath = normalizeStoragePath(path);
  if (!normalizedPath.length) return readStorageState(token);
  const nested = resolveStorageContainerPath(storageSnapshotForToken(token), normalizedPath);
  if (!nested) throw new Error("Вложенный контейнер по указанному пути не найден.");
  return buildStorageTokenState({
    ...nested.state,
    containerId: nested.containerId,
    storageKind: nested.storageKind,
    baseName: nested.state?.baseName ?? nested.name
  });
}

export function deriveStorageDisplayName(state = {}) {
  const normalized = buildStorageTokenState(state);
  return normalized.state === "empty"
    ? normalized.baseName + " (пусто)"
    : normalized.baseName;
}

export class StorageService {
  constructor({
    generate = async () => ({ rows: [], coins: {} }),
    getOrBuildDurability = async () => null,
    materializeFirstOpen = async () => null,
    repairCorpseRows = (_token, state) => state.generatedRows,
    onGeneratedOpen = async () => {},
    prepareRows = async (rows) => rows,
    random = Math.random,
    logger = console
  } = {}) {
    if (typeof generate !== "function") {
      throw new TypeError("StorageService requires a generate function.");
    }
    if (typeof materializeFirstOpen !== "function") {
      throw new TypeError("StorageService requires a first-open materializer function.");
    }
    if (typeof getOrBuildDurability !== "function") {
      throw new TypeError("StorageService requires a durability builder function.");
    }
    this.generate = generate;
    this.prepareRows = prepareRows;
    this.random = random;
    this.getOrBuildDurability = getOrBuildDurability;
    this.materializeFirstOpen = materializeFirstOpen;
    this.repairCorpseRows = repairCorpseRows;
    this.onGeneratedOpen = typeof onGeneratedOpen === "function" ? onGeneratedOpen : async () => {};
    this.logger = logger;
    this.openTasks = new Map();
  }

  #scopedToken(token, path = []) {
    const normalizedPath = normalizeStoragePath(path);
    if (!normalizedPath.length) return token;
    const root = resolveDocument(token);
    const rootSnapshot = storageSnapshotForToken(root);
    const nested = resolveStorageContainerPath(rootSnapshot, normalizedPath);
    if (!nested) throw new Error("Вложенный контейнер по указанному пути не найден.");
    const service = this;
    return {
      id: `${cleanId(root?.id)}:${normalizedPath.join("/")}`,
      uuid: `${cleanId(root?.uuid)}#${normalizedPath.join("/")}`,
      name: nested.name,
      actor: root?.actor,
      __storageRoot: root,
      __storagePath: normalizedPath,
      getFlag(scope, key) {
        if (scope === MODULE_ID && key === STORAGE_TOKEN_FLAG) {
          return {
            ...clone(nested.state),
            containerId: nested.containerId,
            storageKind: nested.storageKind
          };
        }
        return undefined;
      },
      async update(patch = {}) {
        const nextState = buildStorageTokenState(
          patch[`flags.${MODULE_ID}.${STORAGE_TOKEN_FLAG}`] ?? nested.state
        );
        const nextRoot = updateStorageContainerPath(rootSnapshot, normalizedPath, (current) => ({
          ...current,
          name: nextState.baseName,
          img: cleanId(nextState.textures?.[nextState.displayMode] ?? current.img),
          state: nextState,
          presentation: {
            ...(clone(current.presentation) ?? {}),
            texture: cleanId(nextState.textures?.[nextState.displayMode] ?? current.presentation?.texture ?? current.img)
          }
        }));
        await root.update({
          [`flags.${MODULE_ID}.${STORAGE_TOKEN_FLAG}`]: nextRoot.state
        });
        globalThis.Hooks?.callAll?.(STORAGE_UPDATED_HOOK, root, clone(nextRoot.state));
        return service.#scopedToken(root, normalizedPath);
      }
    };
  }

  async #prepareNarrativeRows(state) {
    const options = { claimedRowIds: state.claimedRowIds ?? [] };
    return { ...state,
      manualRows: await this.prepareRows(state.manualRows ?? [], options),
      generatedRows: await this.prepareRows(state.generatedRows ?? [], options)
    };
  }

  async #write(token, state) {
    state = migrateLegacyCoinRowsInState(state)?.state ?? state;
    state = await this.#prepareNarrativeRows(state);
    const document = resolveDocument(token);
    if (typeof document?.update !== "function") {
      throw new TypeError("Storage token must support update.");
    }
    const normalized = buildStorageTokenState({
      ...state,
      containerId: cleanId(state?.containerId) || storageContainerIdForDocument(document, state),
      storageKind: storageKindForDocument(document, state)
    });
    const patch = {
      ["flags." + MODULE_ID + "." + STORAGE_TOKEN_FLAG]: normalized,
      name: deriveStorageDisplayName(normalized)
    };
    const texturePath = normalized.textures?.[normalized.displayMode];
    if (texturePath) {
      patch["texture.src"] = texturePath;
    }
    await document.update(patch);
    if (!document?.__storageRoot) {
      globalThis.Hooks?.callAll?.(STORAGE_UPDATED_HOOK, document, clone(normalized));
    }
    return clone(normalized);
  }

  async writeCorpseHarvest(token, receipt, rows = []) {
    if (!isDeadNpcStorageTarget(token)) throw new Error("Тело больше нельзя разделать.");
    const current = readStorageState(token);
    if (current.corpseHarvestReceipt === receipt) return current;
    const state = rows.length ? "opened" : current.state;
    return this.#write(token, { ...current, corpseHarvestReceipt: receipt,
      generatedRows: [...current.generatedRows, ...rows], state,
      displayMode: rows.length ? state : current.displayMode });
  }

  async configure(token, config = {}, { path = [] } = {}) {
    token = this.#scopedToken(token, path);
    const current = readStorageState(token);
    const source = config && typeof config === "object" ? config : {};
    if (source.template !== undefined && source.template !== null && !normalizeTemplate(source.template)) {
      throw new Error("Некорректный снимок шаблона Lootgen.");
    }
    return this.#write(token, {
      ...current,
      ...source,
      template: source.template === undefined ? current.template : source.template,
      manualRows: source.manualRows === undefined ? current.manualRows : source.manualRows,
      manualCoins: source.manualCoins === undefined ? current.manualCoins : source.manualCoins,
      generatedRows: source.generatedRows === undefined ? current.generatedRows : source.generatedRows,
      generatedCoins: source.generatedCoins === undefined ? current.generatedCoins : source.generatedCoins
    });
  }

  async saveTriggerDefinitions(token, definitions = {}, expectedRevision = 0, { path = [] } = {}) {
    token = this.#scopedToken(token, path);
    const current = readStorageState(token);
    const revision = Number(expectedRevision);
    if (!Number.isSafeInteger(revision) || revision !== current.triggers.revision) {
      throw new Error("Конфигурация триггеров уже изменена: revision conflict.");
    }
    const candidate = normalizeStorageTriggerState({
      ...current.triggers,
      chainsByEvent: definitions?.chainsByEvent,
      revision: revision + 1
    });
    const opaqueCounts = new Map();
    for (const event of Object.keys(current.triggers.chainsByEvent)) {
      for (const chain of current.triggers.chainsByEvent[event]) {
        if (chain?.unsupported !== true) continue;
        const key = `${event}:${JSON.stringify(chain.definition)}`;
        opaqueCounts.set(key, (opaqueCounts.get(key) ?? 0) + 1);
      }
    }
    const changedOpaque = [];
    for (const event of Object.keys(candidate.chainsByEvent)) {
      for (const chain of candidate.chainsByEvent[event]) {
        if (chain?.unsupported !== true) continue;
        const key = `${event}:${JSON.stringify(chain.definition)}`;
        const remaining = opaqueCounts.get(key) ?? 0;
        if (remaining > 0) opaqueCounts.set(key, remaining - 1);
        else changedOpaque.push({ code: "unsupported-step", event, chainId: String(chain.definition?.id ?? "") });
      }
    }
    const issues = validateStorageTriggerDefinitions(candidate)
      .filter((entry) => entry.code !== "unsupported-step")
      .concat(changedOpaque);
    if (issues.length) {
      const error = new Error("Конфигурация триггеров содержит ошибки.");
      error.code = "STORAGE_TRIGGER_VALIDATION";
      error.issues = clone(issues);
      throw error;
    }
    return this.#write(token, { ...current, triggers: candidate });
  }

  async updateTriggerRuntime(token, mutate, { path = [] } = {}) {
    if (typeof mutate !== "function") throw new TypeError("Trigger runtime mutation must be a function.");
    token = this.#scopedToken(token, path);
    const current = readStorageState(token);
    const draft = clone(current.triggers);
    await mutate(draft);
    const next = normalizeStorageTriggerState({
      ...draft,
      revision: current.triggers.revision,
      chainsByEvent: current.triggers.chainsByEvent
    });
    return this.#write(token, { ...current, triggers: next });
  }

  async resetTriggerExecutions(token, { path = [] } = {}) {
    return this.updateTriggerRuntime(token, (draft) => {
      draft.executionState = { onceGlobal: {}, oncePerCharacter: {}, runs: {} };
    }, { path });
  }

  async markJournalRead(token, rowId, { path = [] } = {}) {
    token = this.#scopedToken(token, path);
    const current = readStorageState(token);
    const identity = cleanId(rowId);
    const row = visibleRows(current).find((entry) => (
      cleanId(entry?.rowId) === identity
      && entry?.rowKind === "journal"
      && cleanId(entry?.sourceId)
    ));
    if (!row || current.claimedRowIds.includes(identity)) {
      throw new Error("Запись журнала недоступна.");
    }
    if (current.readJournalRowIds.includes(identity)) {
      return { changed: false, rowId: identity, state: clone(current) };
    }
    const state = await this.#write(token, {
      ...current,
      readJournalRowIds: [...current.readJournalRowIds, identity]
    });
    return { changed: true, rowId: identity, state };
  }

  async bindBulkClaimMutation(token, mutationKey, fingerprint, { path = [] } = {}) {
    token = this.#scopedToken(token, path);
    const current = readStorageState(token);
    const key = cleanId(mutationKey);
    const requestFingerprint = cleanId(fingerprint);
    if (!key || !requestFingerprint) {
      throw new Error("Для массовой выдачи нужны mutation key и fingerprint запроса.");
    }
    const existing = current.bulkClaimMutations.find((entry) => entry.mutationKey === key) ?? null;
    if (existing) {
      if (existing.fingerprint !== requestFingerprint) {
        throw bulkClaimMutationConflict("Один mutationId нельзя повторно использовать с другими параметрами операции.");
      }
      return { changed: false, binding: clone(existing), state: clone(current) };
    }
    const pendingCount = current.bulkClaimMutations.filter((entry) => entry.status === "pending").length;
    if (pendingCount >= MAX_PENDING_BULK_CLAIM_MUTATIONS) {
      throw new Error("Слишком много незавершённых массовых выдач для этого хранилища.");
    }
    const binding = { mutationKey: key, fingerprint: requestFingerprint, status: "pending" };
    const state = await this.#write(token, {
      ...current,
      bulkClaimMutations: [...current.bulkClaimMutations, binding]
    });
    return { changed: true, binding, state };
  }

  async completeBulkClaimMutation(token, mutationKey, fingerprint, { path = [] } = {}) {
    token = this.#scopedToken(token, path);
    const current = readStorageState(token);
    const key = cleanId(mutationKey);
    const requestFingerprint = cleanId(fingerprint);
    const existing = current.bulkClaimMutations.find((entry) => entry.mutationKey === key) ?? null;
    if (!existing || existing.fingerprint !== requestFingerprint) {
      throw bulkClaimMutationConflict("Привязка массовой выдачи недоступна или не соответствует запросу.");
    }
    if (existing.status === "complete") {
      return { changed: false, binding: clone(existing), state: clone(current) };
    }
    const bindings = [
      ...current.bulkClaimMutations.filter((entry) => entry.mutationKey !== key),
      { ...existing, status: "complete" }
    ];
    const state = await this.#write(token, {
      ...current,
      bulkClaimMutations: bindings
    });
    return {
      changed: true,
      binding: clone(state.bulkClaimMutations.find((entry) => entry.mutationKey === key)),
      state
    };
  }

  async open(token, context = {}) {
    token = this.#scopedToken(token, context?.path);
    const document = resolveDocument(token);
    const tokenId = String(document?.uuid ?? document?.id ?? token?.id ?? "");
    if (this.openTasks.has(tokenId)) {
      return this.openTasks.get(tokenId);
    }

    const task = this.#openOnce(token, context).finally(() => {
      this.openTasks.delete(tokenId);
    });
    this.openTasks.set(tokenId, task);
    return task;
  }

  async #openOnce(token, context) {
    let current = readStorageState(token);
    const prepared = await this.#prepareNarrativeRows(current);
    if (JSON.stringify(prepared) !== JSON.stringify(current)) current = await this.#write(token, prepared);
    const wrappers = migrateSyntheticCoinPileRowsInState(current);
    if (wrappers) current = await this.#write(token, wrappers.state);
    const migrated = migrateLegacyCoinRowsInState(current);
    if (migrated) current = await this.#write(token, migrated.state);
    const document = resolveDocument(token);
    if (!document?.__storageRoot && current.corpseMaterialization?.status === "complete" && isDeadNpcStorageTarget(document)) {
      const generatedRows = await this.repairCorpseRows(document, current);
      if (generatedRows !== current.generatedRows) current = await this.#write(token, { ...current, generatedRows });
    }
    if (current.corpseMaterialization?.status === "complete" || current.state !== "unopened") {
      return {
        generatedNow: false,
        state: clone(current),
        rows: visibleRows(current),
        coins: mergeCoins(current.manualCoins, current.generatedCoins),
        context: clone(context)
      };
    }

    const materialized = document?.__storageRoot
      ? null
      : await this.materializeFirstOpen({
          token: document,
          state: clone(current),
          context: clone(context)
        });
    let generated = materialized;
    let generatedNow = false;
    let corpseMaterialization = null;
    let state = "opened";
    if (materialized) {
      generatedNow = true;
      if (!isDeadNpcStorageTarget(document)) {
        throw new Error("Corpse target is no longer eligible for materialization.");
      }
      corpseMaterialization = normalizeCorpseMaterialization(materialized.corpseMaterialization);
      if (!corpseMaterialization) {
        throw new Error("Corpse materialization did not provide a valid complete marker.");
      }
      const candidate = buildStorageTokenState({
        ...current,
        generatedRows: materialized.rows,
        generatedCoins: materialized.coins,
        corpseMaterialization,
        state: "opened"
      });
      state = hasUnclaimedContent(candidate) ? "opened" : "empty";
    }
    else if (hasUnclaimedManualContent(current) && current.mixGeneratedLoot !== true) {
      generated = { rows: [], coins: {} };
    }
    else if (!current.template) {
      const sample = Math.max(0, Math.min(0.9999999999999999, Number(this.random()) || 0));
      const value = 500 + Math.floor(sample * 1001);
      generated = { rows: [], coins: { pp: 0, gp: Math.floor(value / 100), sp: Math.floor(value % 100 / 10), cp: value % 10 } };
      generatedNow = true;
    }
    else {
      generated = await this.generate(current.template?.form ?? normalizeLootgenForm({}), {
        token: document,
        state: clone(current),
        context: clone(context)
      });
      generatedNow = true;
    }
    const next = await this.#write(token, {
      ...current,
      generatedRows: generated?.rows,
      generatedCoins: generated?.coins,
      corpseMaterialization,
      state,
      displayMode: state
    });
    try {
      await this.onGeneratedOpen({ token: resolveDocument(token), state: clone(next), context: clone(context) });
    }
    catch (error) {
      this.logger?.warn?.(`${MODULE_ID} | Storage opened callback failed.`, error);
    }
    return {
      generatedNow,
      state: next,
      rows: visibleRows(next),
      coins: mergeCoins(next.manualCoins, next.generatedCoins),
      context: clone(context)
    };
  }

  async claim(token, request = {}) {
    token = this.#scopedToken(token, request?.path);
    const current = readStorageState(token);
    if (current.state === "unopened") {
      throw new Error("Сначала откройте хранилище.");
    }

    if (request?.kind === "coins") {
      assertStorageCoinTransferAvailable(current, cleanId(request.mutationId));
      const wholeReceipt = request.mutationId && !request.denomination
        ? current.bulkClaimMutations.find(entry => entry.mutationKey === `coin-debit:${request.mutationId}`) : null;
      if (wholeReceipt) return { changed: true, coins: JSON.parse(wholeReceipt.fingerprint), state: clone(current) };
      const denomination = request.denomination;
      if (denomination !== undefined && !COIN_KEYS.includes(denomination)) {
        throw new Error("Некорректный номинал монет.");
      }
      const coins = mergeCoins(current.manualCoins, current.generatedCoins);
      const mutationId = cleanId(request.mutationId);
      const rowId = `__coins:${denomination}`;
      const previous = mutationId ? current.rowClaimMutations.find(entry => entry.mutationId === mutationId) : null;
      if (previous) {
        if (previous.rowId !== rowId || (request.quantity !== undefined && Number(request.quantity) !== previous.quantity)) {
          throw new Error("Один mutationId нельзя повторно использовать для другого списания монет.");
        }
        return { changed: true, coins: { ...normalizeCoins(), [denomination]: previous.quantity }, state: clone(current) };
      }
      if (denomination) for (const key of COIN_KEYS) if (key !== denomination) coins[key] = 0;
      const available = denomination ? coins[denomination] : 0;
      if (request.quantity !== undefined) {
        const quantity = Number(request.quantity);
        if (!denomination || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > available) {
          throw new Error("Некорректное количество монет для переноса.");
        }
        coins[denomination] = quantity;
      }
      if (current.coinsClaimed || !COIN_KEYS.some((key) => coins[key] > 0)) {
        return { changed: false, coins, state: clone(current) };
      }
      const remaining = denomination ? {
        manualCoins: { ...current.manualCoins, [denomination]: available - coins[denomination] },
        generatedCoins: { ...current.generatedCoins, [denomination]: 0 }
      } : {};
      const coinsClaimed = !denomination || !COIN_KEYS.some(key =>
        remaining.manualCoins[key] + remaining.generatedCoins[key] > 0);
      const nextState = hasUnclaimedContent({ ...current, ...remaining, coinsClaimed }) ? "opened" : "empty";
      const state = await this.#write(token, {
        ...current,
        ...remaining,
        rowClaimMutations: mutationId && denomination
          ? [...current.rowClaimMutations, { mutationId, rowId, quantity: coins[denomination] }]
          : current.rowClaimMutations,
        bulkClaimMutations: mutationId && !denomination
          ? [...current.bulkClaimMutations, { mutationKey: `coin-debit:${mutationId}`, fingerprint: JSON.stringify(coins), status: "complete" }]
          : current.bulkClaimMutations,
        coinsClaimed,
        state: nextState,
        displayMode: nextState === "empty" ? "empty" : current.displayMode
      });
      return { changed: true, coins, state };
    }

    const rowId = String(request?.rowId ?? "").trim();
    const mutationId = cleanId(request?.mutationId);
    const previousMutation = mutationId
      ? current.rowClaimMutations.find((entry) => entry.mutationId === mutationId) ?? null
      : null;
    if (previousMutation) {
      const requestedQuantity = request?.quantity === undefined
        ? previousMutation.quantity
        : Number(request.quantity);
      if (previousMutation.rowId !== rowId || previousMutation.quantity !== requestedQuantity) {
        const error = new Error("Один mutationId нельзя повторно использовать для другого списания из хранилища.");
        error.code = "STORAGE_MUTATION_CONFLICT";
        throw error;
      }
      return {
        changed: true,
        row: null,
        quantity: previousMutation.quantity,
        state: clone(current)
      };
    }
    const rows = visibleRows(current);
    const row = rows.find((entry, index) => String(entry.rowId ?? index) === rowId) ?? null;
    if (!row || current.claimedRowIds.includes(rowId)) {
      return { changed: false, row: null, state: clone(current) };
    }
    const available = isInventoryMaterialItemData(row.itemData) ? Number(row.quantity ?? readInventoryItemQuantity(row.itemData)) : Math.max(1, Math.trunc(Number(row.quantity ?? row.itemData?.system?.quantity ?? 1)) || 1);
    const quantity = request?.quantity === undefined
      ? available
      : Number(request.quantity);
    if ((isInventoryMaterialItemData(row.itemData) ? !Number.isFinite(quantity) || quantity <= 0 || Number(quantity.toFixed(12)) !== quantity : !Number.isSafeInteger(quantity) || quantity < 1) || quantity > available) {
      throw new Error("Количество должно быть целым числом от 1 до доступного остатка.");
    }

    const claimedRow = clone(row);
    claimedRow.quantity = quantity;
    claimedRow.itemData ??= {};
    claimedRow.itemData.system ??= {};
    claimedRow.itemData = withInventoryItemQuantity(claimedRow.itemData, quantity);

    if (quantity < available) {
      const remaining = Number((available - quantity).toFixed(12));
      const updateRows = (sourceRows) => normalizeRows(sourceRows).map((entry) => {
        if (String(entry?.rowId ?? "").trim() !== rowId) return entry;
        entry.quantity = remaining;
        entry.itemData ??= {};
        entry.itemData.system ??= {};
        entry.itemData = withInventoryItemQuantity(entry.itemData, remaining);
        return entry;
      });
      const state = await this.#write(token, {
        ...current,
        manualRows: updateRows(current.manualRows),
        generatedRows: updateRows(current.generatedRows),
        rowClaimMutations: mutationId
          ? [...current.rowClaimMutations, { mutationId, rowId, quantity }]
          : current.rowClaimMutations
      });
      return { changed: true, row: claimedRow, quantity, state };
    }

    const claimedRowIds = [...current.claimedRowIds, rowId];
    const nextState = hasUnclaimedContent({ ...current, claimedRowIds }) ? "opened" : "empty";
    const state = await this.#write(token, {
      ...current,
      claimedRowIds,
      rowClaimMutations: mutationId
        ? [...current.rowClaimMutations, { mutationId, rowId, quantity }]
        : current.rowClaimMutations,
      state: nextState,
      displayMode: nextState === "empty" ? "empty" : current.displayMode
    });
    return { changed: true, row: claimedRow, quantity, state };
  }

  async depositCoins(token, coins, { path = [], presentation = "gameplay", mutationKey = "", fingerprint = "" } = {}) {
    token = this.#scopedToken(token, path);
    const current = readStorageState(token);
    assertStorageCoinTransferAvailable(current, mutationKey.replace(/^coin-transfer:/u, ""));
    if (!STORAGE_DEPOSIT_PRESENTATIONS.has(presentation)) throw new Error("Неизвестный режим добавления монет.");
    if (!coins || Object.keys(coins).some(key => !COIN_KEYS.includes(key))
      || Object.values(coins).some(amount => !Number.isSafeInteger(amount) || amount < 0)
      || !Object.values(coins).some(amount => amount > 0)) throw new Error("Некорректное количество монет.");
    const previous = mutationKey && current.bulkClaimMutations.find(entry => entry.mutationKey === mutationKey);
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw bulkClaimMutationConflict("Coin deposit mutationId conflict.");
      return { changed: true, coins: clone(coins), state: current };
    }
    const nextPresentation = current.state === "unopened" || (presentation === "administrative" && current.state !== "opened")
      ? "unopened" : "opened";
    const manualCoins = addManualCoinsChecked(current.coinsClaimed ? {} : current.manualCoins, coins);
    const generatedCoins = current.coinsClaimed ? normalizeCoins({}) : current.generatedCoins;
    addManualCoinsChecked(manualCoins, generatedCoins);
    const state = await this.#write(token, {
      ...current,
      manualCoins,
      generatedCoins,
      coinsClaimed: false, state: nextPresentation, displayMode: nextPresentation,
      bulkClaimMutations: mutationKey
        ? [...current.bulkClaimMutations, { mutationKey, fingerprint, status: "pending" }]
        : current.bulkClaimMutations
    });
    return { changed: true, coins: clone(coins), state };
  }

  async depositRow(token, row, { quantity, path = [], presentation = "gameplay" } = {}) {
    token = this.#scopedToken(token, path);
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      throw new TypeError("Предмет для добавления в хранилище должен быть объектом.");
    }
    const current = readStorageState(token);
    if (!STORAGE_DEPOSIT_PRESENTATIONS.has(presentation)) {
      throw new Error("Неизвестный режим добавления предмета в хранилище.");
    }
    const amount = requirePositiveQuantity(quantity ?? row.quantity ?? readInventoryItemQuantity(row.itemData), row.itemData);
    const journalRow = isStorageJournalRow(row);
    if (journalRow && amount !== 1) {
      throw new Error("Ссылку на журнал можно добавить только целиком в количестве 1.");
    }
    if (isStorageContainerRow(row) && amount !== 1) {
      throw new Error("Контейнер можно переносить только целиком.");
    }
    if (isStorageContainerRow(row)) {
      const root = token?.__storageRoot ?? resolveDocument(token);
      const targetIds = collectStorageContainerIds(storageSnapshotForToken(root));
      const incomingIds = collectStorageContainerIds(row.container);
      if ([...incomingIds].some((containerId) => targetIds.has(containerId))) {
        throw new Error("Нельзя поместить контейнер в самого себя или создать цикл вложения.");
      }
    }
    const stackKey = journalRow ? "" : cleanStackKey(row.stackKey ?? row.sourceId);
    const claimedRowIds = new Set(current.claimedRowIds);

    const manualMerge = journalRow
      ? { rows: normalizeRows(current.manualRows), merged: false, rowId: "" }
      : mergeDepositIntoRows(
          current.manualRows,
          claimedRowIds,
          row,
          stackKey,
          amount
        );
    let manualRows = manualMerge.rows;
    let generatedRows = normalizeRows(current.generatedRows);
    let merged = manualMerge.merged;
    let rowId = manualMerge.rowId;

    if (!merged && !journalRow) {
      const generatedMerge = mergeDepositIntoRows(
        generatedRows,
        claimedRowIds,
        row,
        stackKey,
        amount
      );
      generatedRows = generatedMerge.rows;
      merged = generatedMerge.merged;
      rowId = generatedMerge.rowId;
    }

    if (!merged) {
      const deposited = journalRow ? clone(row) : setStorageRowQuantity(row, amount);
      if (journalRow) {
        deposited.rowKind = "journal";
        deposited.sourceType = "journal";
        deposited.quantity = 1;
        delete deposited.itemData;
      }
      deposited.stackKey = stackKey;
      const requestedRowId = String(deposited.rowId ?? "").trim();
      deposited.rowId = requestedRowId && !claimedRowIds.has(requestedRowId)
        ? requestedRowId
        : createDepositRowId();
      rowId = deposited.rowId;
      manualRows.push(deposited);
    }

    const nextPresentation = current.state === "unopened"
      || (presentation === "administrative" && current.state !== "opened")
      ? "unopened"
      : "opened";
    const state = await this.#write(token, {
      ...current,
      manualRows,
      generatedRows,
      state: nextPresentation,
      displayMode: nextPresentation
    });
    return { changed: true, merged, rowId, quantity: amount, state };
  }

  async #mutateEditableRow(token, rowId, mutate, { path = [] } = {}) {
    token = this.#scopedToken(token, path);
    const current = readStorageState(token);
    const id = String(rowId ?? "").trim();
    if (!id || current.claimedRowIds.includes(id)) throw new Error("Предмет уже забран или недоступен для изменения.");
    let found = false;
    const change = (rows) => rows.map((row) => {
      if (String(row?.rowId ?? "").trim() !== id) return row;
      found = true;
      return mutate(clone(row));
    }).filter(Boolean);
    const manualRows = change(current.manualRows);
    const generatedRows = change(current.generatedRows);
    if (!found) throw new Error("Предмет хранилища не найден.");
    const candidate = { ...current, manualRows, generatedRows };
    const state = current.state === "unopened" ? "unopened" : (hasUnclaimedContent(candidate) ? "opened" : "empty");
    return this.#write(token, {
      ...candidate,
      state,
      displayMode: state === "empty" ? "empty" : state === "opened" ? "opened" : current.displayMode
    });
  }

  async updateRowQuantity(token, rowId, quantity, { path = [] } = {}) {
    const amount = Number(quantity);
    return this.#mutateEditableRow(token, rowId, (row) => {
      if (isStorageJournalRow(row)) {
        throw new Error("Количество ссылки на журнал изменять нельзя.");
      }
      requirePositiveQuantity(amount, row.itemData);
      row.quantity = amount;
      row.itemData ??= {};
      row.itemData.system ??= {};
      row.itemData = withInventoryItemQuantity(row.itemData, amount);
      return row;
    }, { path });
  }

  async updateRowDurability(token, rowId, durability, { path = [] } = {}) {
    if (!durability || typeof durability !== "object") {
      throw new TypeError("Прочность предмета должна быть объектом.");
    }
    return this.#mutateEditableRow(token, rowId, (row) => {
      row.itemData ??= {};
      row.itemData.flags ??= {};
      row.itemData.flags[MODULE_ID] ??= {};
      row.itemData.flags[MODULE_ID].durability = clone(durability);
      return row;
    }, { path });
  }

  async setRowBroken(token, rowId, broken, { path = [] } = {}) {
    if (typeof broken !== "boolean") {
      throw new TypeError("Состояние поломки должно быть логическим значением.");
    }
    const scopedToken = this.#scopedToken(token, path);
    const current = readStorageState(scopedToken);
    const id = String(rowId ?? "").trim();
    if (!id || current.claimedRowIds.includes(id)) {
      throw new Error("Предмет уже забран или недоступен для изменения.");
    }
    const sourceRow = [...current.manualRows, ...current.generatedRows]
      .find((row) => String(row?.rowId ?? "").trim() === id);
    if (!sourceRow) throw new Error("Предмет хранилища не найден.");
    if (isStorageJournalRow(sourceRow)) {
      throw new Error("Ссылку на журнал нельзя пометить сломанной.");
    }
    const persistedDurability = sourceRow.itemData?.flags?.[MODULE_ID]?.durability;
    const derivedDurability = persistedDurability == null
      ? await this.getOrBuildDurability(sourceRow.itemData, {
          sourceType: String(sourceRow.sourceType ?? "").trim(),
          sourceId: String(sourceRow.sourceId ?? "").trim()
        })
      : null;
    return this.#mutateEditableRow(scopedToken, id, (row) => {
      if (isStorageJournalRow(row)) {
        throw new Error("Ссылку на журнал нельзя пометить сломанной.");
      }
      const durability = row.itemData?.flags?.[MODULE_ID]?.durability ?? derivedDurability;
      const maxHp = Number(durability?.hp?.max);
      const state = String(durability?.state ?? "").trim().toLowerCase();
      if (durability?.version !== 1 || durability?.eligible !== true
        || !["intact", "broken"].includes(state)
        || !Number.isFinite(maxHp) || maxHp <= 0) {
        throw new Error("У предмета нет канонического состояния прочности Rebreya.");
      }
      const transition = broken
        ? markDurabilityBroken(durability)
        : markDurabilityIntact(durability);
      if (transition.outcome === "ignored") {
        throw new Error("Состояние прочности предмета нельзя изменить.");
      }
      row.itemData ??= {};
      row.itemData.flags ??= {};
      row.itemData.flags[MODULE_ID] ??= {};
      row.itemData.flags[MODULE_ID].durability = transition.nextFlag;
      return row;
    });
  }

  async deleteRow(token, rowId, { path = [] } = {}) {
    return this.#mutateEditableRow(token, rowId, () => null, { path });
  }

  async setTextureMode(token, mode, { path = [] } = {}) {
    token = this.#scopedToken(token, path);
    const normalizedMode = String(mode ?? "").trim();
    if (!STORAGE_TEXTURE_MODE_SET.has(normalizedMode)) {
      throw new Error("Неизвестный режим текстуры хранилища.");
    }
    const current = readStorageState(token);
    if (!current.textures) {
      throw new Error("У хранилища не настроен полный набор текстур.");
    }
    return this.#write(token, {
      ...current,
      displayMode: normalizedMode
    });
  }
}
