import test from "node:test";
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { ExpeditionCraftingService } from "../scripts/application/expedition-crafting.js";
import { addExpeditionMaterials } from "../scripts/data/expedition-materials.js";

function document(id, type) {
  const flags = {};
  return {id, name:id, type, getFlag:(_scope,key) => flags[key], async update(patch) {
    for (const [path,value] of Object.entries(patch)) {
      const parts = path.split(".").slice(2);
      let target = flags;
      for (const key of parts.slice(0,-1)) target = target[key] ??= {};
      const key = parts.at(-1);
      if (key.startsWith("-=")) delete target[key.slice(2)];
      else target[key] = structuredClone(value);
    }
    return this;
  }};
}

function fixture() {
  const group = document("party","group"), actor = document("hero","character"), other = document("other","character");
  const gm = {id:"gm",isGM:true,active:true};
  globalThis.game = {user:gm,users:{activeGM:gm},actors:new Map([[actor.id,actor],[other.id,other]]),scenes:new Map()};
  globalThis.foundry = {utils:{randomID:() => crypto.randomUUID()}};
  const state = {stock:4,output:0,fail:false};
  const debits = new Set(), grants = new Set();
  const service = new ExpeditionCraftingService({
    getGroupContext:() => ({groupActor:group,members:[actor,other]}),
    runInventoryMutation:fn => fn(),
    inventoryService:{
      getCraftResourceAvailability:async order => ({sufficient:state.stock >= order.ingredients[0].quantity}),
      buildLootgenItemData:async row => row,
      reserveCraftResourcesOnce:async ({ingredients},id,scope) => {
        assert.equal(scope.groupId,group.id);
        assert.ok(id.endsWith(":materials"));
        if (debits.has(id)) return;
        state.stock -= ingredients[0].quantity;
        debits.add(id);
      },
      addLootgenRowToInventoryOnce:async (row,id,scope) => {
        assert.equal(scope.groupActorId,group.id);
        assert.ok(id.endsWith(":output"));
        if (grants.has(id)) return;
        state.output += row.quantity;
        grants.add(id);
        if (state.fail) {state.fail = false; throw Error("grant response lost");}
      }
    }
  });
  return {service,group,actor,other,state};
}

test("crafting at 32/16 debits the shared stock and credits only the selected member", async () => {
  const {service,group,actor,other,state} = fixture();
  await actor.update({"flags.rebreya-main.expeditionCraftEnergy.spent":32});
  const order = {groupId:group.id,actorId:actor.id,recipeId:"plate"};
  await service.craft(order);
  assert.equal(state.stock,2);
  assert.equal(state.output,1);
  assert.deepEqual(service.snapshot(group.id).members.map(m => [m.id,m.spent,m.limit]), [[actor.id,34,16],[other.id,0,16]]);
  await assert.rejects(service.craft({...order,actorId:"outsider"}),/участника/);
  game.user = {id:"player",isGM:false,active:true};
  await assert.rejects(service.craft(order),/ГМ/);
  assert.equal(state.stock,2);
});

test("a lost grant response and a failed journal cleanup can both be retried without repeating craft or energy", async () => {
  const {service,group,actor,state} = fixture();
  state.fail = true;
  await assert.rejects(service.craft({groupId:group.id,actorId:actor.id,recipeId:"plate"}),/grant response lost/);
  assert.equal(service.snapshot(group.id).members[0].spent,0);
  const update = group.update;
  group.update = async patch => {
    if (Object.keys(patch)[0].includes("-=expeditionCraftPending")) throw Error("offline");
    return update.call(group,patch);
  };
  await assert.rejects(service.craft({groupId:group.id,resume:true}),/offline/);
  assert.equal(service.snapshot(group.id).members[0].spent,2);
  group.update = update;
  await service.craft({groupId:group.id,resume:true});
  assert.equal(service.snapshot(group.id).pending,null);
  assert.equal(service.snapshot(group.id).members[0].spent,2);
  assert.equal(state.stock,2);
  assert.equal(state.output,1);
  state.stock = 1;
  await assert.rejects(service.craft({groupId:group.id,actorId:actor.id,recipeId:"plate"}),/не хватает/);
  assert.equal(service.snapshot(group.id).members[0].spent,2);
  assert.equal(service.snapshot(group.id).pending,null);
});

