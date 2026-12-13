import test from "node:test";
import assert from "node:assert/strict";

const MODULE_ID = "rebreya-main";
const embeddedSync = await import("../scripts/data/magic-item-embedded-sync.js");

function moduleFlags(overrides = {}) {
  return { [MODULE_ID]: { ...overrides } };
}

test("spell ring sync requires attunement without replacing stored spells or manual utility", () => {
  const magicItemId = "кольцо-хранения-заклинаний";
  const flags = moduleFlags({ magicItemId });
  const stored = { _id: "saved", type: "cast", spell: { uuid: "Actor.a.Item.s" },
    flags: moduleFlags({ storedSpell: true }), uses: { spent: 1 } };
  const manual = { _id: "custom", name: "Осмотреть", type: "utility" };
  const charge = { _id: "charge", type: "utility", flags: moduleFlags({ magicItemAutomation: true,
    magicItemRuntime: { action: "store-spell" } }) };
  const item = { _id: "r", type: "equipment", flags, effects: [],
    system: { quantity: 1, activities: { saved: stored, custom: manual } } };
  const projection = embeddedSync.buildMagicItemAutomationProjection({ flags, type: "equipment",
    system: { attunement: "required", activities: { charge } } });
  const apply = () => embeddedSync.buildEmbeddedMagicItemPatch(item, projection, { status: "resolved", magicItemId });
  const result = apply();
  assert.equal(result.update.system.attunement, "required");
  assert.deepEqual(result.update.system.activities, { saved: stored, custom: manual, charge });
  assert.deepEqual(result.activityIdsToDelete, []);
  item.flags = result.update.flags;
  Object.assign(item.system, result.update.system);
  assert.equal(apply().status, "unchanged");
});


test("legacy Necklace of Fireballs changes type in place and preserves owned item fields", () => {
  const id = "ожерелье-огненных-шаров";
  const flags = moduleFlags({ magicItemId: id, foundryType: "consumable", foundrySubtype: "potion" });
  const item = { _id: "owned-necklace", type: "consumable", flags, effects: [],
    system: { type: { value: "potion" }, quantity: 2, equipped: true, description: { value: "Мои бусины" }, uses: { max: "6", spent: 2 } } };
  const projection = embeddedSync.buildMagicItemAutomationProjection({
    type: "equipment", system: { type: { value: "wondrous" } }, flags: moduleFlags({ magicItemId: id })
  });
  const result = embeddedSync.buildEmbeddedMagicItemPatch(item, projection, { status: "resolved", magicItemId: id });
  assert.equal(result.update._id, item._id);
  assert.equal(result.update.type, "equipment");
  assert.deepEqual(result.update["==system"], { ...item.system, type: { value: "wondrous" }, activities: {} });
  assert.equal(result.update.flags[MODULE_ID].foundrySubtype, "wondrous");
});

function managedEffect({ id = "managed-effect-01", value = "+1", managed = true } = {}) {
  return {
    _id: id,
    name: "Managed bonus",
    changes: [{ key: "system.bonuses.abilities.save", mode: 2, value, priority: 20 }],
    flags: managed ? moduleFlags({ magicItemAutomation: true }) : {}
  };
}

function managedActivity({ id = "managed-activity", cost = "1", spent = 0, managed = true } = {}) {
  return {
    _id: id,
    type: "cast",
    name: "Hellish Rebuke",
    spell: { uuid: "Compendium.dnd5e.spells24.Item.phbsplHellishReb" },
    consumption: {
      targets: [{ type: "itemUses", target: "", value: cost }]
    },
    uses: { spent, max: "", recovery: [] },
    flags: managed ? moduleFlags({ magicItemAutomation: true }) : {}
  };
}

function makeIndex() {
  return embeddedSync.buildMagicItemIdentityIndex([
    { id: "ночные-очки", name: "Ночные очки" },
    { id: "механистический-амулет", name: "Механистический амулет" },
    { id: "уроборос", name: "Уроборос" },
    { id: "кольцо-характеристики-обычное", name: "Кольцо характеристики необычное" },
    { id: "живые-перчатки", name: "Живые перчатки" },
    { id: "оружие-1", name: "Оружие +1" },
    { id: "доспех-1", name: "Доспех +1" }
  ], [
    {
      uuid: "Compendium.world.rebreya-magic-items.Item.nightGoggles0001",
      name: "Ночные очки",
      flags: moduleFlags({ magicItemId: "ночные-очки" })
    }
  ]);
}

test("embedded identity resolves exact evidence and defers the excluded world cards", () => {
  const index = makeIndex();

  assert.deepEqual(embeddedSync.resolveEmbeddedMagicItemIdentity({
    name: "Goggles of Night",
    flags: {},
    _stats: {}
  }, index), {
    status: "resolved",
    magicItemId: "ночные-очки",
    reason: "registered-alias",
    identityPatch: {}
  });

  assert.deepEqual(embeddedSync.resolveEmbeddedMagicItemIdentity({
    name: "Ночные очки",
    flags: {},
    _stats: { compendiumSource: "Compendium.world.rebreya-magic-items.Item.nightGoggles0001" }
  }, index).magicItemId, "ночные-очки");

  for (const name of [
    "Особый Кинжал телепортации",
    "Зелье заживления ран",
    "Зелье лечения 1-го уровня"
  ]) {
    assert.deepEqual(embeddedSync.resolveEmbeddedMagicItemIdentity({
      name,
      flags: moduleFlags({ magicItemId: "механистический-амулет" })
    }, index), {
      status: "deferred",
      reason: "deferred-current-iteration"
    });
  }

  assert.equal(embeddedSync.resolveEmbeddedMagicItemIdentity({
    name: "Механистический амулет",
    flags: moduleFlags({ magicItemId: "ночные-очки" })
  }, index).status, "unresolved");

  assert.deepEqual(embeddedSync.resolveEmbeddedMagicItemIdentity({
    name: "Кольцо характеристики +1 (Сила)",
    flags: moduleFlags({
      magicItemId: "механистический-амулет",
      sourceType: "magicItem"
    })
  }, index), {
    status: "resolved",
    magicItemId: "уроборос",
    reason: "cassidy-strength-ring-migration",
    choice: { ability: "str" },
    identityPatch: { magicItemId: "уроборос", sourceType: "magicItem" }
  });

  assert.equal(embeddedSync.resolveEmbeddedMagicItemIdentity({
    name: "Совсем другой амулет",
    flags: moduleFlags({ magicItemId: "механистический-амулет" })
  }, index).status, "unresolved");
});

