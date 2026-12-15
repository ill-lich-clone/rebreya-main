import test from "node:test";
import assert from "node:assert/strict";
import { ringOptions, storeRingSpell, prepareRingUse } from "../scripts/data/spell-storing-ring.js";
import { filterMagicItemSpellbook } from "../scripts/integrations/magic-item-spellbook.js";

const MODULE = "rebreya-main";
const flags = { [MODULE]: { magicItemId: "кольцо-хранения-заклинаний" } };
const choice = { spellId: "s", slot: "spell2" };
function fixture() {
  const writes = [];
  const spell = { id: "s", name: "Щит", type: "spell", uuid: "Actor.a.Item.s",
    system: { level: 1, ability: "int", method: "spell", prepared: 1 } };
  const slot = { value: 3, level: 2 };
  const actor = { type: "character", isOwner: true, items: new Map([["s", spell]]),
    flags: { [MODULE]: { heroDoll: { slots: { ring1: { itemId: "r" } } } } },
    system: { abilities: { int: { dc: 16, attack: { value: 8 } } },
      spells: { spell2: slot, pact: { level: 3, value: 1 }, spell6: { level: 6, value: 1 } } },
    async update(patch) {
      writes.push(patch);
      for (const [k, v] of Object.entries(patch)) this.system.spells[k.split(".")[2]].value = v;
      return this;
    } };
  const activities = new Map();
  const ring = { id: "r", type: "equipment", actor, flags, isOwner: true,
    system: { activities, equipped: false, attuned: false, properties: new Set(["mgc"]) },
    async update(patch) {
      writes.push(patch);
      for (const [key, value] of Object.entries(patch)) {
        const id = key.split(".").at(-1);
        if (id.startsWith("-=")) this.system.activities.delete(id.slice(2));
        else this.system.activities.set(id, { ...value, id, relativeUUID: ".Item." + this.id + ".Activity." + id, item: this });
      }
      return this;
    } };
  actor.items.set("r", ring);
  return { actor, ring, slot, spell, activities, writes };
}

test("the chosen copy alone uses its native cast, and stale or unavailable charges cannot be used", async () => {
  const { useRingSpell } = await import("../scripts/data/spell-storing-ring.js");
  const { actor, ring, activities, slot } = fixture();
  actor.system.spells.pact.level = 2;
  await storeRingSpell(ring, choice);
  assert.deepEqual(ringOptions(ring).slots.map(s => [s.key, s.value]), [["spell2", 2], ["pact", 1]]);
  await storeRingSpell(ring, { ...choice, slot: "pact" });
  const [first, second] = activities.values();
  const calls = [];
  for (const e of activities.values()) e.use = async () => { calls.push(e.id); };
  assert.deepEqual(ringOptions(ring).entries.map(e => e.id), [first.id, second.id]);
  assert.equal(slot.value, 2);
  assert.equal(actor.system.spells.pact.value, 0);
  await assert.rejects(useRingSpell(ring, second.id));
  ring.system.equipped = true;
  await assert.rejects(useRingSpell(ring, second.id));
  ring.system.attuned = true;
  await useRingSpell(ring, second.id);
  assert.deepEqual(calls, [second.id]);
  assert.equal(ringOptions(ring).used, 4); // native cancellation
  second.uses.spent = 1;
  await assert.rejects(useRingSpell(ring, second.id));
  await assert.rejects(useRingSpell(ring, "unknown"));
  actor.isOwner = false;
  await assert.rejects(useRingSpell(ring, first.id));
  assert.deepEqual(calls, [second.id]);
  assert.equal(slot.value, 2);
});

test("a foreign UUID cannot select a spell even with a matching embedded id", async () => {
  const { actor, ring, spell, writes } = fixture();
  const { droppedRingSpell } = await import("../scripts/data/spell-storing-ring.js");
  assert.equal(droppedRingSpell(ring, "Actor.other.Item.s"), null);
  assert.equal(droppedRingSpell(ring, spell.uuid), spell);
  actor.items.delete(spell.id);
  assert.equal(droppedRingSpell(ring, spell.uuid), null);
  assert.equal(writes.length, 0);
});


