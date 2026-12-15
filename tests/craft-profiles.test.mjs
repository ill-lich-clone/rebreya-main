import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import test from "node:test";
import * as rules from "../scripts/data/craft-profiles.js";

const catalog = JSON.parse(await readFile(new URL("../data/craft-profiles.json", import.meta.url)));
const byId = (id) => {
  const profile = rules.mergeCraftProfiles(catalog, {}).find((rule) => rule.id === id);
  return { ...profile, bonuses: rules.resolveCraftProfileBonuses(profile, catalog.bonuses) };
};

test("shipped rates separate hourly tools from magic and ordinary daily rates", () => {
  assert.equal(rules.evaluateCraftRate(byId("ordinary"), {}, 8).dailyGold, 5);
  assert.equal(rules.evaluateCraftRate(byId("magic-home"), {}, 8).dailyGold, 25);
  assert.equal(rules.evaluateCraftRate(byId("tools"), {}, 8).dailyGold, 800);
  assert.equal(rules.evaluateCraftRate(byId("tools"), {}, 1).dailyGold, 100);
  const facts = { toolRank: 5, workshopRank: 5, classLevels: { "craftsman-v01": 14 }, features: ["creator-hand"], implants: ["ruka-boga"] };
  assert.equal(rules.evaluateCraftRate(byId("ordinary"), facts, 8).dailyGold, 20);
  assert.equal(rules.evaluateCraftRate(byId("firearm"), facts, 8).dailyGold, 100);
});

test("world rules support arbitrary names, matching, persisted edits and archive tombstones", () => {
  const profile = rules.normalizeCraftProfile({
    ...byId("ordinary"), id: "dice-carver", label: "Резчик", revision: 2,
    match: { sourceType: "gear", ids: ["dice"] }, rate: { gold: 9, unit: "day", multiplier: 2 },
    bonuses: [{ id: "artisan", label: "Мастер", source: "constant", value: 1, operation: "add" }]
  });
  const stored = JSON.parse(JSON.stringify({ rules: { "dice-carver": profile, tools: { archived: true } } }));
  const profiles = rules.mergeCraftProfiles(catalog, stored);
  assert.equal(profiles.some((row) => row.id === "tools"), false);
  assert.equal(rules.matchCraftProfiles(profiles, {sourceType: "gear", id: "dice"})[0].id, "dice-carver");
  assert.equal(rules.evaluateCraftRate(profile, {}, 8).dailyGold, 20);
  assert.throws(() => rules.normalizeCraftProfile({ ...profile, rate: { gold: Infinity, unit: "hour" } }));
  assert.throws(() => rules.normalizeCraftProfile({ ...profile, bonuses: [{ ...profile.bonuses[0], operation: "js" }] }));
});

test("material budgets, fixed resources and clock budget have independent units", () => {
  const iron = {id:"iron", priceGold:0.1, weight:1};
  const steel = {id:"steel", priceGold:0.2, weight:1};
  const raw = {id:"raw", priceGold:1, weight:0.1};
  const output = {priceGold:1500, weight:65};
  const price = (material) => rules.quoteConfiguredCost(byId("ordinary"), {
    output, quantity:1, unitGoal:1500, predominantMaterial:material, baseRawMaterial:raw
  });
  assert.equal(price(iron).predominantMaterialLb, 65);
  assert.equal(price(iron).baseRawQuantity, 743.5);
  assert.equal(price(steel).baseRawQuantity, 737);
  assert.equal(price(steel).baseRawWeightLb, 73.7);
  assert.equal(rules.quoteConfiguredCost(byId("magic-home"), {
    output, quantity:2, unitGoal:250
  }).currencyCopper, 50000);
  const fixed = {...byId("ordinary"), cost:{kind:"fixed",gold:3,ingredients:[{materialId:"iron",quantity:1.5}]}};
  assert.deepEqual(rules.quoteConfiguredCost(fixed, {output,quantity:2,unitGoal:1500}).ingredients,
    [{materialId:"iron",quantity:3}]);
  assert.deepEqual(rules.planCraftQueueWork({targetGold:1,progressGold:0,minimumMinutes:30,workedMinutes:0}, 100, 480),
    {minutes:30,progressGold:1});
  assert.deepEqual(rules.planCraftQueueWork({targetGold:20,progressGold:10,minimumMinutes:0,workedMinutes:480}, 5, 60),
    {minutes:60,progressGold:5});
});

test("the rule editor only sends validated revisioned updates through the registered GM-only route", async () => {
  const { registerCraftingCommands } = await import("../scripts/application/crafting-commands.js");
  const handlers = new Map();
  registerCraftingCommands({ registerCommand: (name, def) => handlers.set(name, def) }, {});
  const rule = handlers.get("craft.rules.save");
  assert.equal(rule.authorize({}, {sender:{isGM:false}}), false);
  assert.equal(rule.authorize({}, {sender:{isGM:true}}), true);
  assert.equal(rule.validate({profile:byId("ordinary"),expectedRevision:1}), true);
  assert.equal(rule.validate({profile:byId("ordinary"),expectedRevision:1,rateOverride:999}), false);
  const order = handlers.get("craft.order.queue");
  assert.equal(order.validate({groupId:"group",actorId:"hero",profileId:"magic-home",sourceType:"magicItem",sourceId:"эльфийская-кольчуга",quantity:1,signature:"quoted"}), true);
  assert.equal(order.validate({groupId:"group",actorId:"hero",profileId:"tools",sourceType:"gear",sourceId:"smith",quantity:-1,signature:"quoted"}), false);
});

