import { MODULE_ID } from "../constants.js";

const FLAG = "learningTracker";
const EDUCATION = new Map([
  ["простое образование", 2], ["среднее образование", 3], ["полное образование", 4],
  ["simple-education", 2], ["middle-education", 3], ["full-education", 4]
]);
let catalog;

export function loadLearningTypes(fetcher = globalThis.fetch) {
  return catalog ??= readTypes(fetcher).catch(error => {
    catalog = undefined;
    throw error;
  });
}

async function readTypes(fetcher) {
  const response = await fetcher(new URL("../../data/downtime-activities-teyvankal-v01.json", import.meta.url));
  if (!response.ok) throw new Error("Не удалось загрузить виды обучения.");
  const data = await response.json();
  const activity = data.activities.find(row => row.id === "training");
  const options = activity.targetActions.find(row => row.id === "training-type").options;
  return options.map(({ id, label }) => {
    // Only the weapon option abbreviates its table label ("Простое/воинское оружие").
    const name = id === "weapon" ? "Простое или воинское оружие" : label;
    const row = activity.rankTable.find(t => t.training === name);
    if (!row) throw new Error("Проверьте таблицу обучения для «" + id + "».");
    return { id, label: row.training, weeklyCost: row.weeklyCost, learningPoints: row.learningPoints };
  });
}

export function canEditLearning(actor) {
  return actor?.type === "character" && (actor.isOwner || globalThis.game?.user?.isGM === true);
}

function learningBonuses(actor) {
  let education = 0;
  let trained = false;
  for (const feat of actor.itemTypes?.feat ?? []) {
    const name = (feat.name ?? "").trim().toLowerCase();
    const id = feat.system?.identifier;
    education = Math.max(education, EDUCATION.get(name) ?? EDUCATION.get(id) ?? 0);
    if (name === "обучаемый" || id === "obuchaemyy") trained = true;
  }
  return { education, trained };
}

function readDraft({ adjustment = 0, entries = [] } = {}) {
  if (!Number.isSafeInteger(adjustment) || !Array.isArray(entries)) throw new Error("Проверьте поправку и список занятий.");
  return { adjustment, entries: entries.map(({ type, name, weeks, total, learned }) => {
    if (typeof name !== "string" || !name.trim()) throw new Error("Укажите название владения.");
    if (!Number.isFinite(weeks) || weeks < 0 || (total !== null && (!Number.isFinite(total) || total < 0))) {
      throw new Error("Укажите неотрицательное количество недель.");
    }
    if (typeof learned !== "boolean") throw new Error("Проверьте отметку изучения.");
    return { type, name: name.trim(), weeks, total, learned };
  }) };
}

export function getLearningState(actor, types, draft = actor.getFlag(MODULE_ID, FLAG)) {
  const { adjustment, entries } = readDraft(draft ?? {});
  const int = actor.system.abilities.int.mod;
  const prof = actor.system.attributes.prof;
  const { education, trained } = learningBonuses(actor);
  const base = Math.max(2, 2 * int + prof);
  const limit = Math.floor((base + education) * (trained ? 1.5 : 1));
  return { adjustment, entries, int, prof, base, education, trained, limit, ...learningBudget(limit, adjustment, types, entries) };
}

export function learningBudget(limit, adjustment, types, entries) {
  const max = Math.max(0, limit + adjustment);
  let used = 0;
  for (const entry of entries) {
    const type = types.find(option => option.id === entry.type);
    if (!type) throw new Error("Неизвестный вид обучения.");
    if (entry.learned) used += type.learningPoints;
  }
  return { max, used };
}

function persisted({ adjustment, entries }) {
  return JSON.stringify({ adjustment, entries });
}

export async function saveLearning(actor, types, draft, initial) {
  if (!canEditLearning(actor)) throw new Error("Недостаточно прав для изменения обучения.");
  const current = getLearningState(actor, types);
  const before = persisted(current);
  if (before !== persisted(initial)) throw new Error("Обучение изменилось. Откройте окно заново.");
  const next = readDraft(draft);
  if (before === persisted(next)) return false;
  const { used, max } = learningBudget(current.limit, next.adjustment, types, next.entries);
  if (used > max && used > current.used) throw new Error("Недостаточно свободных очков обучения.");
  await actor.setFlag(MODULE_ID, FLAG, next);
  return true;
}
