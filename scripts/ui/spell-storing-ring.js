import { isSpellRing, ringContents, ringOptions, droppedRingSpell, storeRingSpell, useRingSpell }
  from "../data/spell-storing-ring.js?v=1.6.50";
import { escapeFoundryHtml as escape } from "../shared/foundry-values.js";
import { bindAnchoredTooltips } from "./anchored-overlay.js?v=1.4.392";

const title = "Кольцо хранения заклинаний";
const windows = new WeakMap();
const levels = ["", "I", "II", "III", "IV", "V"];
const api = globalThis.foundry?.applications?.api;
const Base = api?.HandlebarsApplicationMixin ? api.HandlebarsApplicationMixin(api.ApplicationV2) : class {};

async function selectRing(actor, DialogV2) {
  if (!actor?.isOwner) throw Error("Выберите своего персонажа.");
  const rings = Array.from(actor.items.values()).filter(isSpellRing);
  if (!rings.length) throw Error("У персонажа нет Кольца хранения заклинаний.");
  if (rings.length === 1) return rings[0];
  const options = rings.map((ring, index) => {
    const status = ring.system.equipped ? "надето" : "в инвентаре";
    return `<option value="${escape(ring.id)}">${index + 1}. ${escape(ring.name)} · ${status} · ${ringContents(ring).used} из 5</option>`;
  });
  const id = await DialogV2.wait({
    window: { title }, content: `<label>Кольцо<select name="choice">${options.join("")}</select></label>`,
    rejectClose: false, buttons: [
      { action: "cancel", label: "Отмена", callback: () => false },
      { action: "choose", label: "Выбрать", callback: (_event, button) => button.form.elements.choice.value }
    ]
  });
  return id ? actor.items.get(id) : null;
}

const normalize = text => text.trim().toLowerCase().replaceAll("ё", "е");
export function matchesSpell(name, query) {
  return normalize(name).includes(normalize(query));
}

export function spellHint(preview) {
  return preview.replace(/<br\s*\/?>/giu, "\n")
    .replace(/@[\w.]+\[[^\]]+\]\{([^}]+)\}/gu, "$1")
    .replace(/\[\[(?:\/(?:r|roll|damage|heal)\s+)?([^\]]+)\]\]/giu, "$1")
    .replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}

function changed(diff, fields) {
  return fields.some(field => {
    const [root, key] = field.split(".");
    return key ? Object.hasOwn(diff[root] ?? {}, key) || Object.keys(diff).some(k => k === field || k.startsWith(field + "."))
      : Object.hasOwn(diff, root);
  });
}

export class SpellStoringRingApp extends Base {
  static DEFAULT_OPTIONS = {
    classes: ["rebreya-main", "rm-spell-ring"],
    position: { width: 610, height: 664 },
    window: { title, icon: "fa-solid fa-ring", resizable: true },
    actions: {
      store(_event, target) { return this.run("store", target.dataset); },
      cast(_event, target) { return this.run("cast", target.dataset); },
      clear() { this.filter(""); this.element.querySelector("input").focus(); }
    }
  };

  static PARTS = { body: { template: "modules/rebreya-main/templates/spell-storing-ring.hbs" } };

  get title() {
    return this.ring?.name || title;
  }

  constructor(ring, DialogV2) {
    super();
    this.ring = ring;
    this.dialog = DialogV2;
    this.query = "";
    this.unlisten = [];
  }

