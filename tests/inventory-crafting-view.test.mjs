import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import * as view from "../scripts/ui/inventory-crafting-view.js";

test("the player form sends a selected item and contains no client-authored price or bonus", () => {
  const form = new FormData();
  for (const [key,value] of Object.entries({quantity:"2",workshopId:"guild",toolItemId:"smith-9",hoursPerDay:"12",destinationId:"self",targetGold:"1"})) form.set(key,value);
  const intent = view.readCraftOrderForm(form,{groupId:"party",actorId:"hero",recipe:{profileId:"home",sourceType:"magicItem",id:"ward"}});
  assert.deepEqual(intent, {groupId:"party",actorId:"hero",profileId:"home",sourceType:"magicItem",sourceId:"ward",
    quantity:2,toolItemId:"smith-9",workshopId:"guild",materialId:"",destinationId:"party",hoursPerDay:12});
});

test("the rules editor preserves authored rarity tables and saves a changed bonus as typed data", () => {
  const data = new FormData();
  for (const [key,value] of Object.entries({
    id:"ward",label:"Магический предмет",priority:"2",sourceType:"magicItem",unit:"day",
    rate:"5",multiplier:"5",goalKind:"rarity",goalMultiplier:"1",costKind:"gold",costFraction:"1",
    "bonus-id":"tool-rank","bonus-label":"Инструменты","bonus-operation":"add",
    "bonus-source":"toolRank","bonus-value":"1","bonus-table":"0, 1, 2, 3"
  })) data.set(key,value);
  const profile = view.readCraftRuleForm(data,{revision:4,goal:{rarities:{common:{gold:50,rank:2,level:3}}}});
  assert.equal(profile.rate.multiplier,5);
  assert.equal(profile.goal.rarities.common.gold,50);
  assert.equal(profile.revision,4);
  assert.deepEqual(profile.bonuses[0].table,[0,1,2,3]);
});

