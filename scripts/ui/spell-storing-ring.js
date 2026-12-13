import { isSpellRing, ringOptions, storeRingSpell } from "../data/spell-storing-ring.js?v=1.6.49";
import { escapeFoundryHtml as escape } from "../shared/foundry-values.js";

const title = "Кольцо хранения заклинаний";
const cancel = { action: "cancel", label: "Отмена", callback: () => false };

function choose(DialogV2, content, label, read) {
  const buttons = read ? [cancel, {
    action: "choose", label,
    callback: (_event, button) => read(button.form.elements.choice.value)
  }] : [{ ...cancel, label: "Закрыть" }];
  return DialogV2.wait({ window: { title }, content, buttons, rejectClose: false, close: () => null });
}

async function selectRing(actor, DialogV2) {
  if (!actor?.isOwner) throw Error("Выберите своего персонажа.");
  const rings = Array.from(actor.items.values()).filter(isSpellRing);
  if (!rings.length) throw Error("У персонажа нет Кольца хранения заклинаний.");
  if (rings.length === 1) return rings[0];
  const options = rings.map((ring, index) => {
    const status = ring.system.equipped ? "надето" : "в инвентаре";
    return `<option value="${escape(ring.id)}">${index + 1}. ${escape(ring.name)} · ${status} · ${ringOptions(ring).used} из 5</option>`;
  });
  const id = await choose(DialogV2, `<label>Кольцо<select name="choice">${options.join("")}</select></label>`,
    "Выбрать", value => value);
  return id ? actor.items.get(id) : null;
}

async function chooseSpell(ring, DialogV2) {
  const { entries, used, slots, spells } = ringOptions(ring);
  const contents = entries.map(entry => `<li>${escape(entry.name)} · ${entry.level} ур.</li>`).join("");
  const heading = `<p><strong>${escape(ring.name ?? title)}</strong> · занято ${used} из 5</p>`
    + (contents ? `<ul>${contents}</ul>` : "<p>Кольцо пусто.</p>");
  if (!spells.length) return choose(DialogV2, heading + "<p>Нет доступных заклинаний с подходящей ячейкой 1–5-го уровня.</p>");

  const choices = [];
  const groups = spells.sort((a, b) => a.name.localeCompare(b.name, "ru")).map(spell => {
    const options = slots.filter(slot => slot.level >= spell.system.level).map(slot => {
      const index = choices.push({ spellId: spell.id, slot: slot.key }) - 1;
      const kind = slot.key === "pact" ? "Магия договора" : "ячейка";
      const warning = used + slot.level > 5 ? " · не поместится" : "";
      return `<option value="${index}">${escape(spell.name)} · ${kind} ${slot.level} ур. (ост. ${slot.value})${warning}</option>`;
    });
    return `<optgroup label="${escape(spell.name)}">${options.join("")}</optgroup>`;
  });
  return choose(DialogV2, heading + `<label>Заклинание и ячейка<select name="choice">${groups.join("")}</select></label>
    <p>Вы потратите одну ячейку. Заклинание сработает при применении из кольца.</p>`,
    "Вложить", index => choices[index]);
}

export async function openSpellStoringRing(item = null, { actor, DialogV2 = globalThis.foundry?.applications?.api?.DialogV2 } = {}) {
  try {
    const tokens = globalThis.canvas?.tokens?.controlled ?? [];
    if (!item && !actor && tokens.length > 1) throw Error("Выберите одного персонажа.");
    // dnd5e passes a cloned activity item to preUseActivity. Only edit the live document.
    const ring = item ? item.actor?.items.get(item.id)
      : await selectRing(actor ?? tokens[0]?.actor ?? globalThis.game?.user?.character, DialogV2);
    if (!ring) return;
    const selection = await chooseSpell(ring, DialogV2);
    if (!selection) return;
    let result = await storeRingSpell(ring, selection);
    if (result === "overflow") {
      const confirmed = await DialogV2.confirm({
        window: { title }, content: "<p>Заклинание не поместится. Потратить ячейку без эффекта?</p>",
        yes: { label: "Потратить ячейку" }, no: { label: "Отмена" }, rejectClose: false
      });
      if (!confirmed) return;
      result = await storeRingSpell(ring, { ...selection, allowLoss: true });
    }
    if (result === "stored") globalThis.ui?.notifications?.info("Заклинание сохранено в кольце.");
    if (result === "lost") globalThis.ui?.notifications?.warn("Ячейка потрачена. Заклинание не поместилось.");
    return result;
  } catch (error) {
    globalThis.ui?.notifications?.warn(error.message);
  }
}
