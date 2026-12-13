import { isPlainFirearmBonus } from "./firearm-mastery.js";
import { buildHardySpiritPatch, HARDY_SPIRIT_ACTIVITY_ID, isHardySpirit } from "./hardy-spirit.js?v=1.6.25";
import {
  ACTIONS_COMPENDIUM_NAME,
  FEATS_COMPENDIUM_LABEL,
  FEATS_COMPENDIUM_NAME,
  GLOSSARY_COMPENDIUM_NAME,
  MODULE_ID
} from "../constants.js";
import { bringAppToFront } from "../ui.js";
import {
  buildNamedIconLookup,
  deduplicateCompendiumFolders,
  ensureCompendiumFolders,
  ensurePackSidebarFolder,
  normalizeFolderPath,
  resolveNamedIcon
} from "./compendium-utils.js?v=1.4.327";
import { createCurseEaterActivity, CURSE_EATER_ACTIVITY_ID } from "./curse-eater-activity.js?v=1.6.51";
import { syncManagedDocumentsOnActiveGm } from "./managed-compendium-sync.js?v=1.4.330";
import { isActiveGmClient } from "../infrastructure/foundry/active-gm.js";
import { buildSlug } from "./item-classification.js?v=1.6.29";
import { renderDescriptionMarkdown } from "./markdown-description.js";
import { getActionReferenceDefinitions } from "./actions-compendium.js?v=1.6.22";
import { loadGlossaryReferenceDefinitions } from "./glossary-compendium.js?v=1.4.330";
import { buildCompendiumItemReferenceIndex } from "./compendium-item-reference-index.js?v=1.4.317";
import { linkFeatDescriptionHtml } from "./feat-reference-linker.js?v=1.4.317";

const PACK_ID = `world.${FEATS_COMPENDIUM_NAME}`;
const DND5E_SYSTEM_ID = "dnd5e";
const COMPENDIUM_SIDEBAR_FOLDER = ["Ребрея"];
const DEFAULT_FEAT_ICON = "icons/svg/book.svg";
const FEAT_TEMPLATE_VERSION = 4;
const FEAT_ROOT_FOLDER = "Черты V0.9";
const MODULE_ICONS_BASE_PATH = `modules/${MODULE_ID}/templates/icons`;
const FEAT_ICON_SEARCH_PATHS = [`${MODULE_ICONS_BASE_PATH}/Feats`, MODULE_ICONS_BASE_PATH];
const FEATS_WORLD_OVERRIDE_PATH = `modules/${MODULE_ID}/data/feats-world-overrides.json`;
const FEATS_BUNDLE_PATH = `modules/${MODULE_ID}/cherty-v09-foundry-2014-import-pack/cherty-v09-foundry-2014-bundle.json`;
const FEATS_ITEMS_PATH = `modules/${MODULE_ID}/cherty-v09-foundry-2014-import-pack/cherty-v09-foundry-2014-items.json`;
const DEFAULT_FEAT_SUBTYPE = "general";
const PERFORMER_FEAT_ID = "ispolnitel";
const CURSE_EATER_FEAT_ID = "pozhiratel-proklyatiy";
const ACTIVE_PERFORMANCE_ACTIVITY_ID = "bd37d8496d0f0415";
const REBREYA_FEAT_SUBTYPE_BY_SECTION = new Map([
  ["\u043c\u043b\u0430\u0434\u0448\u0438\u0435 \u0447\u0435\u0440\u0442\u044b", "minor"],
  ["\u043e\u0431\u0449\u0438\u0435 \u0447\u0435\u0440\u0442\u044b", "general"],
  ["\u0441\u0442\u0430\u0440\u0448\u0438\u0435 \u0447\u0435\u0440\u0442\u044b", "major"],
  ["\u043c\u0443\u043b\u044c\u0442\u0438\u043a\u043b\u0430\u0441\u0441\u043e\u0432\u044b\u0435 \u0447\u0435\u0440\u0442\u044b", "multiclass"],
  ["\u0440\u0430\u0441\u043e\u0432\u044b\u0435 \u0447\u0435\u0440\u0442\u044b", "racial"],
  ["\u0447\u0435\u0440\u0442\u044b \u0431\u043e\u0435\u0432\u044b\u0445 \u0441\u0442\u0438\u043b\u0435\u0439", "fightingStyle"],
  ["\u043a\u0443\u043b\u044c\u0442\u0443\u0440\u043d\u044b\u0435 \u0447\u0435\u0440\u0442\u044b", "cultural"],
  ["\u0443\u0441\u0442\u0430\u0440\u0435\u0432\u0448\u0438\u0435 \u043c\u0430\u0442\u0435\u0440\u0438\u0430\u043b\u044b", "general"]
]);
const LEGACY_FEAT_SUBTYPE_ALIASES = new Map([
  ["origin", "cultural"],
  ["epicboon", "major"],
  ["epic-boon", "major"],
  ["fightingstyle", "fightingStyle"]
]);
const FOUNDRY_DOCUMENT_ID_PATTERN = /^[A-Za-z0-9]{16}$/u;

