import { calculateMaterialReservation, resolveDailyProgressGold } from "./crafting-rules.js";

const text = (value) => String(value ?? "").trim();
const entries = (value) => Object.entries(value ?? {});
const strings = (values) => [...new Set(Array.isArray(values) ? values.map(text).filter(Boolean) : [])];

function number(value, fallback, min = 0, max = 1e9) {
  const result = value == null ? fallback : Number(value);
  if (!Number.isFinite(result) || result < min || result > max) throw new Error("Недопустимое число в правиле крафта.");
  return result;
}

function choice(value, options, fallback) {
  const key = text(value) || fallback;
  if (!options.includes(key)) throw new Error("Недопустимый параметр правила крафта.");
  return key;
}

function normalizeBonus(bonus) {
  return {
    id: text(bonus.id), label: text(bonus.label),
    operation: choice(bonus.operation, ["add", "multiply", "goal"], "add"),
    source: choice(bonus.source, ["constant", "toolRank", "workshopRank", "classLevel"], "constant"),
    key: text(bonus.key), feature: text(bonus.feature), implant: text(bonus.implant),
    itemProficiency: bonus.itemProficiency === true,
    value: number(bonus.value, 0, -10000, 10000), roundDown: bonus.roundDown === true,
    min: bonus.min == null ? null : number(bonus.min, 0),
    table: (Array.isArray(bonus.table) ? bonus.table : []).map((value) => number(value, 0))
  };
}

export function normalizeCraftProfile(value) {
  const id = text(value?.id);
  const label = text(value?.label);
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/u.test(id) || !label || label.length > 120) throw new Error("Нужны корректный ID и название типа крафта.");
  const { match = {}, rate = {}, goal = {}, cost = {}, requirements = {} } = value;
  const bonuses = (Array.isArray(value.bonuses) ? value.bonuses : []).map(normalizeBonus);
  if (bonuses.some((bonus) => !bonus.id || !bonus.label) || new Set(bonuses.map((bonus) => bonus.id)).size !== bonuses.length) {
    throw new Error("Каждому бонусу нужны название и уникальный ID.");
  }
  return {
    id, label, revision: Math.floor(number(value.revision, 1, 1)),
    priority: number(value.priority, 0, -10000, 10000),
    mode: choice(text(value.mode) === "upgrade" ? "queue" : value.mode, ["queue", "alchemy", "preview"], "queue"),
    commonBonuses: value.commonBonuses === true,
    references: (Array.isArray(value.references) ? value.references : []).map((row) => ({
      id:text(row.id),label:text(row.label),category:text(row.category),rank:number(row.rank,0,0,9),
      gold:number(row.gold,0),tool:text(row.tool),timeMultiplier:number(row.timeMultiplier,1,0.00001),
      note:text(row.note),costs:(Array.isArray(row.costs) ? row.costs : []).map((cost) => ({
        label:text(cost.label),gold:number(cost.gold,0)
      }))
    })),
    materialVariants: Object.fromEntries(entries(value.materialVariants).map(([key, ids]) => [key,strings(ids)])),
    match: {
      sourceType: text(match.sourceType) || "gear", categories: strings(match.categories),
      ids: strings(match.ids), excludeCategories: strings(match.excludeCategories)
    },
    rate: {
      unit: choice(rate.unit, ["day", "hour"], "day"), gold: number(rate.gold, 5, 0.00001),
      multiplier: number(rate.multiplier, 1, 0.00001, 10000), overtime: rate.overtime !== false
    },
    goal: {
      kind: choice(goal.kind, ["price", "fixed", "rarity"], "price"),
      multiplier: number(goal.multiplier, 1, 0.00001, 10000), gold: number(goal.gold, 0),
      rarities: Object.fromEntries(entries(goal.rarities).map(([key, row]) => [key, {
        gold: number(row.gold, 0), level: number(row.level, 0, 0, 20), rank: number(row.rank, 0, 0, 9)
      }])),
      spellLevels: (Array.isArray(goal.spellLevels) ? goal.spellLevels : []).map((row) => ({
        days: number(row.days, 1), gold: number(row.gold, 0)
      }))
    },
    rarityMultipliers: Object.fromEntries(entries(value.rarityMultipliers).map(([key, n]) => [key, number(n, 1, 0.00001)])),
    cost: {
      kind: choice(cost.kind, ["materials", "sourceMaterial", "fixed", "gold", "none"], "materials"),
      fraction: number(cost.fraction, 0.5, 0, 100), gold: number(cost.gold, 0),
      substituteIds: strings(cost.substituteIds),
      ingredients: (Array.isArray(cost.ingredients) ? cost.ingredients : []).map((row) => {
        const materialId = text(row.materialId);
        if (!materialId) throw new Error("В строке расхода нужен материал.");
        return { materialId, quantity: number(row.quantity, 0, 0.00001) };
      }),
      experienceFractions: Object.fromEntries(entries(cost.experienceFractions).map(([key, n]) => [key, number(n, 0, 0, 100)]))
    },
    requirements: {
      tool: choice(requirements.tool, ["recipe", "fixed", "none"], "recipe"),
      toolId: text(requirements.toolId), rankOffset: Math.trunc(number(requirements.rankOffset, 0, -9, 9)),
      workshop: requirements.workshop === true, workshopType: text(requirements.workshopType),
      blueprint: requirements.blueprint === true, spell: requirements.spell === true
    },
    minimumMinutes: number(value.minimumMinutes, 0, 0, 960), bonuses
  };
}

