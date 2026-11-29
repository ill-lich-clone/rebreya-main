import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { SpellAutomationRegistry } from "../scripts/combat/spell-automation-registry.js";
import { SpellAutomationHookBridge } from "../scripts/combat/spell-automation-hook-bridge.js";
import { SummonLifecycleRuntime } from "../scripts/combat/summon-lifecycle-runtime.js";
import { registerSpellAutomationHooks } from "../scripts/integrations/spell-automation-hooks.js";

const { registerCraftsmanGadgetHooks } = await import(
  "../scripts/integrations/craftsman-gadget-hooks.js"
);

function hookHarness() {
  const listeners = new Map();
  return {
    listeners,
    Hooks: {
      on(name, listener) {
        listeners.set(name, listener);
      }
    }
  };
}

test("Craftsman gadget hooks bridge native dnd5e activity and template events", async () => {
  const { Hooks, listeners } = hookHarness();
  const calls = [];
  const activity = { id: "activity" };
  const results = { templates: [{ id: "smoke" }] };
  const templateData = {};
  const moduleApi = {
    craftsmanGadgetService: {
      applyDnd5ePreUseActivity: (...args) => {
        calls.push(["preUse", ...args]);
        return false;
      },
      applyDnd5ePostUseActivity: async (...args) => calls.push(["postUse", ...args]),
      applyDnd5ePreCreateActivityTemplate: (...args) => calls.push(["template", ...args])
    }
  };

  registerCraftsmanGadgetHooks(moduleApi, { Hooks, game: {} });

  assert.equal(listeners.get("dnd5e.preUseActivity")(activity, {}, {}, {}), false);
  listeners.get("dnd5e.postUseActivity")(activity, {}, results);
  listeners.get("dnd5e.preCreateActivityTemplate")(activity, templateData);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(new Set(calls.map((entry) => entry[0])), new Set(["preUse", "postUse", "template"]));
  assert.equal(calls.find((entry) => entry[0] === "postUse")[3], results);
  assert.equal(calls.find((entry) => entry[0] === "template")[2], templateData);
});

test("Craftsman gadget hooks apply native attack, damage, time, turn, and canvas automation", async () => {
  const { Hooks, listeners } = hookHarness();
  const calls = [];
  const moduleApi = {
    craftsmanGadgetService: {
      applyDnd5eAttackRollConfig: (...args) => calls.push(["preAttack", ...args]),
      applyDnd5eRollAttack: async (...args) => calls.push(["rollAttack", ...args]),
      applyDnd5ePreRollDamage: (...args) => calls.push(["preDamage", ...args]),
      handleCombatTurnChange: async (...args) => calls.push(["gadgetTurn", ...args]),
      handleWorldTime: async (...args) => calls.push(["worldTime", ...args])
    },
    craftsmanGadgetZoneService: {
      handleCombatTurn: async (...args) => calls.push(["zoneTurn", ...args]),
      registerSceneTemplates: (...args) => calls.push(["canvas", ...args])
    },
    craftsmanVehicleService: {
      handleCombatTurnChange: async (...args) => calls.push(["vehicleTurn", ...args])
    }
  };

  registerCraftsmanGadgetHooks(moduleApi, { Hooks, game: {} });
  listeners.get("dnd5e.preRollAttack")({ id: "attack-config" }, {}, {});
  listeners.get("dnd5e.rollAttack")([{ total: 17 }], { id: "attack-context" });
  listeners.get("dnd5e.preRollDamage")({ id: "damage-config" }, {}, {});
  listeners.get("combatTurnChange")({ id: "combat", round: 2, turn: 3 }, {}, {});
  listeners.get("updateWorldTime")(120, 6);
  const scene = { id: "scene" };
  listeners.get("canvasReady")({ scene });
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(new Set(calls.map((entry) => entry[0])), new Set([
    "preAttack",
    "rollAttack",
    "preDamage",
    "gadgetTurn",
    "zoneTurn",
    "vehicleTurn",
    "worldTime",
    "canvas"
  ]));
  assert.equal(calls.find((entry) => entry[0] === "vehicleTurn")[1], "combat:2:3");
  assert.equal(calls.find((entry) => entry[0] === "canvas")[1], scene);
});