function normalizeMatchText(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/['\u2019\u2018\u02BC\u02B9\u2032"\u201C\u201D\u00AB\u00BB]/gu, "")
    .replace(/\s+/gu, " ");
}

function cleanString(value, fallback = "") {
  const text = String(value ?? "").trim();
  return text || fallback;
}

function normalizeDocumentId(value) {
  const id = cleanString(value);
  return FOUNDRY_DOCUMENT_ID_PATTERN.test(id) ? id : "";
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isDnd5eWorld() {
  return game.system?.id === DND5E_SYSTEM_ID;
}

function hasTrustedDescriptionHtml(value) {
  return /<\/?(?:p|table|thead|tbody|tr|td|th|ul|ol|li|h[1-6]|div|section|strong|em|br|blockquote)\b[^>]*>/iu.test(String(value ?? ""));
}

function normalizeHtmlTableCellNewlines(value) {
  return String(value ?? "").replace(
    /(<(td|th)\b[^>]*>)([\s\S]*?)(<\/\2>)/giu,
    (_match, openingTag, _tagName, content, closingTag) => (
      `${openingTag}${content.replace(/\r\n?|\n/gu, "<br>")}${closingTag}`
    )
  );
}

export function renderFeatDescription(value) {
  const description = cleanString(value);
  if (!description) return "";
  return hasTrustedDescriptionHtml(description)
    ? normalizeHtmlTableCellNewlines(description)
    : renderDescriptionMarkdown(description, { preserveSingleNewlines: true });
}

function normalizeDescription(rawDescription) {
  if (isPlainObject(rawDescription)) {
    return {
      value: renderFeatDescription(rawDescription.value),
      chat: renderFeatDescription(rawDescription.chat)
    };
  }

  return {
    value: renderFeatDescription(rawDescription),
    chat: ""
  };
}

function normalizeSubtypeKey(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "");
}

function resolveFeatSubtype(section, rawSubtype = "") {
  const sectionKey = normalizeMatchText(section);
  const bySection = REBREYA_FEAT_SUBTYPE_BY_SECTION.get(sectionKey);
  if (bySection) {
    return bySection;
  }

  const normalizedRawSubtype = normalizeSubtypeKey(rawSubtype);
  if (normalizedRawSubtype) {
    if (LEGACY_FEAT_SUBTYPE_ALIASES.has(normalizedRawSubtype)) {
      return LEGACY_FEAT_SUBTYPE_ALIASES.get(normalizedRawSubtype);
    }

    for (const value of REBREYA_FEAT_SUBTYPE_BY_SECTION.values()) {
      if (normalizeSubtypeKey(value) === normalizedRawSubtype) {
        return value;
      }
    }
  }

  return DEFAULT_FEAT_SUBTYPE;
}

function normalizeFeatSystem(rawSystem, featId, section = "") {
  const system = isPlainObject(rawSystem) ? foundry.utils.deepClone(rawSystem) : {};
  const source = isPlainObject(system.source) ? system.source : {};
  const type = isPlainObject(system.type) ? system.type : {};
  const prerequisites = isPlainObject(system.prerequisites) ? system.prerequisites : {};
  const uses = isPlainObject(system.uses) ? system.uses : {};

  return {
    ...system,
    description: normalizeDescription(system.description),
    source: {
      ...source,
      custom: cleanString(source.custom)
    },
    identifier: cleanString(system.identifier, featId),
    type: {
      value: "feat",
      subtype: resolveFeatSubtype(section, cleanString(type.subtype))
    },
    requirements: cleanString(system.requirements) || null,
    prerequisites: {
      items: Array.isArray(prerequisites.items) ? foundry.utils.deepClone(prerequisites.items) : [],
      level: Number.isFinite(Number(prerequisites.level)) ? Number(prerequisites.level) : 0,
      repeatable: prerequisites.repeatable === true
    },
    properties: Array.isArray(system.properties) ? foundry.utils.deepClone(system.properties) : [],
    activities: isPlainObject(system.activities) ? foundry.utils.deepClone(system.activities) : {},
    uses: {
      spent: Number.isFinite(Number(uses.spent)) ? Number(uses.spent) : 0,
      max: cleanString(uses.max),
      recovery: Array.isArray(uses.recovery) ? foundry.utils.deepClone(uses.recovery) : []
    },
    advancement: Array.isArray(system.advancement)
      ? foundry.utils.deepClone(system.advancement)
      : (isPlainObject(system.advancement) ? foundry.utils.deepClone(system.advancement) : [])
  };
}

function normalizeFeatFlags(rawFlags) {
  const flags = isPlainObject(rawFlags) ? foundry.utils.deepClone(rawFlags) : {};
  const teyvankal = isPlainObject(flags.teyvankal) ? flags.teyvankal : {};
  const section = cleanString(teyvankal.section, "Без раздела");
  const subsection = cleanString(teyvankal.subsection);

  flags.teyvankal = {
    ...teyvankal,
    section,
    subsection: subsection || null
  };

  return {
    flags,
    section,
    subsection: subsection || null
  };
}

function buildFeatId(rawItem, index, usedIds) {
  const fallbackId = `feat-${index + 1}`;
  const sourceIdentifier = cleanString(rawItem?.system?.identifier);
  const sourceName = cleanString(rawItem?.name, fallbackId);
  const baseId = cleanString(sourceIdentifier, buildSlug(sourceName, fallbackId));
  let featId = baseId;
  let duplicateIndex = 2;

  while (usedIds.has(featId)) {
    featId = `${baseId}-${duplicateIndex}`;
    duplicateIndex += 1;
  }

  usedIds.add(featId);
  return featId;
}

function normalizeFeatItem(rawItem, index, usedIds) {
  const safeItem = isPlainObject(rawItem) ? rawItem : {};
  const featId = buildFeatId(safeItem, index, usedIds);
  const name = cleanString(safeItem.name, `Черта ${index + 1}`);
  const { flags, section, subsection } = normalizeFeatFlags(safeItem.flags);

  return applyFeatAutomationOverrides({
    documentId: normalizeDocumentId(safeItem._id),
    featId,
    name,
    type: "feat",
    img: cleanString(safeItem.img, DEFAULT_FEAT_ICON),
    system: normalizeFeatSystem(safeItem.system, featId, section),
    effects: Array.isArray(safeItem.effects) ? foundry.utils.deepClone(safeItem.effects) : [],
    flags,
    section,
    subsection
  });
}

export function createPerformerActivePerformanceActivity() {
  return {
    _id: ACTIVE_PERFORMANCE_ACTIVITY_ID,
    type: "utility",
    name: "Активное выступление",
    img: "systems/dnd5e/icons/svg/activity/utility.svg",
    sort: 100000,
    activation: {
      type: "bonus",
      value: 1,
      condition: "Бонусным действием либо вместо одной из доступных атак.",
      override: false
    },
    consumption: {
      scaling: {
        allowed: false,
        max: ""
      },
      spellSlot: false,
      targets: []
    },
    description: {
      chatFlavor: "Харизма (Выступление) Сл 20. Успех: цель получает к5; провал: к3. Союзник может добровольно использовать кость в течение 1 минуты для d20-теста. Для врага кость вычитается."
    },
    duration: {
      value: "",
      units: "inst",
      special: "",
      concentration: false,
      override: false
    },
    effects: [],
    flags: {
      [MODULE_ID]: {
        runtime: {
          action: "activePerformance",
          dc: 20,
          skill: "prf",
          ability: "cha",
          successFormula: "1d5",
          failureFormula: "1d3",
          durationSeconds: 60
        }
      }
    },
    range: {
      value: 60,
      units: "ft",
      special: "",
      override: false
    },
    target: {
      template: {
        contiguous: false,
        units: "",
        type: "",
        size: "",
        count: ""
      },
      affects: {
        type: "creature",
        count: "1",
        choice: false,
        special: ""
      },
      prompt: true,
      override: false
    },
    uses: {
      spent: 0,
      max: "",
      recovery: []
    }
  };
}

function isGeneratedMasteryEffect(effect) {
  const changes=effect?.system?.changes ?? effect?.changes;
  return effect?._id==="f7ea1e0efb14c7e8" && effect.flags?.[MODULE_ID]?.automation===true && changes?.length===1
    && effect.name==="Броски атаки" && (!effect.description || effect.description==="<p>+1 к броскам атаки</p>")
    && effect.disabled!==true && effect.transfer!==false && !effect.statuses?.length
    && (effect.duration?.value??effect.duration?.seconds??effect.duration?.rounds??effect.duration?.turns)==null
    && ["system.bonuses.rwak.attack","system.rolls.attack.rwak.bonus"].includes(changes[0].key) && isPlainFirearmBonus(changes[0]);
}

function sharesLegacyMasteryEffect(activities) {
  return Object.entries(activities??{}).some(([id,activity])=>id!=="2dde62360d721684" && activity.effects?.some(ref=>ref._id==="f7ea1e0efb14c7e8"));
}

function applyFeatAutomationOverrides(feat) {
  const hardySpirit = buildHardySpiritPatch(feat);
  if (hardySpirit) return { ...feat, system: { ...feat.system, ...hardySpirit.system } };
  if (feat.featId === "master-ognestrelnogo-oruzhiya") {
    const activityId="2dde62360d721684",legacyEffectId="f7ea1e0efb14c7e8",effectId="rmFirearmTune001",old=feat.system.activities?.[activityId] ?? {};
    if(old.type!=="utility" || old.flags?.[MODULE_ID]?.automation!==true || !old.effects?.some(effect=>effect._id===legacyEffectId) || sharesLegacyMasteryEffect(feat.system.activities))return feat;
    const effects=feat.effects.filter(effect=>!isGeneratedMasteryEffect(effect));
    if(effects.some(effect=>effect._id===effectId || effect._id===legacyEffectId))return feat;
    return {...feat,system:{...feat.system,activities:{...feat.system.activities,[activityId]:{...old,_id:activityId,type:"enchant",
      activation:{type:"minute",value:10,...old.activation},enchant:{self:false},restrictions:{allowMagical:true,type:"weapon",categories:[],properties:[]},
      effects:old.effects.map(ref=>ref._id===legacyEffectId?{...ref,_id:effectId}:ref),flags:{...old.flags,[MODULE_ID]:{...old.flags?.[MODULE_ID],firearmTuning:true}},
      description:{...old.description,chatFlavor:old.description?.chatFlavor || "Настройка огнестрельного оружия на +1 к атаке."}}}},
      effects:[...effects,{_id:effectId,name:"Настройка огнестрельного оружия",type:"enchantment",transfer:false,changes:[],disabled:false,
        duration:{startTime:null,seconds:null},flags:{[MODULE_ID]:{firearmTuning:{startedAt:null}}}}]};
  }
  if (feat.featId === CURSE_EATER_FEAT_ID) {
    const moduleFlags = isPlainObject(feat.flags?.[MODULE_ID]) ? foundry.utils.deepClone(feat.flags[MODULE_ID]) : {};
    return {
      ...feat,
      effects: [],
      system: {
        ...feat.system,
        activities: { [CURSE_EATER_ACTIVITY_ID]: createCurseEaterActivity() }
      },
      flags: {
        ...feat.flags,
        [MODULE_ID]: {
          ...moduleFlags,
          automation: {
            ...(isPlainObject(moduleFlags.automation) ? moduleFlags.automation : {}),
            status: "active",
            notes: "Ступени 1–7 автоматизированы. На ступени 8 автоматически добавляется +1 ко всем характеристикам. Штрафы снимает Мастер."
          }
        }
      }
    };
  }

  if (feat.featId !== PERFORMER_FEAT_ID) {
    return feat;
  }

  const moduleFlags = isPlainObject(feat.flags?.[MODULE_ID]) ? foundry.utils.deepClone(feat.flags[MODULE_ID]) : {};
  return {
    ...feat,
    system: {
      ...feat.system,
      uses: {
        spent: 0,
        max: "2",
        recovery: [{ period: "lr", type: "recoverAll", formula: "" }]
      },
      activities: {
        [ACTIVE_PERFORMANCE_ACTIVITY_ID]: createPerformerActivePerformanceActivity()
      }
    },
    flags: {
      ...feat.flags,
      [MODULE_ID]: {
        ...moduleFlags,
        automation: {
          ...(isPlainObject(moduleFlags.automation) ? moduleFlags.automation : {}),
          status: "active",
          notes: "Активное выступление автоматизировано: бросает Харизму (Выступление), выдаёт к3/к5 цели, спрашивает союзника о добровольном d20-добросе, вычитает кость у врага и блокирует черту после двух провалов подряд до продолжительного отдыха."
        }
      }
    }
  };
}

export function normalizeFeatItems(rawItems = []) {
  const usedIds = new Set();
  return (Array.isArray(rawItems) ? rawItems : [])
    .map((item, index) => normalizeFeatItem(item, index, usedIds))
    .filter((item) => item.name);
}

/** Build a narrow migration only for the old generated firearm-master automation. */
export function buildLegacyFirearmMasteryPatch(item) {
  const source=typeof item?.toObject==="function"?item.toObject():item;
  if(source?.type!=="feat" || source.system?.identifier!=="master-ognestrelnogo-oruzhiya")return null;
  const activity=source.system?.activities?.["2dde62360d721684"],effect=(source.effects??[]).find(entry=>entry._id==="f7ea1e0efb14c7e8");
  if(sharesLegacyMasteryEffect(source.system?.activities))return null;
  if(activity?.type==="enchant" && activity.flags?.[MODULE_ID]?.automation===true && activity.flags[MODULE_ID].firearmTuning===true
    && isGeneratedMasteryEffect(effect) && !activity.effects?.some(ref=>ref._id===effect._id)
    && activity.effects?.some(ref=>ref._id==="rmFirearmTune001") && source.effects.some(e=>e._id==="rmFirearmTune001" && e.type==="enchantment" && e.flags?.[MODULE_ID]?.firearmTuning)){
    return {_id:source._id,effects:source.effects.filter(e=>e._id!==effect._id)};
  }
  if(activity?.type!=="utility" || activity.flags?.[MODULE_ID]?.automation!==true || !activity.effects?.some(entry=>entry._id==="f7ea1e0efb14c7e8"))return null;
  if(effect && !isGeneratedMasteryEffect(effect))return null;
  const projected=normalizeFeatItems([source])[0];
  if(projected?.system?.activities?.["2dde62360d721684"]?.type!=="enchant")return null;
  return {_id:source._id,system:{activities:projected.system.activities},effects:projected.effects};
}

export async function syncLegacyFirearmMastery(gameState) {
  if(!isActiveGmClient(gameState))return;
  for(const actor of gameState.actors?.contents ?? [])for(const item of actor.items?.contents ?? []){
    const patch=buildLegacyFirearmMasteryPatch(item);if(!patch)continue;
    try{
      if(!isActiveGmClient(gameState))return;
      if(item.effects?.get?.("f7ea1e0efb14c7e8") || item.toObject?.().effects?.some(effect=>effect._id==="f7ea1e0efb14c7e8"))
        await item.deleteEmbeddedDocuments("ActiveEffect",["f7ea1e0efb14c7e8"]);
      if(!patch.system)continue;
      if(!isActiveGmClient(gameState))return;
      delete patch._id;await item.update(patch);
    }catch(error){console.error(`${MODULE_ID} | Failed to migrate firearm mastery on ${actor.name ?? actor.id}.`,error);}
  }
}

export async function repairOwnedHardySpirit(item, gameState = globalThis.game) {
  if (!isHardySpirit(item) || !item.actor || !isActiveGmClient(gameState)) return false;
  const patch = buildHardySpiritPatch(item);
  if (!patch) return false;
  await item.update({
    "system.uses": patch.system.uses,
    [`system.activities.${HARDY_SPIRIT_ACTIVITY_ID}`]: patch.system.activities[HARDY_SPIRIT_ACTIVITY_ID]
  }, { render: false });
  return true;
}

export async function syncOwnedHardySpirit(gameState = globalThis.game) {
  if (!isActiveGmClient(gameState)) return;
  for (const actor of gameState.actors?.contents ?? []) {
    for (const item of actor.items?.contents ?? []) {
      if (isHardySpirit(item)) await repairOwnedHardySpirit(item, gameState);
    }
  }
}

function buildFeatFolderPath(feat) {
  const path = [FEAT_ROOT_FOLDER, cleanString(feat.section, "Без раздела")];
  const subsection = cleanString(feat.subsection);
  if (subsection) {
    path.push(subsection);
  }

  return normalizeFolderPath(path);
}

function buildFeatSignature(feat) {
  return JSON.stringify({
    templateVersion: FEAT_TEMPLATE_VERSION,
    featId: feat.featId,
    documentId: feat.documentId,
    name: feat.name,
    type: feat.type,
    img: feat.img,
    section: feat.section,
    subsection: feat.subsection ?? null,
    system: feat.system,
    effects: feat.effects,
    teyvankal: feat.flags?.teyvankal ?? null,
    automation: feat.flags?.[MODULE_ID]?.automation ?? null,
    choiceConfig: feat.flags?.[MODULE_ID]?.choiceConfig ?? null
  });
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

async function loadRawFeatItems() {
  const worldOverride = await fetchJson(FEATS_WORLD_OVERRIDE_PATH, { optional: true });
  if (Array.isArray(worldOverride?.items)) {
    return worldOverride.items;
  }

  if (Array.isArray(worldOverride)) {
    return worldOverride;
  }

  const bundle = await fetchJson(FEATS_BUNDLE_PATH, { optional: true });
  if (Array.isArray(bundle?.items)) {
    return bundle.items;
  }

  const items = await fetchJson(FEATS_ITEMS_PATH, { optional: true });
  if (Array.isArray(items)) {
    return items;
  }

  throw new Error(
    `Failed to resolve feat import files. Expected '${FEATS_BUNDLE_PATH}' or '${FEATS_ITEMS_PATH}'.`
  );
}

function normalizeUploadPath(path) {
  return String(path ?? "")
    .replace(/\\/gu, "/")
    .replace(/\/{2,}/gu, "/")
    .replace(/^\/+/gu, "")
    .replace(/\/+$/gu, "");
}

function serializeFeatDocument(document) {
  const source = document?.toObject?.() ?? {};
  const flags = isPlainObject(source.flags) ? foundry.utils.deepClone(source.flags) : {};
  const moduleFlags = isPlainObject(flags?.[MODULE_ID]) ? foundry.utils.deepClone(flags[MODULE_ID]) : {};
  delete moduleFlags.signature;
  delete moduleFlags.managed;
  flags[MODULE_ID] = moduleFlags;

  return {
    _id: normalizeDocumentId(source._id ?? document?.id),
    name: cleanString(source.name, cleanString(document?.name, "Черта")),
    type: "feat",
    img: cleanString(source.img, DEFAULT_FEAT_ICON),
    system: isPlainObject(source.system) ? foundry.utils.deepClone(source.system) : {},
    effects: Array.isArray(source.effects) ? foundry.utils.deepClone(source.effects) : [],
    flags
  };
}

async function uploadJsonFile(path, payload) {
  const normalizedPath = normalizeUploadPath(path);
  const pathParts = normalizedPath.split("/").filter(Boolean);
  const filename = pathParts.pop();
  const targetDirectory = pathParts.join("/");

  if (!filename || !targetDirectory) {
    throw new Error(`Invalid upload path: ${path}`);
  }

  const json = `${JSON.stringify(payload, null, 2)}\n`;
  const file = new File([json], filename, { type: "application/json" });

  let lastError = null;
  for (const source of ["data", "public"]) {
    try {
      const result = await FilePicker.upload(source, targetDirectory, file, {}, { notify: false });
      return cleanString(result?.path, `${targetDirectory}/${filename}`);
    }
    catch (error) {
      lastError = error;
    }
  }

  throw lastError ?? new Error(`Failed to upload JSON file '${normalizedPath}'.`);
}

function createFeatItemData(feat, folderIdByPath, iconLookup = null) {
  const folderPath = buildFeatFolderPath(feat).join("/");
  const moduleFlags = isPlainObject(feat.flags?.[MODULE_ID])
    ? foundry.utils.deepClone(feat.flags[MODULE_ID])
    : {}
  const resolvedIcon = resolveNamedIcon(feat.name, iconLookup, feat.img || DEFAULT_FEAT_ICON);

  const itemData = {
    name: feat.name,
    type: "feat",
    img: resolvedIcon,
    folder: folderIdByPath.get(folderPath) ?? null,
    ownership: {
      default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER
    },
    system: foundry.utils.deepClone(feat.system),
    effects: foundry.utils.deepClone(feat.effects),
    flags: {
      ...foundry.utils.deepClone(feat.flags),
      [MODULE_ID]: {
        ...moduleFlags,
        managed: true,
        sourceType: "feat",
        featId: feat.featId,
        section: feat.section,
        subsection: feat.subsection ?? null,
        signature: buildFeatSignature(feat)
      }
    }
  };

  if (feat.documentId) {
    itemData._id = feat.documentId;
  }

  return itemData;
}

function getDesiredPackMetadata() {
  return {
    label: FEATS_COMPENDIUM_LABEL,
    type: "Item",
    name: FEATS_COMPENDIUM_NAME,
    system: game.system.id,
    ownership: {
      PLAYER: "OBSERVER",
      ASSISTANT: "OWNER"
    },
    flags: {
      dnd5e: {
        sourceBook: "Rebreya",
        types: ["feat"]
      }
    }
  };
}

async function ensurePack() {
  const desired = getDesiredPackMetadata();
  let pack = game.packs.get(PACK_ID);

  if (pack && pack.documentName !== desired.type) {
    if (typeof pack.deleteCompendium === "function") {
      await pack.deleteCompendium();
    }
    pack = null;
  }

  if (pack && desired.system && pack.metadata.system !== desired.system) {
    if (typeof pack.deleteCompendium === "function") {
      await pack.deleteCompendium();
    }
    pack = null;
  }

  if (!pack) {
    pack = await foundry.documents.collections.CompendiumCollection.createCompendium(desired);
  }

  try {
    await ensurePackSidebarFolder(pack, COMPENDIUM_SIDEBAR_FOLDER);
  }
  catch (error) {
    console.warn(`${MODULE_ID} | Failed to assign feats compendium to sidebar folder '${COMPENDIUM_SIDEBAR_FOLDER.join("/")}'.`, error);
  }

  return pack;
}

async function getPackDocuments(pack) {
  const documents = await pack.getDocuments();
  return Array.isArray(documents) ? documents : [];
}

async function getOptionalPackDocuments(packId) {
  const pack = game.packs.get(packId);
  return pack ? getPackDocuments(pack) : [];
}

function linkFeatDescriptions(feats, referenceIndex) {
  const linked = [];
  const ambiguous = [];
  const unresolved = [];
  const linkedFeats = feats.map((feat) => {
    const next = foundry.utils.deepClone(feat);
    const documentId = referenceIndex.documentIdByFeatId.get(feat.featId);
    next.documentId = documentId;
    const selfUuid = `Compendium.world.${FEATS_COMPENDIUM_NAME}.Item.${documentId}`;
    for (const field of ["value", "chat"]) {
      const fieldPath = `system.description.${field}`;
      const result = linkFeatDescriptionHtml(next.system.description[field], {
        matcher: referenceIndex.matcher,
        selfUuid
      });
      next.system.description[field] = result.html;
      linked.push(...result.linked.map((reference) => Object.freeze({
        featId: feat.featId,
        field: fieldPath,
        reference: reference.text,
        uuid: reference.uuid
      })));
      ambiguous.push(...result.ambiguous.map((reference) => Object.freeze({
        featId: feat.featId,
        field: fieldPath,
        reference
      })));
      unresolved.push(...result.unresolved.map((reference) => Object.freeze({
        featId: feat.featId,
        field: fieldPath,
        reference
      })));
    }
    return next;
  });

  return {
    feats: linkedFeats,
    report: Object.freeze({
      linked: Object.freeze(linked),
      ambiguous: Object.freeze(ambiguous),
      unresolved: Object.freeze(unresolved)
    })
  };
}

async function findFeatDocument(pack, featId, fallbackName = "") {
  const normalizedFeatId = cleanString(featId);
  const normalizedFallbackName = normalizeMatchText(fallbackName);

  const index = await pack.getIndex({
    fields: [`flags.${MODULE_ID}.featId`]
  });
  const indexEntry = index.find((entry) => {
    const entryFeatId = cleanString(foundry.utils.getProperty(entry, `flags.${MODULE_ID}.featId`));
    if (normalizedFeatId && entryFeatId === normalizedFeatId) {
      return true;
    }

    return normalizedFallbackName && normalizeMatchText(entry.name) === normalizedFallbackName;
  });

  if (indexEntry) {
    return pack.getDocument(indexEntry._id ?? indexEntry.id);
  }

  const documents = await pack.getDocuments();
  return documents.find((entry) => {
    const entryFeatId = cleanString(entry.getFlag(MODULE_ID, "featId"));
    if (normalizedFeatId && entryFeatId === normalizedFeatId) {
      return true;
    }

    return normalizedFallbackName && normalizeMatchText(entry.name) === normalizedFallbackName;
  }) ?? null;
}

export class FeatsCompendiumService {
  constructor({
    getActionReferences = getActionReferenceDefinitions,
    loadGlossaryReferences = loadGlossaryReferenceDefinitions
  } = {}) {
    this.getActionReferences = getActionReferences;
    this.loadGlossaryReferences = loadGlossaryReferences;
  }

  async sync(items = null) {
    this.lastSyncReport = Object.freeze({
      linked: Object.freeze([]),
      ambiguous: Object.freeze([]),
      unresolved: Object.freeze([])
    });
    if (!game.user?.isGM || !isDnd5eWorld()) {
      return null;
    }

    const rawItems = Array.isArray(items) ? items : await loadRawFeatItems();
    const feats = normalizeFeatItems(rawItems);
    const pack = await ensurePack();
    await deduplicateCompendiumFolders(pack);
    const documents = await getPackDocuments(pack);
    const [actionDocuments, glossaryDocuments, expectedGlossary] = await Promise.all([
      getOptionalPackDocuments(`world.${ACTIONS_COMPENDIUM_NAME}`),
      getOptionalPackDocuments(`world.${GLOSSARY_COMPENDIUM_NAME}`),
      this.loadGlossaryReferences()
    ]);
    const referenceIndex = buildCompendiumItemReferenceIndex({
      actions: actionDocuments,
      glossary: glossaryDocuments,
      feats: documents,
      desiredFeats: feats,
      expectedActions: this.getActionReferences(),
      expectedGlossary
    });
    const linkedResult = linkFeatDescriptions(feats, referenceIndex);
    const linkedFeats = linkedResult.feats;
    this.lastSyncReport = linkedResult.report;
    if (this.lastSyncReport.ambiguous.length || this.lastSyncReport.unresolved.length) {
      console.warn(`${MODULE_ID} | Feat reference sync left unresolved or ambiguous mentions.`, this.lastSyncReport);
    }
    const iconLookup = await buildNamedIconLookup(FEAT_ICON_SEARCH_PATHS);
    let folderIdByPath = new Map();
    await syncManagedDocumentsOnActiveGm(game, {
      pack,
      entries: linkedFeats,
      documents,
      sourceIdOfEntry: (feat) => feat.featId,
      sourceIdOfDocument: (document) => document.getFlag(MODULE_ID, "managed")
        ? document.getFlag(MODULE_ID, "featId")
        : "",
      signatureOfEntry: (feat) => JSON.stringify([
        buildFeatSignature(feat),
        resolveNamedIcon(feat.name, iconLookup, DEFAULT_FEAT_ICON)
      ]),
      signatureOfDocument: (document) => JSON.stringify([
        document.getFlag(MODULE_ID, "signature"),
        cleanString(document.img, DEFAULT_FEAT_ICON)
      ]),
      documentIdOfEntry: (feat) => feat.documentId,
      prepareFolders: async () => {
        try {
          folderIdByPath = await ensureCompendiumFolders(
            pack,
            linkedFeats.map((feat) => buildFeatFolderPath(feat))
          );
        }
        catch (error) {
          console.warn(`${MODULE_ID} | Failed to prepare compendium folders for feats pack.`, error);
        }
      },
      createData: (feat) => createFeatItemData(feat, folderIdByPath, iconLookup),
      updateData: (_document, feat) => {
        const data = createFeatItemData(feat, folderIdByPath, iconLookup);
        delete data._id;
        return data;
      }
    });
    await syncLegacyFirearmMastery(game);
    return game.packs.get(PACK_ID) ?? pack;
  }

  async syncFromWorldCompendium({ notify = true, runSync = true } = {}) {
    if (!game.user?.isGM || !isDnd5eWorld()) {
      return null;
    }

    const pack = await ensurePack();
    const documents = await getPackDocuments(pack);
    const featDocuments = documents
      .filter((document) => String(document?.type ?? "") === "feat")
      .sort((left, right) => (
        (Number(left?.sort ?? 0) - Number(right?.sort ?? 0))
        || String(left?.name ?? "").localeCompare(String(right?.name ?? ""), "ru")
      ));

    if (!featDocuments.length) {
      throw new Error("В компендиуме черт нет записей для экспорта.");
    }

    const items = featDocuments.map((document) => serializeFeatDocument(document));
    const payload = {
      schema: "rebreya-feats-world-override-v1",
      sourcePack: PACK_ID,
      generatedAt: new Date().toISOString(),
      itemCount: items.length,
      items
    };

    const savedPath = await uploadJsonFile(FEATS_WORLD_OVERRIDE_PATH, payload);

    if (runSync) {
      await this.sync();
    }

    if (notify) {
      ui.notifications?.info(`Черты сохранены в '${savedPath}' (${items.length} шт.) и назначены источником синхронизации.`);
    }

    return {
      path: savedPath,
      itemCount: items.length
    };
  }

  async getFeatDocument(featId, fallbackName = "") {
    const pack = game.packs.get(PACK_ID);
    if (!pack) {
      return null;
    }

    return findFeatDocument(pack, featId, fallbackName);
  }

  async openFeat(featId, fallbackName = "") {
    const document = await this.getFeatDocument(featId, fallbackName);
    if (!document) {
      ui.notifications?.warn(game.i18n.localize("REBREYA_MAIN.Notifications.FeatEntryNotFound"));
      return null;
    }

    await document.sheet?.render?.(true);
    bringAppToFront(document.sheet);
    window.setTimeout(() => bringAppToFront(document.sheet), 40);
    window.setTimeout(() => bringAppToFront(document.sheet), 140);
    return document;
  }
}
