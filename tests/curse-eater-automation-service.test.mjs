import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mergeGearCatalogExtensions } from "../scripts/data/importer.js";
import { createDnd5eItemData } from "../scripts/data/gear-compendium.js";

import { registerCombatHooks } from "../scripts/combat/hooks.js";
import {
  buildCurseEaterEffectData,
  calculateCurseEaterProgress,
  collectActiveCursedItems,
  CurseEaterAutomationService,
  curseRankToRarity,
  getEffectiveCursedItemRarity,
  promptCurseEaterAbilityChoice
} from "../scripts/combat/curse-eater-automation-service.js";

function makeItem(id, {
  description = "",
  identifier = "",
  rarity = "",
  type = "equipment",
  upgrade = null,
  installed = []
} = {}) {
  return {
    id,
    name: id,
    type,
    effects: new Map(),
    system: {
      description: { value: description },
      identifier,
      rarity
    },
    flags: {
      "rebreya-main": {
        ...(upgrade ? { upgrade } : {}),
        ...(installed.length ? {
          itemUpgrades: {
            capacity: installed.length,
            installed: installed.map((itemId, index) => ({ itemId, slotIndex: index + 1 }))
          }
        } : {})
      }
    },
    getFlag(scope, key) {
      return this.flags?.[scope]?.[key];
    },
    async deleteEmbeddedDocuments(documentName, ids) {
      assert.equal(documentName, "ActiveEffect");
      for (const effectId of ids) this.effects.delete(effectId);
      return [];
    }
  };
}

function makeActor(items, slots) {
  const actor = {
    id: "actor-1",
    name: "Hero",
    type: "character",
    isOwner: true,
    createActiveEffectCalls: 0,
    items: new Map(items.map((item) => [item.id, item])),
    effects: new Map(),
    flags: {
      "rebreya-main": {
        heroDoll: { version: 1, slots }
      }
    },
    getFlag(scope, key) {
      return this.flags?.[scope]?.[key];
    },
    async setFlag(scope, key, value) {
      this.flags[scope] ??= {};
      this.flags[scope][key] = structuredClone(value);
      return this;
    },
    async createEmbeddedDocuments(documentName, rows) {
      assert.equal(documentName, "ActiveEffect");
      this.createActiveEffectCalls += 1;
      return rows.map((row, index) => {
        const id = `effect-${this.effects.size + index + 1}`;
        const effect = {
          ...structuredClone(row),
          id,
          _id: id,
          parent: this,
          async update(patch) {
            Object.assign(this, structuredClone(patch));
            return this;
          }
        };
        this.effects.set(id, effect);
        return effect;
      });
    },
    async deleteEmbeddedDocuments(documentName, ids) {
      assert.equal(documentName, "ActiveEffect");
      for (const id of ids) this.effects.delete(id);
      return [];
    }
  };
  for (const item of items) {
    item.actor = actor;
    item.parent = actor;
  }
  return actor;
}

function managedEffects(actor) {
  return [...actor.effects.values()].filter((effect) =>
    effect.flags?.["rebreya-main"]?.curseEater?.managed === true);
}

function shippedGear() {
  const read = (name) => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), "utf8"));
  return mergeGearCatalogExtensions(read("gear"), { upgrades: read("upgrades") });
}

test("shipped curses retain profiles in Foundry documents and unlock HP on a second host", async () => {
  globalThis.CONST ??= { DOCUMENT_OWNERSHIP_LEVELS: { OBSERVER: 2 } };
  const gear = shippedGear();
  const curses = gear.filter((item) => item.name.startsWith("Проклятье"));
  assert.equal(curses.length, 11);
  for (const row of curses) {
    const data = createDnd5eItemData(row, new Map());
    assert.equal(data.flags["rebreya-main"].upgrade?.type, "Проклятье", row.name);
    assert.equal(data.flags["rebreya-main"].upgrade.rank, row.rank, row.name);
  }
  const profile = gear.find((item) => item.id === "proklyat-e-molnienosnoy-reaktsii").upgrade;
  const feat = makeItem("feat", { type: "feat", identifier: "pozhiratel-proklyatiy" });
  const sword = makeItem("sword", { rarity: "uncommon", description: "Проклятье" });
  const ring = makeItem("ring", { rarity: "uncommon", installed: ["curse"] });
  const curse = makeItem("curse", { upgrade: profile });
  const actor = makeActor([feat, sword, ring, curse], { rightHand: { itemId: "sword" }, ring1: { itemId: "ring" } });
  const service = new CurseEaterAutomationService();
  assert.equal((await service.syncActor(actor)).tier, 2);
  assert.ok(managedEffects(actor)[0].changes.some((c) => c.key === "system.attributes.hp.bonuses.overall" && c.value === "@prof"));
  ring.flags["rebreya-main"].itemUpgrades.installed = [];
  assert.equal((await service.syncActor(actor)).tier, 1);
  assert.equal(managedEffects(actor)[0].changes.some((c) => c.key === "system.attributes.hp.bonuses.overall"), false);
});

