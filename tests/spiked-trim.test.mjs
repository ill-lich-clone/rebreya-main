import test from "node:test";
import { readFile } from "node:fs/promises";
import { buildUpgradeAutomationManifest } from "../scripts/data/upgrade-automation-manifest.js";
import { ItemUpgradeService } from "../scripts/data/item-upgrade-service.js";
import assert from "node:assert/strict";
import { SpikedTrimService, registerSpikedTrimHooks } from "../scripts/combat/spiked-trim-service.js";

const moduleId = "rebreya-main";
const defenderUuid = "Scene.scene.Token.defender";
const cardUuid = "ChatMessage.attack";
const productId = "шипастая-отделка-доспеха";

function setup({ midi = true, hitClass = "success", mode = "oneHanded", equipped = true, owner = true, legacyOverride = false } = {}) {
  const player = { id: "player" };
  const gm = { id: "gm", isGM: true };
  const hooks = new Map();
  const applied = [], requests = [];
  const attacker = {
    uuid: "Actor.attacker", flags: { [moduleId]: {} },
    testUserPermission: user => owner && user === player,
    async applyDamage(damages, options) {
      const updates = { "system.attributes.hp.value": 18 };
      hooks.get("dnd5e.preApplyDamage")(this, 2, updates, options);
      Object.assign(this.flags[moduleId], {
        spikedTrimReceipts: updates[`flags.${moduleId}.spikedTrimReceipts`]
      });
      applied.push(damages);
    }
  };
  const host = { id: "armor", type: "equipment", system: { equipped, quantity: 1, type: { value: "heavy" } },
    flags: { [moduleId]: { itemUpgrades: { capacity: 1, installed: [{ itemId: "trim", slotIndex: 1 }] } } } };
  const trim = { id: "trim", type: "loot", system: { container: host.id, quantity: 1 }, flags: { [moduleId]: {
    gearId: "shipastaya-otdelka-dospekha", installedUpgrade: { hostItemId: host.id, slotIndex: 1 }
  } } };
  const defender = { uuid: "Actor.defender", items: new Map([[host.id, host], [trim.id, trim]]) };
  const token = { uuid: defenderUuid, actor: defender };
  const activity = { type: "attack", actor: attacker, attack: { type: { value: "melee" } } };
  const roll = { total: 17, options: { attackMode: mode, ...(midi ? { "midi-qol": { rollType: "attack" } } : {}) } };
  const card = {
    id: "attack", uuid: cardUuid, type: midi ? "usage" : "attack", author: player, speaker: { scene: "scene" },
    getAssociatedActivity: () => activity, getAssociatedActor: () => attacker, rolls: [roll],
    system: { targets: [{ token: defenderUuid, actor: defender.uuid }],
      ...(midi ? { midi: { sections: { hits: { data: { hits: [{ uuid: defenderUuid, hitClass }] } } } } } : {}) }
  };
  const game = { user: midi ? player : gm, modules: new Map([["midi-qol", { active: midi }]]),
    messages: new Map([[card.id, card]]) };
  const context = { sender: player, assertActiveGm() {} };
  const service = new SpikedTrimService({
    itemUpgradeService: { getUpgradeProjection: async () => ({ sourceId: productId, legacyOverride, availability: { decision: "event-implemented" } }) },
    privilegedMutationGateway: { async mutate(command, payload, options) {
      requests.push({ command, payload, options });
      if (!service.authorize(payload, context)) return;
      return service.execute(payload, context);
    } }
  }, { game: () => game, resolveToken: uuid => uuid === defenderUuid ? token : null, isAuthority: () => !midi });
  registerSpikedTrimHooks({ on: (event, handler) => hooks.set(event, handler) }, service);
  const workflow = { itemCardUuid: cardUuid, attackRoll: roll, activity, targets: new Set([token]), chatCard: card };
  return { hooks, applied, requests, attacker, defender, host, trim, activity, roll, card, workflow, service, context,
    payload: { cardUuid, targetUuid: defenderUuid } };
}

for (const hitClass of ["success", "failure"]) {
  test(`equipped spiked trim retaliates after a melee ${hitClass}, once on the attacker`, async () => {
    const { hooks, workflow, applied, requests } = setup({ hitClass });
    await hooks.get("midi-qol.RollComplete")(workflow);
    await hooks.get("midi-qol.RollComplete")(workflow);
    assert.equal(applied.length, 1);
    assert.equal(applied[0][0].value, 2);
    assert.equal(applied[0][0].type, "piercing");
    assert.equal(requests[0].options.operationId, requests[1].options.operationId);
  });
}