test("Craftsman gadget hook registration is idempotent", () => {
  const { Hooks, listeners } = hookHarness();
  const game = {};
  const moduleApi = { craftsmanGadgetService: {} };
  registerCraftsmanGadgetHooks(moduleApi, { Hooks, game });
  const count = listeners.size;
  registerCraftsmanGadgetHooks(moduleApi, { Hooks, game });
  assert.equal(listeners.size, count);
});

test("Craftsman native summon and document hooks remain registered outside the rest pipeline", async () => {
  const { Hooks, listeners } = hookHarness();
  const calls = [];
  const moduleApi = {
    craftsmanGadgetService: {},
    craftsmanConstructorService: {
      applyDnd5ePreUseActivity: () => false,
      async handlePostSummon(...args) { calls.push(["post-summon", ...args]); },
      async handlePostUseActivity(...args) { calls.push(["construct-activity", ...args]); },
      async handleTokenUpdated(...args) { calls.push(["token", ...args]); },
      async handleActorUpdated(...args) { calls.push(["actor", ...args]); }
    }
  };
  registerCraftsmanGadgetHooks(moduleApi, { Hooks, game: {} });
  assert.equal(listeners.get("dnd5e.preUseActivity")({ id: "construct-summon" }, {}, {}, {}), false);
  listeners.get("dnd5e.postSummon")({ id: "activity" }, { id: "profile" }, [{ id: "token" }], {});
  listeners.get("updateToken")({ id: "token" }, { delta: {} });
  listeners.get("updateActor")({ id: "actor" }, { system: {} });
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(calls.slice(0, 2), [[
    "post-summon", { id: "activity" }, { id: "profile" }, [{ id: "token" }], {}
  ], ["token", { id: "token" }, { delta: {} }]]);
  assert.equal(calls.some((entry) => Array.isArray(entry) && entry[0] === "actor"), true);
});

test("document hooks keep smoke, deleted gadgets, and temporary vehicles recoverable across clients", async () => {
  const { Hooks, listeners } = hookHarness();
  const calls = [];
  const moduleApi = {
    craftsmanGadgetService: {
      handleDeletedItem: async (item) => calls.push(["item", item])
    },
    craftsmanGadgetZoneService: {
      registerTemplate: (document) => calls.push(["register", document]),
      unregisterTemplate: (document) => calls.push(["unregister", document]),
      clearTemplates: () => calls.push(["clear"])
    },
    craftsmanVehicleService: {
      handleCombatTurnChange: async (key) => calls.push(["vehicle", key])
    }
  };
  registerCraftsmanGadgetHooks(moduleApi, { Hooks, game: {} });
  const template = { id: "smoke" };
  const item = { id: "gadget" };

  listeners.get("createMeasuredTemplate")(template, {}, "user");
  listeners.get("updateMeasuredTemplate")(template, {}, {}, "user");
  listeners.get("deleteMeasuredTemplate")(template, {}, "user");
  listeners.get("deleteItem")(item, {}, "user");
  listeners.get("deleteScene")({ id: "scene" }, {}, "user");
  listeners.get("deleteCombat")({ id: "combat" }, {}, "user");
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(calls, [
    ["register", template],
    ["register", template],
    ["unregister", template],
    ["clear"],
    ["item", item],
    ["vehicle", ""]
  ]);
});

