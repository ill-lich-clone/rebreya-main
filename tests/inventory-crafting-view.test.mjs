import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import * as view from "../scripts/ui/inventory-crafting-view.js";

test("the player form sends a selected item and contains no client-authored price or bonus", () => {
  const form = new FormData();
  for (const [key,value] of Object.entries({quantity:"2",workshopId:"guild",toolItemId:"smith-9",hoursPerDay:"12",targetGold:"1"})) form.set(key,value);
  const intent = view.readCraftOrderForm(form,{groupId:"party",actorId:"hero",recipe:{profileId:"home",sourceType:"magicItem",id:"ward"}});
  assert.deepEqual(intent, {groupId:"party",actorId:"hero",profileId:"home",sourceType:"magicItem",sourceId:"ward",
    quantity:2,toolItemId:"smith-9",workshopId:"guild",materialId:"",destinationId:"",hoursPerDay:12});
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