test("upcast and pact charges fill five levels, freeze spell stats and never cast on insertion", async () => {
  const { actor, ring, slot, spell, activities } = fixture();
  await Promise.all([storeRingSpell(ring, choice), storeRingSpell(ring, choice)]);
  assert.equal(slot.value, 2);
  assert.equal(activities.size, 1);
  await storeRingSpell(ring, { ...choice, slot: "pact" });
  assert.equal(actor.system.spells.pact.value, 0);
  assert.equal(ringOptions(ring).used, 5);
  actor.system.abilities.int.dc = 12;
  const [a,b] = activities.values();
  assert.notEqual(a.id, b.id);
  assert.equal(a.type, "cast");
  assert.equal(a.spell.uuid, spell.uuid);
  assert.equal(a.spell.level, 2);
  assert.equal(b.spell.level, 3);
  assert.equal(a.spell.ability, "int");
  assert.deepEqual(a.spell.challenge, { override: true, attack: "8", save: "16" });
  assert.equal(a.spell.spellbook, true);
  assert.equal(a.consumption.spellSlot, false);
  assert.equal(a.consumption.targets[0].type, "activityUses");
  assert.equal(a.uses.max, "1");
  assert.deepEqual(a.uses.recovery, []);
  assert.equal(ringOptions(fixture().ring).used, 0);
});

test("overflow needs explicit consent to lose a slot and cannot add an entry", async () => {
  const { ring, slot, activities } = fixture();
  await storeRingSpell(ring, choice);
  await storeRingSpell(ring, choice);
  assert.equal(await storeRingSpell(ring, choice), "overflow");
  assert.equal(slot.value, 1);
  assert.equal(await storeRingSpell(ring, { ...choice, allowLoss: true }), "lost");
  assert.equal(slot.value, 0);
  assert.equal(activities.size, 2);
});

test("reject invalid, spent, stale, unowned and item-granted choices before writes", async () => {
  for (const mutate of [
    f => f.actor.isOwner = false, f => f.actor.items.delete("r"), f => f.actor.items.delete("s"),
    f => f.spell.system.level = 0, f => f.spell.system.level = 3, f => f.spell.system.prepared = 0,
    f => f.spell.flags = { dnd5e: { cachedFor: "other" } }, f => f.slot.value = 0,
    f => f.spell.system.method = "innate", f => f.ring.flags = {}
  ]) {
    const f = fixture();
    mutate(f);
    await assert.rejects(storeRingSpell(f.ring, choice));
    assert.equal(f.writes.length, 0);
  }
  const f = fixture();
  await assert.rejects(storeRingSpell(f.ring, { ...choice, slot: "spell6" }));
  assert.equal(f.writes.length, 0);
});

async function uiModule() {
  const before = globalThis.foundry;
  class Base {
    renders = 0;
    async render() { this.renders++; this.rendered = true; return this; }
    bringToFront() { this.raised = true; }
    maximize() {}
    _onClose() {}
    async close() { this.rendered = false; this._onClose({}); }
  }
  globalThis.foundry = { applications: { api: { ApplicationV2: Base, HandlebarsApplicationMixin: cls => cls } } };
  try { return await import("../scripts/ui/spell-storing-ring.js?window-tests"); }
  finally { globalThis.foundry = before; }
}

test("macro and cloned item reuse one live ring app, choose another without spending", async () => {
  const { openSpellStoringRing } = await uiModule();
  const { actor, ring, spell, slot } = fixture();
  const DialogV2 = { wait: async () => "second" };
  const context = { actor, DialogV2 };
  spell.name = "<Щит>";
  const first = await openSpellStoringRing(null, context);
  const reopened = await openSpellStoringRing({ ...ring }, context);
  assert.ok(first);
  assert.equal(first, reopened);
  assert.equal(first.renders, 1);
  assert.equal(first.raised, true);
  const view = await first._prepareContext();
  assert.equal(view.used, 0);
  assert.equal(view.spells.length, 1);
  assert.equal(view.spells[0].slots.length, 2);
  assert.equal(slot.value, 3);
  const other = { ...ring, id: "second", name: "Другое", system: { ...ring.system, activities: new Map() } };
  actor.items.set(other.id, other);
  const second = await openSpellStoringRing(null, context);
  assert.notEqual(first, second);
  assert.equal(second.title, other.name);
  await second.run("store", choice);
  assert.equal(ringOptions(other).used, 2);
  assert.equal(ringOptions(ring).used, 0);
  assert.equal(slot.value, 2);
  await first.close();
  assert.notEqual(first, await openSpellStoringRing(ring, context));
  await second.close();
});

