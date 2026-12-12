import { BUILTIN_DATA_PATH, DATA_SOURCE_MODES, MODULE_ID, SETTINGS_KEYS } from "../constants.js";
import { normalizeEconomyDataset } from "./normalizer.js?v=1.6.30";
import { addExpeditionMaterials } from "./expedition-materials.js?v=1.6.44";
import { getRebreyaCraftToolFamily } from "./rebreya-tool-proficiencies.js?v=1.6.29";

export function expandRankedTools(gear = [], rankPrices = []) {
  const existingIds = new Set(gear.map((row) => row.id));
  const added = [];
  const authored = gear.map((row) => {
    const family = getRebreyaCraftToolFamily(row.id);
    if (!family) return row;
    if (row.rank === 0) {
      for (let rank = 1; rank <= 9; rank += 1) {
        const id = row.id.replace(/-0-y-rang$/u, `-${rank}-y-rang`);
        const price = rankPrices[rank];
        if (existingIds.has(id) || !Number.isFinite(price) || price <= 0) continue;
        existingIds.add(id);
        added.push({
          ...row, id, rank, craftToolFamily: family,
          name: row.name.replace(/\s+0-й ранг$/u, ` ${rank}-й ранг`),
          priceText: `${price} зм`, priceValue: price, priceDenomination: "gp",
          priceGoldEquivalent: price, value: String(price * 2),
          foundryFolder: `Инструменты/${rank}-й ранг`
        });
      }
    }
    return { ...row, craftToolFamily: family };
  });
  return [...authored, ...added];
}

const LEGACY_IMPLANT_ID_BY_SOURCE_NAME = Object.freeze({
  "Настроенные сервопривод": "nastroennye-servoprivody",
  "Сокрушительные конечности (М)": "sokrushitelnye-konechnosti",
  "Конденсатор магии (М)": "kondensator-magii",
  "Модуль чувства жизни (М)": "modul-chuvstva-zhizni",
  "Телепатический модуль (М)": "telepaticheskiy-modul",
  "Язык чудовища (м)": "yazyk-chudovishcha",
  "Модуль иммитации речи (м)": "modul-imitatsii-rechi",
  "Искуственный глаз": "iskusstvennyy-glaz",
  "Контейнер для фамильяра (М)": "konteyner-dlya-familyara",
  "Контейнер для фамильяра «Колыбель» (М)": "konteyner-dlya-familyara-kolybel",
  "Симбиотический мозг (М)": "simbioticheskiy-mozg"
});

const IMPLANT_CLASSIFICATION_FIELDS = Object.freeze([
  "foundryType",
  "foundrySubtype",
  "foundrySubtypeExtra",
  "foundryBaseItem",
  "foundryFolder",
  "itemSlot",
  "heroDollSlots"
]);

function normalizeImplantMatchText(value) {
  return String(value ?? "")
    .trim()
    .toLocaleLowerCase("ru-RU")
    .replaceAll("ё", "е")
    .replace(/\s+/gu, " ");
}

function isGearImplant(record) {
  return normalizeImplantMatchText(record?.equipmentType) === "имплант";
}

function cloneCatalogValue(value) {
  return value && typeof value === "object"
    ? JSON.parse(JSON.stringify(value))
    : value;
}

export class GearCatalogIntegrityError extends Error {
  constructor(issues = []) {
    super(`Gear catalog contains ${issues.length} integrity issue(s).`);
    this.name = "GearCatalogIntegrityError";
    this.issues = cloneCatalogValue(issues);
  }
}

export function mergeGearCatalogExtensions(gear = [], { implants = [], upgrades = [] } = {}) {
  const merged = mergeGearWithImplants(gear, implants);
  const productIndexById = new Map();
  const productIndexesByName = new Map();
  for (const [index, entry] of merged.entries()) {
    const id = String(entry?.id ?? "").trim();
    if (id) productIndexById.set(id, index);
    const name = normalizeImplantMatchText(entry?.name);
    const indexes = productIndexesByName.get(name) ?? [];
    indexes.push(index);
    productIndexesByName.set(name, indexes);
  }
  const issues = [];

  for (const source of Array.isArray(upgrades) ? upgrades : []) {
    const productId = String(source?.productId ?? "").trim();
    const canonicalName = normalizeImplantMatchText(source?.canonicalName);
    const candidateIndexes = productId && productIndexById.has(productId)
      ? [productIndexById.get(productId)]
      : (productIndexesByName.get(canonicalName) ?? []);
    if (!candidateIndexes.length) {
      issues.push({
        kind: "orphan",
        profile: "upgrade",
        sourceName: String(source?.name ?? "").trim(),
        canonicalName: String(source?.canonicalName ?? "").trim()
      });
      continue;
    }
    if (candidateIndexes.length > 1) {
      issues.push({
        kind: "ambiguous",
        profile: "upgrade",
        sourceName: String(source?.name ?? "").trim(),
        canonicalName: String(source?.canonicalName ?? "").trim(),
        candidateIds: candidateIndexes.map((index) => String(merged[index]?.id ?? "").trim())
      });
      continue;
    }
    const [existingIndex] = candidateIndexes;
    merged[existingIndex] = {
      ...merged[existingIndex],
      upgrade: cloneCatalogValue(source?.upgrade) ?? null
    };
  }

  if (issues.length) {
    throw new GearCatalogIntegrityError(issues);
  }

  return merged;
}