test("legacy installed curse resolves only by stable catalog id without overwriting its data", async () => {
  const feat = makeItem("feat", { type: "feat", identifier: "pozhiratel-proklyatiy" });
  const sword = makeItem("sword", { rarity: "uncommon", description: "Проклятье" });
  const ring = makeItem("ring", { installed: ["curse"] });
  const curse = makeItem("curse");
  curse.flags["rebreya-main"].gearId = "legacy-curse";
  const actor = makeActor([feat, sword, ring, curse], { rightHand: { itemId: "sword" }, ring1: { itemId: "ring" } });
  const before = structuredClone(curse.flags);
  const service = new CurseEaterAutomationService({ getUpgradeCatalog: async () => new Map([
    ["legacy-curse", { upgrade: { type: "Проклятье", rank: 5 } }]
  ]) });
  assert.equal((await service.syncActor(actor)).tier, 2);
  assert.deepEqual(curse.flags, before);
  curse.flags["rebreya-main"].upgrade = { type: "Материал", rank: 5 };
  assert.equal((await service.syncActor(actor)).tier, 1);
  delete curse.flags["rebreya-main"].upgrade;
  delete curse.flags["rebreya-main"].gearId;
  curse.name = "legacy-curse";
  assert.equal((await service.syncActor(actor)).tier, 1);
});

test("two active curses on one equipped item unlock the second tier independently", async () => {
  const feat = makeItem("feat", { type: "feat", identifier: "pozhiratel-proklyatiy" });
  const ring = makeItem("ring", { installed: ["first", "second", "material"] });
  const first = makeItem("first", { upgrade: { type: "Проклятье", rank: 3 } });
  const second = makeItem("second", { upgrade: { type: "Проклятие", rank: 5 } });
  const material = makeItem("material", { upgrade: { type: "Материал", rank: 10 } });
  const actor = makeActor([feat, ring, first, second, material], {
    ring1: { itemId: "ring" }, ring2: { itemId: "ring" }
  });
  const service = new CurseEaterAutomationService();
  const progress = await service.syncActor(actor);
  assert.equal(progress.tier, 2);
  assert.deepEqual(progress.usedItems.map(({ curseId, rarity }) => [curseId, rarity]), [["first", 1], ["second", 2]]);
  const view = await service.readWindow(actor);
  assert.deepEqual(view.usedItems.map(row => [row.name, row.itemName]), [["first","ring"], ["second","ring"]]);
  assert.equal(view.nextMinimum, 1, "one more uncommon frees the rare for tier three");
  assert.equal(view.requirements[view.tier], 2);
  assert.ok(managedEffects(actor)[0].changes.some((change) => change.key === "system.attributes.hp.bonuses.overall"));

  ring.flags["rebreya-main"].itemUpgrades.installed.shift();
  assert.equal((await service.syncActor(actor)).tier, 1);
  delete actor.flags["rebreya-main"].heroDoll.slots.ring1;
  delete actor.flags["rebreya-main"].heroDoll.slots.ring2;
  assert.equal((await service.syncActor(actor)).tier, 0);
  assert.equal(managedEffects(actor).length, 0);
});