test("only the four remaining recipes can be started", async () => {
  const {service,group,actor,state} = fixture();
  const baseCatalog = JSON.parse(await readFile(new URL("../data/materials.json",import.meta.url),"utf8"));
  const catalog = addExpeditionMaterials(baseCatalog);
  for (const item of catalog.slice(baseCatalog.length)) {
    await access(new URL(`../${item.img.replace("modules/rebreya-main/","")}`,import.meta.url));
  }
  const ids = new Set(catalog.map(item => item.id));
  const view = service.snapshot(group.id);
  assert.deepEqual(view.recipes.map(recipe => recipe.id),["plate","bolts","patch","crate"]);
  for(const recipe of view.recipes) {
    assert.ok(recipe.needs.every(([id]) => ids.has(id)));
    assert.ok(ids.has(recipe.output));
  }
  for (const recipeId of ["traction","fortification"]) {
    await assert.rejects(service.craft({groupId:group.id,actorId:actor.id,recipeId}),/Рецепт недоступен/);
  }
  assert.equal(state.stock,4);
  assert.equal(service.snapshot(group.id).members[0].spent,0);
});

test("an already pending fortification can settle at its saved hex", async () => {
  const {service,group,actor,state} = fixture();
  const scene = document("island","scene");
  game.scenes.set(scene.id,scene);
  await service.updateEnergy({groupId:group.id,actorId:actor.id,limit:20});
  await group.update({"flags.rebreya-main.expeditionCraftPending":{
    id:"expedition-craft:legacy",actorId:actor.id,name:"Укрепить стоянку",energy:4,
    camp:{sceneId:scene.id,cell:"2:3"},output:null,
    ingredients:[{materialId:"kamen",quantity:3},{materialId:"derevo",quantity:1}]
  }});
  await service.craft({groupId:group.id,resume:true});
  assert.ok(scene.getFlag("rebreya-main","expeditionFortifications")[group.id]["2:3"]);
  assert.equal(state.output,0);
  assert.deepEqual(service.snapshot(group.id).members[0],{id:actor.id,name:actor.name,spent:4,limit:20});
  await service.updateEnergy({groupId:group.id,actorId:actor.id,reset:true});
  assert.equal(service.snapshot(group.id).members[0].spent,0);
  assert.equal(service.snapshot(group.id).members[0].limit,20);
});

test("two requests cannot spend the same final materials", async () => {
  const {service,group,actor,state} = fixture();
  state.stock = 2;
  const order = {groupId:group.id,actorId:actor.id,recipeId:"plate"};
  const results = await Promise.allSettled([service.craft(order),service.craft(order)]);
  assert.deepEqual(results.map(result => result.status),["fulfilled","rejected"]);
  assert.equal(state.stock,0);
  assert.equal(state.output,1);
  assert.equal(service.snapshot(group.id).members[0].spent,2);
});

test("a stock shortage before a reservation receipt does not lock the recipe book", async () => {
  const {service,group,actor,state} = fixture();
  service.api.inventoryService.reserveCraftResourcesOnce = async () => {
    throw Object.assign(Error("another inventory operation spent the stock"),{code:"craft-stock-shortage"});
  };
  await assert.rejects(service.craft({groupId:group.id,actorId:actor.id,recipeId:"plate"}),/не хватает/);
  assert.equal(service.snapshot(group.id).pending,null);
  assert.equal(service.snapshot(group.id).members[0].spent,0);
  assert.equal(state.output,0);
});
