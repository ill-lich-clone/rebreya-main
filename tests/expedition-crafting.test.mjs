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
  assert.equal(state.stock,3);
  assert.equal(state.output,1);
  assert.deepEqual(service.snapshot(group.id).members.map(m => [m.id,m.spent,m.limit]), [[actor.id,34,16],[other.id,0,16]]);
  await assert.rejects(service.craft({...order,actorId:"outsider"}),/участника/);
  game.user = {id:"player",isGM:false,active:true};
  await assert.rejects(service.craft(order),/ГМ/);
  assert.equal(state.stock,3);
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
  assert.equal(state.stock,3);
  assert.equal(state.output,1);
  state.stock = 0;
  await assert.rejects(service.craft({groupId:group.id,actorId:actor.id,recipeId:"plate"}),/не хватает/);
  assert.equal(service.snapshot(group.id).members[0].spent,2);
  assert.equal(service.snapshot(group.id).pending,null);
});

test("all board recipes use real catalog items and retired recipes stay disabled", async () => {
  const {service,group,actor,state} = fixture();
  const baseCatalog = JSON.parse(await readFile(new URL("../data/materials.json",import.meta.url),"utf8"));
  const catalog = addExpeditionMaterials(baseCatalog);
  for (const item of catalog.slice(baseCatalog.length)) {
    await access(new URL(`../${item.img.replace("modules/rebreya-main/","")}`,import.meta.url));
  }
  const ids = new Set(catalog.map(item => item.id));
  const view = service.snapshot(group.id);
  const gear=JSON.parse(await readFile(new URL("../data/gear.json",import.meta.url),"utf8"));
  assert.equal(view.recipes.length,53);
  assert.equal(new Set(view.recipes.filter(r=>r.gearId).map(r=>r.gearId)).size,16);
  for(const recipe of view.recipes) {
    assert.ok(recipe.needs.every(([id]) => ids.has(id)));
    if(recipe.gearId){
      assert.ok(gear.some(x=>x.id===recipe.gearId&&x.name===recipe.name&&+x.rank<=3));
      assert.ok(!ids.has(recipe.output));
      await access(new URL("../"+recipe.img.replace("modules/rebreya-main/",""),import.meta.url));
    }else assert.ok(ids.has(recipe.output));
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
  state.stock = 1;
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
test("board access, batch, revision and recovery after authority changes", async()=>{
 const {service,group,actor,state}=fixture();
 const req={groupId:group.id,actorId:actor.id,recipeId:"plate",count:3,revision:0};
 await service.craft(req);
 assert.equal(state.output,3);
 assert.equal(state.stock,1);
 await assert.rejects(service.craft({...req,count:1}),/изменил/);
 assert.equal(service.snapshot(group.id).members[0].spent,6);
 const gm=game.user;
 game.user={id:"player",isGM:false,character:actor};
 assert.equal((await service.board(group.id)).editable,false);
 await assert.rejects(service.board("foreign"));
 await assert.rejects(service.craft(req));
 game.user=gm;
 const original=service.api.inventoryService.reserveCraftResourcesOnce;
 service.api.inventoryService.reserveCraftResourcesOnce=async(...args)=>{
   await original(...args);
   game.user={id:"new",isGM:true,active:true};
 };
 await assert.rejects(service.craft({...req,count:1,revision:1}),/ГМ/);
 game.users.activeGM=game.user;
 await service.craft({groupId:group.id,resume:true});
 assert.equal(state.output,4);
 assert.equal(state.stock,0);
});
test("station check and filling a specific instance",async()=>{
 const {service,group,actor}=fixture();
 const req={groupId:group.id,actorId:actor.id,recipeId:"engine",action:"fill"};
 const stock={"expedition-blank":2};
 service.api.inventoryService.getCraftResourceAvailability=async({ingredients})=>({
  sufficient:ingredients.every(x=>stock[x.materialId]>=x.quantity),
  rows:ingredients.map(x=>({sourceId:x.materialId,available:stock[x.materialId]||0}))
 });
 await assert.rejects(service.craft(req),/Верстак/);
 stock["expedition-bench"]=1;
 await service.craft(req);
 const view=await service.board(group.id);
 assert.equal(view.assembly.items[0].parts["expedition-blank"],2);
 assert.equal(view.members[0].spent,1);
});
test("one inventory pass for the whole board, no request per material",async()=>{
 const {service,group}=fixture();
 let reads=0;
 group.items=[{get flags(){reads++;return {"rebreya-main":{sourceType:"material",sourceId:"med"}}},system:{quantity:3}}];
 const view=await service.board(group.id);
 assert.equal(view.stock.med,3);
 assert.ok(reads<4);
});
test("whole production chain consumes exact shared stock and releases nested parts once",async()=>{
 const {service,group,actor}=fixture();
 const stock={"expedition-scrap":805.5,derevo:70,kamen:60,tkan:13,"expedition-rubber":63,med:5,steklo:6,"expedition-plastic":2.5,kozha:5};
 const receipts=new Set();
 const inventory=service.api.inventoryService;
 const rows=ingredients=>ingredients.map(x=>({sourceId:x.materialId,available:stock[x.materialId]??0,required:x.quantity}));
 inventory.getCraftResourceAvailability=async({ingredients})=>{
   const r=rows(ingredients);
   return {rows:r,sufficient:r.every(x=>x.available>=x.required)};
 };
 function sync(){
   group.items=Object.entries(stock).map(([sourceId,quantity])=>({flags:{"rebreya-main":{sourceId,sourceType:"material"}},system:{quantity}}));
 }
 inventory.reserveCraftResourcesOnce=async({ingredients},id,options)=>{
   if(receipts.has(id))return;
   options.beforeReservation?.(group);
   for(const x of ingredients){stock[x.materialId]-=x.quantity;assert.ok(stock[x.materialId]>=0);}
   receipts.add(id);sync();
 };
 let lost=false;
 inventory.addLootgenRowToInventoryOnce=async(row,id)=>{
   if(receipts.has(id))return;
   stock[row.sourceId]=(stock[row.sourceId]??0)+row.quantity;
   receipts.add(id);sync();
   if(lost){lost=false;throw Error("lost");}
 };
 const req={groupId:group.id,actorId:actor.id};
 const recipes=service.snapshot(group.id).recipes;
 const wanted={car:1,bench:1,forge:1,furnace:1},orders=[];
 for(const r of [...recipes].reverse()){
   if(!wanted[r.id])continue;
   const count=Math.ceil(wanted[r.id]/r.quantity);
   orders.unshift({...req,recipeId:r.id,count});
   for(const [key,,n] of r.needs){
     const id=key.replace(/^expedition-/,"");
     wanted[id]=(wanted[id]??0)+n*count;
   }
 }
 let car;
 for(const order of orders)car=await service.craft(order);
 const view=await service.board(group.id);
 assert.equal(view.members[0].spent,432);
 assert.equal(view.assembly.items.filter(x=>x.parent===car.itemId).length,10);
 assert.equal(stock["expedition-car"],1);
 for(const key of ["expedition-scrap","derevo","kamen","tkan","expedition-rubber","med","steklo","expedition-plastic","kozha"])assert.equal(stock[key],0);
 lost=true;
 await assert.rejects(service.craft({...req,recipeId:"car",action:"break",itemId:car.itemId}),/lost/);
 await service.craft({...req,resume:true});
 assert.equal(stock["expedition-car"],0);
 assert.equal(stock["expedition-engine"],1);
 assert.equal(stock["expedition-wheel"],4);
 assert.equal((await service.board(group.id)).assembly.items.length,10);
});
test("gear crafting resumes once and reads native gear stacks",async()=>{
 const {service,group,actor,state}=fixture();
 const api=service.api.inventoryService;
 const give=api.addLootgenRowToInventoryOnce;
 api.addLootgenRowToInventoryOnce=async(row,...rest)=>{
   assert.deepEqual(row,{sourceType:"gear",sourceId:"fakel",quantity:2});
   return give(row,...rest);
 };
 state.fail=true;
 await assert.rejects(service.craft({groupId:group.id,actorId:actor.id,recipeId:"torch",count:2}),/grant response lost/);
 await service.craft({groupId:group.id,resume:true});
 assert.equal(state.output,2);
 group.items=[{flags:{"rebreya-main":{sourceType:"gear",gearId:"fakel",sourceId:"fakel"}},system:{quantity:2}}];
 assert.equal((await service.board(group.id)).stock["expedition-torch"],2);
});