test("embedded identity handles explicit choices, native external items, and exact generic bonuses", () => {
  const index = makeIndex();

  assert.equal(embeddedSync.resolveEmbeddedMagicItemIdentity({
    name: "Уроборос (Ловкость)",
    flags: moduleFlags({ magicItemId: "уроборос" })
  }, index).choice.ability, "dex");
  assert.equal(embeddedSync.resolveEmbeddedMagicItemIdentity({
    name: "Уроборос",
    flags: moduleFlags({ magicItemId: "уроборос" })
  }, index).status, "unresolved-choice");
  assert.deepEqual(embeddedSync.resolveEmbeddedMagicItemIdentity({
    name: "Кольцо характеристики необычное",
    flags: moduleFlags({
      magicItemId: "кольцо-характеристики-обычное",
      magicItemRuntime: { abilityChoice: { ability: "wis", appliedBonus: 2 } }
    })
  }, index).choice, { ability: "wis", appliedBonus: 2 });

  assert.deepEqual(embeddedSync.resolveEmbeddedMagicItemIdentity({
    name: "Плащ защиты",
    flags: {},
    _stats: { compendiumSource: "Compendium.dnd5e.items.Item.cloakProtection" }
  }, index), {
    status: "native",
    reason: "native-external"
  });

  assert.equal(embeddedSync.resolveEmbeddedMagicItemIdentity({
    name: "Боевой топор +1",
    type: "weapon",
    system: { magicalBonus: 1 },
    flags: {}
  }, index).magicItemId, "оружие-1");
  assert.equal(embeddedSync.resolveEmbeddedMagicItemIdentity({
    name: "Латы +1",
    type: "equipment",
    system: { armor: { magicalBonus: 1 } },
    flags: {}
  }, index).magicItemId, "доспех-1");
  assert.equal(embeddedSync.resolveEmbeddedMagicItemIdentity({
    name: "Боевой топор +1",
    type: "weapon",
    system: { magicalBonus: 2 },
    flags: {}
  }, index).status, "unresolved");
});

test("embedded projection materializes ability-ring choice and conditional natural armor", () => {
  const ringProjection = {
    magicItemId: "кольцо-характеристики-обычное",
    signature: "ring-signature",
    automationDefinition: {
      kind: "abilityRing",
      coverage: "full",
      bonus: 2,
      maxAbilityScore: 12
    },
    effects: [],
    activities: {},
    uses: null
  };
  const ring = {
    _id: "owned-ring",
    name: "Кольцо характеристики необычное",
    actor: { items: [] },
    system: { activities: {}, equipped: true },
    effects: [],
    flags: moduleFlags({
      magicItemId: "кольцо-характеристики-обычное",
      magicItemRuntime: { abilityChoice: { ability: "wis", appliedBonus: 2 } }
    })
  };
  const ringPatch = embeddedSync.buildEmbeddedMagicItemPatch(ring, ringProjection, {
    status: "resolved",
    magicItemId: "кольцо-характеристики-обычное",
    reason: "stable-id",
    choice: { ability: "wis", appliedBonus: 2 },
    identityPatch: {}
  });
  assert.equal(ringPatch.status, "updated");
  assert.deepEqual(ringPatch.update.effects[0].changes.map(({ key, mode, value }) => [key, mode, value]), [
    ["system.abilities.wis.value", 2, "+2"],
    ["system.abilities.wis.max", 4, "12"]
  ]);

  const naturalArmorEffect = {
    _id: "natural-armor-effect",
    changes: [{ key: "system.attributes.ac.bonus", mode: 2, value: "+1", priority: 20 }],
    disabled: false,
    flags: moduleFlags({ magicItemAutomation: true, condition: "no-equipped-armor" })
  };
  const wornArmor = { _id: "armor", type: "equipment", system: { equipped: true, type: { value: "medium" } } };
  const amulet = {
    _id: "amulet",
    name: "Амулет естественной брони +1",
    actor: { items: [wornArmor] },
    system: { activities: {}, equipped: true },
    effects: [],
    flags: moduleFlags({ magicItemId: "амулет-естественной-брони-1" })
  };
  const amuletPatch = embeddedSync.buildEmbeddedMagicItemPatch(amulet, {
    magicItemId: "амулет-естественной-брони-1",
    signature: "amulet-signature",
    automationDefinition: { kind: "passive", coverage: "partial" },
    effects: [naturalArmorEffect],
    activities: {},
    uses: null
  }, {
    status: "resolved",
    magicItemId: "амулет-естественной-брони-1",
    reason: "stable-id",
    identityPatch: {}
  });
  assert.equal(amuletPatch.update.effects[0].disabled, true);

  const bracers = {
    _id: "bracers",
    name: "Наручи защиты",
    actor: { items: [{ _id: "shield", type: "equipment", system: { equipped: true, type: { value: "shield" } } }] },
    system: { activities: {}, equipped: true },
    effects: [],
    flags: moduleFlags({ magicItemId: "наручи-защиты" })
  };
  const bracersPatch = embeddedSync.buildEmbeddedMagicItemPatch(bracers, {
    magicItemId: "наручи-защиты",
    signature: "bracers-signature",
    automationDefinition: { kind: "passive", coverage: "partial" },
    effects: [{
      ...naturalArmorEffect,
      _id: "bracers-effect",
      flags: moduleFlags({ magicItemAutomation: true, condition: "no-equipped-armor-or-shield" })
    }],
    activities: {},
    uses: null
  }, {
    status: "resolved",
    magicItemId: "наручи-защиты",
    reason: "stable-id",
    identityPatch: {}
  });
  assert.equal(bracersPatch.update.effects[0].disabled, true);
});

test("embedded identity trusts a known stable id after the Rebreya magic equipment template renames the item", () => {
  const index = makeIndex();

  assert.deepEqual(embeddedSync.resolveEmbeddedMagicItemIdentity({
    name: "Ночные очки (Очки)",
    type: "equipment",
    flags: moduleFlags({
      sourceType: "magicItem",
      magicItemId: "ночные-очки",
      magicEquipmentTemplate: true,
      magicEquipmentGearId: "очки"
    })
  }, index), {
    status: "resolved",
    magicItemId: "ночные-очки",
    reason: "trusted-template-stable-id",
    identityPatch: {}
  });

  assert.equal(embeddedSync.resolveEmbeddedMagicItemIdentity({
    name: "Совсем другой амулет",
    flags: moduleFlags({ magicItemId: "ночные-очки" })
  }, index).status, "unresolved");
});

