import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildHardySpiritPatch, HARDY_SPIRIT_ACTIVITY_ID } from "../scripts/data/hardy-spirit.js";
import { applyHardySpiritHealing, prepareHardySpiritUse } from "../scripts/combat/hardy-spirit.js";

const bundle = JSON.parse(readFileSync(new URL("../cherty-v09-foundry-2014-import-pack/cherty-v09-foundry-2014-bundle.json", import.meta.url)));
const original = bundle.items.find(item => item.system.identifier === "krepkiy-duh");

test("legacy uses transfer to the feat without restoring spent charges or replacing other activities", () => {
  const item = structuredClone(original);
  item.system.activities[HARDY_SPIRIT_ACTIVITY_ID].uses.spent = 1;
  item.system.uses = { max: "3", spent: 2, recovery: [] };
  item.system.activities.custom = { _id: "custom", type: "utility" };
  const patch = buildHardySpiritPatch(item);
  assert.equal(patch._id, item._id);
  assert.equal(patch.system.uses.spent, 2);
  assert.equal(patch.system.uses.max, "3");
  assert.equal(patch.system.activities.custom, item.system.activities.custom);
  assert.equal(buildHardySpiritPatch({ ...item, system: { ...item.system, ...patch.system } }), null);
  item.system.uses.spent = 0;
  assert.equal(buildHardySpiritPatch(item).system.uses.spent, 1);
});

function activityFor(actor) {
  const item = { ...original, id: "hardy", actor };
  const source = buildHardySpiritPatch(item).system.activities[HARDY_SPIRIT_ACTIVITY_ID];
  return { ...source, id: source._id, item, actor, updateSource(patch) { this.activation.type = patch["activation.type"]; } };
}

test("bloodied users get free activation on the usage clone", () => {
  const activity = activityFor({ statuses: new Set() });
  prepareHardySpiritUse(activity);
  assert.equal(activity.activation.type, "bonus");
  activity.actor.statuses.add("bloodied");
  prepareHardySpiritUse(activity);
  assert.equal(activity.activation.type, "special");
});

test("the native consumption receipt heals only the owner, once, with the minimum die", async t => {
  const formulas = [], deltas = [];
  const originalRoll = globalThis.Roll;
  globalThis.Roll = class {
    constructor(formula) { formulas.push(formula); }
    async evaluate() { this.total = 4; return this; }
    async toMessage() {}
  };
  t.after(() => { globalThis.Roll = originalRoll; });

  const actor = { isOwner: true, system: { abilities: { con: { mod: 3 } } }, async applyDamage(delta) { deltas.push(delta[0]); } };
  const activity = activityFor(actor);
  const use = () => ({ updates: { item: [{ _id: "hardy", "system.uses.spent": 1 }] } });
  await applyHardySpiritHealing(activity, { updates: { item: [] } });
  const first = use();
  await applyHardySpiritHealing(activity, first);
  await applyHardySpiritHealing(activity, first);
  actor.system.abilities.con.mod = -1;
  await applyHardySpiritHealing(activity, use());
  actor.isOwner = false;
  await applyHardySpiritHealing(activity, use());
  assert.deepEqual(formulas, ["3d4", "1d4"]);
  assert.deepEqual(deltas, [{ value: 4, type: "healing" }, { value: 4, type: "healing" }]);
});
