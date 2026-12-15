import { MODULE_ID } from "../constants.js";

export const SPELL_RING_ID = "кольцо-хранения-заклинаний";
const pending = new WeakSet();
// The same usage config reaches both hooks, even if a linked entry disappears during the dialog.
const ringUses = new WeakSet();

export function isSpellRing(item) {
  return item?.flags?.[MODULE_ID]?.magicItemId === SPELL_RING_ID;
}

function isStored(activity) {
  return activity?.flags?.[MODULE_ID]?.storedSpell === true;
}

function availableSpell(item) {
  const system = item.system;
  return item.type === "spell" && !item.flags?.dnd5e?.cachedFor && !system.linkedActivity
    && system.level >= 1 && system.level <= 5
    && ["spell", "pact"].includes(system.method) && system.prepared !== 0 && system.prepared !== false;
}

function spellSlots(actor) {
  const slots = [];
  for (const [key, slot] of Object.entries(actor.system.spells ?? {})) {
    if (!/^(spell[1-5]|pact)$/.test(key) || !(slot?.value > 0)) continue;
    const level = key === "pact" ? slot.level : Number(key.at(-1));
    if (Number.isInteger(level) && level >= 1 && level <= 5) slots.push({ key, level, value: slot.value });
  }
  return slots;
}

function requireOwner(ring) {
  const actor = ring?.actor;
  if (!actor?.isOwner || ring.isOwner === false || !isSpellRing(ring) || actor.items.get(ring.id) !== ring) {
    throw Error("Выберите своё Кольцо хранения заклинаний.");
  }
  return actor;
}

export function droppedRingSpell(ring, uuid) {
  if (typeof uuid !== "string" || !uuid) return null;
  const actor = requireOwner(ring);
  const spell = actor.items.get(uuid.split(".").at(-1));
  return spell?.uuid === uuid && availableSpell(spell)
    && spellSlots(actor).some(slot => slot.level >= spell.system.level) ? spell : null;
}

export async function useRingSpell(ring, id) {
  requireOwner(ring);
  const entry = ring.system.activities.get(id);
  if (!isStored(entry) || !canUseRingEntry(entry) || entry.type !== "cast") {
    throw Error("Заклинание недоступно. Проверьте содержимое, экипировку и настройку кольца.");
  }
  return entry.use();
}

export function ringContents(ring) {
  const entries = [], spent = [];
  let used = 0;
  for (const activity of ring.system.activities.values()) {
    if (!isStored(activity)) continue;
    if (activity.uses.spent > 0) spent.push(activity.id);
    else {
      entries.push({ id: activity.id, name: activity.name, level: activity.spell.level,
        img: activity.img, usable: canUseRingEntry(activity) });
      used += activity.spell.level;
    }
  }
  return { entries, used, spent };
}

export function ringOptions(ring) {
  const actor = requireOwner(ring);
  const slots = spellSlots(actor);
  const spells = Array.from(actor.items.values()).filter(availableSpell)
    .filter(spell => slots.some(slot => slot.level >= spell.system.level));
  return { ...ringContents(ring), slots, spells };
}

function storedActivity(id, actor, source, level) {
  const ability = source.abilityMod || source.system.ability || actor.system.attributes?.spellcasting;
  const stats = actor.system.abilities?.[ability];
  const activities = source.system.activities;
  const modifier = activities?.getByType?.("attack")?.[0]?.labels?.modifier;
  const attack = String(modifier ?? "").trim() && Number.isFinite(Number(modifier))
    ? Number(modifier) : stats?.attack?.value ?? stats?.attack;
  const dc = activities?.getByType?.("save")?.[0]?.save?.dc;
  // dnd5e adds any activity-specific bonus after applying the fixed DC.
  const save = dc?.bonus ? stats?.dc : dc?.value ?? stats?.dc;
  if (!Number.isFinite(attack) || !Number.isFinite(save)) {
    throw Error("Не удалось определить Сл и бонус атаки заклинателя.");
  }
  return {
    _id: id, type: "cast", name: source.name, img: source.img,
    flags: { [MODULE_ID]: { storedSpell: true } },
    visibility: { requireAttunement: true, requireMagic: true },
    consumption: { spellSlot: false, scaling: { allowed: false, max: "" },
      targets: [{ type: "activityUses", value: "1" }] },
    uses: { spent: 0, max: "1", recovery: [] },
    spell: {
      uuid: source.uuid, ability, level, spellbook: true,
      properties: ["vocal", "somatic", "material"],
      challenge: { override: true, attack: String(attack), save: String(save) }
    }
  };
}

export async function storeRingSpell(ring, { spellId, slot, allowLoss = false }) {
  const actor = ring?.actor;
  if (pending.has(actor)) return "busy";
  requireOwner(ring);
  const source = actor.items.get(spellId);
  const selected = spellSlots(actor).find(entry => entry.key === slot);
  if (!source || !availableSpell(source) || !selected || selected.level < source.system.level) {
    throw Error("Заклинание или ячейка больше недоступны.");
  }
  const { used, spent } = ringContents(ring);
  const overflow = used + selected.level > 5;
  if (overflow && !allowLoss) return "overflow";
  const path = `system.spells.${slot}.value`;
  const patch = {};
  if (!overflow) {
    const id = crypto.randomUUID().replaceAll("-", "").slice(0, 16);
    patch[`system.activities.${id}`] = storedActivity(id, actor, source, selected.level);
    // Keep the linked spell available for follow-up rolls from chat until the next charge.
    for (const oldId of spent) patch[`system.activities.-=${oldId}`] = null;
  }
  pending.add(actor);
  try {
    if (!await actor.update({ [path]: selected.value - 1 })) {
      throw Error("Не удалось потратить ячейку.");
    }
    if (overflow) return "lost";
    try {
      if (!await ring.update(patch)) throw Error("Не удалось сохранить заклинание в кольце.");
    } catch (error) {
      if (actor.system.spells[slot].value === selected.value - 1) await actor.update({ [path]: selected.value });
      throw error;
    }
    return "stored";
  } finally {
    pending.delete(actor);
  }
}

export function canUseRingEntry(entry) {
  if (!isStored(entry)) return true;
  const ring = entry.item;
  return isSpellRing(ring) && ring.system.equipped && ring.system.attuned
    && ring.system.activities.get(entry.id)?.uses.spent === 0;
}

export function prepareRingUse(activity, usage) {
  const item = activity?.item;
  const entry = item?.flags?.dnd5e?.cachedFor ? item.system?.linkedActivity : null;
  const stored = isStored(entry);
  if (!stored && !ringUses.has(usage)) return true;
  if (!stored || !canUseRingEntry(entry)) {
    globalThis.ui?.notifications?.warn("Наденьте кольцо, настройтесь на него и выберите сохранённое заклинание.");
    return false;
  }
  ringUses.add(usage);
  usage.cause = { ...usage.cause, activity: entry.relativeUUID, resources: true };
  usage.consume = { ...usage.consume, spellSlot: false };
  return true;
}