test("compendium projection detaches only managed automation documents", () => {
  const customEffect = managedEffect({ id: "custom-effect", managed: false });
  const customActivity = managedActivity({ id: "custom-activity", managed: false });
  const source = {
    effects: [managedEffect(), customEffect],
    system: {
      activities: {
        "managed-activity": managedActivity(),
        "custom-activity": customActivity
      },
      uses: { spent: 0, max: "3", recovery: [] }
    },
    flags: moduleFlags({
      magicItemId: "печатка-гильдии-ракдоса",
      signature: "signature-1",
      magicItemAutomation: { version: 1, kind: "activities" }
    })
  };
  const packItem = { toObject: () => source };

  const projection = embeddedSync.buildMagicItemAutomationProjection(packItem);

  assert.deepEqual(projection, {
    magicItemId: "печатка-гильдии-ракдоса",
    signature: "signature-1",
    catalogAttunement: "",
    automationDefinition: { version: 1, kind: "activities" },
    effects: [managedEffect()],
    activities: { "managed-activity": managedActivity() },
    uses: { spent: 0, max: "3", recovery: [] }
  });
  source.effects[0].changes[0].value = "+9";
  assert.equal(projection.effects[0].changes[0].value, "+1");
});

test("embedded merge replaces only managed automation and preserves runtime state", () => {
  const customEffect = managedEffect({ id: "custom-effect-001", value: "+3", managed: false });
  customEffect.changes[0].key = "system.skills.arc.bonuses.check";
  const customActivity = {
    _id: "custom-activity1",
    type: "utility",
    name: "Custom action",
    consumption: { targets: [] },
    flags: {}
  };
  const item = {
    _id: "owned-item-0001",
    name: "Печатка гильдии Ракдоса",
    img: "custom.webp",
    system: {
      quantity: 2,
      equipped: true,
      attuned: true,
      uses: { spent: 2, max: "2", recovery: [] },
      activities: {
        "managed-activity": managedActivity({ spent: 1 }),
        "custom-activity1": customActivity
      },
      container: "belt-container",
      durability: { value: 7 }
    },
    effects: [managedEffect({ value: "+9" }), customEffect],
    flags: moduleFlags({
      magicItemId: "печатка-гильдии-ракдоса",
      heldHands: ["left"],
      upgrades: { rank: 2 },
      customFlag: true
    })
  };
  const projection = {
    magicItemId: "печатка-гильдии-ракдоса",
    signature: "canonical-signature",
    automationDefinition: { version: 1, kind: "activities" },
    effects: [managedEffect({ value: "+1" })],
    activities: { "managed-activity": managedActivity({ spent: 0 }) },
    uses: {
      spent: 0,
      max: "3",
      recovery: [{ period: "dawn", type: "formula", formula: "1d3" }]
    }
  };
  const resolution = {
    status: "resolved",
    magicItemId: "печатка-гильдии-ракдоса",
    reason: "stable-id",
    identityPatch: {}
  };

  const result = embeddedSync.buildEmbeddedMagicItemPatch(item, projection, resolution);

  assert.equal(result.status, "updated");
  assert.equal(result.update._id, item._id);
  assert.equal(Object.hasOwn(result.update, "name"), false);
  assert.equal(Object.hasOwn(result.update, "img"), false);
  assert.equal(Object.hasOwn(result.update.system, "quantity"), false);
  assert.equal(Object.hasOwn(result.update.system, "equipped"), false);
  assert.equal(result.update.system.uses.spent, 2);
  assert.equal(result.update.system.uses.max, "3");
  assert.equal(result.update.system.activities["managed-activity"].uses.spent, 1);
  assert.deepEqual(result.update.system.activities["custom-activity1"], customActivity);
  assert.deepEqual(result.update.effects.find((effect) => effect._id === customEffect._id), customEffect);
  assert.equal(result.update.effects.filter((effect) => effect._id === "managed-effect-01").length, 1);
  assert.deepEqual(result.update.flags[MODULE_ID].heldHands, ["left"]);
  assert.deepEqual(result.update.flags[MODULE_ID].upgrades, { rank: 2 });
  assert.equal(result.update.flags[MODULE_ID].customFlag, true);
  assert.equal(result.update.flags[MODULE_ID].signature, "canonical-signature");
});

test("embedded merge removes invalid activity fields from dnd5e Item types without ActivitiesTemplate", () => {
  const item = {
    _id: "owned-loot-item",
    name: "Магическая драгоценность",
    type: "loot",
    system: {
      quantity: 1,
      activities: { "invalid-activity": managedActivity() },
      uses: { spent: 1, max: "3", recovery: [] }
    },
    effects: [],
    flags: moduleFlags({ magicItemId: "магическая-драгоценность" })
  };
  const projection = {
    magicItemId: "магическая-драгоценность",
    signature: "loot-signature",
    automationDefinition: { version: 1, kind: "activities" },
    effects: [],
    activities: { "managed-activity": managedActivity() },
    uses: { spent: 0, max: "3", recovery: [] }
  };

  const result = embeddedSync.buildEmbeddedMagicItemPatch(item, projection, {
    status: "resolved",
    magicItemId: "магическая-драгоценность",
    reason: "stable-id",
    identityPatch: {}
  });

  assert.equal(result.status, "updated");
  assert.deepEqual(result.update.system, {
    "-=activities": null,
    "-=uses": null
  });
});

test("embedded merge lets manual effect keys override managed automation and becomes a no-op", () => {
  const equivalentEffect = managedEffect({ id: "custom-equivalent", managed: false });
  const baseItem = {
    _id: "owned-item-0002",
    name: "Камень удачи",
    system: { activities: {}, uses: null },
    effects: [equivalentEffect],
    flags: moduleFlags({ magicItemId: "камень-удачи" })
  };
  const projection = {
    magicItemId: "камень-удачи",
    signature: "sig-1",
    automationDefinition: { version: 1, kind: "passive" },
    effects: [managedEffect()],
    activities: {},
    uses: null
  };
  const resolution = {
    status: "resolved",
    magicItemId: "камень-удачи",
    reason: "stable-id",
    identityPatch: {}
  };

  const equivalent = embeddedSync.buildEmbeddedMagicItemPatch(baseItem, projection, resolution);
  assert.equal(equivalent.status, "updated");
  assert.deepEqual(equivalent.update.effects, [equivalentEffect]);

  const applied = structuredClone(baseItem);
  applied.effects = equivalent.update.effects;
  applied.system = { ...applied.system, ...equivalent.update.system };
  applied.flags = equivalent.update.flags;
  assert.deepEqual(embeddedSync.buildEmbeddedMagicItemPatch(applied, projection, resolution), {
    status: "unchanged"
  });

  const conflictItem = structuredClone(baseItem);
  conflictItem.effects[0].changes[0].value = "+2";
  const manualOverride = embeddedSync.buildEmbeddedMagicItemPatch(conflictItem, projection, resolution);
  assert.equal(manualOverride.status, "updated");
  assert.deepEqual(manualOverride.update.effects, conflictItem.effects);
});