test("an equipped item contributes its own curse alongside an installed curse without attunement", async () => {
  const feat = makeItem("feat", { type: "feat", identifier: "pozhiratel-proklyatiy" });
  const sword = makeItem("sword", {
    type: "weapon", rarity: "uncommon", description: "<p>Проклятье. В мече живёт мстительный дух.</p>",
    installed: ["bloodletting"]
  });
  sword.system.attunement = "required";
  sword.system.attuned = false;
  const bloodletting = makeItem("bloodletting", { upgrade: { type: "Проклятье", rank: 7 } });
  const actor = makeActor([feat, sword, bloodletting], { rightHand: { itemId: "sword" } });
  const service = new CurseEaterAutomationService();
  const progress = await service.syncActor(actor);
  assert.equal(progress.tier, 2);
  assert.deepEqual(progress.usedItems.map(({ itemId, curseId, rarity }) => [itemId, curseId, rarity]), [
    ["sword", undefined, 1], ["sword", "bloodletting", 3]
  ]);

  delete actor.flags["rebreya-main"].heroDoll.slots.rightHand;
  assert.equal((await service.syncActor(actor)).tier, 0);
});

test("curse ranks map to the five non-artifact rarity bands", () => {
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(curseRankToRarity),
    [0, 0, 1, 1, 2, 2, 3, 3, 4, 4]
  );
});

test("direct cursed effects count only while active and resync when their curse status changes", async () => {
  const feat = makeItem("feat", { type: "feat", identifier: "pozhiratel-proklyatiy" });
  const actor = makeActor([feat], {});
  const service = new CurseEaterAutomationService({ debounceMs: 0 });
  const first = { id: "effect-a", name: "Hex", parent: actor, statuses: new Set(["cursed"]) };
  const second = {
    id: "effect-b", name: "Greater Hex", parent: actor, statuses: new Set(["cursed"]),
    flags: { "rebreya-main": { rarity: "rare" } }, disabled: true
  };
  actor.effects.set(first.id, first);
  actor.effects.set(second.id, second);
  assert.equal((await service.syncActor(actor)).tier, 1);
  second.disabled = false;
  assert.equal((await service.handleActiveEffectChanged(second)).tier, 2);
  first.statuses.clear();
  assert.equal((await service.handleActiveEffectChanged(first, { statuses: [] })).tier, 1);
  actor.effects.delete(second.id);
  assert.equal((await service.handleActiveEffectChanged(second)).tier, 0);
});

test("only cursed parent items on the hero doll are collected", () => {
  const crown = makeItem("crown", {
    rarity: "rare",
    description: "<p>ПРОКЛЯТЬЕ: шёпот.</p>"
  });
  const coat = makeItem("coat", {
    rarity: "legendary",
    installed: ["minor-curse"]
  });
  const minorCurse = makeItem("minor-curse", {
    upgrade: { type: "Проклятье", rank: 3 }
  });
  const bag = makeItem("bag", {
    rarity: "artifact",
    description: "<p>Проклятие: забыто.</p>"
  });
  const actor = makeActor(
    [crown, coat, minorCurse, bag],
    {
      head: { itemId: "crown" },
      chest: { itemId: "coat" }
    }
  );

  assert.deepEqual(
    collectActiveCursedItems(actor).map(({ itemId, rarity }) => [itemId, rarity]),
    [["crown", 2], ["coat", 4]]
  );
  assert.equal(getEffectiveCursedItemRarity(coat), 4);
});

test("tier matching saves stronger items for later requirements", () => {
  const progress = calculateCurseEaterProgress([
    { itemId: "rare", rarity: 2 },
    { itemId: "artifact", rarity: 5 }
  ]);

  assert.equal(progress.tier, 2);
  assert.deepEqual(progress.usedItemIds, ["rare", "artifact"]);
});

test("two uncommon cursed items reach the second tier from the current feat text", () => {
  const progress = calculateCurseEaterProgress([
    { itemId: "first-uncommon", rarity: 1 },
    { itemId: "second-uncommon", rarity: 1 }
  ]);

  assert.equal(progress.tier, 2);
  assert.deepEqual(progress.usedItemIds, ["first-uncommon", "second-uncommon"]);
});

test("common plus legendary reaches only the first tier", () => {
  const progress = calculateCurseEaterProgress([
    { itemId: "common", rarity: 0 },
    { itemId: "legendary", rarity: 4 }
  ]);

  assert.equal(progress.tier, 1);
  assert.deepEqual(progress.usedItemIds, ["legendary"]);
});