test("GM overrides retain their revisions on reload and reject stale edits", async () => {
  const {CraftProfileStore} = await import("../scripts/data/craft-profile-store.js");
  const world = {};
  const repository = {
    readObject:() => structuredClone(world),
    mutateObject:async (_key,update) => update(world)
  };
  const store = new CraftProfileStore(repository);
  store.seeds = async () => catalog;
  const draft = {...byId("tools"),label:"Особые инструменты", rate:{unit:"hour",gold:180}};
  const saved = await store.mutate("save",{profile:draft,expectedRevision:1});
  assert.equal(saved.revision,2);
  assert.equal((await store.snapshot()).profiles.find((row)=>row.id==="tools").rate.gold,180);
  await assert.rejects(store.mutate("save",{profile:draft,expectedRevision:1}),/Правило изменилось/);
  await store.mutate("archive",{profileId:"tools",expectedRevision:2});
  assert.equal((await store.snapshot()).profiles.some((row)=>row.id==="tools"),false);
});

test("scroll preview uses the canonical spell level and an authored time", async () => {
  const { MagicItemsCompendiumService } = await import("../scripts/data/magic-items-compendium.js");
  const { buildDirectCraftQuote } = await import("../scripts/data/craft-order-rules.js");
  const scroll = MagicItemsCompendiumService.prototype.getCraftCatalog.call({})
    .find((entry)=>entry.id === "свиток-заклинания-3-го-уровня");
  assert.equal(scroll.spellLevel,3);
  const quote = buildDirectCraftQuote(byId("magic-scroll"),{quantity:1},
    {entry:scroll,actor:{system:{details:{level:8}},items:[]},toolId:"smith"});
  assert.equal(quote.targetGold,200);
  assert.equal(quote.workMinutes,2400);
  assert.ok(quote.errors.length > 0);
});

test("the published spiked trim quotes its authored material after dataset normalization", async () => {
  const {normalizeEconomyDataset} = await import("../scripts/data/normalizer.js");
  const {mergeGearCatalogExtensions} = await import("../scripts/data/importer.js");
  const {buildDirectCraftQuote} = await import("../scripts/data/craft-order-rules.js");
  const read = async (name) => JSON.parse(await readFile(new URL("../data/" + name + ".json", import.meta.url)));
  const [gear, upgrades, materials] = await Promise.all(["gear","upgrades","materials"].map(read));
  const previous = globalThis.foundry;
  globalThis.foundry = {utils:{deepClone:structuredClone}};
  try {
    const model = normalizeEconomyDataset({gear:mergeGearCatalogExtensions(gear,{upgrades}),materials});
    const entry = {...model.gear.find((row)=>row.id==="shipastaya-otdelka-dospekha"),sourceType:"gear"};
    const material = model.materials.find((row)=>row.id===entry.predominantMaterialId);
    assert.equal(material?.name,"Шипастые шипы");
    assert.equal(entry.upgrade.sourceMaterialId,material.id);
    const profile = rules.mergeCraftProfiles(catalog,{}).find((row)=>row.id==="upgrade");
    const quote = buildDirectCraftQuote(profile,{quantity:1},{entry,actor:{items:[]},
      toolId:"smith",tool:{rank:3},workshop:{type:"Мастерская усовершенствований",rank:3},
      predominantMaterial:material});
    assert.deepEqual(quote.errors,[]);
    assert.deepEqual(quote.cost.ingredients,[{materialId:material.id,quantity:1}]);
    assert.equal(quote.cost.sourceMaterialWeightLb,5);
    assert.equal(quote.workMinutes,960);
  } finally {globalThis.foundry=previous;}
});

test("standard magic material availability describes a tier rather than an unnamed ingredient", async () => {
  const {buildDirectCraftQuote} = await import("../scripts/data/craft-order-rules.js");
  const profile=byId("magic-home");
  const item={id:"ward",name:"Оберег",sourceType:"magicItem",rarity:"uncommon",materials:"Стандарт"};
  const workshop={type:"Мастерская магических предметов",rank:3,blueprints:["ward"]};
  const context={entry:item,actor:{items:[],system:{details:{level:5}}},toolId:"smith",tool:{rank:3},
    workshop,workshopOptions:[workshop],magicSource:{id:"ward-item"}};
  const quote=buildDirectCraftQuote(profile,{quantity:1},context);
  assert.deepEqual(quote.errors,[]);
  assert.equal(quote.cost.currencyCopper,25000);
  const difficult=buildDirectCraftQuote(profile,{quantity:1},{...context,entry:{...item,materials:"Труднодоступные"}});
  assert.match(difficult.errors.join(" "),/труднодоступное сырьё/i);
});

test("an authored legacy upgrade is queued with its own rate, cost and bonuses", () => {
  const profile = rules.mergeCraftProfiles(catalog,{rules:{custom:{
    id:"custom",label:"Особая отделка",mode:"upgrade",revision:7,
    rate:{unit:"day",gold:7,multiplier:4},cost:{kind:"sourceMaterial"},
    bonuses:[{id:"trained",label:"Навык",operation:"multiply",source:"constant",value:2}]
  }}}).find((row) => row.id === "custom");
  assert.equal(profile.mode,"queue");
  assert.equal(profile.revision,7);
  assert.equal(profile.rate.gold,7);
  assert.equal(profile.rate.multiplier,4);
  assert.equal(profile.cost.kind,"sourceMaterial");
  assert.equal(profile.bonuses[0].value,2);
});