test("ranged, thrown, unequipped, custom profile and unauthorized attacks cannot retaliate", async () => {
  const thrown = setup({ mode: "thrown-oneHanded" });
  const ranged = setup();
  ranged.activity.attack.type.value = "ranged";
  const unequipped = setup({ equipped: false });
  const foreign = setup({ owner: false });
  const staleLink = setup();
  staleLink.trim.system.container = "different";
  for (const example of [thrown, ranged, setup({ mode: "ranged" }), unequipped, foreign, staleLink, setup({ legacyOverride: true })]) {
    await example.hooks.get("midi-qol.RollComplete")(example.workflow);
    assert.equal(example.applied.length, 0);
  }
  const { service, payload, context } = setup();
  assert.equal(service.authorize(payload, { sender: { id: "other" } }), false);
  assert.equal(service.authorize({ ...payload, targetUuid: "Scene.scene.Token.other" }, context), false);
});

test("native dnd5e attack card applies the same retaliation when MIDI is disabled", async () => {
  const { hooks, card, applied } = setup({ midi: false });
  await hooks.get("createChatMessage")(card);
  assert.equal(applied.length, 1);
});

test("startup repairs catalog evidence and the orphaned reverse link before melee retaliation", async () => {
  const catalog = await Promise.all(["upgrades", "gear", "upgrade-automation-manifest"].map(async name =>
    JSON.parse(await readFile(new URL("../data/" + name + ".json", import.meta.url), "utf8"))));
  const manifest = buildUpgradeAutomationManifest(...catalog);
  const horn = manifest.find(entry => entry.normalizedGearId === "rog-chudovishcha");
  const canonical = manifest.find(entry => entry.productId === productId);
  const upgrades = new ItemUpgradeService(null, {getManifest: async () => manifest});

  for (const invalid of ["custom-profile", "existing-old-host", "duplicate", "wrong-description", null]) {
    const {service, defender, host, trim, hooks, workflow, applied} = setup({midi:false});
    service.moduleApi.itemUpgradeService = upgrades;
    defender.id = "defender";
    trim.name = "Шипастая отделка доспеха";
    trim._stats = {compendiumSource:"Compendium.world.rebreya-gear.Item.r14b254fe37b2eca"};
    trim.system.container = "old-armor";
    trim.system.description = {value: invalid === "wrong-description" ? "Other" : "<li>" + canonical.profile.effect + "</li>"};
    Object.assign(trim.flags[moduleId], {
      managed:true, sourceType:"gear", gearId:"rog-chudovishcha",
      upgrade:invalid === "custom-profile" ? {...horn.profile, effect:"Custom"} : horn.profile,
      installedUpgrade:{hostActorId:defender.id, hostItemId:"old-armor", category:"outerwear", slotIndex:1, installedAt:"original"}
    });
    if (invalid === "existing-old-host") defender.items.set("old-armor", {id:"old-armor"});
    if (invalid === "duplicate") defender.items.set("second-armor", {
      ...host, id: "second-armor", flags:structuredClone(host.flags)
    });
    const writes = [];
    defender.updateEmbeddedDocuments = async (kind, patches) => {
      assert.equal(kind, "Item");
      const [patch] = patches;
      assert.equal(patch._id, trim.id);
      assert.deepEqual(Object.keys(patch).sort(), [
        "_id", "flags.rebreya-main.gearId", "flags.rebreya-main.installedUpgrade", "flags.rebreya-main.upgrade", "system.container"
      ]);
      for (const field of ["gearId", "installedUpgrade", "upgrade"]) {
        trim.flags[moduleId][field] = patch["flags.rebreya-main." + field];
      }
      trim.system.container = patch["system.container"];
      writes.push(patch);
    };
    assert.equal(await service.repairLegacyInstalledTrim(defender, manifest), invalid === null ? 1 : 0, invalid);
    assert.equal(await service.repairLegacyInstalledTrim(defender, manifest), 0);
    if (invalid === null) assert.deepEqual(trim.flags[moduleId].installedUpgrade, {
      hostActorId:defender.id, hostItemId:host.id, category:"outerwear", slotIndex:1, installedAt:"original"
    });
    await hooks.get("createChatMessage")(workflow.chatCard);
    await hooks.get("createChatMessage")(workflow.chatCard);
    assert.equal(applied.length, invalid === null ? 1 : 0);
    if (applied.length) assert.deepEqual(applied[0], [{value:2,type:"piercing",properties:new Set()}]);
    assert.equal(writes.length, invalid === null ? 1 : 0);
  }
});

test("the typed command accepts card and target references only and locks the attacker actor", () => {
  const { service, payload, context } = setup();
  service.registerCommand({ registerCommand(name, command) {
    assert.equal(name, "item-upgrade.spiked-trim");
    assert.equal(command.validate(payload), true);
    assert.equal(command.validate({ ...payload, damage: 100 }), false);
    assert.equal(command.validate({ ...payload, targetUuid: "Actor.defender" }), false);
    assert.equal(command.authorize(payload, context), true);
    assert.deepEqual(command.scheduling.keys(payload), ["actor:attacker"]);
  } });
});