export function mergeCraftProfiles(seeds, worldRules) {
  const profiles = new Map((seeds?.profiles ?? []).map((profile) => [profile.id, profile]));
  for (const [id, override] of entries(worldRules?.rules)) {
    if (override.archived) profiles.delete(id);
    else profiles.set(id, override);
  }
  return [...profiles.values()].map(normalizeCraftProfile)
    .sort((a, b) => b.priority - a.priority || a.label.localeCompare(b.label, "ru-RU"));
}

export function resolveCraftProfileBonuses(profile, defaults = []) {
  const bonuses = new Map((profile.commonBonuses ? defaults : []).map((bonus) => [bonus.id, normalizeBonus(bonus)]));
  for (const bonus of profile.bonuses) bonuses.set(bonus.id, bonus);
  return [...bonuses.values()];
}

export function matchCraftProfiles(profiles, entry) {
  return profiles.filter(({ match }) =>
    match.sourceType === entry.sourceType
    && (!match.ids.length || match.ids.includes(entry.id))
    && (!match.categories.length || match.categories.includes(entry.equipmentType))
    && !match.excludeCategories.includes(entry.equipmentType)
  ).sort((a, b) => b.priority - a.priority
    || Number(b.match.ids.length > 0) - Number(a.match.ids.length > 0));
}