test("craft controls label the selected tool, rate unit, material spend and GM-only editor", async () => {
  const template = await readFile(new URL("../templates/inventory-crafting.hbs", import.meta.url),"utf8");
  assert.match(template,/{{#if isGM}}[\s\S]*?Правила крафта/);
  assert.match(template,/<label>Инструмент[\s\S]*?name="toolItemId"/);
  assert.match(template,/<label>Единица ставки[\s\S]*?name="unit"/);
  assert.match(template,/К списанию/);
});

test("craft drop resolves the actual Item document and discards payload details", async () => {
  const expected = {documentName:"Item",uuid:"Compendium.world.rebreya-gear.Item.item1"};
  const event = {dataTransfer:{getData:()=>JSON.stringify({type:"Item",uuid:expected.uuid,price:1})}};
  const calls = [];
  const item = await view.readCraftDropItem(event, {readData:null,fromUuid:async (uuid)=>{
    calls.push(uuid);
    return expected;
  }});
  assert.equal(item,expected);
  assert.deepEqual(calls,[expected.uuid]);
  await assert.rejects(view.readCraftDropItem(event,{readData:()=>({type:"Actor",uuid:"Actor.actor1"}),fromUuid:async ()=>expected}),/предмет/i);
});

test("the first screen is a drop target and the catalogue is a disclosure", async () => {
  const template = await readFile(new URL("../templates/inventory-crafting.hbs", import.meta.url),"utf8");
  assert.match(template,/data-craft-drop/);
  assert.match(template,/<details[^>]*>[\s\S]*?<summary>Выбрать из каталога<\/summary>/);
  assert.doesNotMatch(template,/>Найти<\/button>/);
  const outer = await readFile(new URL("../templates/inventory-app.hbs",import.meta.url),"utf8");
  assert.match(outer,/<details[^>]*class="rm-craft-downtime\b/);
});

const craftRecipe = {
  id:"plate",label:"Латы",profileId:"gear",profileLabel:"Снаряжение",sourceType:"gear",mode:"queue"
};
const alternateRecipe = {...craftRecipe,profileId:"upgrade",profileLabel:"Усовершенствование"};
const craftKey = (recipe) => [recipe.sourceType,recipe.profileId,recipe.id].join("|");

function conditions(recipe = craftRecipe, changes = {}) {
  const data = new FormData();
  for (const [key,value] of Object.entries({
    recipeKey:craftKey(recipe),quantity:2,hoursPerDay:12,workshopId:"forge",toolItemId:"smith-9",
    materialId:"steel",destinationId:"hero",...changes
  })) data.set(key,value);
  return data;
}

async function wizard(t) {
  const calls = [];
  const actors = [{id:"hero",name:"Герой"},{id:"ally",name:"Союзник"}];
  const screen = new view.InventoryCraftingView({
    getCraftOrderOptions:async ({actorId}) => ({
      groupId:"party",actorId:actorId || "hero",crafters:actors,
      profiles:[{id:"gear"},{id:"upgrade"}],recipes:[],workshops:[],orders:[]
    }),
    getCraftOrderQuote:async (intent) => {
      calls.push({intent:{...intent}});
      return {
        signature:"quote-" + calls.length, errors:[], entry:{name:craftRecipe.label},
        profile:{mode:"queue"},
        outputs:[{quantity:intent.quantity}], toolChoices:[], materialChoices:[],
        availability:{rows:[]}, cost:{}, rate:{breakdown:[]}
      };
    },
    mutateCraftOrder:async (action,intent,options) => { calls.push({action,intent,options}); }
  });
  const contexts = [];
  const originalRenderer = globalThis.renderTemplate;
  const restored = Object.hasOwn(globalThis,"renderTemplate");
  globalThis.renderTemplate = async (_,context) => { contexts.push(context); return ""; };
  t.after(() => {
    if (restored) globalThis.renderTemplate = originalRenderer;
    else delete globalThis.renderTemplate;
  });
  const root = new EventTarget();
  root.setAttribute = root.removeAttribute = () => {};
  root.querySelector = () => null;
  await screen.bind(root,{signal:new AbortController().signal});
  return {screen,root,calls,context:() => contexts.at(-1)};
}

test("craft opens conditions only after selecting an item and quotes only after confirming", async (t) => {
  const {screen,root,calls,context} = await wizard(t);
  assert.equal(context().step,"item");
  await screen.submit("order",new FormData());
  assert.equal(calls.length,0);

  await screen.chooseRecipe(craftRecipe,{label:"Латы",recipes:[craftRecipe,alternateRecipe]});
  await screen.paint();
  assert.equal(context().step,"conditions");
  assert.equal(context().quote,null);
  await screen.submit("order",new FormData());
  assert.equal(calls.length,1);

  screen.updateConditions(conditions());
  await screen.paint();
  assert.equal(context().quantity,2);
  assert.equal(calls.length,1);

  await screen.submit("conditions",conditions());
  await screen.paint();
  assert.equal(context().step,"quote");
  assert.equal(context().quote.delivered,2);
  assert.deepEqual(calls.at(-1).intent,{
    groupId:"party",actorId:"hero",profileId:"gear",sourceType:"gear",sourceId:"plate",
    quantity:2,workshopId:"forge",toolItemId:"smith-9",materialId:"steel",destinationId:"party",hoursPerDay:12
  });

  await screen.action({dataset:{craftAction:"edit-conditions"}},root);
  await screen.paint();
  assert.equal(context().step,"conditions");
  assert.equal(context().quote,null);
  assert.equal(context().hours,12);
  assert.equal(context().quantity,2);

  await screen.submit("conditions",conditions(craftRecipe,{quantity:3}));
  await screen.submit("order",conditions(craftRecipe,{quantity:99}));
  const mutation = calls.find((call) => call.action === "queue");
  assert.equal(mutation.intent.signature,"quote-3");
  assert.equal(mutation.intent.quantity,3);
  assert.ok(mutation.options.operationId);

  await screen.action({dataset:{craftAction:"clear-recipe"}},root);
  await screen.paint();
  assert.equal(context().step,"item");
  assert.equal(context().quantity,1);
  assert.equal(context().quote,null);
});

test("changing the method hydrates its options without opening the quote and changing actor requires confirmation", async (t) => {
  const {screen,calls,context} = await wizard(t);
  await screen.chooseRecipe(craftRecipe,{label:"Латы",recipes:[craftRecipe,alternateRecipe]});
  await screen.calculate(conditions(alternateRecipe));
  await screen.paint();
  assert.equal(context().step,"conditions");
  assert.equal(context().quote,null);
  assert.equal(calls.at(-1).intent.profileId,"upgrade");
  assert.equal(calls.at(-1).intent.toolItemId,"");
  assert.equal(calls.at(-1).intent.materialId,"");

  await screen.submit("conditions",conditions(alternateRecipe,{toolItemId:"",materialId:""}));
  await screen.paint();
  assert.equal(context().quote.canQueue,true);
  screen.filter.actorId = "ally";
  await screen.reload();
  await screen.refreshQuote();
  await screen.paint();
  assert.equal(context().step,"conditions");
  assert.equal(context().quote,null);
  assert.equal(calls.at(-1).intent.actorId,"ally");
  assert.equal(calls.at(-1).intent.workshopId,"");
  assert.equal(calls.at(-1).intent.destinationId,"party");
  assert.equal(calls.at(-1).intent.hoursPerDay,12);
});