test("v14 native and legacy changes preserve manual precedence and only replace covered mechanics", t => {
  const savedConfig=globalThis.CONFIG;
  globalThis.CONFIG={...savedConfig,ActiveEffect:{documentClass:{SHIM_FIELDS:{
    "system.bonuses.abilities.save":{key:"system.rolls.ability.save.bonus"}
  }}}};
  t.after(()=>{if(savedConfig===undefined)delete globalThis.CONFIG;else globalThis.CONFIG=savedConfig;});
  const manual={_id:"manual",system:{changes:[{_id:"custom",key:"system.rolls.ability.save.bonus",type:"add",value:"@prof",phase:"final"}]},flags:{}};
  const extra={_id:"bonus",key:"system.attributes.ac.bonus",type:"add",value:"+2",priority:20,phase:"initial"};
  const managed=managedEffect();
  const native={...managed,system:{changes:[{...extra,key:"system.bonuses.abilities.save"},extra]}};
  delete native.changes;
  const resolution={status:"resolved",magicItemId:"камень-удачи",reason:"stable-id"};
  const item={_id:"owned",system:{activities:{}},effects:[manual],flags:moduleFlags({magicItemId:resolution.magicItemId})};
  const projection={magicItemId:resolution.magicItemId,signature:"v14",activities:{},effects:[native]};
  const patch=embeddedSync.buildEmbeddedMagicItemPatch(item,projection,resolution);
  assert.deepEqual(patch.update.effects,[manual,{...native,system:{changes:[extra]}}]);
  assert.deepEqual(embeddedSync.buildEmbeddedMagicItemPatch({...item,...patch.update},projection,resolution),{status:"unchanged"});
  const covered=embeddedSync.buildEmbeddedMagicItemPatch({...item,effects:[manual,native]}, {...projection,effects:[managed]},resolution);
  assert.deepEqual(covered.update.effects,[manual]);
  assert.deepEqual(covered.effectIdsToDelete,[managed._id]);
});

test("a prepared v14 ability ring stays unchanged after Foundry materializes its source fields",t=>{
  const oldGame=globalThis.game,oldConfig=globalThis.CONFIG;
  globalThis.game={release:{generation:14}};
  const normalize=raw=>{
    const data=structuredClone(raw);data.start=null;data.duration={value:null,units:"seconds"};
    data.system.changes=data.changes.map(({key,mode,value,priority},i)=>({_id:"generated"+i,key,type:mode===2?"add":"upgrade",value,priority,phase:"initial"}));
    delete data.changes;return data;
  };
  globalThis.CONFIG={...oldConfig,ActiveEffect:{documentClass:{cleanData:normalize}}};
  t.after(()=>{globalThis.game=oldGame;globalThis.CONFIG=oldConfig;});
  const magicItemId="кольцо-характеристики-обычное",projection={magicItemId,signature:"ring",automationDefinition:{kind:"abilityRing",bonus:2,maxAbilityScore:12},effects:[],activities:{},uses:null};
  const item={_id:"ring",system:{activities:{}},effects:[],flags:moduleFlags({magicItemId})};
  const resolution={status:"resolved",magicItemId,reason:"stable-id",choice:{ability:"wis",appliedBonus:2}};
  const first=embeddedSync.buildEmbeddedMagicItemPatch(item,projection,resolution).update;
  const effect=first.effects[0].system?.changes ? first.effects[0] : normalize(first.effects[0]);
  effect.system.changes[0]._id="native-change-id";effect._stats={lastModifiedBy:"gm",modifiedTime:1234};
  const existing={...item,...first,effects:[effect]};
  assert.deepEqual(embeddedSync.buildEmbeddedMagicItemPatch(existing,projection,resolution),{status:"unchanged"});
  const changed=embeddedSync.buildEmbeddedMagicItemPatch(existing,projection,{...resolution,choice:{ability:"cha",appliedBonus:2}});
  assert.deepEqual(changed.update.effects[0].system.changes.map(row=>row.key),["system.abilities.cha.value","system.abilities.cha.max"]);
});

test("embedded merge removes a managed duplicate while retaining uncovered managed changes", () => {
  const manualStrength = {
    _id: "manual-strength",
    name: "Пояс силы холмового великана",
    changes: [{
      key: "system.abilities.str.value",
      mode: 2,
      value: "+3",
      priority: null
    }],
    flags: {}
  };
  const projectedBelt = {
    _id: "managed-belt",
    name: "Пояс силы холмового великана: Сила холмового великана",
    changes: [
      { key: "system.abilities.str.value", mode: 2, value: "+3", priority: 20 },
      { key: "system.abilities.str.max", mode: 4, value: "21", priority: 20 }
    ],
    flags: moduleFlags({ magicItemAutomation: true })
  };
  const item = {
    _id: "owned-belt",
    name: "Пояс силы холмового великана",
    system: { activities: {}, uses: null },
    effects: [structuredClone(projectedBelt), manualStrength],
    flags: moduleFlags({ magicItemId: "пояс-силы-холмового-великана" })
  };

  const patch = embeddedSync.buildEmbeddedMagicItemPatch(item, {
    magicItemId: "пояс-силы-холмового-великана",
    signature: "belt-signature",
    automationDefinition: { version: 1, kind: "passive" },
    effects: [projectedBelt],
    activities: {},
    uses: null
  }, {
    status: "resolved",
    magicItemId: "пояс-силы-холмового-великана",
    reason: "stable-id",
    identityPatch: {}
  });

  assert.equal(patch.status, "updated");
  assert.equal(patch.update.effects.length, 2);
  assert.deepEqual(patch.update.effects[0], manualStrength);
  assert.deepEqual(patch.update.effects[1].changes, [{
    key: "system.abilities.str.max",
    mode: 4,
    value: "21",
    priority: 20
  }]);

  const applied = structuredClone(item);
  applied.effects = patch.update.effects;
  applied.system = { ...applied.system, ...patch.update.system };
  applied.flags = patch.update.flags;
  assert.deepEqual(embeddedSync.buildEmbeddedMagicItemPatch(applied, {
    magicItemId: "пояс-силы-холмового-великана",
    signature: "belt-signature",
    automationDefinition: { version: 1, kind: "passive" },
    effects: [projectedBelt],
    activities: {},
    uses: null
  }, {
    status: "resolved",
    magicItemId: "пояс-силы-холмового-великана",
    reason: "stable-id",
    identityPatch: {}
  }), { status: "unchanged" });
});

