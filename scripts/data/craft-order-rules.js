import { CRAFTSMAN_CLASS_IDENTIFIER, MODULE_ID } from "../constants.js";
import { getImplantCompatibility, getImplantInstallation } from "./implant-service.js?v=1.6.27";
import { evaluateCraftRate, quoteConfiguredCost } from "./craft-profiles.js?v=1.6.31";
import { getCraftGearPack } from "./gear-compendium.js?v=1.6.29";
import { classifyGearEntry } from "./item-classification.js?v=1.6.29";

const round = (value) => Number(Number(value).toFixed(5));
const factsAliases = new Map([
  ["рука творца", "creator-hand"],
  ["архитектор войны", "war-architect"],
  ["создатель патронов", "cartridge-maker"],
  ["продвинутое усовершенствование", "advanced-upgrade"],
  ["ухищрения создателя", "smith-upgrade"]
]);

export function craftProficiencyKeys(entry) {
  if (entry.sourceType !== "gear") return [];
  const category = classifyGearEntry(entry);
  const group = globalThis.CONFIG?.DND5E?.weaponProficienciesMap?.[category.systemTypeValue];
  if (category.documentType === "weapon") {
    const fallback = {firearmPrimitive:"sim", firearmAdvanced:"mar", simpleM:"sim", simpleR:"sim", martialM:"mar", martialR:"mar"};
    return [category.baseItem, category.systemTypeValue, group ?? fallback[category.systemTypeValue]].filter(Boolean);
  }
  const dependencies = entry.ammunition?.compatibility ?? entry.attachment?.compatibility ?? [];
  return Array.isArray(dependencies) ? dependencies.filter((key) => key && key !== "all") : [];
}

export function craftActorFacts(actor, { tool, workshop, entry, implantBonus = 0 } = {}) {
  const classLevels = {};
  const features = new Set();
  const implants = new Set(implantBonus > 0 ? ["ruka-boga"] : []);
  for (const item of actor?.items?.contents ?? actor?.items ?? []) {
    const flags = item.flags?.[MODULE_ID] ?? {};
    if (item.type === "class") {
      const identifier = flags.classIdentifier ?? item.system?.identifier;
      if (identifier) classLevels[identifier === "craftsman" ? CRAFTSMAN_CLASS_IDENTIFIER : identifier] = Number(item.system?.levels ?? 0);
    }
    if (flags.implant) {
      const installation = getImplantInstallation(item);
      if (installation.installed) {
        const compatibility = getImplantCompatibility(actor,item);
        if (compatibility.safe || (compatibility.requiresUnion && installation.united)) {
          const key = flags.gearId || flags.sourceId || flags.implant.id;
          if (key) implants.add(key);
        }
      }
    }
    if (item.type !== "feat" || flags.pending === true) continue;
    const ids = [flags.featureId, flags.featId, flags.sourceId, item.system?.identifier].filter(Boolean);
    const alias = factsAliases.get(String(item.name ?? "").trim().toLocaleLowerCase("ru-RU"));
    for (const id of [...ids, ...ids.map((value) => String(value).split("::").at(-1)), alias].filter(Boolean)) {
      features.add(id);
    }
  }
  const keys = entry.proficiencyKeys ?? craftProficiencyKeys(entry);
  const proficiency = actor?.system?.traits?.weaponProf?.value;
  return {
    classLevels, features: [...features], rarity: entry.rarity,
    toolRank: tool?.rank, workshopRank: workshop?.rank,
    implants: [...implants],
    itemProficiency: keys.some((key) => proficiency?.has?.(key) || proficiency?.includes?.(key)
      || actor?.system?.tools?.[key]?.value > 0)
  };
}