  async _prepareContext() {
    const { actor, system, img } = this.ring;
    const { entries, used, spells, slots } = ringOptions(this.ring);
    const list = this.element?.querySelector(".sr-list");
    this.scroll = list?.scrollTop ?? 0;
    const search = this.element?.querySelector("input");
    this.caret = search && search === search.ownerDocument.activeElement ? search.selectionStart : null;
    const choices = slots.sort((a, b) => a.level - b.level).map(slot => ({
      ...slot, numeral: levels[slot.level], pact: slot.key === "pact", overflow: used + slot.level > 5
    }));
    return {
      img, owner: actor.name, used, query: this.query, full: used >= 5,
      status: !system.equipped ? "Кольцо не надето" : !system.attuned ? "Требуется настройка" : "Надето и настроено",
      ready: system.equipped && system.attuned,
      capacity: Array.from({ length: 5 }, (_, i) => i < used),
      entries,
      spells: spells.sort((a, b) => a.name.localeCompare(b.name, "ru")).map(spell => ({
        id: spell.id, img: spell.img, name: spell.name, level: spell.system.level,
        slots: choices.filter(s => s.level >= spell.system.level),
        full: used < 5 && used + spell.system.level > 5
      }))
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    this.bindings?.abort();
    this.bindings = new AbortController();
    const { signal } = this.bindings;
    const root = this.element;
    const search = root.querySelector("input");
    search.addEventListener("input", () => this.filter(search.value), { signal });
    this.filter(this.query);
    root.querySelector(".sr-list").scrollTop = this.scroll;
    if (this.caret != null) {
      search.focus({ preventScroll: true });
      search.setSelectionRange(this.caret, this.caret);
    }
    bindAnchoredTooltips(root, root.querySelectorAll("[data-description]"), {
      signal, className: "rm-ring-description", getText: target => this.description(target.dataset)
    });
    root.addEventListener("dragover", event => {
      event.preventDefault();
      root.classList.add("sr-drag");
    }, { signal });
    root.addEventListener("dragleave", event => {
      if (!root.contains(event.relatedTarget)) root.classList.remove("sr-drag");
    }, { signal });
    root.addEventListener("drop", event => {
      event.preventDefault();
      event.stopPropagation();
      root.classList.remove("sr-drag");
      try {
        const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
        const spell = data.type === "Item" && droppedRingSpell(this.ring, data.uuid);
        if (!spell) throw Error("Перетащите доступное заклинание с листа этого персонажа.");
        this.filter(spell.name, spell.id);
        root.querySelector("[data-spell-row]:not([hidden]) button")?.focus();
      } catch (error) { ui.notifications.warn(error.message); }
    }, { signal });
  }

  filter(query, selectedId = null) {
    this.query = query;
    const root = this.element;
    root.querySelector("input").value = query;
    root.querySelector('[data-action="clear"]').hidden = !query;
    let visible = 0;
    for (const row of root.querySelectorAll("[data-spell-row]")) {
      row.hidden = selectedId ? row.dataset.spellRow !== selectedId : !matchesSpell(row.dataset.name, query);
      if (!row.hidden) visible++;
    }
    root.querySelector(".sr-none").hidden = visible > 0;
    root.querySelector(".sr-list").scrollTop = 0;
  }

  description({ description, entryId }) {
    const source = entryId ? this.ring.system.activities.get(entryId)?.cachedSpell
      : this.ring.actor.items.get(description);
    const html = source?.system.description?.value;
    if (!html) return source?.name;
    const text = foundry.applications.ux.TextEditor.implementation.previewHTML(html, 520);
    return spellHint(text) || source.name;
  }

  async run(action, { spellId, slot, entryId }) {
    if (this.busy || !this.rendered) return;
    this.busy = true;
    this.element?.setAttribute("aria-busy", "true");
    try {
      if (action === "cast") {
        await useRingSpell(this.ring, entryId);
      } else {
        const choice = { spellId, slot };
        let result = await storeRingSpell(this.ring, choice);
        if (result === "overflow") {
          const yes = await this.dialog.confirm({
            window: { title }, content: "<p>Заклинание не поместится. Потратить ячейку без эффекта?</p>",
            yes: { label: "Потратить ячейку" }, no: { label: "Отмена", default: true }, rejectClose: false
          });
          if (!yes || !this.rendered) return;
          result = await storeRingSpell(this.ring, { ...choice, allowLoss: true });
        }
        if (result === "lost") globalThis.ui?.notifications?.warn("Ячейка потрачена. Заклинание не поместилось.");
        if (result === "stored" || result === "lost") this.dirty = true;
      }
    } catch (error) {
      globalThis.ui?.notifications?.warn(error.message);
    } finally {
      this.busy = false;
      this.element?.removeAttribute("aria-busy");
      if (this.dirty && this.rendered) await this.refresh();
    }
  }

  async refresh() {
    clearTimeout(this.timer);
    this.dirty = false;
    const actor = this.ring.actor;
    if (!actor?.isOwner || actor.items.get(this.ring.id) !== this.ring || !isSpellRing(this.ring)) return this.close();
    return this.render({ window: { title: this.title } });
  }

  watch(hooks) {
    if (!hooks?.on) return;
    const actor = this.ring.actor;
    const listen = (event, handler) => {
      const id = hooks.on(event, handler);
      this.unlisten.push(() => hooks.off(event, id));
    };
    const queue = () => {
      this.dirty = true;
      if (this.busy) return;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => { if (this.rendered && !this.busy) void this.refresh(); }, 16);
    };
    listen("updateActor", (doc, diff) => {
      if (doc === actor && changed(diff, ["system.spells", "ownership"])) queue();
    });
    listen("deleteActor", doc => { if (doc === actor) void this.close(); });
    listen("updateItem", (doc, diff) => {
      if (doc.actor !== actor) return;
      if (doc.id === this.ring.id) {
        if (changed(diff, ["system.activities", "system.equipped", "system.attuned", "img", "name", "flags.rebreya-main"])) queue();
      } else if (doc.type === "spell" && !doc.flags?.dnd5e?.cachedFor
        && changed(diff, ["system.prepared", "system.method", "system.level", "name", "img"])) queue();
    });
    for (const event of ["createItem", "deleteItem"]) listen(event, doc => {
      if (doc.actor !== actor) return;
      if (doc.id === this.ring.id && event === "deleteItem") void this.close();
      else if (doc.type === "spell" && !doc.flags?.dnd5e?.cachedFor) queue();
    });
  }

  _onClose(options) {
    clearTimeout(this.timer);
    this.bindings?.abort();
    for (const off of this.unlisten.splice(0)) off();
    windows.delete(this.ring);
    super._onClose(options);
  }
}

export async function openSpellStoringRing(item = null, {
  actor, DialogV2 = globalThis.foundry?.applications?.api?.DialogV2, hooks = globalThis.Hooks
} = {}) {
  try {
    const tokens = globalThis.canvas?.tokens?.controlled ?? [];
    if (!item && !actor && tokens.length > 1) throw Error("Выберите одного персонажа.");
    const ring = item ? item.actor?.items.get(item.id)
      : await selectRing(actor ?? tokens[0]?.actor ?? globalThis.game?.user?.character, DialogV2);
    if (!ring) return;
    const opened = windows.get(ring);
    if (opened) {
      const app = await opened;
      await app.maximize();
      app.bringToFront();
      return app;
    }
    const app = new SpellStoringRingApp(ring, DialogV2);
    const ready = app.render({ force: true }).then(() => app);
    windows.set(ring, ready);
    try { await ready; } catch (error) { windows.delete(ring); throw error; }
    app.watch(hooks);
    return app;
  } catch (error) {
    globalThis.ui?.notifications?.warn(error.message);
  }
}