test("template escapes names, renders one row with separate pact counts and no spell select", async t => {
  const { createRequire } = await import("node:module");
  let hbs;
  try { hbs = createRequire(import.meta.url)("handlebars"); } catch { return t.skip("Set NODE_PATH to Foundry node_modules"); }
  const { readFile } = await import("node:fs/promises");
  const { openSpellStoringRing, matchesSpell } = await uiModule();
  const { actor, ring, spell } = fixture();
  actor.system.spells.pact.level = 2;
  spell.name = "<Щит>";
  assert.equal(matchesSpell("Ледяное копьё", " КОПЬЕ "), true);
  assert.equal(matchesSpell("Щит", "шар"), false);
  const app = await openSpellStoringRing(ring, { actor });
  const src = await readFile(new URL("../templates/spell-storing-ring.hbs", import.meta.url), "utf8");
  const html = hbs.compile(src)(await app._prepareContext());
  assert.doesNotMatch(html, /<select|<Щит>/u);
  assert.match(html, /&lt;Щит&gt;/u);
  assert.match(html, /data-slot="spell2"/u);
  assert.match(html, /data-slot="pact"/u);
  assert.equal(html.match(/data-spell-row=/gu)?.length, 1);
  actor.system.spells.pact.level = 3;
  actor.items.set("other", { ...spell, id: "other", name: "Второе заклинание" });
  await storeRingSpell(ring, choice);
  await storeRingSpell(ring, { ...choice, slot: "pact" });
  const full = hbs.compile(src)(await app._prepareContext());
  assert.equal(full.match(/Кольцо заполнено/gu)?.length, 1);
  assert.doesNotMatch(full, /Не хватает места/u);
  assert.match(full, /data-action="cast"/u);
  await app.close();
});

test("plain hover text preserves damage and link labels without Foundry syntax", async () => {
  const { spellHint } = await uiModule();
  assert.equal(spellHint("Урон [[/r 1d4 + 1]].<br>См. @UUID[Item.foo]{Щит}."), "Урон 1d4 + 1.\nСм. Щит.");
});

test("updates are scoped to the ring and its owner, coalesced and released on close", async () => {
  const { openSpellStoringRing } = await uiModule();
  const { actor, ring } = fixture();
  const listeners = new Map();
  const hooks = { on(name, fn) { listeners.set(name, fn); return fn; }, off(name) { listeners.delete(name); } };
  const app = await openSpellStoringRing(ring, { actor, hooks });
  listeners.get("updateActor")(actor, { system: { attributes: { hp: { value: 4 } } } });
  listeners.get("updateActor")({}, { system: { spells: {} } });
  listeners.get("updateItem")({ actor, id: "other", type: "equipment" }, { system: { activities: {} } });
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(app.renders, 1);
  listeners.get("updateActor")(actor, { system: { spells: { spell2: { value: 1 } } } });
  listeners.get("updateItem")(ring, { system: { attuned: true } });
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(app.renders, 2);
  await app.close();
  assert.equal(listeners.size, 0);
});

test("activity hook opens the ring without posting a utility use", async () => {
  const { ring } = fixture();
  const callbacks = [];
  const calls = [];
  const hooks = globalThis.Hooks, game = globalThis.game;
  globalThis.game = {};
  globalThis.Hooks = { on: (name, callback) => { if (name === "dnd5e.preUseActivity") callbacks.push(callback); } };
  try {
    const { registerCombatHooks } = await import("../scripts/combat/hooks.js?ring");
    registerCombatHooks({ magicItemsCompendium: {}, openSpellStoringRing: item => calls.push(item) });
    const activity = { item: ring, flags: { [MODULE]: { magicItemRuntime: { action: "store-spell" } } } };
    assert.ok(callbacks.some(callback => callback(activity, {}) === false));
    assert.deepEqual(calls, [ring]);
  } finally { globalThis.Hooks = hooks; globalThis.game = game; }
});