test("tier eight stacks with tier six once and leaves curse penalties to the GM", () => {
  const effect = buildCurseEaterEffectData({
    tier: 8,
    usedItems: [{ itemId: "artifact", itemName: "Artifact", rarity: 5 }]
  }, ["str", "wis"]);
  const changes = new Map(effect.changes.map((change) => [change.key, change.value]));

  assert.equal(effect.name, "Пожиратель проклятий");
  assert.equal(effect.flags["rebreya-main"].curseEater.managed, true);
  assert.equal(effect.flags["rebreya-main"].curseEater.tier, 8);
  assert.equal(effect.flags["rebreya-main"].curseEater.manualTierEight, true);
  assert.equal(changes.get("system.bonuses.mwak.attack"), "+1");
  assert.equal(changes.get("system.bonuses.mwak.damage"), "+1");
  assert.equal(changes.get("system.bonuses.rwak.attack"), "+1");
  assert.equal(changes.get("system.bonuses.rwak.damage"), "+1");
  assert.equal(changes.get("system.attributes.hp.bonuses.overall"), "@prof");
  assert.equal(changes.get("system.bonuses.abilities.save"), "+1");
  assert.equal(changes.get("system.attributes.ac.bonus"), "1");
  const values = ["str","dex","con","int","wis","cha"].map(id => Number(changes.get(`system.abilities.${id}.value`)));
  assert.deepEqual(values, [2,1,1,1,2,1]);
  assert.deepEqual(
    effect.changes
      .filter((change) => change.key === "system.traits.dr.value")
      .map((change) => change.value),
    ["necrotic", "psychic"]
  );
  assert.equal([...changes.keys()].some((key) => key.includes("curseSuppression")), false);
  assert.equal(effect.changes.filter(row => /^system\.abilities\.\w+\.value$/u.test(row.key)).length, 6);
});

test("sync creates and removes at most one managed effect", async () => {
  const feat = makeItem("curse-eater", {
    type: "feat",
    identifier: "pozhiratel-proklyatiy"
  });
  const crown = makeItem("crown", {
    rarity: "uncommon",
    description: "<p>Проклятье: шёпот.</p>"
  });
  const actor = makeActor([feat, crown], { head: { itemId: "crown" } });
  const service = new CurseEaterAutomationService();

  await service.syncActor(actor);
  assert.equal(managedEffects(actor).length, 1);
  await service.syncActor(actor);
  assert.equal(managedEffects(actor).length, 1);

  actor.flags["rebreya-main"].heroDoll.slots = {};
  await service.syncActor(actor);
  assert.equal(managedEffects(actor).length, 0);
});

test("tier six stores two distinct ability choices only once", async () => {
  const feat = makeItem("curse-eater", {
    type: "feat",
    identifier: "pozhiratel-proklyatiy"
  });
  const rarities = ["uncommon", "rare", "rare", "rare", "veryRare", "veryRare"];
  const curses = rarities.map((rarity, index) => makeItem(`curse-${index + 1}`, {
    rarity,
    description: "<p>Проклятье: испытание.</p>"
  }));
  const slots = Object.fromEntries(curses.map((item, index) => [
    `slot-${index + 1}`,
    { itemId: item.id }
  ]));
  const actor = makeActor([feat, ...curses], slots);
  let choiceCalls = 0;
  const service = new CurseEaterAutomationService({
    chooseAbilities: async () => {
      choiceCalls += 1;
      return ["str", "wis"];
    }
  });

  await service.syncActor(actor);
  await service.syncActor(actor);

  assert.equal(choiceCalls, 1);
  assert.deepEqual(actor.flags["rebreya-main"].curseEater.abilities, ["str", "wis"]);
  assert.deepEqual(
    managedEffects(actor)[0].changes
      .filter((change) => change.key.startsWith("system.abilities."))
      .map((change) => change.key),
    ["system.abilities.str.value", "system.abilities.wis.value"]
  );
});