export function evaluateCraftRate(profile, facts = {}, hours = 8) {
  const duration = number(hours, 8, 0.5, 16);
  const { rate } = profile;
  const baseGold = rate.unit === "hour" ? rate.gold * duration : rate.gold;
  const rows = [{ label: "Базовая ставка", operation: "base", value: baseGold }];
  let adjusted = baseGold;
  let multiplier = rate.multiplier * (profile.rarityMultipliers[facts.rarity] ?? 1);
  let goalMultiplier = profile.goal.multiplier;
  for (const bonus of profile.bonuses) {
    if ((bonus.feature && !facts.features?.includes(bonus.feature))
      || (bonus.implant && !facts.implants?.includes(bonus.implant))
      || (bonus.itemProficiency && !facts.itemProficiency)) continue;
    const input = {
      toolRank: facts.toolRank, workshopRank: facts.workshopRank,
      classLevel: facts.classLevels?.[bonus.key]
    }[bonus.source];
    if (input == null && bonus.source !== "constant") continue;
    let value = bonus.source === "constant" ? bonus.value
      : bonus.table.length ? bonus.table[input] ?? 0 : input * bonus.value;
    if (bonus.roundDown) value = Math.floor(value);
    if (bonus.min != null) value = Math.max(value, bonus.min);
    if (!Number.isFinite(value) || (bonus.operation !== "add" && value <= 0)) continue;
    if (bonus.operation === "add") adjusted += value;
    if (bonus.operation === "multiply") multiplier *= value;
    if (bonus.operation === "goal") goalMultiplier *= value;
    rows.push({ label: bonus.label, operation: bonus.operation, value });
  }
  if (rate.unit === "day" && rate.overtime && duration > 8) {
    const overtime = resolveDailyProgressGold({hours: duration}) / 5;
    adjusted *= overtime;
    rows.push({ label: "Дополнительные часы", operation: "multiply", value: overtime });
  }
  if (rate.multiplier !== 1) rows.push({ label: profile.label, operation: "multiply", value: rate.multiplier });
  const dailyGold = adjusted * multiplier;
  if (!Number.isFinite(dailyGold) || dailyGold <= 0 || !Number.isFinite(goalMultiplier) || goalMultiplier <= 0) {
    throw new Error("Правило крафта должно давать положительный конечный прогресс.");
  }
  return { dailyGold, hourlyGold: dailyGold / duration, goalMultiplier, breakdown: rows };
}

export function quoteConfiguredCost(profile, { output, quantity, unitGoal, predominantMaterial, baseRawMaterial }) {
  const { kind, fraction, gold, ingredients } = profile.cost;
  const currencyCopper = Math.round(100 * quantity * (gold + (kind === "gold" ? unitGoal * fraction : 0)));
  const extras = ingredients.map((row) => ({ materialId: row.materialId, quantity: row.quantity * quantity }));
  const budget = Number(output.priceGold ?? output.priceGoldEquivalent ?? 0) * quantity * fraction;
  if (kind === "sourceMaterial") {
    if (text(output.upgrade?.type).toLocaleLowerCase("ru-RU") !== "материал") {
      return { currencyCopper, ingredients: extras };
    }
    const price = Number(output.upgrade.priceGold ?? output.priceGold ?? 0);
    const unitPrice = Number(predominantMaterial?.priceGold);
    if (!predominantMaterial?.id || !(unitPrice > 0) || !(price > 0)) throw new Error("Не указан материал усовершенствования.");
    const units = Number((price / unitPrice * quantity).toFixed(5));
    const weight = Number(predominantMaterial.weightLb ?? predominantMaterial.weight ?? 0);
    return {
      currencyCopper, ingredients: [{materialId:predominantMaterial.id,quantity:units}, ...extras],
      sourceMaterialWeightLb: Number((weight * units).toFixed(5))
    };
  }
  if (kind !== "materials" || budget === 0) return { currencyCopper, ingredients: extras };
  const mass = (material) => Number(material?.weightLb ?? material?.weight);
  const quote = calculateMaterialReservation({
    totalPriceGold: budget * 2, totalWeightLb: Number(output.weight ?? 0) * quantity,
    predominantMaterial, baseRawMaterial
  });
  return {
    ...quote, currencyCopper, ingredients: extras, materialAccountingVersion: 2,
    predominantMaterialId: predominantMaterial.id, predominantUnitWeightLb: mass(predominantMaterial),
    baseRawMaterialId: baseRawMaterial.id, baseRawUnitWeightLb: mass(baseRawMaterial),
    baseRawQuantity: quote.baseRawMaterialQuantity
  };
}

export function planCraftQueueWork(project, hourlyGold, availableMinutes) {
  const remaining = Math.max(0, project.targetGold - project.progressGold);
  const minimum = Math.max(0, (project.minimumMinutes ?? 0) - (project.workedMinutes ?? 0));
  const minutes = Math.min(availableMinutes, Math.max(minimum, remaining * 60 / hourlyGold));
  return { minutes, progressGold: Math.min(remaining, hourlyGold * minutes / 60) };
}