export function buildDirectCraftQuote(profile, input, {
  entry, actor, tool, toolId, workshop, workshopOptions = [], toolChoices = [],
  predominantMaterial, baseRawMaterial, implantBonus, magicSource = null
}) {
  const errors = [];
  const checks = { tool:[], workshop:[], recipe:[], resources:[] };
  const issue = (stage, message) => {
    errors.push(message);
    checks[stage].push(message);
  };
  const rarity = profile.goal.rarities[entry.rarity];
  const spell = profile.goal.spellLevels[entry.spellLevel ?? -1];
  const targetRank = Math.max(Number(entry.rank ?? 0), rarity?.rank ?? 0);
  const requirement = profile.requirements;
  const toolRank = targetRank + requirement.rankOffset;
  if (profile.mode === "preview") errors.push("Этот способ пока доступен для расчёта.");
  if (requirement.tool !== "none" && toolRank >= 0
    && (!toolId || !tool || tool.rank < toolRank)) issue("tool", "Нужен исправный инструмент подходящего семейства, ранг " + toolRank + " или выше.");
  if (input.toolItemId && !tool) issue("tool", "Выбранный инструмент недоступен.");
  if (requirement.workshop && (!workshop || !workshop.type || workshop.rank < targetRank
    || (requirement.workshopType && workshop.type !== requirement.workshopType))) issue("workshop", "Нужна подтверждённая мастерская нужного типа, ранг " + targetRank + " или выше.");
  if (input.workshopId && !workshop) issue("workshop", "Выбранная мастерская недоступна.");
  if (requirement.blueprint) {
    const owned = (actor.items?.contents ?? actor.items ?? []).some((item) =>
      item.flags?.[MODULE_ID]?.craftBlueprintId === entry.id && Number(item.system?.quantity ?? 1) > 0);
    if (!owned && !workshopOptions.some((row) => row.blueprints?.includes(entry.id))) {
      issue("recipe", "Нет подтверждённого чертежа.");
    }
  }
  const actorLevel = Number(actor.system?.details?.level ?? 0);
  if (rarity?.level > actorLevel) issue("recipe", "Нужен уровень персонажа " + rarity.level + " или выше.");
  if (profile.mode === "queue" && entry.sourceType === "magicItem" && !magicSource) {
    issue("recipe", "Нет карточки в каноническом компендиуме магических предметов.");
  }
  if (requirement.spell && magicSource) {
    const activities = magicSource.system?.activities;
    const ownActivities = activities?.contents ?? (activities ? [...(activities.values?.() ?? Object.values(activities))] : []);
    if (ownActivities.some((activity) => activity?.type === "cast" || activity?.spell?.uuid)) {
      issue("recipe", "Для этого предмета необходимо ежедневное вложение заклинания.");
    }
  }
  const price = Number(entry.priceGoldEquivalent ?? entry.priceGold ?? 0);
  const materialsText = String(entry.materials ?? "").trim();
  const standardMaterials = /^(?:[-—–]|нет|не требуется|стандарт(?:ные)?|доступные|распростран[её]нные)$/iu;
  if (entry.sourceType === "magicItem" && materialsText && !standardMaterials.test(materialsText)
    && !profile.cost.ingredients.length) {
    issue("resources", /^труднодоступные$/iu.test(materialsText)
      ? "Для рецепта нужно указать труднодоступное сырьё."
      : "Требуемое сырьё: " + materialsText);
  }
  const unitGoal = spell?.gold ?? (profile.goal.kind === "fixed" ? profile.goal.gold : profile.goal.kind === "rarity" ? rarity?.gold ?? 0 : price);
  const consumable = profile.goal.kind === "rarity" && entry.isConsumable ? 0.5 : 1;
  const hours = input.hoursPerDay ?? 8;
  let rate = evaluateCraftRate(profile, craftActorFacts(actor, { tool, workshop, entry, implantBonus }), hours);
  if (entry.timeMultiplier && entry.timeMultiplier !== 1) {
    rate = {...rate,dailyGold:rate.dailyGold*entry.timeMultiplier,hourlyGold:rate.hourlyGold*entry.timeMultiplier,
      breakdown:[...rate.breakdown,{label:"Уровень родового предмета",operation:"multiply",value:entry.timeMultiplier}]};
  }
  const targetGold = round(unitGoal * input.quantity * consumable * rate.goalMultiplier);
  if (spell?.days && targetGold > 0) {
    const dailyGold = targetGold / (spell.days * input.quantity);
    rate = {...rate,dailyGold,hourlyGold:dailyGold / 8,
      breakdown:[{label:"Таблица свитков",operation:"base",value:dailyGold}]};
  }
  if (!(targetGold > 0)) issue("recipe", "Для предмета не задана положительная цель работы.");
  const minimumMinutes = Math.max(profile.minimumMinutes, (spell?.days ?? 0) * 480 * input.quantity);
  const experienceCost = Math.ceil(unitGoal * input.quantity * consumable * (profile.cost.experienceFractions[entry.rarity] ?? 0));
  if (profile.mode === "queue" && experienceCost > 0) issue("recipe", "Этот рецепт требует списания опыта.");
  if (profile.mode === "queue" && !["gear","magicItem"].includes(entry.sourceType)) {
    issue("recipe", "Для этого действия требуется отдельный способ выдачи.");
  }
  const pack = entry.sourceType === "gear" ? getCraftGearPack(entry) : null;
  const substitute = input.materialId && predominantMaterial?.id !== entry.predominantMaterialId ? predominantMaterial : null;
  const workMinutes = Math.max(minimumMinutes, targetGold / rate.hourlyGold * 60);
  let cost;
  try {
    cost = quoteConfiguredCost(profile, {
      output: { ...entry, priceGold: price }, quantity: input.quantity,
      unitGoal: unitGoal * consumable, predominantMaterial, baseRawMaterial
    });
  } catch {
    cost = {};
    issue("resources", profile.cost.kind === "sourceMaterial"
      ? "В каталоге не указан материал усовершенствования."
      : "В каталоге не хватает данных о преобладающем материале или базовом сырье.");
  }
  return {
    errors, checks, rate, cost, targetGold, minimumMinutes, workMinutes, toolId, toolRank,
    requiredWorkshopRank: targetRank, tool, toolChoices, workshop, workshopOptions,
    experienceCost,
    outputs: [{
      sourceType:entry.sourceType, sourceId:entry.id, name:pack?.actorName ?? entry.name,
      quantity:input.quantity * (pack?.quantity ?? 1), orderedQuantity:input.quantity,
      unitPriceGold:pack?.actorPriceGoldEquivalent ?? price,
      unitWeightLb:pack?.actorWeight ?? Number(entry.weight ?? 0),
      ...(substitute ? {materialId:substitute.id, materialName:substitute.name} : {}),
      ...(magicSource?.id ? { sourceDocumentId: magicSource.id } : {})
    }]
  };
}