function fullActor() {
  const actor = makeActor([makeItem("feat", {type:"feat", identifier:"pozhiratel-proklyatiy"})], {});
  for (let i = 0; i < 8; i++) {
    actor.effects.set(String(i), { id:String(i), name:"Метка " + i, statuses:["cursed"], system:{rarity:"artifact"} });
  }
  actor.flags["rebreya-main"].curseEater = { abilities:["str","wis"], other:true };
  return actor;
}

test("tier eight switches the pair, preserves it on cancel and loses only its own bonus at seven", async () => {
  const actor = fullActor();
  let pair = ["dex","cha"];
  const service = new CurseEaterAutomationService({ debounceMs:0, chooseAbilities: async () => pair });
  await service.syncActor(actor);
  const [effect] = managedEffects(actor);
  const bonuses = () => effect.changes.filter(row => row.key.startsWith("system.abilities.")).map(row => +row.value);
  assert.deepEqual(bonuses(), [2,1,1,1,2,1]);
  await service.changeAbilities(actor);
  assert.deepEqual(bonuses(), [1,2,1,1,1,2]);
  assert.deepEqual(actor.flags["rebreya-main"].curseEater, {abilities:pair, other:true});
  const update = effect.update;
  effect.update = () => assert.fail("redundant write");
  actor.setFlag = () => assert.fail("rewrote pair");
  for (pair of [[], ["wis","wis"], ["cha","dex"]]) await service.changeAbilities(actor);
  await service.syncActor(actor);
  effect.update = update;
  actor.effects.delete("7");
  await service.syncActor(actor);
  assert.deepEqual(bonuses(), [1,1]);
  assert.equal(managedEffects(actor).length, 1);
  assert.equal(actor.effects.size, 8);
});

test("a change while the first choice is open refreshes progress without reopening the cancelled dialog", async () => {
  const actor = fullActor();
  delete actor.flags["rebreya-main"].curseEater;
  let prompts = 0;
  const service = new CurseEaterAutomationService({chooseAbilities: async () => {
    prompts++;
    if (prompts === 1) {
      actor.effects.delete("7");
      void service.handleActiveEffectChanged({parent:actor, statuses:["cursed"]});
    }
    return [];
  }});
  assert.equal((await service.syncActor(actor)).tier, 7);
  assert.equal(prompts, 1);
  assert.equal(managedEffects(actor).length, 1);
});

test("a pair changed during an in-flight effect write gets one fresh reconciliation", async () => {
  const actor = fullActor();
  const service = new CurseEaterAutomationService({ debounceMs:0, chooseAbilities:async () => ["dex","cha"] });
  const started = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const saved = Promise.withResolvers();
  const create = actor.createEmbeddedDocuments;
  const setFlag = actor.setFlag;
  actor.createEmbeddedDocuments = async function (...args) {
    started.resolve();
    await resume.promise;
    return create.apply(this, args);
  };
  actor.setFlag = async function (...args) {
    await setFlag.apply(this, args);
    void service.handleActorChanged(actor, {flags:actor.flags});
    saved.resolve();
  };
  const sync = service.handleActorChanged(actor);
  await started.promise;
  const change = service.changeAbilities(actor);
  await saved.promise;
  resume.resolve();
  await Promise.all([sync,change]);
  assert.equal(actor.createActiveEffectCalls, 1);
  const [effect] = managedEffects(actor);
  assert.deepEqual(effect.flags["rebreya-main"].curseEater.abilities, ["dex","cha"]);
  assert.deepEqual(effect.changes.filter(row => row.key.startsWith("system.abilities.")).map(row => +row.value),
    [1,2,1,1,1,2]);
});

test("a pending choice rechecks ownership, feat and progress, and guards double clicks", async () => {
  for (const invalidate of [a => a.isOwner = false, a => a.items.clear(), a => a.effects.clear()]) {
    const actor = fullActor();
    let prompts = 0;
    const service = new CurseEaterAutomationService({ chooseAbilities: async () => {
      prompts++;
      invalidate(actor);
      return ["dex","cha"];
    }});
    actor.setFlag = () => assert.fail("stale choice");
    await Promise.all([service.changeAbilities(actor), service.changeAbilities(actor)]);
    await service.changeAbilities(actor);
    assert.equal(prompts, 1);
  }
});