test("embedded merge migrates equivalent legacy spell activities and preserves spent uses", () => {
  const legacyActivity = managedActivity({
    id: "legacy-activity",
    spent: 1,
    managed: false
  });
  legacyActivity.consumption.targets[0].scaling = {};
  const projectedActivity = managedActivity({
    id: "managed-activity",
    spent: 0,
    managed: true
  });
  const item = {
    _id: "owned-instrument",
    name: "Лира Кли",
    effects: [],
    system: {
      activities: { "legacy-activity": legacyActivity },
      uses: null
    },
    flags: moduleFlags({ magicItemId: "лира-кли" })
  };

  const patch = embeddedSync.buildEmbeddedMagicItemPatch(item, {
    magicItemId: "лира-кли",
    signature: "instrument-signature",
    automationDefinition: null,
    effects: [],
    activities: { "managed-activity": projectedActivity },
    uses: null
  }, {
    status: "resolved",
    magicItemId: "лира-кли",
    reason: "stable-id",
    identityPatch: {}
  });

  assert.equal(patch.status, "updated");
  assert.equal(Object.hasOwn(patch.update.system.activities, "legacy-activity"), false);
  assert.equal(patch.update.system.activities["managed-activity"].uses.spent, 1);
  assert.equal(
    patch.update.system.activities["managed-activity"].flags[MODULE_ID].magicItemAutomation,
    true
  );

  const applied = structuredClone(item);
  applied.system = { ...applied.system, ...patch.update.system };
  applied.flags = patch.update.flags;
  assert.deepEqual(embeddedSync.buildEmbeddedMagicItemPatch(applied, {
    magicItemId: "лира-кли",
    signature: "instrument-signature",
    automationDefinition: null,
    effects: [],
    activities: { "managed-activity": projectedActivity },
    uses: null
  }, {
    status: "resolved",
    magicItemId: "лира-кли",
    reason: "stable-id",
    identityPatch: {}
  }), { status: "unchanged" });
});

test("embedded merge recognizes current Foundry effect and activity collections as already applied", () => {
  const effectSource = managedEffect();
  const activitySource = managedActivity();
  const asFoundryCollection = (sources) => {
    const documents = sources.map((source) => ({
      ...structuredClone(source),
      id: source._id,
      toObject: () => structuredClone(source)
    }));
    const collection = {};
    Object.defineProperty(collection, "contents", { enumerable: false, value: documents });
    Object.defineProperty(collection, "values", {
      enumerable: false,
      value: () => documents.values()
    });
    return collection;
  };
  const projection = {
    magicItemId: "печатка-гильдии-ракдоса",
    signature: "live-signature",
    automationDefinition: { version: 1, kind: "activities" },
    effects: [effectSource],
    activities: { "managed-activity": activitySource },
    uses: { spent: 0, max: "3", recovery: [] }
  };
  const item = {
    _id: "live-owned-item",
    name: "Печатка гильдии Ракдоса",
    effects: asFoundryCollection([effectSource]),
    system: {
      activities: asFoundryCollection([activitySource]),
      uses: { spent: 0, max: "3", recovery: [] }
    },
    flags: moduleFlags({
      sourceType: "magicItem",
      magicItemId: "печатка-гильдии-ракдоса",
      signature: "live-signature",
      magicItemAutomation: { version: 1, kind: "activities" }
    }),
    toObject: () => ({
      _id: "live-owned-item",
      name: "Печатка гильдии Ракдоса",
      effects: [structuredClone(effectSource)],
      system: {
        activities: { "managed-activity": structuredClone(activitySource) },
        uses: { spent: 0, max: "3", recovery: [] }
      },
      flags: moduleFlags({
        sourceType: "magicItem",
        magicItemId: "печатка-гильдии-ракдоса",
        signature: "live-signature",
        magicItemAutomation: { version: 1, kind: "activities" }
      })
    })
  };

  assert.deepEqual(embeddedSync.buildEmbeddedMagicItemPatch(item, projection, {
    status: "resolved",
    magicItemId: "печатка-гильдии-ракдоса",
    reason: "stable-id",
    identityPatch: {}
  }), { status: "unchanged" });
});

test("embedded merge omits midi-qol's transient empty on-use macro list", () => {
  const effectSource = managedEffect();
  const projection = {
    magicItemId: "щит-3",
    signature: "new-signature",
    automationDefinition: { version: 1, kind: "passive" },
    effects: [effectSource],
    activities: {},
    uses: null
  };
  const item = {
    _id: "live-shield-item",
    name: "Щит +3",
    effects: [effectSource],
    system: { activities: {}, uses: null },
    flags: {
      ...moduleFlags({
        sourceType: "magicItem",
        magicItemId: "щит-3",
        signature: "old-signature",
        magicItemAutomation: { version: 1, kind: "passive" }
      }),
      "midi-qol": {
        onUseMacroParts: {
          items: []
        },
        otherRuntimeFlag: true
      }
    }
  };

  const patch = embeddedSync.buildEmbeddedMagicItemPatch(item, projection, {
    status: "resolved",
    magicItemId: "щит-3",
    reason: "stable-id",
    identityPatch: {}
  });

  assert.equal(patch.status, "updated");
  assert.equal(Object.hasOwn(patch.update.flags["midi-qol"].onUseMacroParts, "items"), false);
  assert.equal(patch.update.flags["midi-qol"].otherRuntimeFlag, true);

  const liveAfterFoundryUpdate = {
    ...structuredClone(item),
    flags: {
      ...structuredClone(patch.update.flags),
      "midi-qol": {
        ...structuredClone(patch.update.flags["midi-qol"]),
        onUseMacroParts: { items: [] }
      }
    }
  };
  assert.deepEqual(embeddedSync.buildEmbeddedMagicItemPatch(liveAfterFoundryUpdate, projection, {
    status: "resolved",
    magicItemId: "щит-3",
    reason: "stable-id",
    identityPatch: {}
  }), { status: "unchanged" });
});

test("embedded merge compares canonical item source instead of live system model defaults", () => {
  const source = {
    _id: "live-shield-source",
    name: "Щит +3",
    effects: [],
    system: {
      activities: {},
      uses: { spent: 0, max: "", recovery: [] }
    },
    flags: moduleFlags({
      sourceType: "magicItem",
      magicItemId: "щит-3",
      signature: "shield-signature",
      magicItemAutomation: { version: 1, kind: "passive" }
    })
  };
  const item = {
    ...structuredClone(source),
    system: {
      ...structuredClone(source.system),
      uses: {
        ...structuredClone(source.system.uses),
        schemaDefault: "live-model-only"
      }
    },
    toObject: () => structuredClone(source)
  };

  assert.deepEqual(embeddedSync.buildEmbeddedMagicItemPatch(item, {
    magicItemId: "щит-3",
    signature: "shield-signature",
    automationDefinition: { version: 1, kind: "passive" },
    effects: [],
    activities: {},
    uses: { spent: 0, max: "", recovery: [] }
  }, {
    status: "resolved",
    magicItemId: "щит-3",
    reason: "stable-id",
    identityPatch: {}
  }), { status: "unchanged" });
});

