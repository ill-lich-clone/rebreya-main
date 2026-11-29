import { MODULE_ID } from "../constants.js";
import { HARDY_SPIRIT_ACTIVITY_ID, isHardySpirit } from "../data/hardy-spirit.js?v=1.6.25";

const healedUses = new WeakSet();

function isBattleHardenedActivity(activity) {
  return activity?.id === HARDY_SPIRIT_ACTIVITY_ID && isHardySpirit(activity.item)
    && activity.flags?.[MODULE_ID]?.hardySpirit === true;
}

export function prepareHardySpiritUse(activity) {
  if (!isBattleHardenedActivity(activity)) return;
  const actor = activity.actor ?? activity.item.actor;
  if (actor?.statuses?.has("bloodied") || actor?.statuses?.has("rebreya-bloodied")) {
    activity.updateSource({ "activation.type": "special" });
  }
}

export async function applyHardySpiritHealing(activity, results) {
  if (!isBattleHardenedActivity(activity) || !results || healedUses.has(results)) return;
  const actor = activity.actor ?? activity.item.actor;
  const consumed = results.updates?.item?.some(update => update._id === activity.item.id
    && Number(update["system.uses.spent"]) > 0);
  if (!consumed || !actor?.isOwner) return;

  healedUses.add(results);
  const modifier = Number(actor.system?.abilities?.con?.mod) || 0;
  const roll = await new globalThis.Roll(`${Math.max(1, Math.trunc(modifier))}d4`).evaluate();
  await actor.applyDamage([{ value: roll.total, type: "healing" }], { origin: results.message });
  await roll.toMessage({
    speaker: globalThis.ChatMessage?.getSpeaker({ actor }),
    flavor: "Крепкий дух · Боевая закалка"
  });
  return roll.total;
}