test("default ability prompt returns the two selected dnd5e abilities", async () => {
  const previousFoundry = globalThis.foundry;
  let dialogConfig;
  globalThis.foundry = {
    applications: {
      api: {
        DialogV2: {
          async wait(config) {
            dialogConfig = config;
            return config.buttons[0].callback(null, {
              form: {
                elements: {
                  firstAbility: { value: "dex" },
                  secondAbility: { value: "cha" }
                }
              }
            });
          }
        }
      }
    }
  };

  try {
    assert.deepEqual(await promptCurseEaterAbilityChoice(["str","wis"]), ["dex", "cha"]);
    assert.match(dialogConfig.content, /"wis" selected/);
    assert.doesNotMatch(dialogConfig.content, /нельзя будет изменить/);
    assert.match(dialogConfig.content, /name="firstAbility"/u);
    assert.match(dialogConfig.content, /name="secondAbility"/u);
    assert.equal(dialogConfig.buttons.some((button) => button.action === "cancel"), true);
  }
  finally {
    globalThis.foundry = previousFoundry;
  }
});

test("sync removes only the known unconditional legacy feat effects", async () => {
  const feat = makeItem("curse-eater", {
    type: "feat",
    identifier: "pozhiratel-proklyatiy"
  });
  feat.effects.set("84fc61e9aa590cdd", {
    id: "84fc61e9aa590cdd",
    name: "Урон"
  });
  feat.effects.set("custom-effect", {
    id: "custom-effect",
    name: "Пользовательский эффект"
  });
  const crown = makeItem("crown", {
    rarity: "uncommon",
    description: "Проклятье: шёпот."
  });
  const actor = makeActor([feat, crown], { head: { itemId: "crown" } });

  await new CurseEaterAutomationService().syncActor(actor);

  assert.equal(feat.effects.has("84fc61e9aa590cdd"), false);
  assert.equal(feat.effects.has("custom-effect"), true);
});

test("tier notifications fire only when the effective tier changes", async () => {
  const feat = makeItem("curse-eater", {
    type: "feat",
    identifier: "pozhiratel-proklyatiy"
  });
  const crown = makeItem("crown", {
    rarity: "uncommon",
    description: "Проклятье: шёпот."
  });
  const actor = makeActor([feat, crown], { head: { itemId: "crown" } });
  const notifications = [];
  const service = new CurseEaterAutomationService({
    notifyTierChanged: (_actor, previousTier, nextTier) => {
      notifications.push([previousTier, nextTier]);
    }
  });

  await service.syncActor(actor);
  await service.syncActor(actor);
  actor.flags["rebreya-main"].heroDoll.slots = {};
  await service.syncActor(actor);

  assert.deepEqual(notifications, [[0, 1], [1, 0]]);
});

test("tier four adds one to an owned save activity once per use", () => {
  const actor = makeActor([], {});
  const effectData = buildCurseEaterEffectData({ tier: 4, usedItems: [] }, []);
  actor.effects.set("curse-eater-effect", {
    ...effectData,
    id: "curse-eater-effect"
  });
  const activity = {
    type: "save",
    actor,
    save: { dc: { bonus: "" } }
  };
  const usageConfig = {};
  const service = new CurseEaterAutomationService();

  assert.equal(service.applyDnd5ePreUseActivity(activity, usageConfig), true);
  assert.equal(activity.save.dc.bonus, "1");
  assert.equal(service.applyDnd5ePreUseActivity(activity, usageConfig), true);
  assert.equal(activity.save.dc.bonus, "1");
});

test("outgoing save DC is unchanged below tier four", () => {
  const actor = makeActor([], {});
  actor.effects.set("curse-eater-effect", {
    ...buildCurseEaterEffectData({ tier: 3, usedItems: [] }, []),
    id: "curse-eater-effect"
  });
  const activity = {
    type: "save",
    actor,
    save: { dc: { bonus: "2" } }
  };

  new CurseEaterAutomationService().applyDnd5ePreUseActivity(activity, {});

  assert.equal(activity.save.dc.bonus, "2");
});