globalThis.foundry ??= {
  utils: {
    deepClone: (value) => structuredClone(value),
    escapeHTML: (value) => String(value ?? ""),
    getProperty: (object, path) => path.split(".").reduce((value, key) => value?.[key], object)
  }
};
globalThis.CONST ??= { DOCUMENT_OWNERSHIP_LEVELS: { OBSERVER: 2 } };

const { MagicItemsCompendiumService } = await import("../scripts/data/magic-items-compendium.js");

function makePackDocument({ id, name, magicItemId, effectValue = "+1" }) {
  const source = {
    _id: id,
    name,
    uuid: `Compendium.world.rebreya-magic-items.Item.${id}`,
    system: { activities: {}, uses: null },
    effects: [managedEffect({ value: effectValue })],
    flags: moduleFlags({
      managed: true,
      sourceType: "magicItem",
      magicItemId,
      signature: `signature-${magicItemId}`,
      magicItemAutomation: { version: 1, kind: "passive" }
    })
  };
  return { ...source, toObject: () => structuredClone(source) };
}

function makeOwnedItem({ id, name, magicItemId, equipped = true, attuned = false }) {
  return {
    _id: id,
    id,
    name,
    type: "equipment",
    system: { equipped, attuned, activities: {}, uses: null },
    effects: [],
    flags: moduleFlags({ magicItemId })
  };
}

function applyEmbeddedUpdates(actor, updates) {
  for (const update of updates) {
    const item = actor.items.contents.find((entry) => entry.id === update._id);
    item.system = { ...item.system, ...structuredClone(update.system) };
    item.effects = structuredClone(update.effects);
    item.flags = structuredClone(update.flags);
  }
}

test("owned sync guards the GM boundary and aborts before actors when compendium sync fails", async () => {
  const writes = [];
  const gameFixture = {
    system: { id: "dnd5e" },
    actors: { contents: [{ updateEmbeddedDocuments: (...args) => writes.push(args) }] },
    packs: new Map()
  };
  const service = new MagicItemsCompendiumService({
    gameProvider: () => gameFixture,
    consoleProvider: () => ({ table() {} }),
    isActiveGm: () => false
  });

  assert.deepEqual(await service.syncEquippedMagicItems(), {
    dryRun: false,
    actorsScanned: 0,
    itemsScanned: 0,
    updated: [],
    unchanged: [],
    unresolved: [],
    unresolvedChoices: [],
    skipped: [],
    errors: [{ actorId: "", actorName: "", itemId: "", itemName: "", reason: "not-active-gm" }]
  });
  assert.equal(writes.length, 0);

  service.isActiveGm = () => true;
  service.sync = async () => {
    throw new Error("compendium unavailable");
  };
  await assert.rejects(service.syncEquippedMagicItems(), /compendium unavailable/u);
  assert.equal(writes.length, 0);
});

test("owned sync updates recognized magic items that are only stored in character inventory", async () => {
  const packDocument = makePackDocument({
    id: "night-goggles",
    name: "Ночные очки",
    magicItemId: "ночные-очки"
  });
  const pack = { getDocuments: async () => [packDocument] };
  const storedItem = makeOwnedItem({
    id: "stored-night-goggles",
    name: "Ночные очки",
    magicItemId: "ночные-очки",
    equipped: false,
    attuned: false
  });
  const actor = {
    id: "character-with-stored-item",
    name: "Герой",
    type: "character",
    items: { contents: [storedItem] },
    writes: [],
    async updateEmbeddedDocuments(type, updates) {
      this.writes.push({ type, updates: structuredClone(updates) });
    }
  };
  const gameFixture = {
    system: { id: "dnd5e" },
    actors: { contents: [actor] },
    packs: new Map([["world.rebreya-magic-items", pack]])
  };
  const service = new MagicItemsCompendiumService({
    gameProvider: () => gameFixture,
    consoleProvider: () => ({ table() {} }),
    isActiveGm: () => true
  });
  service.sync = async () => pack;

  const report = await service.syncEquippedMagicItems();

  assert.equal(report.updated.some((row) => row.itemId === storedItem.id), true);
  assert.equal(actor.writes.length, 1);
  assert.deepEqual(actor.writes[0].updates.map((update) => update._id), [storedItem.id]);
});

test("owned sync trusts Foundry's empty document diff and avoids an empty actor write", async () => {
  const packDocument = makePackDocument({
    id: "night-goggles",
    name: "Ночные очки",
    magicItemId: "ночные-очки"
  });
  const pack = { getDocuments: async () => [packDocument] };
  const storedSource = makeOwnedItem({
    id: "already-current-goggles",
    name: "Ночные очки",
    magicItemId: "ночные-очки",
    equipped: false,
    attuned: false
  });
  const storedItem = {
    ...storedSource,
    toObject: () => structuredClone(storedSource)
  };
  const actor = {
    id: "character-with-current-item",
    name: "Герой",
    type: "character",
    items: { contents: [storedItem] },
    writes: [],
    async updateEmbeddedDocuments(type, updates) {
      this.writes.push({ type, updates: structuredClone(updates) });
    }
  };
  const gameFixture = {
    system: { id: "dnd5e" },
    actors: { contents: [actor] },
    packs: new Map([["world.rebreya-magic-items", pack]])
  };
  const service = new MagicItemsCompendiumService({
    gameProvider: () => gameFixture,
    consoleProvider: () => ({ table() {} }),
    diffObject: () => ({}),
    isActiveGm: () => true
  });
  service.sync = async () => pack;

  const report = await service.syncEquippedMagicItems();

  assert.equal(report.updated.length, 0);
  assert.equal(report.unchanged.some((row) => row.itemId === storedItem.id), true);
  assert.equal(actor.writes.length, 0);
});