test("live module composition root constructs and registers Craftsman gadget automation", async () => {
  const source = await readFile(new URL("../scripts/main.js", import.meta.url), "utf8");
  assert.match(source, /this\.craftsmanGadgetZoneService = new CraftsmanGadgetZoneService\(/u);
  assert.match(source, /this\.craftsmanVehicleService = new CraftsmanVehicleService\(/u);
  assert.match(source, /this\.craftsmanGadgetService = new CraftsmanGadgetService\(this,/u);
  assert.match(source, /this\.craftsmanConstructorService = new CraftsmanConstructorService\(/u);
  assert.match(source, /this\.craftsmanConstructorService = new CraftsmanConstructorService\(\{[\s\S]*?isActiveGmClient: \(\) => isActiveGmClient\(globalThis\.game\)[\s\S]*?\}\);/u);
  const groupSource = await readFile(new URL("../scripts/data/compendium-sync-groups.js", import.meta.url), "utf8");
  const constructPackSync = groupSource.indexOf('id: "craftsman-construct"');
  const classPackSync = groupSource.indexOf('id: "classes"');
  assert.ok(constructPackSync >= 0);
  assert.ok(classPackSync > constructPackSync);
  assert.match(source, /"craftsman-construct": \(\) => this\.craftsmanConstructCompendium\.sync\(\{ syncWorldActor: false \}\)/u);
  assert.match(source, /classes: \(\) => this\.classesCompendium\.sync\(\)/u);
  assert.match(source, /registerCraftsmanGadgetHooks\(moduleApi\)/u);
});

test("Craftsman and managed summon lifecycles coexist on one native hook bus", async () => {
  const listeners = new Map();
  const Hooks = { on(name, listener) { const callbacks = listeners.get(name) ?? []; callbacks.push(listener); listeners.set(name, callbacks); } };
  const game = {};
  let craftsmanPostSummons = 0;
  let providerFinalizations = 0;
  const registry = new SpellAutomationRegistry();
  const runtime = new SummonLifecycleRuntime({ registry, operationIdFactory: () => "managed-operation" });
  runtime.registerProvider({
    runtime: "summon", recipe: "animate-objects", version: 1,
    async finalizeSummon() { providerFinalizations += 1; }
  });
  const bridge = new SpellAutomationHookBridge({ registry, operationIdFactory: () => "managed-operation" });
  const craftsmanConstructorService = {
    applyDnd5ePreUseActivity: () => true,
    async handlePostSummon() { craftsmanPostSummons += 1; return true; }
  };
  registerCraftsmanGadgetHooks({ craftsmanConstructorService }, { Hooks, game });
  registerSpellAutomationHooks({ spellAutomationHookBridge: bridge }, { Hooks, game });
  const fire = async (name, ...args) => {
    for (const callback of listeners.get(name) ?? []) callback(...args);
    await new Promise((resolve) => setImmediate(resolve));
  };

  const legacy = { flags: { "rebreya-main": { craftsmanConstructor: { kind: "constructSummon", version: 1 } } } };
  await fire("dnd5e.postSummon", legacy, {}, [{ id: "craftsman-token" }], {});
  assert.equal(craftsmanPostSummons, 1);
  assert.equal(runtime.pendingClaimCount, 0);
  assert.equal(providerFinalizations, 0);

  const actor = { uuid: "Actor.caster" };
  const managed = {
    uuid: "Actor.caster.Item.animate.Activity.summon",
    actor,
    item: { uuid: "Actor.caster.Item.animate", actor, flags: { "rebreya-main": { spellAutomation: { runtime: "summon", recipe: "animate-objects", version: 1 } } } }
  };
  const usage = {};
  for (const callback of listeners.get("dnd5e.preUseActivity") ?? []) callback(managed, usage, {}, {});
  const options = usage.summons["rebreya-main"];
  for (const callback of listeners.get("dnd5e.preSummon") ?? []) callback(managed, {}, options);
  const tokenData = {};
  for (const callback of listeners.get("dnd5e.summonToken") ?? []) callback(managed, {}, tokenData, options);
  const scene = { uuid: "Scene.test", tokens: new Map() };
  const token = { id: "managed-token", parent: scene, scene, flags: tokenData.flags, async update() {} };
  scene.tokens.set(token.id, token);
  await fire("dnd5e.postSummon", managed, {}, [token], options);

  assert.equal(providerFinalizations, 1);
  assert.equal(runtime.pendingClaimCount, 0);
  assert.equal(craftsmanPostSummons, 2);
  assert.ok(token.flags["rebreya-main"].summonLink);
});

test("dnd5e 6 tags persisted smoke Region data and indexes native Region events without compatibility double dispatch", () => {
  const {Hooks,listeners} = hookHarness();
  const calls=[];
  registerCraftsmanGadgetHooks({
    craftsmanGadgetService:{applyDnd5ePreCreateActivityTemplate:(_activity,data)=>{data.tag=true;return true;}},
    craftsmanGadgetZoneService:{registerTemplate:d=>calls.push(d),unregisterTemplate:d=>calls.push(d)}
  },{Hooks,game:{release:{generation:14}}});
  const shapes=[{},{}];
  assert.equal(listeners.get("dnd5e.createMeasuredTemplate")({},shapes),true);
  assert.ok(shapes.every(shape=>shape.tag));
  for(const event of ["createRegion","updateRegion","deleteRegion"])listeners.get(event)(shapes[0]);
  assert.deepEqual(calls,[shapes[0],shapes[0],shapes[0]]);
  assert.equal(listeners.has("createMeasuredTemplate"),false);
});