test("actor and item change bursts coalesce into one synchronization", async () => {
  const feat = makeItem("curse-eater", {
    type: "feat",
    identifier: "pozhiratel-proklyatiy"
  });
  const crown = makeItem("crown", {
    rarity: "uncommon",
    description: "Проклятье: шёпот."
  });
  const actor = makeActor([feat, crown], { head: { itemId: "crown" } });
  const service = new CurseEaterAutomationService({ debounceMs: 0 });

  await Promise.all([
    service.handleItemChanged(crown),
    service.handleItemChanged(crown),
    service.handleActorChanged(actor, {
      flags: { "rebreya-main": { heroDoll: {} } }
    })
  ]);

  assert.equal(actor.createActiveEffectCalls, 1);
  assert.equal(managedEffects(actor).length, 1);
});

test("initialization continues synchronizing actors after one actor fails", async () => {
  const makeEligibleActor = (id) => {
    const feat = makeItem(`${id}-feat`, {
      type: "feat",
      identifier: "pozhiratel-proklyatiy"
    });
    const curse = makeItem(`${id}-curse`, {
      rarity: "uncommon",
      description: "Проклятье: испытание."
    });
    const actor = makeActor([feat, curse], { head: { itemId: curse.id } });
    actor.id = id;
    return actor;
  };
  const broken = makeEligibleActor("broken");
  broken.createEmbeddedDocuments = async () => {
    throw new Error("broken actor");
  };
  const healthy = makeEligibleActor("healthy");
  const previousGame = globalThis.game;
  const warnings = [];
  globalThis.game = {
    actors: new Map([
      [broken.id, broken],
      [healthy.id, healthy]
    ])
  };

  try {
    await new CurseEaterAutomationService({
      logger: { warn: (...args) => warnings.push(args) }
    }).initialize();
  }
  finally {
    globalThis.game = previousGame;
  }

  assert.equal(warnings.length, 1);
  assert.equal(managedEffects(healthy).length, 1);
});

test("combat hooks route actor, item, and save activity events to Curse Eater", async () => {
  const previousGame = globalThis.game;
  const previousHooks = globalThis.Hooks;
  const registered = new Map();
  const calls = [];
  globalThis.game = {};
  globalThis.Hooks = {
    on(name, callback) {
      registered.set(name, callback);
    }
  };
  const service = {
    async handleActorChanged(...args) {
      calls.push(["actor", ...args]);
    },
    async handleItemChanged(...args) {
      calls.push(["item", ...args]);
    },
    applyDnd5ePreUseActivity(...args) {
      calls.push(["activity", ...args]);
      return true;
    }
  };

  try {
    registerCombatHooks({ curseEaterAutomationService: service });
    const actor = { id: "actor" };
    const item = { id: "item" };
    const activity = { id: "activity" };
    const usageConfig = {};
    await registered.get("updateActor")(actor, { flags: {} }, { actorOption: true });
    await registered.get("createItem")(item, { createOption: true });
    await registered.get("updateItem")(item, { name: "Changed" }, { updateOption: true });
    await registered.get("deleteItem")(item, { deleteOption: true });
    assert.equal(registered.get("dnd5e.preUseActivity")(activity, usageConfig), true);

    assert.deepEqual(calls, [
      ["actor", actor, { flags: {} }, { actorOption: true }],
      ["item", item, { createOption: true }],
      ["item", item, { updateOption: true }],
      ["item", item, { deleteOption: true }],
      ["activity", activity, usageConfig]
    ]);
  }
  finally {
    globalThis.game = previousGame;
    globalThis.Hooks = previousHooks;
  }
});
test("v14 normalized Curse Eater rows do not trigger an update on every sync",async()=>{
 const feat=makeItem("feat",{type:"feat",identifier:"pozhiratel-proklyatiy"});
 const crown=makeItem("crown",{rarity:"uncommon",description:"<p>Проклятье: шёпот.</p>"});
 const actor=makeActor([feat,crown],{head:{itemId:"crown"}}),service=new CurseEaterAutomationService();
 await service.syncActor(actor);
 const [effect]=managedEffects(actor);
 effect.system={changes:effect.changes.map(c=>({key:c.key,type:"add",value:c.value==="1"?1:c.value,priority:c.priority,
   _id:"row1",phase:"initial",conditions:"{}",replacement:""}))};delete effect.changes;
 effect.update=()=>assert.fail("native row defaults cannot cause a persistent rewrite");
 await service.syncActor(actor);
});