test("owned sync isolates embedded Item updates so dnd5e cached-spell cleanup cannot reuse batch options", async () => {
  const packDocuments = [
    makePackDocument({ id: "night-goggles", name: "Ночные очки", magicItemId: "ночные-очки" }),
    makePackDocument({ id: "luck-stone", name: "Камень удачи", magicItemId: "камень-удачи" })
  ];
  const pack = { getDocuments: async () => packDocuments };
  const actor = {
    id: "character-with-two-magic-items",
    name: "Герой",
    type: "character",
    items: { contents: [
      makeOwnedItem({ id: "night-owned", name: "Ночные очки", magicItemId: "ночные-очки" }),
      makeOwnedItem({ id: "luck-owned", name: "Камень удачи", magicItemId: "камень-удачи" })
    ] },
    writes: [],
    async updateEmbeddedDocuments(type, updates) {
      if (updates.length > 1) {
        throw new Error("dnd5e reused removedCachedItems across a batch");
      }
      this.writes.push({ type, updates: structuredClone(updates) });
      applyEmbeddedUpdates(this, updates);
    }
  };
  const gameFixture = {
    system: { id: "dnd5e" },
    actors: { contents: [actor] },
    packs: new Map([["world.rebreya-magic-items", pack]])
  };
  const service = new MagicItemsCompendiumService({
    gameProvider: () => gameFixture,
    consoleProvider: () => ({ table() {}, warn() {} }),
    isActiveGm: () => true
  });
  service.sync = async () => assert.fail("owned repairs must not publish the pack");

  const report = await service.syncOwnedMagicItems({ syncCompendium: false });

  assert.deepEqual(report.errors, []);
  assert.deepEqual(actor.writes.map(({ updates }) => updates[0]._id), ["night-owned", "luck-owned"]);
});

test("owned sync plans detached rows, isolates writes, continues after item errors, and is idempotent", async () => {
  const events = [];
  const tables = [];
  const packDocuments = [
    makePackDocument({ id: "night-goggles", name: "Ночные очки", magicItemId: "ночные-очки" }),
    makePackDocument({ id: "luck-stone", name: "Камень удачи", magicItemId: "камень-удачи" })
  ];
  const pack = {
    getDocuments: async () => {
      events.push("pack");
      return packDocuments;
    }
  };
  const failedActor = {
    id: "actor-failed",
    name: "Первый герой",
    type: "character",
    items: { contents: [makeOwnedItem({ id: "night-owned", name: "Goggles of Night", magicItemId: "ночные-очки" })] },
    updateEmbeddedDocuments: async () => {
      events.push("failed-write");
      throw new Error("actor locked");
    }
  };
  const successfulActor = {
    id: "actor-success",
    name: "Второй герой",
    type: "character",
    items: { contents: [
      makeOwnedItem({ id: "luck-owned", name: "Камень удачи", magicItemId: "камень-удачи", equipped: false, attuned: true }),
      makeOwnedItem({ id: "deferred-owned", name: "Особый Кинжал телепортации", magicItemId: "особый-кинжал", equipped: true }),
      makeOwnedItem({ id: "inactive-owned", name: "Ночные очки", magicItemId: "ночные-очки", equipped: false, attuned: false })
    ] },
    writes: [],
    async updateEmbeddedDocuments(type, updates) {
      events.push("success-write");
      this.writes.push({ type, updates: structuredClone(updates) });
      applyEmbeddedUpdates(this, updates);
    }
  };
  const npc = { id: "npc-1", name: "NPC", type: "npc", items: { contents: [] } };
  const gameFixture = {
    system: { id: "dnd5e" },
    actors: { contents: [failedActor, npc, successfulActor] },
    packs: new Map([["world.rebreya-magic-items", pack]])
  };
  const service = new MagicItemsCompendiumService({
    gameProvider: () => gameFixture,
    consoleProvider: () => ({ table: (rows) => tables.push(structuredClone(rows)) }),
    isActiveGm: () => true
  });
  service.sync = async () => {
    events.push("sync");
    return pack;
  };

  const preview = await service.syncEquippedMagicItems({ dryRun: true });
  assert.deepEqual(Object.keys(preview), [
    "dryRun", "actorsScanned", "itemsScanned", "updated", "unchanged",
    "unresolved", "unresolvedChoices", "skipped", "errors"
  ]);
  assert.equal(preview.actorsScanned, 3);
  assert.equal(preview.itemsScanned, 4);
  assert.equal(preview.updated.length, 3);
  assert.equal(preview.skipped.some((row) => row.itemId === "deferred-owned" && row.reason === "deferred-current-iteration"), true);
  assert.equal(preview.updated.some((row) => row.itemId === "inactive-owned"), true);
  assert.equal(successfulActor.writes.length, 0);
  assert.deepEqual(events.slice(0, 2), ["sync", "pack"]);

  events.length = 0;
  const applied = await service.syncEquippedMagicItems();
  assert.equal(applied.updated.length, 2);
  assert.equal(applied.errors.some((row) => (
    row.actorId === "actor-failed"
    && row.itemId === "night-owned"
    && row.reason === "item-update-failed"
  )), true);
  assert.equal(successfulActor.writes.length, 2);
  assert.equal(successfulActor.writes[0].type, "Item");
  assert.deepEqual(successfulActor.writes.flatMap(({ updates }) => updates.map((update) => update._id)), [
    "luck-owned",
    "inactive-owned"
  ]);
  assert.equal(successfulActor.writes.some(({ updates }) => (
    updates.some((update) => update._id === "deferred-owned")
  )), false);
  assert.equal(tables.length >= 2, true);
  assert.equal(tables.at(-1).every((row) => Object.hasOwn(row, "reason")), true);

  const repeated = await service.syncEquippedMagicItems();
  assert.equal(repeated.updated.length, 0);
  assert.equal(repeated.unchanged.some((row) => row.itemId === "luck-owned"), true);
  assert.equal(repeated.unchanged.some((row) => row.itemId === "inactive-owned"), true);
  assert.equal(successfulActor.writes.length, 2);
});