test("prepared spell modifiers include bonuses beyond the actor ability", async () => {
  const { ring, spell, activities } = fixture();
  spell.system.activities = { getByType: type => ({
    attack: [{ labels: { modifier: "+10" } }], save: [{ save: { dc: { value: 18 } } }]
  })[type] };
  await storeRingSpell(ring, choice);
  const [entry] = activities.values();
  assert.deepEqual(entry.spell.challenge, { override: true, attack: "10", save: "18" });
});

test("consumption fails closed if another cast and recharge removed the open dialog's entry", async () => {
  const { ring, activities, slot } = fixture();
  ring.system.equipped = ring.system.attuned = true;
  await storeRingSpell(ring, choice);
  const [linkedActivity] = activities.values();
  const cached = { flags: { dnd5e: { cachedFor: linkedActivity.relativeUUID } }, system: { linkedActivity } };
  const usage = {};
  assert.equal(prepareRingUse({ item: cached }, usage), true);
  linkedActivity.uses.spent = 1;
  await storeRingSpell(ring, choice);
  cached.system.linkedActivity = null;
  assert.equal(prepareRingUse({ item: cached }, usage), false);
  assert.equal(slot.value, 1);
  assert.equal(ringOptions(ring).used, 2);
  assert.equal(prepareRingUse({ item: cached }, {}), true); // unrelated orphan links are outside ring scope
});

test("overflow refusal keeps the window open and explicit loss spends exactly one slot", async () => {
  const { openSpellStoringRing } = await uiModule();
  const { ring, slot } = fixture();
  await storeRingSpell(ring, choice);
  await storeRingSpell(ring, choice);
  let asked = 0;
  const DialogV2 = { confirm: async () => ++asked === 2 };
  const app = await openSpellStoringRing(ring, { DialogV2 });
  await app.run("store", choice);
  assert.equal(asked, 1);
  assert.equal(slot.value, 1);
  assert.equal(app.rendered, true);
  await app.run("store", choice);
  assert.equal(asked, 2);
  assert.equal(slot.value, 0);
  assert.equal(ringOptions(ring).used, 4);
  await app.close();
});

test("failed ring update restores the spent slot", async () => {
  const { ring, slot } = fixture();
  ring.update = async () => { throw Error("write error"); };
  await assert.rejects(storeRingSpell(ring, choice), /write error/);
  assert.equal(slot.value, 3);
  ring.update = async () => undefined;
  await assert.rejects(storeRingSpell(ring, choice));
  assert.equal(slot.value, 3);
});

test("native linked cast spends just this activity, respects cancellation, gear and attunement", async () => {
  const { actor, ring, activities, slot } = fixture();
  await storeRingSpell(ring, choice);
  await storeRingSpell(ring, choice);
  const [a,b] = activities.values();
  const cached = entry => ({ type: "spell", actor, flags: { dnd5e: { cachedFor: entry.relativeUUID } },
    system: { linkedActivity: entry } });
  const first = cached(a), second = cached(b);
  const use = { item: first, consumption: { spellSlot: true } };
  assert.equal(prepareRingUse(use, {}), false);
  ring.system.equipped = true;
  assert.equal(prepareRingUse(use, {}), false);
  ring.system.attuned = true;
  const usage = { consume: false, cause: { resources: false } };
  assert.equal(prepareRingUse(use, usage), true);
  assert.equal(usage.cause.resources, true);
  assert.equal(usage.cause.activity, a.relativeUUID);
  assert.equal(usage.consume.spellSlot, false);
  assert.equal(ringOptions(ring).used, 4);
  a.uses.spent = 1; // dnd5e applies the activityUses target only after confirmation
  assert.equal(prepareRingUse(use, {}), false);
  assert.equal(prepareRingUse({ item: second }, {}), true);
  assert.equal(ringOptions(ring).used, 2);
  const context = { spellbook: { item: { items: [first, second] } } };
  filterMagicItemSpellbook(actor, context);
  assert.deepEqual(context.spellbook.item.items, [second]);
  assert.equal(slot.value, 1);
  await storeRingSpell(ring, choice);
  assert.equal(activities.has(a.id), false);
  assert.equal(activities.has(b.id), true);
  assert.equal(activities.size, 2);
});
