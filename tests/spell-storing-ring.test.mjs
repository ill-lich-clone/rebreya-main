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

test("macro and cloned item activity open the same dialog on a live owned ring", async () => {
  const { openSpellStoringRing } = await import("../scripts/ui/spell-storing-ring.js");
  const { actor, ring, spell, slot } = fixture();
  const calls = [];
  const DialogV2 = { wait: async options => { calls.push(options); return null; } };
  const context = { actor, DialogV2 };
  spell.name = "<Щит>";
  await openSpellStoringRing(null, context);
  await openSpellStoringRing({ ...ring }, context);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].content, calls[1].content);
  assert.match(calls[0].content, /0 из 5/);
  assert.match(calls[0].content, /&lt;Щит&gt;/);
  assert.equal(slot.value, 3);
  const other = { ...ring, id: "second", name: "Другое", system: { ...ring.system, activities: new Map() } };
  actor.items.set(other.id, other);
  const answers = ["second", choice];
  DialogV2.wait = async () => answers.shift();
  await openSpellStoringRing(null, context);
  assert.equal(ringOptions(other).used, 2);
  assert.equal(ringOptions(ring).used, 0);
  assert.equal(slot.value, 2);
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

test("Foundry DialogV2 cancel and overflow refusal close silently without spending", async () => {
  const { openSpellStoringRing } = await import("../scripts/ui/spell-storing-ring.js");
  const { ring, slot } = fixture();
  const original = globalThis.ui, warnings = [];
  globalThis.ui = { notifications: { warn: message => warnings.push(message) } };
  try {
    const DialogV2 = { wait: async ({ buttons }) => buttons[0].callback() ?? buttons[0].action };
    await openSpellStoringRing(ring, { DialogV2 });
    assert.equal(slot.value, 3);
    await storeRingSpell(ring, choice);
    await storeRingSpell(ring, choice);
    let asked = 0;
    DialogV2.wait = async ({ buttons }) => buttons[1].callback(null, { form: { elements: { choice: { value: "0" } } } });
    DialogV2.confirm = async () => { asked++; return false; };
    await openSpellStoringRing(ring, { DialogV2 });
    assert.equal(asked, 1);
    assert.equal(slot.value, 1);
    assert.deepEqual(warnings, []);
  } finally { globalThis.ui = original; }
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