test("owned sync explicitly deletes stale managed ids while preserving unmanaged data and spent uses", async () => {
  const currentEffect = managedEffect({ id: "current-effect" });
  const staleEffect = managedEffect({ id: "stale-effect" });
  const customEffect = managedEffect({ id: "custom-effect", managed: false });
  customEffect.changes[0].key = "system.skills.arc.bonuses.check";
  const currentActivity = managedActivity({ id: "current-activity", spent: 0 });
  const staleActivity = managedActivity({ id: "stale-activity", spent: 0 });
  const customActivity = {
    _id: "custom-activity",
    type: "utility",
    name: "Custom action",
    consumption: { targets: [] },
    flags: {}
  };
  const packSource = {
    _id: "pack-item",
    name: "Камень удачи",
    uuid: "Compendium.world.rebreya-magic-items.Item.pack-item",
    type: "equipment",
    effects: [currentEffect],
    system: {
      activities: { "current-activity": currentActivity },
      uses: { spent: 0, max: "3", recovery: [] }
    },
    flags: moduleFlags({
      managed: true,
      sourceType: "magicItem",
      magicItemId: "камень-удачи",
      signature: "current-signature",
      magicItemAutomation: { version: 4, kind: "passive-and-activities" }
    })
  };
  const packDocument = { ...packSource, toObject: () => structuredClone(packSource) };
  const pack = { getDocuments: async () => [packDocument] };
  const events = [];
  const ownedItem = {
    _id: "owned-item",
    id: "owned-item",
    name: "Камень удачи",
    type: "equipment",
    effects: [structuredClone(currentEffect), staleEffect, customEffect],
    system: {
      equipped: true,
      attuned: true,
      activities: {
        "current-activity": managedActivity({ id: "current-activity", spent: 2 }),
        "stale-activity": staleActivity,
        "custom-activity": customActivity
      },
      uses: { spent: 2, max: "3", recovery: [] }
    },
    flags: moduleFlags({ magicItemId: "камень-удачи" }),
    toObject() {
      return structuredClone({
        _id: this._id,
        name: this.name,
        type: this.type,
        effects: this.effects,
        system: this.system,
        flags: this.flags
      });
    },
    async deleteEmbeddedDocuments(type, ids) {
      events.push(["delete-effects", type, [...ids]]);
      this.effects = this.effects.filter((effect) => !ids.includes(effect._id));
    }
  };
  const actor = {
    id: "actor",
    name: "Герой",
    type: "character",
    items: { contents: [ownedItem] },
    async updateEmbeddedDocuments(type, updates) {
      events.push(["update-item", type, structuredClone(updates)]);
    }
  };
  const gameFixture = {
    system: { id: "dnd5e" },
    actors: { contents: [actor] },
    packs: new Map([["world.rebreya-magic-items", pack]])
  };
  const service = new MagicItemsCompendiumService({
    gameProvider: () => gameFixture,
    consoleProvider: () => ({ table() {} }),
    isActiveGm: () => true
  });
  service.sync = async () => pack;

  const report = await service.syncOwnedMagicItems();

  assert.equal(report.updated.length, 1);
  assert.deepEqual(events[0], ["delete-effects", "ActiveEffect", ["stale-effect"]]);
  assert.equal(events[1][0], "update-item");
  const update = events[1][2][0];
  assert.equal(update["system.activities.-=stale-activity"], null);
  assert.equal(Object.hasOwn(update, "system.activities.-=custom-activity"), false);
  assert.equal(update.system.uses.spent, 2);
  assert.equal(update.system.activities["current-activity"].uses.spent, 2);
  assert.equal(update.system.activities["custom-activity"].name, "Custom action");
  assert.equal(update.effects.some(({ _id }) => _id === "custom-effect"), true);
});

test("owned sync projects and refreshes catalog attunement without overwriting the owner description or flags", () => {
  const source = { flags: moduleFlags({ magicItemId: "лира-строительства", signature: "v1", attunement: "волшебником <мастером>" }), effects: [], system: {} };
  const projection = embeddedSync.buildMagicItemAutomationProjection(source);
  assert.equal(projection.catalogAttunement, "волшебником <мастером>");
  const item = { _id: "owned", type: "equipment", system: { description: { value: "<p>Личные заметки</p>" }, activities: {} }, effects: [], flags: moduleFlags({ attunement: "своё значение", magicItemId: "лира-строительства" }) };
  const resolution = { status: "resolved", magicItemId: "лира-строительства", identityPatch: {} };
  const patch = embeddedSync.buildEmbeddedMagicItemPatch(item, projection, resolution);
  assert.equal(patch.update.flags[MODULE_ID].catalogAttunement, "волшебником <мастером>");
  assert.equal(patch.update.flags[MODULE_ID].attunement, "своё значение");
  assert.equal(Object.hasOwn(patch.update.system, "description"), false);
  const applied = { ...item, system: { ...item.system, ...patch.update.system }, flags: patch.update.flags, effects: patch.update.effects };
  assert.equal(embeddedSync.buildEmbeddedMagicItemPatch(applied, projection, resolution).status, "unchanged");
  const cleared = embeddedSync.buildEmbeddedMagicItemPatch(applied, { ...projection, catalogAttunement: "" }, resolution);
  assert.equal(cleared.update.flags[MODULE_ID].catalogAttunement, "");
});

test("legacy Elven Chain receives the correct shirt profile without losing custom armor fields", () => {
  const item = { _id: "elven", type: "equipment", name: "Эльфийская кольчуга", effects: [],
    system: { type: { value: "heavy", baseItem: "chainmail" }, armor: { value: 16, dex: 0, magicalBonus: 1, custom: "keep" }, strength: 13, properties: ["mgc"], activities: {} },
    flags: moduleFlags({ sourceType: "magicItem", magicItemId: "эльфийская-кольчуга", foundryBaseItem: "chainmail", itemSubtype: "Кольчуга" }) };
  const profile = { gearId: "shirt", type: "medium", baseItem: "chainshirt", armor: { value: 13, dex: 2 }, strength: 0, properties: [] };
  const projection = { magicItemId: "эльфийская-кольчуга", signature: "new", effects: [], activities: {}, armorProfile: profile };
  const resolution = { status: "resolved", magicItemId: "эльфийская-кольчуга", identityPatch: {} };
  const patch = embeddedSync.buildEmbeddedMagicItemPatch(item, projection, resolution);
  assert.equal(patch.update.system.type.value, "medium"); assert.equal(patch.update.system.type.baseItem, "chainshirt");
  assert.deepEqual(patch.update.system.armor, { value: 13, dex: 2, magicalBonus: 1, custom: "keep" });
  assert.equal(patch.update.system.strength, 0);
  assert.equal(patch.update.flags[MODULE_ID].foundryBaseItem, "chainshirt");
  assert.equal(patch.update.flags[MODULE_ID].itemSubtype, "Кольчужная рубаха");
  const applied = { ...item, system: { ...item.system, ...patch.update.system }, flags: patch.update.flags, effects: patch.update.effects };
  assert.equal(embeddedSync.buildEmbeddedMagicItemPatch(applied, projection, resolution).status, "unchanged");
  const chosen = structuredClone(item); chosen.flags[MODULE_ID].magicEquipmentGearId = "mail";
  const chosenPatch = embeddedSync.buildEmbeddedMagicItemPatch(chosen, projection, resolution);
  assert.equal(Object.hasOwn(chosenPatch.update.system, "armor"), false);
  const customized = structuredClone(item); customized.system.armor.value = 17;
  const customPatch = embeddedSync.buildEmbeddedMagicItemPatch(customized, projection, resolution);
  assert.equal(Object.hasOwn(customPatch.update.system, "armor"), false);
  const customStrength = structuredClone(item); customStrength.system.strength = 18;
  assert.equal(Object.hasOwn(embeddedSync.buildEmbeddedMagicItemPatch(customStrength, projection, resolution).update.system, "armor"), false);
});