function enrichExistingImplant(base, source) {
  const merged = {
    ...base,
    implant: source?.implant && typeof source.implant === "object"
      ? JSON.parse(JSON.stringify(source.implant))
      : null
  };
  for (const field of IMPLANT_CLASSIFICATION_FIELDS) {
    if (source?.[field] !== undefined) {
      merged[field] = Array.isArray(source[field]) ? [...source[field]] : source[field];
    }
  }
  return merged;
}

export function mergeGearWithImplants(gear = [], implants = []) {
  const merged = (Array.isArray(gear) ? gear : []).map((entry) => ({ ...entry }));
  const existingById = new Map();
  const existingByName = new Map();
  const existingBySourceRef = new Map();
  for (const [index, entry] of merged.entries()) {
    if (!isGearImplant(entry)) continue;
    const id = String(entry?.id ?? "").trim();
    const name = normalizeImplantMatchText(entry?.name);
    const sourceRef = String(entry?.sourceRef ?? "").trim();
    if (id) existingById.set(id, index);
    if (name) existingByName.set(name, index);
    if (sourceRef) existingBySourceRef.set(sourceRef, index);
  }

  for (const source of Array.isArray(implants) ? implants : []) {
    const legacyId = LEGACY_IMPLANT_ID_BY_SOURCE_NAME[source?.name];
    const sourceSheet = String(source?.implant?.sourceSheet ?? "").trim();
    const sourceSheetRow = Number(source?.implant?.sourceSheetRow);
    const sourceRef = sourceSheet && Number.isInteger(sourceSheetRow) && sourceSheetRow > 0
      ? `${sourceSheet}!A${sourceSheetRow}`
      : "";
    const existingIndex = (
      (sourceRef ? existingBySourceRef.get(sourceRef) : undefined)
      ?? (legacyId ? existingById.get(legacyId) : undefined)
      ?? existingByName.get(normalizeImplantMatchText(source?.name))
    );
    if (existingIndex === undefined) {
      continue;
    }
    merged[existingIndex] = enrichExistingImplant(merged[existingIndex], source);
  }
  return merged;
}

function trimTrailingSlash(path) {
  return String(path ?? "").trim().replace(/[\\/]+$/, "");
}

function getConfiguredBasePath() {
  const mode = game.settings.get(MODULE_ID, SETTINGS_KEYS.DATA_SOURCE_MODE);
  const customPath = trimTrailingSlash(game.settings.get(MODULE_ID, SETTINGS_KEYS.CUSTOM_DATA_PATH));

  if (mode === DATA_SOURCE_MODES.CUSTOM && customPath) {
    return {
      mode,
      basePath: customPath,
      fallbackPath: BUILTIN_DATA_PATH
    };
  }

  return {
    mode: DATA_SOURCE_MODES.BUILTIN,
    basePath: BUILTIN_DATA_PATH,
    fallbackPath: null
  };
}

async function fetchJson(path, { optional = false } = {}) {
  const response = await fetch(path, { cache: "no-store" });
  if (!response.ok) {
    if (optional && response.status === 404) {
      return null;
    }

    throw new Error(`Failed to load ${path}: ${response.status} ${response.statusText}`);
  }

  return response.json();
}

async function loadFromBasePath(basePath) {
  const normalizedBasePath = trimTrailingSlash(basePath);
  const [goods, regions, cities, reference, materials, gear, alchemyProducts, implants, upgrades, toolRanks] = await Promise.all([
    fetchJson(`${normalizedBasePath}/goods.json`),
    fetchJson(`${normalizedBasePath}/regions.json`),
    fetchJson(`${normalizedBasePath}/cities.json`),
    fetchJson(`${normalizedBasePath}/reference.json`),
    fetchJson(`${normalizedBasePath}/materials.json`, { optional: true }),
    fetchJson(`${normalizedBasePath}/gear.json`, { optional: true }),
    fetchJson(`${normalizedBasePath}/alchemy-products.json`, { optional: true }),
    fetchJson(`${normalizedBasePath}/implants.json`, { optional: true }),
    fetchJson(`${normalizedBasePath}/upgrades.json`, { optional: true }),
    fetchJson(`${BUILTIN_DATA_PATH}/craft-tool-ranks.json`, { optional: true })
  ]);

  return normalizeEconomyDataset({
    goods,
    regions,
    cities,
    reference,
    materials: addExpeditionMaterials(materials),
    gear: expandRankedTools(mergeGearCatalogExtensions(gear, { implants, upgrades }), toolRanks ?? []),
    alchemyProducts: Array.isArray(alchemyProducts) ? alchemyProducts : [],
    source: {
      basePath: normalizedBasePath,
      alchemyProductsAvailable: alchemyProducts !== null
    }
  });
}

export async function loadEconomyDataset() {
  const config = getConfiguredBasePath();

  try {
    const dataset = await loadFromBasePath(config.basePath);
    dataset.source.mode = config.mode;
    return dataset;
  }
  catch (error) {
    if (!config.fallbackPath) {
      throw error;
    }

    console.warn(`${MODULE_ID} | Failed to load economy data from custom path '${config.basePath}'. Falling back to built-in data.`, error);
    ui.notifications?.warn(game.i18n.localize("REBREYA_MAIN.Notifications.CustomPathFallback"));

    const dataset = await loadFromBasePath(config.fallbackPath);
    dataset.source.mode = DATA_SOURCE_MODES.BUILTIN;
    return dataset;
  }
}
