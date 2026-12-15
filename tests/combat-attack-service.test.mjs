import test from "node:test";
import assert from "node:assert/strict";
import { EquipmentSizeService } from "../scripts/application/equipment-size-service.js";
import { buildEquipmentSizeUpdate, registerEquipmentSizeItemHooks } from "../scripts/integrations/equipment-size.js";

globalThis.foundry ??= {
  utils: {
    getProperty: (object, path) => String(path ?? "").split(".").reduce((value, key) => value?.[key], object),
    deepClone: (value) => JSON.parse(JSON.stringify(value)),
    setProperty: (object, path, value) => {
      const keys = String(path ?? "").replaceAll(".==", ".").split(".").filter(Boolean);
      let cursor = object;
      while (keys.length > 1) {
        const key = keys.shift();
        cursor[key] ??= {};
        cursor = cursor[key];
      }
      cursor[keys[0]] = value;
      return true;
    },
    unsetProperty: (object, path) => {
      const keys = String(path ?? "").split(".").filter(Boolean);
      let cursor = object;
      while (keys.length > 1) cursor = cursor?.[keys.shift()];
      return Boolean(cursor && delete cursor[keys[0]]);
    }
  }
};

globalThis.Actor ??= class Actor {};
globalThis.Item ??= class Item {};
globalThis.ChatMessage ??= {
  getSpeaker: ({ actor } = {}) => ({ actor: actor?.id ?? "" })
};
globalThis.ChatMessage.messages ??= [];
globalThis.ChatMessage.create ??= async (messageData = {}) => {
  globalThis.ChatMessage.messages.push(messageData);
  return messageData;
};
globalThis.game ??= {
  user: {
    id: "user"
  }
};
globalThis.ui ??= {
  notifications: {
    warn() {}
  }
};

const MODULE_ID = "rebreya-main";

class TestRoll {
  constructor(formula, data = {}) {
    this.formula = String(formula ?? "");
    this.data = data;
    this.total = 0;
    this.dice = [{
      total: 0,
      results: []
    }];
  }

  evaluate() {
    this.total = TestRoll.queuedTotals.shift() ?? 20;
    this.dice[0].total = this.total;
    this.dice[0].results = [{ result: this.total, active: true }];
    return this;
  }

  async toMessage(messageData = {}) {
    TestRoll.messages.push({
      formula: this.formula,
      total: this.total,
      messageData
    });
    return messageData;
  }
}
TestRoll.queuedTotals = [];
TestRoll.messages = [];

globalThis.Roll = TestRoll;

const { CombatAttackService } = await import("../scripts/combat/attack-service.js");
const { MidiReactionAdapter } = await import("../scripts/integrations/midi-reaction-adapter.js");
const { registerCombatHooks } = await import("../scripts/combat/hooks.js");
const { ReactionQueueService } = await import("../scripts/combat/reaction-queue-service.js");
const { ReactionCapabilityIndex } = await import("../scripts/combat/reaction-capability-index.js");
const { CurseUpgradeDamageAdapter } = await import("../scripts/combat/curse-upgrade-damage.js");
const {captureAmmunition}=await import("../scripts/combat/ammunition-magazine.js");

test("OWNER loads ammunition through one native batch without GM sockets journals or preliminary flag writes", async()=>{
  const weapon=makeFirearmItem({properties:{lchFirearmReload:true},values:{reload:"Перезарядка 3",ammunition:"Винтовочный"},ammoState:{current:0,capacity:3,ammunition:"Винтовочный"}});
  const ammo=makeAmmoItem({name:"Винтовочный патрон",quantity:6}),actor=makeActor([weapon,ammo]);actor.isOwner=true;
  const forbidden=()=>{throw new Error("Custom GM/socket/journal must not be used");};
  const service=new CombatAttackService({privilegedMutationGateway:{mutate:forbidden},inventoryService:{mutationJournal:new Proxy({},{get:forbidden}),mutationCoordinator:{run:forbidden}}});
  const previous=game.user.isGM;game.user.isGM=false;
  try{
    const draft=service.getMagazineEditorData(actor,weapon);draft.rounds=Array(3).fill(draft.stock[0].key);
    assert.equal((await service.commitMagazine(actor,weapon,draft)).success,true);
    assert.equal(ammo.system.quantity,3);assert.equal(actor.embeddedDocumentUpdateCalls.length,1);assert.equal(weapon.updateCalls.length,1);
    assert.equal(weapon.getFlag(MODULE_ID,"ammunitionMutation"),undefined);
  }finally{game.user.isGM=previous;}
});

for (const [automation, method] of [["firearm-reload", "openMagazineEditor"], ["firearm-unload", "unloadFirearm"]]) {
  test(`${automation} activity resolves dnd5e temporary item to the owned weapon`, () => {
    const weapon=makeFirearmItem({properties:{lchFirearmReload:true},values:{reload:"Перезарядка 3"},ammoState:{current:0,capacity:3}});
    const actor=makeActor([weapon]),service=new CombatAttackService({});
    const temporary=Object.assign(Object.create(Object.getPrototypeOf(weapon)),weapon);
    let received;
    service[method]=async (owner,item)=>{received={owner,item};};
    assert.equal(service.applyDnd5ePreUseActivity({type:"utility",actor,item:temporary,flags:{[MODULE_ID]:{automation}}}),false);
    assert.equal(received?.owner,actor);
    assert.equal(received?.item,weapon);
    assert.equal(actor.embeddedDocumentUpdateCalls.length,0);
  });
}

test("missing magazine state is empty while a genuinely saved scalar count remains unknown",()=>{
  const fresh=makeFirearmItem({properties:{lchFirearmReload:true},values:{reload:"Перезарядка 1",ammunition:"Мушкетные"}});
  const old=makeFirearmItem({id:"old",properties:{lchFirearmReload:true},values:{reload:"Перезарядка 1",ammunition:"Мушкетные"},ammoState:{current:1,capacity:1,ammunition:"Мушкетные"}});
  const actor=makeActor([fresh,old]),service=new CombatAttackService({});
  assert.deepEqual(service.getMagazineEditorData(actor,fresh).rounds,[]);
  assert.deepEqual(service.getMagazineEditorData(actor,old).rounds,["@legacy"]);
  assert.equal(actor.embeddedDocumentUpdateCalls.length,0);assert.equal(fresh.getFlag(MODULE_ID,"firearmAmmoState"),undefined);
  assert.equal(old.getFlag(MODULE_ID,"firearmAmmoState").current,1);
});

test("modernizing an uninitialized firearm cannot refund phantom ammunition",async()=>{
  const weapon=makeFirearmItem({properties:{lchFirearmReload:true},values:{reload:"Перезарядка 6",ammunition:"Винтовочный"}}),actor=makeActor([weapon]);
  const plan=await new CombatAttackService({}).planWeaponAmmoReconfiguration(actor,weapon,{capacity:3,ammunition:"Винтовочный"});
  assert.equal(plan.returned.quantity,0);assert.equal(plan.creates.length,0);
  assert.equal(plan.after[weapon.id]["flags.rebreya-main.firearmAmmoState"].current,0);
});

test("explicit firearm current still supplies a round when no state was saved",async()=>{
  const weapon=makeFirearmItem({properties:{lchFirearmReload:true},values:{reload:"Перезарядка 3",fireMode:"Одиночные",ammunition:"Винтовочный"}}),actor=makeActor([weapon]);
  TestRoll.queuedTotals=[15];
  const result=await new CombatAttackService({}).rollFirearmAttack(actor,weapon,{createMessage:false,firearmAmmoCurrent:2});
  assert.equal(result.total,15);assert.equal(weapon.getFlag(MODULE_ID,"firearmAmmoState").current,1);
});

test("magazine editor still rejects unavailable weapons and actors without native update rights",()=>{
  const weapon=makeFirearmItem({properties:{lchFirearmReload:true},values:{reload:"Перезарядка 3"},ammoState:{current:0,capacity:3}});
  const actor=makeActor([weapon]),service=new CombatAttackService({});
  actor.canUserModify=()=>false;
  assert.throws(()=>service.getMagazineEditorData(actor,weapon),/Нет прав/);
  actor.canUserModify=()=>true;
  assert.throws(()=>service.getMagazineEditorData(actor,{...weapon,id:"deleted"}),/Нет прав/);
  assert.equal(service.getMagazineEditorData(actor,weapon).capacity,3);
});

test("catalog profiles restore existing inventory ammunition without opening writes or losing known refunds",async()=>{
  const weapon=makeFirearmItem({properties:{lchFirearmReload:true},values:{reload:"Перезарядка 6",ammunition:"Винтовочный"},ammoState:{current:3,capacity:6,ammunition:"Винтовочный"}});
  weapon.system.ammunition={type:"rebreyaRifle"};
  const ammo=makeAmmoItem({name:"Боеприпасы с огненной мазью",quantity:20});ammo.system.type.subtype="firearmBullet";
  ammo.flags[MODULE_ID]={gearId:"boepripasy-s-ognennoy-maz-yu-20",ammunition:null};
  const old=captureAmmunition(ammo);Object.assign(weapon.flags[MODULE_ID].firearmAmmoState,{schemaVersion:2,rounds:Array(3).fill(old.key),sources:{[old.key]:old.data},lastPattern:Array(3).fill(old.key),presets:[{name:"Старая",rounds:Array(3).fill(old.key)}]});
  const actor=makeActor([weapon,ammo]),profile={compatibility:["all"],replaces:[],propertiesText:"При попадании 1к6 огнём."};
  const service=new CombatAttackService({repository:{model:{gearById:new Map([[ammo.flags[MODULE_ID].gearId,{ammunition:profile}]])}}});
  const draft=service.getMagazineEditorData(actor,weapon),stock=draft.stock.find(row=>row.quantity===20);
  assert.ok(stock,"existing inventory stack must be offered");assert.deepEqual(stock.data.flags[MODULE_ID].ammunition,profile);
  assert.deepEqual(draft.rounds,Array(3).fill(stock.key));assert.deepEqual(draft.presets[0].rounds,draft.rounds);assert.deepEqual(draft.lastPattern,draft.rounds);
  assert.equal(actor.embeddedDocumentUpdateCalls.length,0);assert.equal(ammo.flags[MODULE_ID].ammunition,null);
  await service.unloadFirearm(actor,weapon);assert.equal(ammo.system.quantity,23);assert.equal(weapon.getFlag(MODULE_ID,"firearmAmmoState").current,0);
});

test("opening reload twice concurrently reuses the same editor",async()=>{
  const previous=foundry.applications;
  foundry.applications={api:{ApplicationV2:class{async render(){this.rendered=true;return this;}bringToFront(){}},HandlebarsApplicationMixin:Base=>Base}};
  try{
    const weapon=makeFirearmItem({properties:{lchFirearmReload:true},values:{reload:"Перезарядка 3"},ammoState:{current:0,capacity:3}}),actor=makeActor([weapon]),service=new CombatAttackService({});
    const [a,b]=await Promise.all([service.openMagazineEditor(actor,weapon),service.openMagazineEditor(actor,weapon)]);
    assert.equal(a,b);assert.equal(actor.embeddedDocumentUpdateCalls.length,0);
  }finally{foundry.applications=previous;}
});

test("reconfiguration returns the exact mixed tail and rejects unknown historical refunds", async () => {
  const weapon=makeFirearmItem({properties:{lchFirearmReload:true},values:{reload:"Смена магазина 6",ammunition:"Винтовочный"},ammoState:{current:6,capacity:6,ammunition:"Винтовочный"}});
  const fire=makeAmmoItem({id:"fire",name:"Огненные",quantity:3}),cold=makeAmmoItem({id:"cold",name:"Ледяные",quantity:4});cold.system.magicalBonus=1;
  const actor=makeActor([weapon,fire,cold]),service=new CombatAttackService({});
  await assert.rejects(service.planWeaponAmmoReconfiguration(actor,weapon,{capacity:3,ammunition:"Винтовочный"}),/достоверно/u);
  const a=captureAmmunition(fire),b=captureAmmunition(cold);Object.assign(weapon.flags[MODULE_ID].firearmAmmoState,{schemaVersion:2,rounds:[a.key,a.key,a.key,b.key,b.key,b.key],sources:{[a.key]:a.data,[b.key]:b.data}});
  const plan=await service.planWeaponAmmoReconfiguration(actor,weapon,{capacity:3,ammunition:"Винтовочный"});
  assert.equal(plan.after.cold["system.quantity"],7);assert.equal(plan.after.fire,undefined);
  assert.deepEqual(plan.after[weapon.id][`flags.${MODULE_ID}.firearmAmmoState`].rounds,[a.key,a.key,a.key]);
});

test("cancelled weapon update in a native batch returns the debited stock",async()=>{
  const weapon=makeFirearmItem({properties:{lchFirearmReload:true},values:{reload:"Перезарядка 3",ammunition:"Винтовочный"},ammoState:{current:0,capacity:3,ammunition:"Винтовочный"}}),ammo=makeAmmoItem({name:"Винтовочный",quantity:6});
  const actor=makeActor([weapon,ammo]),native=actor.updateEmbeddedDocuments.bind(actor),service=new CombatAttackService({});
  actor.updateEmbeddedDocuments=(type,patches)=>native(type,patches.filter(p=>p._id!==weapon.id));
  const draft=service.getMagazineEditorData(actor,weapon);draft.rounds=Array(3).fill(draft.stock[0].key);
  await assert.rejects(service.commitMagazine(actor,weapon,draft));
  assert.equal(ammo.system.quantity,6);assert.equal(weapon.getFlag(MODULE_ID,"firearmAmmoState").current,0);
});

test("Foundry 14 magazine replacements pass the equipment size hook when charging and unloading", async t => {
  const weapon = makeFirearmItem({
    name: "Мушкет",
    properties: { lchFirearmReload: true },
    values: { reload: "Перезарядка 1", ammunition: "Мушкетный патрон" },
    ammoState: { current: 0, capacity: 1, ammunition: "Мушкетный патрон" }
  });
  const ammo = makeAmmoItem({ name: "Мушкетный патрон", quantity: 35 });
  const actor = makeActor([weapon, ammo]);
  const notifications = [];
  const originalNotifications = ui.notifications;
  ui.notifications = { error: message => notifications.push(message) };
  t.after(() => { ui.notifications = originalNotifications; });
  let preUpdateItem;
  let projections = 0;
  const equipmentSizeService = new EquipmentSizeService({}, {
    buildItemUpdate: (...args) => { projections += 1; return buildEquipmentSizeUpdate(...args); }
  });
  registerEquipmentSizeItemHooks({ equipmentSizeService }, { Hooks: { on(_name, hook) { preUpdateItem = hook; } } });
  const update = actor.updateEmbeddedDocuments.bind(actor);
  const flagPath = `flags.${MODULE_ID}.==firearmAmmoState`;
  actor.updateEmbeddedDocuments = (type, patches, options) => update(type, patches.filter(patch => {
    const { _id, [flagPath]: state, ...changes } = patch;
    // The v14 flags field decodes == into a non-plain, non-cloneable operator before preUpdateItem.
    if (state) changes.flags = { [MODULE_ID]: { firearmAmmoState: new Proxy(new class ForcedReplacement {}, {}) } };
    return preUpdateItem(actor.items.get(_id), changes, options) !== false;
  }), options);

  const service = new CombatAttackService({});
  const result = await service.reloadFirearm(actor, weapon, { createMessage: false });
  assert.equal(result.loaded, 1);
  assert.equal(ammo.system.quantity, 34);
  const state = weapon.getFlag(MODULE_ID, "firearmAmmoState");
  assert.deepEqual(state.rounds, [captureAmmunition(ammo).key]);
  await service.unloadFirearm(actor, weapon);
  assert.equal(ammo.system.quantity, 35);
  assert.deepEqual(weapon.getFlag(MODULE_ID, "firearmAmmoState").rounds, []);
  assert.deepEqual(notifications, []);
  assert.equal(projections, 0);
});

test("cancelled native reservoir update does not load unspent ammunition",async()=>{
  const weapon=makeFirearmItem({properties:{lchFirearmReload:true},values:{reload:"Перезарядка 3",ammunition:"Винтовочный"},ammoState:{current:0,capacity:3,ammunition:"Винтовочный"}}),ammo=makeAmmoItem({name:"Винтовочный",quantity:0});
  const actor=makeActor([weapon,ammo]),service=new CombatAttackService({implantAutomationService:{hasCapability:()=>true}});
  await actor.setFlag(MODULE_ID,"implantReloadReservoir",{quantity:3,capacity:20,ammunitionName:ammo.name,ammunitionData:captureAmmunition(ammo).data});
  actor.setFlag=async()=>actor;
  const draft=service.getMagazineEditorData(actor,weapon);draft.rounds=Array(3).fill(draft.stock[0].key);
  await assert.rejects(service.commitMagazine(actor,weapon,draft));
  assert.equal(actor.getFlag(MODULE_ID,"implantReloadReservoir").quantity,3);assert.equal(weapon.getFlag(MODULE_ID,"firearmAmmoState").current,0);
});

test("known reservoir snapshot matches the native family independently of its display name",async()=>{
  const weapon=makeFirearmItem({properties:{lchFirearmReload:true},values:{reload:"Перезарядка 3",ammunition:"Винтовочный"},ammoState:{current:0,capacity:3,ammunition:"Винтовочный"}}),ammo=makeAmmoItem({name:"Огненные патроны",quantity:6,subtype:"rebreyaRifle"});
  weapon.system.ammunition={type:"rebreyaRifle"};
  const actor=makeActor([weapon,ammo]),service=new CombatAttackService({implantAutomationService:{hasCapability:()=>true}});
  assert.equal((await service.loadImplantReloadReservoir(actor,{ammunitionItemId:ammo.id,amount:6,createMessage:false})).loaded,6);
  assert.equal(service.getMagazineEditorData(actor,weapon).reservoir?.quantity,6);
  assert.equal((await service.reloadFirearm(actor,weapon,{createMessage:false})).loaded,3);
  assert.equal(actor.getFlag(MODULE_ID,"implantReloadReservoir").quantity,3);
});

test("native recursive flag updates replace the magazine sources and retain authored state fields",async()=>{
  const weapon=makeFirearmItem({properties:{lchFirearmReload:true},values:{reload:"Перезарядка 3",ammunition:"Винтовочный"},ammoState:{current:0,capacity:3,ammunition:"Винтовочный"}}),fire=makeAmmoItem({id:"fire",name:"Винтовочный огненный",quantity:6}),cold=makeAmmoItem({id:"cold",name:"Винтовочный ледяной",quantity:6});cold.system.magicalBonus=1;
  const actor=makeActor([weapon,fire,cold]),service=new CombatAttackService({}),native=actor.updateEmbeddedDocuments.bind(actor),path=`flags.${MODULE_ID}.firearmAmmoState`;
  const merge=(a,b)=>{const out=structuredClone(a);for(const [key,value]of Object.entries(b)){out[key]=value && typeof value==="object" && !Array.isArray(value) && out[key] && typeof out[key]==="object"?merge(out[key],value):structuredClone(value);}return out;};
  actor.updateEmbeddedDocuments=(type,patches)=>native(type,patches.map(p=>p[path]?{...p,[path]:merge(weapon.getFlag(MODULE_ID,"firearmAmmoState"),p[path])}:p));
  let draft=service.getMagazineEditorData(actor,weapon);draft.rounds=Array(3).fill(draft.stock[0].key);await service.commitMagazine(actor,weapon,draft);
  weapon.flags[MODULE_ID].firearmAmmoState.customNote="authored";weapon.flags[MODULE_ID].firearmAmmoState.updatedAt="previous-shot";
  draft=service.getMagazineEditorData(actor,weapon);const key=draft.stock.find(row=>row.data.name===cold.name).key;draft.rounds=Array(3).fill(key);
  assert.equal((await service.commitMagazine(actor,weapon,draft)).success,true);
  const state=weapon.getFlag(MODULE_ID,"firearmAmmoState");assert.deepEqual(Object.keys(state.sources),[key]);assert.equal(state.customNote,"authored");
});

test("a stock edit during native refund creation is never rolled back before our Item batch",async()=>{
  const weapon=makeFirearmItem({properties:{lchFirearmReload:true},values:{reload:"Перезарядка 3",ammunition:"Винтовочный"},ammoState:{current:3,capacity:3,ammunition:"Винтовочный"}}),fire=makeAmmoItem({name:"Винтовочный огненный",quantity:0}),cold=makeAmmoItem({id:"cold",name:"Винтовочный ледяной",quantity:6});cold.system.magicalBonus=1;
  const source=captureAmmunition(fire);Object.assign(weapon.flags[MODULE_ID].firearmAmmoState,{schemaVersion:2,rounds:Array(3).fill(source.key),sources:{[source.key]:source.data}});
  const actor=makeActor([weapon,cold]),service=new CombatAttackService({});
  actor.createEmbeddedDocuments=async(type,rows)=>rows.map(row=>{const item=makeAmmoItem({id:row._id,name:row.name,quantity:0});item.system=structuredClone(row.system);item.flags=structuredClone(row.flags);item.effects=structuredClone(row.effects);item.actor=actor;actor.items.contents.push(item);cold.system.quantity=3;return item;});
  actor.deleteEmbeddedDocuments=async(type,ids)=>{for(const id of ids){const i=actor.items.contents.findIndex(item=>item.id===id);if(i>=0)actor.items.contents.splice(i,1);}};
  const draft=service.getMagazineEditorData(actor,weapon);draft.rounds=Array(3).fill(draft.stock.find(row=>row.data.name===cold.name).key);
  await assert.rejects(service.commitMagazine(actor,weapon,draft),/изменился/u);
  assert.equal(cold.system.quantity,3);assert.equal(actor.embeddedDocumentUpdateCalls.length,0);
  assert.deepEqual(weapon.getFlag(MODULE_ID,"firearmAmmoState").rounds,Array(3).fill(source.key));
});

test("ordered magazine confirmation preserves neighboring types and unloads exact snapshots", async () => {
  const weapon=makeFirearmItem({properties:{lchFirearmAmmunition:true,lchFirearmReload:true},values:{ammunition:"Винтовочный",reload:"Смена магазина 6",fireMode:"Полуавтоматический"},ammoState:{current:0,capacity:6,ammunition:"Винтовочный"}});
  const fire=makeAmmoItem({id:"fire",name:"Винтовочный огненный",quantity:9}),cold=makeAmmoItem({id:"cold",name:"Винтовочный ледяной",quantity:9});
  fire.flags={[MODULE_ID]:{gearId:"боеприпасы-с-огненной-мазью-20"}};cold.flags={[MODULE_ID]:{gearId:"боеприпасы-с-ледяной-мазью-20"}};
  const actor=makeActor([weapon,fire,cold]),service=new CombatAttackService({}),draft=service.getMagazineEditorData(actor,weapon);
  assert.equal(draft.groupSize,3);
  draft.rounds=Array(3).fill(draft.stock.find(x=>x.data.name===fire.name).key).concat(Array(3).fill(draft.stock.find(x=>x.data.name===cold.name).key));
  const result=await service.commitMagazine(actor,weapon,draft);
  assert.equal(result.success,true);assert.equal(fire.system.quantity,6);assert.equal(cold.system.quantity,6);
  assert.equal(weapon.getFlag(MODULE_ID,"firearmAmmoState").rounds.length,6);
  service.applyDnd5ePostAttackRoll([{total:15}],{subject:{type:"attack",actor,item:weapon}});
  fire.system.magicalBonus=2;
  assert.equal((await service.unloadFirearm(actor,weapon)).success,true);
  assert.equal(fire.system.quantity,6);assert.equal(cold.system.quantity,9);
  await service.unloadFirearm(actor,weapon);assert.equal(fire.system.quantity,6);
});

test("mixed burst and stale editor confirmation spend nothing", async () => {
  const weapon=makeFirearmItem({properties:{lchFirearmAmmunition:true,lchFirearmReload:true},values:{ammunition:"Винтовочный",reload:"Смена магазина 6",fireMode:"Полуавтоматический"},ammoState:{current:0,capacity:6,ammunition:"Винтовочный"}});
  const a=makeAmmoItem({id:"a",name:"Винтовочный A",quantity:6}),b=makeAmmoItem({id:"b",name:"Винтовочный B",quantity:6});b.system.magicalBonus=1;
  const actor=makeActor([weapon,a,b]),service=new CombatAttackService({}),draft=service.getMagazineEditorData(actor,weapon);
  draft.rounds=[draft.stock[0].key,draft.stock[1].key,draft.stock[0].key];
  await assert.rejects(service.commitMagazine(actor,weapon,draft),/одинаковые/u);
  assert.equal(a.system.quantity,6);assert.equal(b.system.quantity,6);assert.equal(actor.embeddedDocumentUpdateCalls.length,0);
  draft.rounds=Array(3).fill(draft.stock[0].key);a.system.quantity=2;
  await assert.rejects(service.commitMagazine(actor,weapon,draft),/изменил|хватает/u);
  assert.equal(a.system.quantity,2);assert.equal(weapon.getFlag(MODULE_ID,"firearmAmmoState").current,0);
});

test("ordinary burst costs do not shrink with magazine capacity", async () => {
  const weapon=makeFirearmItem({properties:{lchFirearmAmmunition:true,lchFirearmReload:true},values:{ammunition:"Винтовочный",reload:"Смена магазина 2",fireMode:"Полуавтоматический"},ammoState:{current:2,capacity:2,ammunition:"Винтовочный"}});
  const actor=makeActor([weapon]);const result=await new CombatAttackService({}).rollFirearmAttack(actor,weapon,{createMessage:false});
  assert.equal(result.success,false);assert.equal(weapon.getFlag(MODULE_ID,"firearmAmmoState").current,2);
});

test("ordered shot keeps its ammunition on the card and duplicate hooks do not consume again", async () => {
  const weapon=makeFirearmItem({properties:{lchFirearmAmmunition:true,lchFirearmReload:true},values:{ammunition:"Винтовочный",reload:"Смена магазина 6",fireMode:"Полуавтоматический"},ammoState:{current:0,capacity:6,ammunition:"Винтовочный"}});
  const fire=makeAmmoItem({id:"fire",name:"Винтовочный огненный",quantity:6});fire.flags={[MODULE_ID]:{gearId:"боеприпасы-с-огненной-мазью-20"}};
  const actor=makeActor([weapon,fire]),service=new CombatAttackService({}),draft=service.getMagazineEditorData(actor,weapon);draft.rounds=Array(6).fill(draft.stock[0].key);
  await service.commitMagazine(actor,weapon,draft);
  const card={flags:{dnd5e:{roll:{type:"attack"}}},update:async function(patch){for(const [k,v]of Object.entries(patch))foundry.utils.setProperty(this,k,v);}},activity={type:"attack",actor,item:weapon},roll={total:15,parent:card};
  service.applyDnd5ePostAttackRoll([roll],{subject:activity});service.applyDnd5ePostAttackRoll([roll],{subject:activity});
  await Promise.resolve();
  assert.equal(weapon.getFlag(MODULE_ID,"firearmAmmoState").current,3);
  assert.equal(card.flags[MODULE_ID].ammunitionShot.data.flags[MODULE_ID].gearId,"боеприпасы-с-огненной-мазью-20");
  fire.flags[MODULE_ID].gearId="changed";
  const config={subject:activity,ammunition:card.flags.dnd5e.roll.ammunitionData,rolls:[{base:true,parts:["1d8","@mod"],options:{type:"piercing"}}]};
  service.applyDnd5eDamageRollConfig(config,{},{});
  assert.equal(config.rolls.filter(x=>x.options.rebreyaAmmunition).length,1);
  assert.deepEqual(config.rolls.at(-1).parts,["1d6"]);assert.equal(config.rolls.at(-1).options.type,"fire");
});

for(const jammed of [false,true])test(`MIDI ammunition retains its bonus without fabricating a native roll card (jammed=${jammed})`,async()=>{
  const previous=globalThis.MidiQOL;TestRoll.queuedTotals=[jammed?1:20];
  const weapon=makeFirearmItem({properties:{lchFirearmAmmunition:true,lchFirearmReload:true,lchFirearmMisfire:true},values:{ammunition:"Винтовочный",reload:"Перезарядка 1",misfire:4},ammoState:{current:0,capacity:1,ammunition:"Винтовочный"}});
  const fire=makeAmmoItem({id:"fire",name:"Винтовочный огненный",quantity:2});fire.flags={[MODULE_ID]:{gearId:"боеприпасы-с-огненной-мазью-20"}};
  const actor=makeActor([weapon,fire]),service=new CombatAttackService({}),draft=service.getMagazineEditorData(actor,weapon);draft.rounds=[draft.stock[0].key];await service.commitMagazine(actor,weapon,draft);
  const card={content:'<div class="midi-chat-card">attack</div>',flags:{"midi-qol":{messageType:"attack"}},async update(patch){this.patch=patch;for(const[k,v]of Object.entries(patch))foundry.utils.setProperty(this,k,v);}};
  const activity={type:"attack",actor,item:weapon},workflow={id:"ChatMessage.ammo",chatCard:card},roll={total:19,options:{rebreyaFirearmWorkflowId:workflow.id}};
  globalThis.MidiQOL={Workflow:{getWorkflow:id=>id===workflow.id?workflow:null}};
  try{
    service.applyDnd5ePostAttackRoll([roll],{subject:activity});await Promise.resolve();
    assert.equal(card.flags.dnd5e?.roll,undefined,"activation card must not enter dnd5e native roll-flavor enrichment");
    assert.equal(card.flags[MODULE_ID].ammunitionShot.count,1);assert.equal(card.flags[MODULE_ID].ammunitionShot.data.name,"Винтовочный огненный");
    assert.equal(card.patch[`flags.${MODULE_ID}.==firearmMisfire`]?.actorUuid,actor.uuid,"native forced replacement retains complete shot metadata");
    if(!jammed){const config={subject:activity,rebreyaAmmunitionShot:card.flags[MODULE_ID].ammunitionShot,rolls:[{base:true,parts:["1d8"],options:{type:"piercing"}}]};service.applyDnd5eDamageRollConfig(config,{},{});assert.equal(config.rolls.filter(r=>r.options.rebreyaAmmunition).length,1);assert.deepEqual(config.rolls.at(-1).parts,["1d6"]);}
    assert.equal(weapon.getFlag(MODULE_ID,"firearmAmmoState").current,0);assert.equal(fire.system.quantity,1);
  }finally{globalThis.MidiQOL=previous;}
});

test("native reload observes write-then-throw and rejects an outdated second confirmation", async () => {
  const weapon=makeFirearmItem({properties:{lchFirearmAmmunition:true,lchFirearmReload:true},values:{ammunition:"Винтовочный",reload:"Смена магазина 3"},ammoState:{current:0,capacity:3,ammunition:"Винтовочный"}});
  const ammo=makeAmmoItem({id:"ammo",name:"Винтовочный",quantity:6}),actor=makeActor([weapon,ammo]),service=new CombatAttackService({});
  const native=actor.updateEmbeddedDocuments.bind(actor);actor.updateEmbeddedDocuments=async(...args)=>{await native(...args);throw new Error("connection lost after commit");};
  const draft=service.getMagazineEditorData(actor,weapon);draft.rounds=Array(3).fill(draft.stock[0].key);
  assert.equal((await service.commitMagazine(actor,weapon,draft)).success,true);
  await assert.rejects(new CombatAttackService({}).commitMagazine(actor,weapon,draft),/изменился/u);
  assert.equal(ammo.system.quantity,3);
});

test("ordinary ammunition requires selection even on quick rolls and rejects a blank confirmation", () => {
  const weapon=makeFirearmItem();weapon.system.type.value="martialR";weapon.system.properties=["amm"];weapon.system.ammunition={type:"crossbowBolt"};
  const bolts=makeAmmoItem({id:"bolts",subtype:"crossbowBolt",quantity:3}),actor=makeActor([weapon,bolts]),service=new CombatAttackService({});
  const activity={type:"attack",actor,item:weapon},config={subject:activity,rolls:[{options:{}}]},dialog={configure:false,options:{ammunitionOptions:[]}};
  service.applyDnd5eAttackRollConfig(config,dialog,{});
  assert.equal(dialog.configure,true);
  assert.equal(service.validateAmmunitionRollConfiguration([{options:{ammunition:""}}],config),false);
  const rolls=[{options:{ammunition:bolts.id}}];
  assert.equal(service.validateAmmunitionRollConfiguration(rolls,config),true);
  assert.equal(rolls[0].options.rebreyaAmmunitionData.name,bolts.name);
});

test("public firearm attack uses the loaded snapshot for bonuses and returns that shot context",async()=>{
  const weapon=makeFirearmItem({properties:{lchFirearmReload:true},values:{reload:"Перезарядка 3",ammunition:"Винтовочный"},ammoState:{current:0,capacity:3,ammunition:"Винтовочный"}});
  const ammo=makeAmmoItem({name:"Винтовочный патрон",quantity:6});ammo.system.magicalBonus=2;
  const actor=makeActor([weapon,ammo]),service=new CombatAttackService({}),draft=service.getMagazineEditorData(actor,weapon);draft.rounds=Array(3).fill(draft.stock[0].key);
  await service.commitMagazine(actor,weapon,draft);ammo.system.magicalBonus=9;
  const result=await service.rollFirearmAttack(actor,weapon,{createMessage:false});
  assert.equal(result.breakdown.attackBonus,7);assert.equal(result.ammunitionShot.data.system.magicalBonus,2);
});

test("area damage applies its saved ammunition once and preserves the authored area formula", () => {
  const weapon=makeFirearmItem(),actor=makeActor([weapon]),service=new CombatAttackService({});
  const data={type:"consumable",name:"Огненные",system:{},flags:{[MODULE_ID]:{gearId:"боеприпасы-с-огненной-мазью-20"}}};
  const config={subject:{type:"save",actor,item:weapon,flags:{[MODULE_ID]:{automation:"firearm-automatic-fire"}}},rebreyaAmmunitionShot:{data,count:18},rolls:[{base:true,parts:["4d8"],options:{type:"piercing"}}]};
  service.applyDnd5eDamageRollConfig(config);assert.deepEqual(config.rolls[0].parts,["4d8"]);assert.deepEqual(config.rolls[1].parts,["1d6"]);
});

function testReactionCombat(actors, id) {
  const combatants = actors.map(actor => ({ actor }));
  return { id, started: true, active: true, combatants,
    getCombatantsByActor: actor => combatants.filter(entry => entry.actor === actor) };
}

test("a legacy spent reaction does not limit uses or add a marker outside combat", async t => {
  const actor = makeActor([]);
  actor.flags[MODULE_ID].reactionState = { usesMax: 1, usesRemaining: 0, lastRefreshCombatId: "old" };
  const writes = [];
  t.mock.method(actor, "setFlag", (...args) => writes.push(args));
  const markers = [];
  const service = new CombatAttackService({ midiReactionAdapter: {
    syncModuleReactionMarker: (_actor, active) => markers.push(active)
  } });
  assert.equal(service.canUseReaction(actor).canUse, true);
  const first = await service.consumeReaction(actor, { reactionType: "interception" });
  const second = await service.consumeReaction(actor, { reactionType: "interception" });
  assert.equal(first.consumed, true);
  assert.equal(second.consumed, true);
  assert.equal(second.state.usesRemaining, 1);
  assert.equal(actor.getFlag(MODULE_ID, "reactionState"), undefined);
  assert.deepEqual(writes, []);
  assert.deepEqual(markers, [false]);
});

test("the active GM clears the spent ledger and marker at combat end, keeping another encounter intact", async t => {
  const actor = makeActor([]);
  const other = makeActor([], { id: "other" });
  const gm = { id: "gm", isGM: true, active: true };
  const ended = testReactionCombat([actor, other], "ended");
  const continuing = testReactionCombat([other], "continuing");
  const previousGame = globalThis.game;
  globalThis.game = { user: gm, users: [gm], combat: ended, combats: [ended] };
  t.after(() => { globalThis.game = previousGame; });
  const markers = [];
  const service = new CombatAttackService({ midiReactionAdapter: {
    syncModuleReactionMarker: (actor, active) => markers.push([actor.id, active])
  } });
  const spend = () => service.consumeReaction(actor, { reactionType: "interception" });
  const results = await Promise.all([spend(), spend()]);
  assert.deepEqual(results.map(result => result.consumed), [true, false]);
  game.combat = continuing;
  game.combats = [continuing];
  await service.consumeReaction(other, { reactionType: "interception" });
  await service.handleReactionCombatEnd(ended);
  assert.equal(actor.getFlag(MODULE_ID, "reactionState"), undefined);
  assert.equal(service.getReactionState(actor).usesRemaining, 1);
  assert.equal(service.getReactionState(other).usesRemaining, 0);
  assert.deepEqual(markers, [[actor.id, true], [other.id, true], [actor.id, false]]);
});

test("a new combat starts with a full reaction even before the actor takes a turn", async t => {
  const actor = makeActor([]);
  actor.flags[MODULE_ID].reactionState = {
    lastRefreshCombatId: "old", usesRemaining: 0, reactionSpendKeys: ["reused-key"]
  };
  game.combat = testReactionCombat([actor], "new");
  t.after(() => { delete game.combat; });
  const service = new CombatAttackService({});
  assert.equal(service.getReactionState(actor).usesRemaining, 1);
  const result = await service.consumeReaction(actor, { idempotencyKey: "reused-key" });
  assert.equal(result.consumed, true);
  assert.equal(result.replayed, undefined);
  assert.equal(result.state.usesRemaining, 0);
  assert.equal(actor.getFlag(MODULE_ID, "reactionState").combatId, "new");
});

test("concurrent native reaction receipts spend distinct available uses exactly once", async t => {
  const actor = makeActor([]);
  game.combat = testReactionCombat([actor], "native");
  t.after(() => { delete game.combat; });
  actor.flags[MODULE_ID].reactionState = {usesMax: 2, usesRemaining: 2};
  const originalSetFlag = actor.setFlag.bind(actor);
  actor.setFlag = async (...args) => { await Promise.resolve(); return originalSetFlag(...args); };
  const service = new CombatAttackService({});
  const results = await Promise.all(['native-a','native-b'].map(idempotencyKey => service.consumeReaction(actor, {idempotencyKey, reactionType: 'midi-native'})));
  assert.equal(results.every(result => result.consumed), true);
  assert.equal(service.getReactionState(actor).usesRemaining, 0);
  const reconnected = new CombatAttackService({});
  assert.equal((await reconnected.consumeReaction(actor, {idempotencyKey: 'native-a', reactionType: 'midi-native'})).consumed, true);
  assert.equal(reconnected.getReactionState(actor).usesRemaining, 0);
});

test("a native MIDI receipt leaves its existing marker and reset policy to MIDI", async t => {
  const actor = makeActor([]);
  game.combat = testReactionCombat([actor], "native");
  t.after(() => { delete game.combat; });
  const calls = [];
  const previousCombat = globalThis.Combat;
  globalThis.Combat = class Combat {};
  t.after(() => { globalThis.Combat = previousCombat; });
  const api = { midiReactionAdapter: new MidiReactionAdapter({}, {
    midiProvider: () => ({ setReactionUsed: (...args) => calls.push(args) })
  }) };
  const service = new CombatAttackService(api);
  await service.consumeReaction(actor, { idempotencyKey: "native", reactionType: "midi-native" });
  await service.refreshReaction(actor, { round: 1, turn: 1 });
  assert.deepEqual(calls, []);
  assert.equal(service.getReactionState(actor).usesRemaining, 1);
});

test("ordinary turn refresh uses the confirmed combatant while weapon turn work is pending", async t => {
  const previousCombat = globalThis.Combat;
  const previousGM = game.user.isGM;
  globalThis.Combat = class Combat {};
  game.user.isGM = true;
  t.after(() => { globalThis.Combat = previousCombat; game.user.isGM = previousGM; });

  const first = makeActor([], { id: "first" });
  const second = makeActor([], { id: "second" });
  for (const actor of [first, second]) actor.flags[MODULE_ID].reactionState = { usesMax: 1, usesRemaining: 0 };
  const turns = [first, second].map(actor => ({ id: actor.id, actor }));
  const combat = Object.assign(new Combat(), {
    ...testReactionCombat([first, second], "combat"),
    id: "combat", round: 1, turn: 0, combatant: turns[0], turns,
    combatants: new Map(turns.map(entry => [entry.id, entry]))
  });
  game.combat = combat;
  t.after(() => { delete game.combat; });
  const service = new CombatAttackService({});
  const weaponUpdate = Promise.withResolvers();
  service.handleWeaponModTurnChange = () => weaponUpdate.promise;

  const refresh = service.handleCombatTurnChange(combat, { round: 1, turn: 0, combatantId: "first" });
  Object.assign(combat, { turn: 1, combatant: turns[1] });
  weaponUpdate.resolve();
  await refresh;

  assert.equal(service.getReactionState(first).usesRemaining, 1);
  assert.equal(service.getReactionState(first).lastRefreshTurn, 0);
  assert.equal(service.getReactionState(second).usesRemaining, 0);
});

function makeActor(items, {
  id = "actor-a",
  name = "Стрелок",
  abilities = {
    str: { mod: 1 },
    dex: { mod: 3 },
    int: { mod: 0 }
  },
  prof = 2,
  effects = [],
  size = "med",
  racialReachBonusFeet = 0
} = {}) {
  const actor = new class extends Actor {
    constructor() {
      super();
      this.id = id;
      this.name = name;
      this.uuid = `Actor.${id}`;
      this.system = {
        abilities,
        attributes: {
          prof
        },
        traits: { size }
      };
      this.flags = {
        [MODULE_ID]: racialReachBonusFeet > 0 ? { racialReachBonusFeet } : {}
      };
      this.items = {
        contents: items,
        get: (itemId) => items.find((item) => item.id === itemId) ?? null
      };
      this.effects = {
        contents: effects,
        values: () => effects.values(),
        [Symbol.iterator]: function* iterator() {
          yield* effects;
        }
      };
      this.updateCalls = [];
      this.embeddedDocumentUpdateCalls = [];
    }

    getFlag(scope, key) {
      return this.flags?.[scope]?.[key];
    }

    async setFlag(scope, key, value) {
      this.flags[scope] ??= {};
      this.flags[scope][key] = value;
      return this;
    }

    async unsetFlag(scope, key) {
      delete this.flags[scope]?.[key];
      return this;
    }

    async update(updates = {}) {
      this.updateCalls.push(updates);
      for (const [path, value] of Object.entries(updates)) {
        foundry.utils.setProperty(this, path, value);
      }
      return this;
    }

    async updateEmbeddedDocuments(documentName, patches = [], options = {}) {
      this.embeddedDocumentUpdateCalls.push({
        documentName,
        patches: foundry.utils.deepClone(patches),
        options: foundry.utils.deepClone(options)
      });
      const updated = [];
      for (const patch of patches) {
        const item = this.items.get(patch?._id);
        if (!item) continue;
        const { _id, ...update } = patch;
        await item.update(update, options);
        updated.push(item);
      }
      return updated;
    }
  }();

  for (const item of items) {
    if (item && typeof item === "object") {
      item.actor = actor;
      item.parent = actor;
    }
  }

  return actor;
}

function makeFirearmItem({
  id = "pistol",
  name = "Пистолет",
  typeValue = "firearmPrimitive",
  properties = { lchFirearmMisfire: true },
  values = { misfire: 3 },
  weight = 3,
  ammoState = null,
  jammed = null
} = {}) {
  const setFlagCalls = [];
  const updateCalls = [];
  const item = new class extends Item {
    constructor() {
      super();
      this.id = id;
      this.name = name;
      this.type = "weapon";
      this.system = {
        type: {
          value: typeValue
        },
        weight: {
          value: weight,
          units: "lb"
        },
        properties
      };
      this.flags = {
        [MODULE_ID]: {
          lichWeaponPropertyValues: values
        }
      };
      if (ammoState) {
        this.flags[MODULE_ID].firearmAmmoState = ammoState;
      }
      if (jammed) {
        this.flags[MODULE_ID].firearmJammed = jammed;
      }
    }

    getFlag(scope, key) {
      return this.flags?.[scope]?.[key];
    }

    async setFlag(scope, key, value) {
      setFlagCalls.push({ scope, key, value });
      this.flags[scope] ??= {};
      this.flags[scope][key] = value;
      return this;
    }

    async unsetFlag(scope, key) {
      delete this.flags?.[scope]?.[key];
      return this;
    }

    async update(updates = {}, options = {}) {
      updateCalls.push(updates);
      for (const [path, value] of Object.entries(updates)) {
        if (path === "name") {
          this.name = value;
        }
        else {
          const deletionMatch = path.match(/^(.*)\.-=([^.]+)$/u);
          if (deletionMatch) foundry.utils.unsetProperty(this, `${deletionMatch[1]}.${deletionMatch[2]}`);
          else foundry.utils.setProperty(this, path, value);
        }
      }
      this.updateOptions = options;
      return this;
    }
  }();
  item.setFlagCalls = setFlagCalls;
  item.updateCalls = updateCalls;
  return item;
}

function makeAmmoItem({
  id = "ammo",
  name = "Винтовочный патрон",
  quantity = 30,
  subtype = "firearmBullet"
} = {}) {
  const updateCalls = [];
  const item = new class extends Item {
    constructor() {
      super();
      this.id = id;
      this.name = name;
      this.type = "consumable";
      this.system = {
        type: {
          value: "ammo",
          subtype
        },
        quantity
      };
      this.flags = {
        [MODULE_ID]: {}
      };
    }

    getFlag(scope, key) {
      return this.flags?.[scope]?.[key];
    }

    async update(updates = {}) {
      updateCalls.push(updates);
      for (const [path, value] of Object.entries(updates)) {
        if (path === "name") {
          this.name = value;
        }
        else {
          foundry.utils.setProperty(this, path, value);
        }
      }
      return this;
    }
  }();
  item.updateCalls = updateCalls;
  return item;
}

test("expanded magazine automatic area fire spends base capacity and keeps the extra cartridges",async()=>{
  const weapon=makeFirearmItem({typeValue:"firearmAdvanced",properties:{lchFirearmReload:true,lchFirearmAutomatic:true,lchFirearmAmmunition:true},
    values:{reload:"Смена магазина 18",ammunition:"Винтовочный",automaticDamage:"4d8"},ammoState:{current:27,capacity:27,baseCapacity:18,ammunition:"Винтовочный"}});
  const actor=makeActor([weapon]),result=await new CombatAttackService({}).resolveFirearmAreaFire(actor,weapon,{mode:"automatic",createMessage:false});
  assert.equal(result.capacity,27);assert.equal(result.ammoSpent,18);assert.equal(result.current,9);
  assert.equal(weapon.getFlag(MODULE_ID,"firearmAmmoState").baseCapacity,18);
});

test("ammo reconfiguration plans exact overflow and rifling without mutating native state",async()=>{
  const weapon=makeFirearmItem({properties:{lchFirearmReload:true},values:{reload:"Смена магазина 18",ammunition:"Винтовочный"},
    ammoState:{current:27,capacity:27,baseCapacity:18,ammunition:"Винтовочный"}}),ammo=makeAmmoItem({quantity:5,subtype:"rebreyaRifle"});
  const actor=makeActor([weapon,ammo]),service=new CombatAttackService({});
  ammo.flags[MODULE_ID].gearId="vintovochnyy-patron-10";
  const captured=captureAmmunition(ammo);Object.assign(weapon.flags[MODULE_ID].firearmAmmoState,{schemaVersion:2,rounds:Array(27).fill(captured.key),sources:{[captured.key]:captured.data}});
  const before=JSON.stringify({name:weapon.name,flags:weapon.flags,quantity:ammo.system.quantity});
  const plan=await service.planWeaponAmmoReconfiguration(actor,weapon,{capacity:18,ammunition:"Винтовочный"});
  assert.equal(plan.returned.quantity,9);assert.equal(plan.after[weapon.id][`flags.${MODULE_ID}.firearmAmmoState`].current,18);
  assert.equal(plan.after[ammo.id]["system.quantity"],14);assert.equal(plan.creates.length,0);
  assert.equal(JSON.stringify({name:weapon.name,flags:weapon.flags,quantity:ammo.system.quantity}),before);
  const swap=await service.planWeaponAmmoReconfiguration(actor,weapon,{capacity:18,ammunition:"Пистолетный"});
  assert.equal(swap.after[weapon.id][`flags.${MODULE_ID}.firearmAmmoState`].current,0);assert.equal(swap.returned.quantity,27);
  await assert.rejects(()=>service.planWeaponAmmoReconfiguration(actor,weapon,{capacity:18,ammunition:"Несуществующие патроны"}),e=>e.code==="unknown-ammunition");
  weapon.flags[MODULE_ID].firearmAmmoState.ammunition="obolochennye-puli-10";ammo.flags[MODULE_ID].gearId="obolochennye-puli-10";
  const specific=await service.planWeaponAmmoReconfiguration(actor,weapon,{capacity:18,ammunition:"Винтовочный"});
  assert.equal(specific.after[weapon.id][`flags.${MODULE_ID}.firearmAmmoState`].ammunition,"obolochennye-puli-10");
});

function makeWeaponItem({
  id = "sword",
  name = "Sword",
  equipped = true,
  heldHands = [],
  handRequirement = null,
  properties = {},
  attackModes = [],
  deferUpdateMutation = false,
  rangeUnits = "ft",
  reach = 5,
  lichWeaponPropertyValues = {}
} = {}) {
  const updateCalls = [];
  const item = new class extends Item {
    constructor() {
      super();
      this.id = id;
      this.name = name;
      this.type = "weapon";
      this.system = {
        equipped,
        type: {
          value: "simpleM"
        },
        range: {
          units: rangeUnits,
          reach
        },
        properties,
        attackModes
      };
      this.flags = {
        [MODULE_ID]: { lichWeaponPropertyValues }
      };
      if (heldHands.length) {
        this.flags[MODULE_ID].heldHands = heldHands;
      }
      if (handRequirement) {
        this.flags[MODULE_ID].handRequirement = handRequirement;
      }
    }

    getFlag(scope, key) {
      return this.flags?.[scope]?.[key];
    }

    async update(updates, options = {}) {
      options.parent = this.actor ?? null;
      updateCalls.push({ updates, options });
      const applyUpdates = () => {
        for (const [path, value] of Object.entries(updates)) {
          foundry.utils.setProperty(this, path, value);
        }
      };
      if (deferUpdateMutation) {
        await Promise.resolve();
        applyUpdates();
      }
      else {
        applyUpdates();
      }
      return this;
    }
  }();
  item.updateCalls = updateCalls;
  return item;
}

test("deadly uses current character level or monster challenge plus weapon and racial values", () => {
  const weapon = makeWeaponItem({ properties: { lchDeadly: true }, lichWeaponPropertyValues: { deadly: 2 } });
  const source = makeActor([weapon], { id: "deadly-source" });
  source.type = "character";
  source.system.details = { level: 5 };
  source.flags[MODULE_ID].racialAttackTraits = { deadly: 1 };
  const target = makeActor([], { id: "deadly-target" });
  target.system.attributes.hp = { value: 8, max: 20 };
  const oldFromUuid = globalThis.fromUuidSync;
  globalThis.fromUuidSync = uuid => uuid === target.uuid ? target : null;
  try {
    const service = new CombatAttackService({});
    const hit = id => ({ id, activity: { type: "attack", item: weapon }, damageList: [{ actorUuid: target.uuid, wasHit: true, hpDamage: 1 }] });
    service.applyMidiRollComplete(hit("deadly-first"));
    assert.equal(target.system.attributes.hp.value, 0);
    source.type = "npc"; source.system.details = { cr: 3 };
    target.system.attributes.hp.value = 6;
    service.applyMidiRollComplete(hit("deadly-second"));
    assert.equal(target.system.attributes.hp.value, 0);
    source.type = "character"; source.system.details = { level: 7 };
    target.system.attributes.hp.value = 10;
    service.applyMidiRollComplete(hit("deadly-after-level-up"));
    assert.equal(target.system.attributes.hp.value, 0);
    weapon.system.properties = {};
    target.system.attributes.hp.value = 4;
    service.applyMidiRollComplete(hit("fixed-only"));
    assert.equal(target.system.attributes.hp.value, 4);
  } finally { globalThis.fromUuidSync = oldFromUuid; }
});

test("deadly executes a foreign synthetic target through MIDI's GM damage hooks only", async () => {
  const weapon = makeWeaponItem({ lichWeaponPropertyValues: { deadly: 50000 } });
  const source = makeActor([weapon], { id: "player-character" });
  const target = makeActor([], { id: "dummy" });
  const player = { id: "igor", isGM: false };
  const gm = { id: "gm", isGM: true };
  const hpPath = "system.attributes.hp.value";
  target.uuid = "Scene.scene.Token.dummy.Actor.dummy";
  target.token = { delta: { canUserModify: user => user.isGM } };
  source.canUserModify = user => user === player;
  const activity = { type: "attack", item: weapon };
  const origin = { uuid: "ChatMessage.attack", author: player, getAssociatedActivity: () => activity };
  const options = { midi: { applyDamage: true, isHit: true, sourceActorUuid: source.uuid, itemCardUuid: origin.uuid }, origin };
  const hooks = new Map();
  const previous = { Hooks: globalThis.Hooks, game: globalThis.game, fromUuidSync: globalThis.fromUuidSync };
  const messageCount = ChatMessage.messages.length;
  const update = target.update.bind(target);
  let refusedUpdates = 0;
  target.update = async patch => {
    if (!target.token.delta.canUserModify(game.user)) {
      refusedUpdates++;
      throw new Error("User lacks permission to update ActorDelta");
    }
    return update(patch);
  };

  Object.assign(globalThis, {
    Hooks: { on: (name, handler) => hooks.set(name, handler) },
    game: { user: gm },
    fromUuidSync: uuid => uuid === target.uuid ? target : null
  });
  try {
    registerCombatHooks({ combatAttackService: new CombatAttackService({}) });
    const apply = async (damageOptions, newHp, { applyDamage = true } = {}) => {
      target.system.attributes.hp = { value: 20, max: 20 };
      const updates = { [hpPath]: newHp };
      hooks.get("dnd5e.preApplyDamage")?.(target, 1, updates, damageOptions);
      if (!applyDamage) return;
      await target.update(updates);
      hooks.get("dnd5e.applyDamage")(target, 1, damageOptions);
      await new Promise(resolve => setImmediate(resolve));
    };
    await apply({ ...options, midi: { ...options.midi, isHit: false } }, 19);
    assert.equal(target.system.attributes.hp.value, 19);
    await apply(options, 20);
    assert.equal(target.system.attributes.hp.value, 20);
    await apply({ ...options, origin: { ...origin, author: { id: "other" } } }, 19);
    assert.equal(target.system.attributes.hp.value, 19);
    await apply(options, 19, { applyDamage: false });
    assert.equal(target.system.attributes.hp.value, 20);

    game.user = player;
    const complete = hooks.get("midi-qol.RollComplete");
    const hit = id => ({ id, activity, damageList: [{ actorUuid: target.uuid, wasHit: true, hpDamage: 1 }] });
    complete(hit("player-before-gm"));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(refusedUpdates, 0);

    game.user = gm;
    await apply(options, 19);
    game.user = player;
    complete(hit("player-after-gm"));
    assert.equal(target.system.attributes.hp.value, 0);
    assert.equal(target.updateCalls.filter(patch => patch[hpPath] === 0).length, 1);
    assert.equal(ChatMessage.messages.length, messageCount + 1);
    assert.match(ChatMessage.messages.at(-1).content, /Смертельное 50000/u);
  } finally {
    Object.assign(globalThis, previous);
    ChatMessage.messages.length = messageCount;
  }
});

function addRepeatingShotEffect(item, { disabled = false, suppressed = false } = {}) {
  const effect = {
    name: "Повторный выстрел",
    type: "enchantment",
    disabled,
    isSuppressed: suppressed,
    origin: "Compendium.fifthpendium-artificer-525.items.Item.C8pmt95CMAvPPojm"
  };
  item.effects = {
    contents: [effect],
    values: () => [effect].values(),
    [Symbol.iterator]: function* iterator() {
      yield effect;
    }
  };
  return item;
}

test("oversized native and MIDI attacks use improvised proficiency and base damage without mutating the Item", () => {
  for (const midi of [false, true]) {
    const weapon = makeWeaponItem();
    weapon.flags[MODULE_ID].equipmentSize = { version: 1, size: "lg" };
    weapon.system.damage = { base: { number: 2, denomination: 6, bonus: "3", custom: { enabled: false, formula: "" } } };
    const actor = makeActor([weapon]); weapon.actor = actor;
    const before = structuredClone({ system: weapon.system, flags: weapon.flags });
    const activity = { id: "size-attack", type: "attack", actor, item: weapon, attack: { type: { value: "melee" } } };
    const service = new CombatAttackService({});
    const attack = { subject: activity, rolls: [{ parts: ["@mod", "@prof"], data: { mod: 1, prof: 2 } }],
      ...(midi ? { workflow: {}, midiOptions: {} } : {}) };
    const message = { data: { flavor: "Исходная подпись" } };
    assert.equal(service.applyDnd5eAttackRollConfig(attack, {}, message), true);
    assert.equal(attack.rolls[0].data.prof, 0);
    assert.match(message.data.flavor, /Импровизированное оружие/u);
    const damage = { subject: activity, rolls: [
      { base: true, parts: ["2d6+1d4+3", "@mod", "+2"], data: {} },
      { parts: ["1d6"], data: {} }
    ], ...(midi ? { workflow: {}, midiOptions: {} } : {}) };
    assert.equal(service.applyDnd5eDamageRollConfig(damage, {}, {}), true);
    assert.deepEqual(damage.rolls[0].parts, ["1d4+1d4+3", "@mod", "+2"]);
    assert.deepEqual(damage.rolls[1].parts, ["1d6"]);
    const reordered = { subject: activity, rolls: [{ base: true, parts: ["@mod", "+2", "2d6", "@bonus"], data: {} }] };
    service.applyDnd5eDamageRollConfig(reordered, {}, {});
    assert.deepEqual(reordered.rolls[0].parts, ["@mod", "+2", "1d4", "@bonus"]);
    assert.deepEqual({ system: weapon.system, flags: weapon.flags }, before);
    assert.equal(weapon.updateCalls.length, 0);
    actor.system.traits.size = "lg";
    const normal = { subject: activity, rolls: [{ base: true, parts: ["2d6", "@mod"], data: {} }] };
    service.applyDnd5eDamageRollConfig(normal, {}, {});
    assert.deepEqual(normal.rolls[0].parts, ["2d6", "@mod"]);
  }
});

test("native attack dialog rebuild retains improvised proficiency and Tavern Brawler grants its own training", () => {
  const weapon = makeWeaponItem();
  weapon.flags[MODULE_ID].equipmentSize = { version: 1, size: "lg" };
  const actor = makeActor([weapon]); weapon.actor = actor;
  const activity = { id: "size-dialog", type: "attack", actor, item: weapon, attack: { type: { value: "melee" } } };
  const service = new CombatAttackService({}), config = { subject: activity, rolls: [{ parts: [], data: {} }] };
  const dialog = { options: { buildConfig(_process, roll) { roll.parts = ["@mod", "@prof"]; roll.data = { mod: 1, prof: 2 }; } } };
  service.applyDnd5eAttackRollConfig(config, dialog, {});
  const rebuilt = { parts: [], data: {} };
  dialog.options.buildConfig(config, rebuilt);
  assert.equal(rebuilt.data.prof, 0);
  actor.flags.dnd5e = { tavernBrawlerFeat: true };
  const trained = { subject: activity, rolls: [{ parts: ["@mod", "@prof"], data: { prof: 2 } }] };
  service.applyDnd5eAttackRollConfig(trained, {}, {});
  assert.equal(trained.rolls[0].data.prof, 2);
  const native = { subject: activity, rolls: [{ parts: [], data: {} }] };
  const nativeDialog = { options: { buildConfig(_process, roll) {
    roll.parts = [...roll.parts, "@mod", "@prof"];
    roll.data = { prof: 2, ...roll.data };
  } } };
  service.applyDnd5eAttackRollConfig(native, nativeDialog, {});
  nativeDialog.options.buildConfig(native, native.rolls[0]);
  assert.equal(native.rolls[0].parts.filter(part => part === "@prof").length, 1);
});

test("improvised damage replaces a dynamic primary reference while keeping authored riders", () => {
  const weapon = makeWeaponItem();
  weapon.flags[MODULE_ID].equipmentSize = { version: 1, size: "lg" };
  weapon.system.damage = { base: { custom: { enabled: true, formula: "@scale.weapon+1d6+3" } } };
  const actor = makeActor([weapon]); weapon.actor = actor;
  const config = { subject: { type: "attack", actor, item: weapon, attack: { type: { value: "melee" } } },
    rolls: [{ base: true, parts: ["@scale.weapon+1d6+3", "@mod"], data: {} }] };
  new CombatAttackService({}).applyDnd5eDamageRollConfig(config, {}, {});
  assert.deepEqual(config.rolls[0].parts, ["1d4+1d6+3", "@mod"]);
  assert.equal(weapon.system.damage.base.custom.formula, "@scale.weapon+1d6+3");
});

test("improvised custom damage keeps leading flat and ability modifiers while replacing its main die", () => {
  for (const formula of ["3+1d8", "@abilities.str.mod+1d8"]) {
    const weapon = makeWeaponItem();
    weapon.flags[MODULE_ID].equipmentSize = { version: 1, size: "lg" };
    const actor = makeActor([weapon]);
    weapon.system.damage = { base: { custom: { enabled: true, formula } } };
    const service = new CombatAttackService({});
    const config = { subject: { type: "attack", item: weapon, actor, attack: { type: { value: "melee" } } }, rolls: [{ base: true, parts: [formula, "@mod"], data: {} }] };
    service.applyDnd5eDamageRollConfig(config, {}, {});
    assert.equal(config.rolls[0].parts[0], formula.replace("1d8", "1d4"));
    assert.equal(weapon.system.damage.base.custom.formula, formula);
  }
});

test("module attack API also treats oversized weapons as untrained while preserving explicit overrides", async () => {
  const weapon = makeWeaponItem();
  weapon.flags[MODULE_ID].equipmentSize = { version: 1, size: "lg" };
  const actor = makeActor([weapon]); weapon.actor = actor;
  const service = new CombatAttackService({});
  const result = await service.rollWeaponAttack(actor, weapon, { createMessage: false });
  assert.equal(result.breakdown.proficiencyBonus, 0);
  actor.flags.dnd5e = { tavernBrawlerFeat: true };
  const trained = await service.rollWeaponAttack(actor, weapon, { createMessage: false });
  assert.equal(trained.breakdown.proficiencyBonus, 2);
  const explicit = await service.rollWeaponAttack(actor, weapon, { createMessage: false, includeProficiency: false });
  assert.equal(explicit.breakdown.proficiencyBonus, 0);
});

test("weapon attack activities automatically take an unused item in the left hand", async () => {
  const warnings = [];
  const previousWarn = globalThis.ui.notifications.warn;
  const previousHooks = globalThis.Hooks;
  const hookCalls = [];
  globalThis.ui.notifications.warn = (message) => warnings.push(message);
  globalThis.Hooks = {
    callAll(name, payload) {
      hookCalls.push({ name, payload });
    }
  };
  try {
    const weapon = makeWeaponItem();
    const actor = makeActor([weapon]);
    weapon.actor = actor;
    const activity = {
      type: "attack",
      actor,
      item: weapon,
      attack: {
        type: {
          value: "melee"
        }
      },
      range: {}
    };

    const service = new CombatAttackService({});

    assert.equal(service.applyDnd5ePreUseActivity(activity), true);
    await Promise.resolve();
    assert.deepEqual(weapon.updateCalls.at(-1), {
      updates: {
        "system.equipped": true,
        "flags.rebreya-main.heldHands": ["left"]
      },
      options: { render: false, parent: actor }
    });
    assert.deepEqual(weapon.flags[MODULE_ID].heldHands, ["left"]);
    assert.equal(hookCalls.at(-1)?.name, "rebreya-main.heldItemUpdated");
    assert.equal(hookCalls.at(-1)?.payload.actor, actor);
    assert.equal(hookCalls.at(-1)?.payload.item, weapon);
    assert.equal(hookCalls.at(-1)?.payload.itemId, weapon.id);
    assert.equal(warnings.length, 0);
  }
  finally {
    globalThis.ui.notifications.warn = previousWarn;
    globalThis.Hooks = previousHooks;
  }
});

test("weapon attack activities mark auto-held items before activity use continues", async () => {
  const weapon = makeWeaponItem({ deferUpdateMutation: true });
  const actor = makeActor([weapon]);
  weapon.actor = actor;
  const activity = {
    type: "attack",
    actor,
    item: weapon,
    attack: {
      type: {
        value: "melee"
      }
    },
    range: {}
  };

  const service = new CombatAttackService({});

  assert.equal(service.applyDnd5ePreUseActivity(activity), true);
  assert.equal(weapon.system.equipped, true);
  assert.deepEqual(weapon.flags[MODULE_ID].heldHands, ["left"]);
  await Promise.resolve();
});

test("Runic Juggernaut reach comes only from its active Huge form and only affects melee", () => {
  const weapon = makeWeaponItem({ heldHands: ["left"] });
  const juggernaut = { id: "juggernaut", type: "feat", name: "Рунический Джаггернаут" };
  const actor = makeActor([weapon, juggernaut]);
  actor.system.traits.size = "huge";
  actor.effects = [{
    id: "giant-form",
    disabled: false,
    flags: {
      [MODULE_ID]: {
        runeKnight: {
          automation: "giant-might-form",
          reachBonus: 5,
          form: { appliedActorSize: "huge" }
        }
      }
    }
  }];
  const melee = {
    type: "attack",
    actor,
    item: weapon,
    attack: { type: { value: "melee" } },
    range: {}
  };
  const ranged = {
    type: "attack",
    actor,
    item: weapon,
    attack: { type: { value: "ranged" } },
    range: {}
  };
  const service = new CombatAttackService({});

  assert.equal(service.applyDnd5ePreUseActivity(melee), true);
  assert.equal(melee.range.reach, 20);
  assert.equal(weapon.system.range.reach, 5);
  assert.equal(service.applyDnd5ePreUseActivity(ranged), true);
  assert.equal(ranged.range.reach, undefined);

  actor.effects[0].disabled = true;
  actor.system.traits.size = "med";
  const inactive = {
    type: "attack",
    actor,
    item: weapon,
    attack: { type: { value: "melee" } },
    range: {}
  };
  assert.equal(service.applyDnd5ePreUseActivity(inactive), true);
  assert.equal(inactive.range.reach, 5);
});

test("Large size base reach adds a five-foot Lich weapon bonus", () => {
  const weapon = makeWeaponItem({
    heldHands: ["left"],
    properties: ["lchReach"],
    lichWeaponPropertyValues: { reachBonus: 5 }
  });
  const actor = makeActor([weapon], { size: "lg" });
  const activity = {
    type: "attack",
    actor,
    item: weapon,
    attack: { type: { value: "melee" } },
    range: {}
  };

  assert.equal(new CombatAttackService({}).applyDnd5ePreUseActivity(activity), true);
  assert.equal(activity.range.reach, 15);
  assert.equal(weapon.system.range.reach, 5);
});

test("ordinary dnd5e reach is converted from the Medium baseline", () => {
  for (const [storedReach, expected] of [[5, 15], [10, 20]]) {
    const weapon = makeWeaponItem({ heldHands: ["left"], reach: storedReach });
    const actor = makeActor([weapon], { size: "huge" });
    const activity = {
      type: "attack",
      actor,
      item: weapon,
      attack: { type: { value: "melee" } },
      range: {}
    };

    assert.equal(new CombatAttackService({}).applyDnd5ePreUseActivity(activity), true);
    assert.equal(activity.range.reach, expected);
    assert.equal(weapon.system.range.reach, storedReach);
  }
});

test("every character size supplies the complete melee base reach including Tiny zero", () => {
  const expected = { tiny: 0, sm: 5, med: 5, lg: 10, huge: 15, grg: 20 };

  for (const [size, reach] of Object.entries(expected)) {
    const weapon = makeWeaponItem({ heldHands: ["left"] });
    const actor = makeActor([weapon], { size });
    const activity = {
      type: "attack",
      actor,
      item: weapon,
      attack: { type: { value: "melee" } },
      range: {}
    };
    new CombatAttackService({}).applyDnd5ePreUseActivity(activity);
    assert.equal(activity.range.reach, reach, size);
  }
});

test("size, Lich weapon, racial, and Rune Knight reach bonuses stack independently", () => {
  const weapon = makeWeaponItem({
    heldHands: ["left"],
    properties: ["lchReach"],
    lichWeaponPropertyValues: { reachBonus: 5 }
  });
  const juggernaut = { id: "juggernaut", type: "feat", name: "Рунический Джаггернаут" };
  const actor = makeActor([weapon, juggernaut], {
    size: "huge",
    racialReachBonusFeet: 5,
    effects: [{
      id: "giant-form",
      disabled: false,
      flags: {
        [MODULE_ID]: {
          runeKnight: {
            automation: "giant-might-form",
            reachBonus: 5,
            form: { appliedActorSize: "huge" }
          }
        }
      }
    }]
  });
  const activity = {
    type: "attack",
    actor,
    item: weapon,
    attack: { type: { value: "melee" } },
    range: {}
  };

  new CombatAttackService({}).applyDnd5ePreUseActivity(activity);
  assert.equal(activity.range.reach, 30);
});

test("ordinary reach converts m, km, and mi to feet before adding the size base", () => {
  const tenFeetByUnit = {
    m: 3.048,
    km: 0.003048,
    mi: 10 / 5280
  };
  const fifteenFeetByUnit = {
    m: 4.572,
    km: 0.004572,
    mi: 15 / 5280
  };

  for (const [units, storedReach] of Object.entries(tenFeetByUnit)) {
    const weapon = makeWeaponItem({ heldHands: ["left"], rangeUnits: units, reach: storedReach });
    const actor = makeActor([weapon], { size: "lg" });
    const activity = {
      type: "attack",
      actor,
      item: weapon,
      attack: { type: { value: "melee" } },
      range: {}
    };
    new CombatAttackService({}).applyDnd5ePreUseActivity(activity);
    assert.ok(Math.abs(activity.range.reach - fifteenFeetByUnit[units]) < 1e-12, units);
  }
});

test("two-handed weapon attack auto-holds the item in one hand and uses a free hand for the attack", async () => {
  const weapon = makeWeaponItem({
    deferUpdateMutation: true,
    properties: ["two"]
  });
  const actor = makeActor([weapon]);
  weapon.actor = actor;
  const activity = {
    type: "attack",
    actor,
    item: weapon,
    attack: {
      type: {
        value: "ranged"
      }
    },
    range: {}
  };

  const service = new CombatAttackService({});

  assert.equal(service.applyDnd5ePreUseActivity(activity), true);
  assert.deepEqual(weapon.updateCalls.at(-1), {
    updates: {
      "system.equipped": true,
      "flags.rebreya-main.heldHands": ["left"]
    },
    options: { render: false, parent: actor }
  });
  assert.deepEqual(weapon.flags[MODULE_ID].heldHands, ["left"]);
  await Promise.resolve();
});

test("auto-held weapon activities refresh prepared base damage before usage card buttons", async () => {
  const weapon = makeWeaponItem({ deferUpdateMutation: true });
  const actor = makeActor([weapon]);
  weapon.actor = actor;
  weapon.system.offersBaseDamage = true;
  weapon.system.damage = {
    base: {
      formula: "1d8 + 10"
    }
  };
  const activity = {
    id: "attack-activity",
    type: "attack",
    actor,
    item: weapon,
    damage: {
      includeBase: true,
      parts: []
    },
    attack: {
      type: {
        value: "melee"
      }
    },
    range: {},
    _usageChatButtons() {
      const buttons = [
        {
          label: "Attack",
          dataset: {
            action: "rollAttack"
          }
        }
      ];
      if (this.damage.parts.length) {
        buttons.push({
          label: "Damage",
          dataset: {
            action: "rollDamage"
          }
        });
      }
      return buttons;
    }
  };
  weapon.system.activities = {
    get(id) {
      return id === activity.id ? activity : null;
    }
  };
  weapon.prepareDataCalls = 0;
  weapon.prepareData = () => {
    weapon.prepareDataCalls += 1;
    activity.damage.parts = [
      {
        formula: weapon.system.damage.base.formula,
        base: true,
        locked: true
      }
    ];
  };

  const service = new CombatAttackService({});

  assert.equal(service.applyDnd5ePreUseActivity(activity), true);
  assert.equal(weapon.prepareDataCalls, 1);
  const buttons = activity._usageChatButtons({});
  assert.ok(buttons.some((button) => button?.dataset?.action === "rollDamage"));
  await Promise.resolve();
});

test("auto-held weapon activities run final dnd5e preparation before midi builds the first card", async () => {
  const weapon = makeWeaponItem({ deferUpdateMutation: true });
  const actor = makeActor([weapon]);
  weapon.actor = actor;
  weapon.system.offersBaseDamage = true;
  weapon.system.damage = {
    base: {
      formula: "1d8 + 10"
    }
  };
  const activity = {
    id: "attack-activity",
    type: "attack",
    actor,
    item: weapon,
    damage: {
      includeBase: true,
      parts: []
    },
    attack: {
      type: {
        value: "melee"
      }
    },
    range: {}
  };
  weapon.system.activities = {
    get(id) {
      return id === activity.id ? activity : null;
    }
  };
  weapon.prepareDataCalls = 0;
  weapon.prepareFinalAttributesCalls = 0;
  weapon.prepareData = () => {
    weapon.prepareDataCalls += 1;
  };
  weapon.prepareFinalAttributes = () => {
    weapon.prepareFinalAttributesCalls += 1;
    activity.damage.parts = [
      {
        formula: weapon.system.damage.base.formula,
        base: true,
        locked: true
      }
    ];
  };

  const service = new CombatAttackService({});

  assert.equal(service.applyDnd5ePreUseActivity(activity), true);
  assert.equal(weapon.prepareDataCalls, 1);
  assert.equal(weapon.prepareFinalAttributesCalls, 1);
  assert.deepEqual(activity.damage.parts, [
    {
      formula: "1d8 + 10",
      base: true,
      locked: true
    }
  ]);
  await Promise.resolve();
});

test("weapon attack activities warn when an unused item cannot find a free hand", async () => {
  const warnings = [];
  const previousWarn = globalThis.ui.notifications.warn;
  globalThis.ui.notifications.warn = (message) => warnings.push(message);
  try {
    const weapon = makeWeaponItem({ id: "sword" });
    const torch = makeWeaponItem({ id: "torch", heldHands: ["left"] });
    const shield = makeWeaponItem({ id: "shield", heldHands: ["right"] });
    const actor = makeActor([weapon, torch, shield]);
    weapon.actor = actor;
    torch.actor = actor;
    shield.actor = actor;
    const activity = {
      type: "attack",
      actor,
      item: weapon,
      attack: {
        type: {
          value: "melee"
        }
      },
      range: {}
    };

    const service = new CombatAttackService({});

    assert.equal(service.applyDnd5ePreUseActivity(activity), false);
    assert.equal(weapon.updateCalls.length, 0);
    assert.match(warnings.at(-1), /нет свободных рук/u);
  }
  finally {
    globalThis.ui.notifications.warn = previousWarn;
  }
});

test("weapon attack activities are allowed after the item was taken in hand", async () => {
  const weapon = makeWeaponItem({ heldHands: ["right"] });
  const actor = makeActor([weapon]);
  weapon.actor = actor;
  const activity = {
    type: "attack",
    actor,
    item: weapon,
    attack: {
      type: {
        value: "melee"
      }
    },
    range: {}
  };

  const service = new CombatAttackService({});

  assert.equal(await service.applyDnd5ePreUseActivity(activity), true);
});

test("natural weapon attack activities do not require held hands", async () => {
  const warnings = [];
  const previousWarn = globalThis.ui.notifications.warn;
  globalThis.ui.notifications.warn = (message) => warnings.push(message);
  try {
    const weapon = makeWeaponItem({
      properties: ["two"]
    });
    weapon.system.type.value = "natural";
    const actor = makeActor([weapon]);
    weapon.actor = actor;
    const activity = {
      type: "attack",
      actor,
      item: weapon,
      attack: {
        type: {
          value: "melee"
        }
      },
      range: {}
    };

    const service = new CombatAttackService({});

    assert.equal(await service.applyDnd5ePreUseActivity(activity), true);
    assert.equal(warnings.length, 0);
  }
  finally {
    globalThis.ui.notifications.warn = previousWarn;
  }
});

test("two-handed weapon attacks can use a free second hand but not an occupied one", async () => {
  const warnings = [];
  const previousWarn = globalThis.ui.notifications.warn;
  globalThis.ui.notifications.warn = (message) => warnings.push(message);
  try {
    const weapon = makeWeaponItem({
      heldHands: ["right"],
      properties: ["two"]
    });
    const actor = makeActor([weapon]);
    weapon.actor = actor;
    const activity = {
      type: "attack",
      actor,
      item: weapon,
      attack: {
        type: {
          value: "melee"
        }
      },
      range: {}
    };

    const service = new CombatAttackService({});

    assert.equal(await service.applyDnd5ePreUseActivity(activity), true);
    assert.equal(warnings.length, 0);

    const occupiedWeapon = makeWeaponItem({
      id: "occupied-bow",
      heldHands: ["right"],
      properties: ["two"]
    });
    const offhandItem = makeWeaponItem({
      id: "offhand-item",
      heldHands: ["left"]
    });
    const occupiedActor = makeActor([occupiedWeapon, offhandItem]);
    occupiedWeapon.actor = occupiedActor;
    offhandItem.actor = occupiedActor;
    const blockedActivity = {
      type: "attack",
      actor: occupiedActor,
      item: occupiedWeapon,
      attack: {
        type: {
          value: "melee"
        }
      },
      range: {}
    };

    assert.equal(service.applyDnd5ePreUseActivity(blockedActivity), false);
    assert.match(warnings.at(-1), /нет свободных рук/u);
  }
  finally {
    globalThis.ui.notifications.warn = previousWarn;
  }
});

test("held versatile attacks leave midi attack mode untouched", async () => {
  const weapon = makeWeaponItem({
    heldHands: ["left", "right"],
    handRequirement: {
      requiredHands: 1,
      allowedHands: [1, 2],
      versatile: true
    },
    properties: ["ver"],
    attackModes: [
      { value: "oneHanded", label: "One-Handed" },
      { value: "twoHanded", label: "Two-Handed" }
    ]
  });
  const actor = makeActor([weapon]);
  weapon.actor = actor;
  const activity = {
    id: "attack-activity",
    type: "attack",
    actor,
    item: weapon,
    attack: {
      type: {
        value: "melee"
      }
    },
    range: {}
  };
  const usageConfig = {
    midiOptions: {
      workflowOptions: {}
    },
    workflow: {
      workflowOptions: {}
    }
  };
  const config = { subject: activity };

  const service = new CombatAttackService({});

  assert.equal(await service.applyDnd5ePreUseActivity(activity, usageConfig), true);
  assert.equal(service.applyDnd5eAttackRollConfig(config, {}, {}), true);
  assert.equal(usageConfig.attackMode, undefined);
  assert.deepEqual(usageConfig.midiOptions.workflowOptions, {});
  assert.equal(usageConfig.workflow.attackMode, undefined);
  assert.deepEqual(usageConfig.workflow.workflowOptions, {});
  assert.equal(config.attackMode, undefined);
  assert.equal(weapon.flags.dnd5e, undefined);
});

test("weapon usage cards keep a damage button for base weapon damage", async () => {
  const weapon = makeWeaponItem({
    heldHands: ["left", "right"],
    handRequirement: {
      requiredHands: 1,
      allowedHands: [1, 2],
      versatile: true
    },
    properties: ["ver"],
    attackModes: [
      { value: "oneHanded", label: "One-Handed" },
      { value: "twoHanded", label: "Two-Handed" }
    ]
  });
  weapon.system.damage = {
    base: {
      formula: "1d8 + @mod"
    }
  };
  const actor = makeActor([weapon]);
  weapon.actor = actor;
  const activity = {
    id: "attack-activity",
    type: "attack",
    actor,
    item: weapon,
    damage: {
      includeBase: true,
      parts: []
    },
    attack: {
      type: {
        value: "melee"
      }
    },
    range: {},
    _usageChatButtons() {
      return [
        {
          label: "Attack",
          dataset: {
            action: "rollAttack"
          }
        }
      ];
    }
  };

  const service = new CombatAttackService({});

  assert.equal(await service.applyDnd5ePreUseActivity(activity, {}), true);
  const buttons = activity._usageChatButtons({});
  assert.ok(buttons.some((button) => button?.dataset?.action === "rollDamage"));
});

test("weapon usage card damage button survives dnd5e activity replacement", async () => {
  const weapon = makeWeaponItem({
    heldHands: ["left", "right"],
    handRequirement: {
      requiredHands: 1,
      allowedHands: [1, 2],
      versatile: true
    },
    properties: ["ver"],
    attackModes: [
      { value: "oneHanded", label: "One-Handed" },
      { value: "twoHanded", label: "Two-Handed" }
    ]
  });
  weapon.system.damage = {
    base: {
      formula: "1d8 + @mod"
    },
    versatile: {
      formula: "1d10"
    }
  };
  const actor = makeActor([weapon]);
  weapon.actor = actor;

  class ReplacementAttackActivity {
    constructor(item) {
      this.id = "attack-activity";
      this.type = "attack";
      this.actor = actor;
      this.item = item;
      this.damage = {
        includeBase: true,
        parts: []
      };
      this.attack = {
        type: {
          value: "melee"
        }
      };
      this.range = {};
    }

    _usageChatButtons() {
      return [
        {
          label: "Attack",
          dataset: {
            action: "rollAttack"
          }
        }
      ];
    }
  }

  const service = new CombatAttackService({});

  assert.equal(await service.applyDnd5ePreUseActivity(new ReplacementAttackActivity(weapon), {}), true);
  const replacementButtons = new ReplacementAttackActivity(weapon)._usageChatButtons({});
  const damageButton = replacementButtons.find((button) => button?.dataset?.action === "rollDamage");
  assert.ok(damageButton);
  assert.equal(damageButton.dataset.attackMode, undefined);
});

test("pre-use held versatile attacks do not rewrite activity damage parts", async () => {
  const weapon = makeWeaponItem({
    heldHands: ["left", "right"],
    handRequirement: {
      requiredHands: 1,
      allowedHands: [1, 2],
      versatile: true
    },
    properties: ["ver"],
    attackModes: [
      { value: "oneHanded", label: "One-Handed" },
      { value: "twoHanded", label: "Two-Handed" }
    ]
  });
  weapon.system.damage = {
    base: {
      number: 1,
      denomination: 10,
      bonus: "",
      types: new Set(["slashing"]),
      custom: {
        enabled: false,
        formula: ""
      },
      scaling: {
        mode: "",
        number: 1,
        formula: ""
      }
    },
    versatile: {
      number: 1,
      denomination: 10
    }
  };
  const actor = makeActor([weapon]);
  weapon.actor = actor;
  const staleBasePart = {
    base: true,
    locked: true,
    number: 1,
    denomination: 8,
    bonus: "",
    types: new Set(["slashing"]),
    custom: {
      enabled: false,
      formula: ""
    },
    scaling: {
      mode: "",
      number: 1,
      formula: ""
    }
  };
  Object.defineProperty(staleBasePart, "formula", {
    get() {
      return `${this.number}d${this.denomination}`;
    },
    enumerable: true
  });
  const activity = {
    id: "attack-activity",
    type: "attack",
    actor,
    item: weapon,
    damage: {
      includeBase: true,
      parts: [staleBasePart]
    },
    attack: {
      type: {
        value: "melee"
      }
    },
    range: {}
  };

  const service = new CombatAttackService({});

  assert.equal(await service.applyDnd5ePreUseActivity(activity, {}), true);
  assert.equal(activity.damage.parts[0].number, 1);
  assert.equal(activity.damage.parts[0].denomination, 8);
  assert.equal(activity.damage.parts[0].formula, "1d8");
  assert.equal(activity.damage.parts[0].base, true);
  assert.equal(activity.damage.parts[0].locked, true);
});

test("held versatile damage roll config uses the item-provided base damage as-is", () => {
  const weapon = makeWeaponItem({
    heldHands: ["left", "right"],
    handRequirement: {
      requiredHands: 1,
      allowedHands: [1, 2],
      versatile: true
    },
    properties: ["ver"],
    attackModes: [
      { value: "oneHanded", label: "One-Handed" },
      { value: "twoHanded", label: "Two-Handed" }
    ]
  });
  weapon.system.damage = {
    base: {
      number: 1,
      denomination: 8
    },
    versatile: {
      number: 1,
      denomination: 10
    }
  };
  const actor = makeActor([weapon]);
  weapon.actor = actor;
  const activity = {
    id: "attack-activity",
    type: "attack",
    actor,
    item: weapon,
    attack: {
      type: {
        value: "melee"
      }
    },
    range: {}
  };
  const config = {
    subject: activity,
    rolls: [
      {
        base: true,
        parts: ["1d8", "@mod"],
        data: {}
      }
    ]
  };

  const service = new CombatAttackService({});

  assert.equal(service.applyDnd5eDamageRollConfig(config, {}, {}), true);
  assert.equal(config.attackMode, undefined);
  assert.deepEqual(config.rolls[0].parts, ["1d8", "@mod"]);
});

function makeDuelistGloves({ equipped = true } = {}) {
  return new class extends Item {
    constructor() {
      super();
      this.id = "duelist-gloves";
      this.name = "Перчатки двуручного боя";
      this.type = "equipment";
      this.system = { equipped };
      this.flags = { [MODULE_ID]: { magicItemId: "перчатки-двуручного-боя" } };
    }

    getFlag(scope, key) {
      return this.flags?.[scope]?.[key];
    }
  }();
}

function makeDamageConfig(actor, item, parts = ["1d8", "@mod"]) {
  return {
    subject: {
      id: "attack-activity",
      type: "attack",
      actor,
      item,
      attack: { type: { value: "melee" } },
      range: {}
    },
    rolls: [
      { base: true, parts: [...parts], data: {} },
      { base: false, parts: ["1d6"], data: {} }
    ]
  };
}

test("duelist gloves add one flat damage part only for two distinct held melee weapons in live hands", () => {
  const left = makeWeaponItem({ id: "left-sword", heldHands: ["left"] });
  const right = makeWeaponItem({ id: "right-sword", heldHands: ["right"] });
  const gloves = makeDuelistGloves();
  const actor = makeActor([left, right, gloves]);
  const config = makeDamageConfig(actor, left, ["1d8", "@mod", "1d4"]);
  const service = new CombatAttackService({});

  assert.equal(service.applyDnd5eDamageRollConfig(config, {}, {}), true);
  assert.deepEqual(config.rolls[0].parts, ["1d8", "@mod", "1d4", "+2"]);
  assert.deepEqual(config.rolls[1].parts, ["1d6"]);
  assert.equal(service.applyDnd5eDamageRollConfig(config, {}, {}), true);
  assert.deepEqual(config.rolls[0].parts, ["1d8", "@mod", "1d4", "+2"]);
});

test("duelist gloves reject missing equipment, invalid weapon pairs, unheld attacks, and reserved hands", () => {
  const service = new CombatAttackService({});
  const evaluate = ({
    glovesEquipped = true,
    includeGloves = true,
    leftHands = ["left"],
    rightHands = ["right"],
    leftType = "simpleM",
    rightType = "simpleM",
    reserveRight = false
  } = {}) => {
    const left = makeWeaponItem({ id: "left-weapon", heldHands: leftHands });
    const right = makeWeaponItem({ id: "right-weapon", heldHands: rightHands });
    left.system.type.value = leftType;
    right.system.type.value = rightType;
    const items = [left, right];
    if (includeGloves) items.push(makeDuelistGloves({ equipped: glovesEquipped }));
    const actor = makeActor(items);
    if (reserveRight) {
      actor.flags[MODULE_ID].handReservations = [{
        linkId: "grapple-1",
        kind: "grapple",
        handSlot: "right",
        sourceTokenUuid: "Scene.scene.Token.source",
        targetTokenUuid: "Scene.scene.Token.target"
      }];
    }
    const config = makeDamageConfig(actor, left);
    service.applyDnd5eDamageRollConfig(config, {}, {});
    return config.rolls[0].parts;
  };

  assert.deepEqual(evaluate({ includeGloves: false }), ["1d8", "@mod"]);
  assert.deepEqual(evaluate({ glovesEquipped: false }), ["1d8", "@mod"]);
  assert.deepEqual(evaluate({ leftHands: ["left", "right"], rightHands: [] }), ["1d8", "@mod"]);
  assert.deepEqual(evaluate({ leftHands: [], rightHands: ["right"] }), ["1d8", "@mod"]);
  assert.deepEqual(evaluate({ rightType: "simpleR" }), ["1d8", "@mod"]);
  assert.deepEqual(evaluate({ leftType: "natural" }), ["1d8", "@mod"]);
  assert.deepEqual(evaluate({ reserveRight: true }), ["1d8", "@mod"]);
});

test("standalone held versatile sheet attacks do not roll separate damage", async () => {
  const weapon = makeWeaponItem({
    heldHands: ["left", "right"],
    handRequirement: {
      requiredHands: 1,
      allowedHands: [1, 2],
      versatile: true
    },
    properties: ["ver"],
    attackModes: [
      { value: "oneHanded", label: "One-Handed" },
      { value: "twoHanded", label: "Two-Handed" }
    ]
  });
  weapon.system.damage = {
    base: {
      number: 1,
      denomination: 8
    },
    versatile: {
      number: 1,
      denomination: 10
    }
  };
  const actor = makeActor([weapon]);
  weapon.actor = actor;
  let damageCall = null;
  const activity = {
    id: "attack-activity",
    type: "attack",
    actor,
    item: weapon,
    attack: {
      type: {
        value: "melee"
      }
    },
    range: {},
    async rollDamage(config = {}, dialog = {}, message = {}) {
      damageCall = { config, dialog, message };
      return [];
    }
  };
  const roll = {
    formula: "1d20 + 10",
    total: 24,
    isFumble: false,
    options: {}
  };

  const service = new CombatAttackService({});

  assert.equal(service.applyDnd5ePostAttackRoll([roll], { subject: activity }), true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(damageCall, null);
});

test("fighter dominance maneuvers retarget shared dominance dice item and creature targeting before use", async () => {
  const dominanceItem = {
    id: "actualDominanceItemId",
    name: "Стиль доминирования",
    flags: {
      "rebreya-main": {
        sourceType: "classFeature",
        classIdentifier: "fighter-rework-v028",
        featureId: "fighter-rework-v028::class::fighter-dominance"
      }
    },
    system: {
      uses: {
        max: "@scale.fighter-rework-v028.dominance-dice"
      }
    }
  };
  const maneuverItem = {
    id: "maneuverItemId",
    name: "Ответный удар"
  };
  const actor = makeActor([dominanceItem, maneuverItem]);
  maneuverItem.actor = actor;
  const target = {
    type: "itemUses",
    target: "fighter-dominance",
    value: "1"
  };
  const activity = {
    type: "utility",
    actor,
    item: maneuverItem,
    flags: {
      "rebreya-main": {
        automation: "fighter-dominance-maneuver",
        fighterAutomation: {
          kind: "maneuver",
          extraDamage: {
            formula: "1d4"
          }
        }
      }
    },
    consumption: {
      targets: [target]
    },
    range: {
      units: "self"
    },
    target: {
      affects: {
        type: "self"
      },
      prompt: false
    }
  };

  const service = new CombatAttackService({});
  await service.applyDnd5ePreUseActivity(activity);

  assert.equal(target.target, dominanceItem.id);
  assert.equal(activity.target.affects.type, "creature");
  assert.equal(activity.target.prompt, true);
  assert.equal(activity.range.units, "");
});

test("fighter dominance maneuvers retarget blank or own-item use consumption before use", async () => {
  const dominanceItem = {
    id: "actualDominanceItemId",
    name: "Стиль доминирования",
    flags: {
      "rebreya-main": {
        sourceType: "classFeature",
        classIdentifier: "fighter-rework-v028",
        featureId: "fighter-rework-v028::class::fighter-dominance"
      }
    },
    system: {
      uses: {
        max: "@scale.fighter-rework-v028.dominance-dice"
      }
    }
  };
  const maneuverItem = {
    id: "maneuverItemId",
    name: "Атака с угрозой",
    flags: {
      "rebreya-main": {
        sourceType: "fighterManeuver",
        classIdentifier: "fighter-rework-v028",
        featureId: "fighter-rework-v028::fighterManeuver::menacing-attack"
      }
    }
  };
  const actor = makeActor([dominanceItem, maneuverItem]);
  maneuverItem.actor = actor;
  const blankTarget = {
    type: "itemUses",
    target: "",
    value: "1"
  };
  const ownItemTarget = {
    type: "itemUses",
    target: maneuverItem.id,
    value: "1"
  };
  const activityUsesTarget = {
    type: "activityUses",
    target: "dominance-activity",
    value: "1"
  };
  const activity = {
    type: "utility",
    actor,
    item: maneuverItem,
    flags: {
      "rebreya-main": {
        fighterAutomation: {
          kind: "maneuver",
          extraDamage: {
            formula: "1d4"
          }
        }
      }
    },
    consumption: {
      targets: [blankTarget, ownItemTarget, activityUsesTarget]
    }
  };

  const service = new CombatAttackService({});
  await service.applyDnd5ePreUseActivity(activity);

  assert.equal(blankTarget.target, dominanceItem.id);
  assert.equal(ownItemTarget.target, dominanceItem.id);
  assert.equal(activityUsesTarget.type, "itemUses");
  assert.equal(activityUsesTarget.target, dominanceItem.id);
});

test("fighter dominance maneuvers retarget stale subtype-only owned items via activity source", async () => {
  const dominanceItem = {
    id: "actualDominanceItemId",
    name: "Стиль доминирования",
    flags: {
      "rebreya-main": {
        featureId: "fighter-rework-v028::class::fighter-dominance"
      }
    },
    system: {
      identifier: "fighter-dominance",
      uses: {
        max: "@scale.fighter-rework-v028.dominance-dice"
      }
    }
  };
  const maneuverItem = {
    id: "maneuverItemId",
    name: "Атака с угрозой",
    system: {
      type: {
        value: "feat",
        subtype: "fighterManeuver"
      }
    }
  };
  const actor = makeActor([dominanceItem, maneuverItem]);
  maneuverItem.actor = actor;
  const updates = [];
  const activity = {
    type: "utility",
    actor,
    item: maneuverItem,
    consumption: {
      targets: [{
        type: "itemUses",
        target: "",
        value: "1",
        scaling: {
          mode: "",
          formula: ""
        }
      }]
    },
    range: {
      units: "self"
    },
    target: {
      affects: {
        type: "self"
      },
      prompt: false
    },
    updateSource(patch) {
      updates.push(patch);
      for (const [path, value] of Object.entries(patch)) {
        foundry.utils.setProperty(this, path, value);
      }
      return this;
    }
  };
  const usageConfig = {
    consume: {
      resources: [0]
    },
    hasConsumption: true
  };
  const messageConfig = {
    hasConsumption: true
  };

  const service = new CombatAttackService({});
  await service.applyDnd5ePreUseActivity(activity, usageConfig, {}, messageConfig);

  assert.equal(updates.length, 1);
  assert.deepEqual(updates[0]["consumption.targets"], [{
    type: "itemUses",
    target: dominanceItem.id,
    value: "1",
    scaling: {
      mode: "",
      formula: ""
    }
  }]);
  assert.deepEqual(usageConfig.consume.resources, [0]);
  assert.equal(usageConfig.hasConsumption, true);
  assert.equal(messageConfig.hasConsumption, true);
  assert.equal(activity.target.affects.type, "creature");
  assert.equal(activity.target.prompt, true);
  assert.equal(activity.range.units, "");
});

test("firearm attack activities disable dnd5e item ammunition consumption before sheet use", async () => {
  const weapon = makeFirearmItem({
    name: "Автоматическая винтовка",
    typeValue: "firearmAdvanced",
    properties: {
      amm: true,
      lchFirearmAmmunition: true,
      lchFirearmReload: true
    },
    values: {
      ammunition: "Винтовочный",
      reload: "Смена магазина 24"
    },
    ammoState: {
      current: 24,
      capacity: 24,
      ammunition: "Винтовочный"
    }
  });
  weapon.flags[MODULE_ID].heldHands = ["right"];
  const ammo = makeAmmoItem({
    id: "rifle-ammo",
    name: "Винтовочный патрон",
    quantity: 236
  });
  const actor = makeActor([weapon, ammo]);
  weapon.system.properties = new Set(["amm", "lchFirearmAmmunition", "lchFirearmReload"]);
  Object.defineProperty(weapon.system, "ammunitionOptions", {
    configurable: true,
    get() {
      return this.properties.has("amm")
        ? [{ value: ammo.id, label: `${ammo.name} (${ammo.system.quantity})` }]
        : [];
    }
  });
  const updates = [];
  const activity = {
    type: "attack",
    actor,
    item: weapon,
    attack: {
      type: {
        value: "firearm"
      }
    },
    consumption: {
      targets: [{
        type: "itemUses",
        target: ammo.id,
        value: "1",
        scaling: {
          mode: "",
          formula: ""
        }
      }]
    },
    range: {},
    updateSource(patch) {
      updates.push(patch);
      for (const [path, value] of Object.entries(patch)) {
        foundry.utils.setProperty(this, path, value);
      }
      return this;
    }
  };
  const usageConfig = {
    consume: {
      resources: [0]
    },
    hasConsumption: true
  };
  const messageConfig = {
    hasConsumption: true
  };
  const service = new CombatAttackService({});

  const result = await service.applyDnd5ePreUseActivity(activity, usageConfig, {}, messageConfig);

  assert.equal(result, true);
  assert.deepEqual(updates.at(-1), { "consumption.targets": [] });
  assert.deepEqual(activity.consumption.targets, []);
  assert.deepEqual(usageConfig.consume.resources, []);
  assert.equal(usageConfig.hasConsumption, false);
  assert.equal(messageConfig.hasConsumption, false);
  assert.equal(weapon.system.properties.has("amm"), false);
  assert.deepEqual(weapon.system.ammunitionOptions, []);
  assert.equal(ammo.system.quantity, 236);
  assert.equal(ammo.updateCalls.length, 0);
});

test("empty firearm magazines should stop native activity use before an attack roll workflow starts", async () => {
  TestRoll.queuedTotals = [15];
  const weapon = makeFirearmItem({
    name: "Револьвер",
    properties: {
      lchFirearmAmmunition: true,
      lchFirearmReload: true
    },
    values: {
      ammunition: "Пистолетные",
      reload: "Смена магазина 6"
    },
    ammoState: {
      current: 0,
      capacity: 6,
      ammunition: "Пистолетные"
    }
  });
  weapon.flags[MODULE_ID].heldHands = ["right"];
  const actor = makeActor([weapon]);
  const activity = {
    id: "attack-1",
    type: "attack",
    actor,
    item: weapon,
    activation: {
      type: "action",
      value: 1
    },
    attack: {
      type: {
        value: "firearm"
      }
    },
    consumption: {
      targets: []
    },
    range: {}
  };
  const service = new CombatAttackService({});

  const result = await service.applyDnd5ePreUseActivity(activity, {}, {}, {});

  assert.equal(result, false);
  assert.equal(weapon.getFlag(MODULE_ID, "firearmAmmoState").current, 0);
  assert.equal(TestRoll.queuedTotals.length, 1);
});

test("blocked empty firearm use does not rewrite unchanged ammo state", () => {
  const weapon = makeFirearmItem({
    name: "Револьвер (0/6)",
    properties: {
      lchFirearmAmmunition: true,
      lchFirearmReload: true
    },
    values: {
      ammunition: "Пистолетные",
      reload: "Смена магазина 6"
    },
    ammoState: {
      current: 0,
      capacity: 6,
      ammunition: "Пистолетные"
    }
  });
  const actor = makeActor([weapon]);
  const activity = {
    type: "attack",
    actor,
    item: weapon,
    attack: { type: { value: "firearm" } },
    consumption: { targets: [] },
    range: {}
  };
  const service = new CombatAttackService({});

  const result = service.applyDnd5ePreUseActivity(activity, {}, {}, {});

  assert.equal(result, false);
  assert.equal(weapon.setFlagCalls.length + weapon.updateCalls.length, 0);
});

test("empty firearm magazines are reported unavailable for activity sheet badges", () => {
  TestRoll.queuedTotals = [15];
  const weapon = makeFirearmItem({
    name: "Р РµРІРѕР»СЊРІРµСЂ",
    properties: {
      lchFirearmAmmunition: true,
      lchFirearmReload: true
    },
    values: {
      ammunition: "РџРёСЃС‚РѕР»РµС‚РЅС‹Рµ",
      reload: "РЎРјРµРЅР° РјР°РіР°Р·РёРЅР° 6"
    },
    ammoState: {
      current: 0,
      capacity: 6,
      ammunition: "РџРёСЃС‚РѕР»РµС‚РЅС‹Рµ"
    }
  });
  weapon.flags[MODULE_ID].heldHands = ["right"];
  const actor = makeActor([weapon]);
  const activity = {
    id: "attack-1",
    type: "attack",
    actor,
    item: weapon,
    activation: {
      type: "action",
      value: 1
    },
    attack: {
      type: {
        value: "firearm"
      }
    },
    consumption: {
      targets: []
    },
    range: {}
  };
  const service = new CombatAttackService({});

  const result = service.getActivityAvailability(activity);

  assert.equal(result.available, false);
  assert.equal(result.label, "Недоступно");
  assert.equal(result.reason, "firearmAmmoEmpty");
  assert.equal(weapon.getFlag(MODULE_ID, "firearmAmmoState").current, 0);
  assert.equal(TestRoll.queuedTotals.length, 1);
});

test("empty firearm magazines should not be first cancelled inside attack roll config", () => {
  TestRoll.queuedTotals = [15];
  const weapon = makeFirearmItem({
    name: "Револьвер",
    properties: {
      lchFirearmAmmunition: true,
      lchFirearmReload: true
    },
    values: {
      ammunition: "Пистолетные",
      reload: "Смена магазина 6"
    },
    ammoState: {
      current: 0,
      capacity: 6,
      ammunition: "Пистолетные"
    }
  });
  const actor = makeActor([weapon]);
  const activity = {
    id: "attack-1",
    type: "attack",
    actor,
    item: weapon,
    activation: {
      type: "action",
      value: 1
    },
    attack: {
      type: {
        value: "firearm"
      }
    }
  };
  const service = new CombatAttackService({});

  const result = service.applyDnd5eAttackRollConfig({ subject: activity }, {}, {});

  assert.equal(result, true);
  assert.equal(weapon.getFlag(MODULE_ID, "firearmAmmoState").current, 0);
  assert.equal(TestRoll.queuedTotals.length, 1);
});

test("firearm area fire activities continue native save workflow after spending loaded ammo", async () => {
  globalThis.ChatMessage.messages = [];
  const weapon = makeFirearmItem({
    name: "Automatic Rifle",
    typeValue: "firearmAdvanced",
    properties: {
      lchFirearmAmmunition: true,
      lchFirearmFireMode: true,
      lchFirearmAutomatic: true,
      lchFirearmReload: true
    },
    values: {
      ammunition: "Rifle",
      fireMode: "Automatic (4d8)",
      automaticDamage: "4d8",
      reload: "Magazine 24"
    },
    ammoState: {
      current: 12,
      capacity: 24,
      ammunition: "Rifle"
    }
  });
  const actor = makeActor([weapon]);
  const activity = {
    type: "save",
    actor,
    item: weapon,
    flags: {
      [MODULE_ID]: {
        automation: "firearm-automatic-fire"
      }
    },
    target: {
      template: {
        type: "cone",
        size: 45
      },
      affects: {
        type: "creature"
      },
      prompt: true
    }
  };
  const service = new CombatAttackService({});

  const result = await service.applyDnd5ePreUseActivity(activity, {}, {}, {});

  assert.equal(result, true);
  assert.equal(weapon.getFlag(MODULE_ID, "firearmAmmoState").current, 0);
  assert.equal(activity.target.template.type, "cone");
  assert.equal(activity.target.prompt, true);
  assert.equal(globalThis.ChatMessage.messages.some((message) => String(message.content ?? "").includes("4d8")), false);
});

test("firearm actor repair removes jam maintenance activities from weapons without misfire", async () => {
  const shotActivity = {
    _id: "shot",
    type: "attack",
    name: "Выстрел"
  };
  const automaticFireActivity = {
    _id: "automatic-fire",
    type: "utility",
    name: "Автоматический огонь",
    flags: {
      [MODULE_ID]: {
        automation: "firearm-automatic-fire"
      }
    }
  };
  const weapon = makeFirearmItem({
    name: "Автоматическая винтовка",
    typeValue: "firearmAdvanced",
    properties: {
      lchFirearmAmmunition: true,
      lchFirearmReload: true,
      lchFirearmAutomatic: true
    },
    values: {
      automaticDamage: "4d8",
      ammunition: "Винтовочный",
      reload: "Смена магазина 24"
    }
  });
  weapon.flags[MODULE_ID].gearId = "avtomaticheskaya-vintovka";
  weapon.system.damage = {
    base: {
      types: ["piercing"]
    }
  };
  weapon.system.activities = {
    [shotActivity._id]: shotActivity,
    lchClearBreech01: {
      _id: "lchClearBreech01",
      type: "utility",
      name: "Очистить затвор",
      flags: {
        [MODULE_ID]: {
          automation: "firearm-clear-jam"
        }
      }
    },
    [automaticFireActivity._id]: automaticFireActivity,
    lchMaintainGun01: {
      _id: "lchMaintainGun01",
      type: "utility",
      name: "Привести оружие в порядок",
      flags: {
        [MODULE_ID]: {
          automation: "firearm-maintain"
        }
      }
    }
  };
  const actor = makeActor([weapon]);
  const service = new CombatAttackService({
    repository: {
      model: {
        gearById: new Map([[
          "avtomaticheskaya-vintovka",
          {
            weapon: {
              properties: ["lchFirearmAutomatic"],
              lichWeaponPropertyValues: {
                automaticDamage: "4d8"
              }
            }
          }
        ]])
      }
    }
  });

  const result = await service.repairFirearmActivities(actor);

  assert.equal(result.updated, 1);
  assert.equal(result.removed, 2);
  assert.equal(result.upgraded, 2);
  assert.deepEqual(Object.keys(weapon.system.activities).sort(), ["automatic-fire", "lchUnloadGun0001", "shot"]);
  const repairedAutomaticFire = weapon.updateCalls.at(-1)["system.activities"][automaticFireActivity._id];
  assert.equal(repairedAutomaticFire.type, "save");
  assert.equal(repairedAutomaticFire.target.template.type, "cone");
  assert.equal(repairedAutomaticFire.target.template.size, 45);
  assert.equal(repairedAutomaticFire.target.prompt, true);
  assert.equal(repairedAutomaticFire.damage.onSave, "half");
  assert.equal(repairedAutomaticFire.damage.parts[0].number, 4);
  assert.equal(repairedAutomaticFire.damage.parts[0].denomination, 8);
  assert.deepEqual(repairedAutomaticFire.damage.parts[0].types, ["piercing"]);
  assert.deepEqual(weapon.updateCalls.at(-1)["system.activities"][shotActivity._id], shotActivity);
});

test("firearm activity repair writes plain source data for unchanged activity documents", async () => {
  const shotSource = {
    _id: "shot",
    type: "attack",
    name: "Выстрел",
    activation: {
      type: "action",
      value: 1
    },
    attack: {
      type: {
        value: "firearm"
      }
    }
  };
  const shotActivityDocument = {
    ...shotSource,
    id: "shot",
    _inferredSource: { stale: true },
    toObject() {
      return { ...shotSource };
    }
  };
  const weapon = makeFirearmItem({
    name: "Automatic Rifle",
    typeValue: "firearmAdvanced",
    properties: {
      lchFirearmAmmunition: true,
      lchFirearmReload: true,
      lchFirearmAutomatic: true,
      lchFirearmMisfire: true
    },
    values: {
      automaticDamage: "4d8",
      ammunition: "Rifle",
      reload: "Magazine 24"
    }
  });
  weapon.system.activities = new Map([
    ["shot", shotActivityDocument],
    ["lchClearBreech01", {
      _id: "lchClearBreech01",
      type: "utility",
      name: "Clear Breech",
      flags: {
        [MODULE_ID]: {
          automation: "firearm-clear-jam"
        }
      }
    }]
  ]);
  const actor = makeActor([weapon]);
  const service = new CombatAttackService({});

  await service.repairFirearmActivities(actor);

  const repairedShot = weapon.updateCalls.at(-1)["system.activities"].shot;
  assert.notEqual(repairedShot, shotActivityDocument);
  assert.deepEqual(repairedShot, shotSource);
  assert.equal("_inferredSource" in repairedShot, false);
});

test("firearm item repair removes stale jam maintenance activities from item sheets", async () => {
  const weapon = makeFirearmItem({
    name: "Automatic Rifle",
    typeValue: "firearmAdvanced",
    properties: {
      lchFirearmAutomatic: true,
      lchFirearmMisfire: true
    },
    values: {
      automaticDamage: "4d8"
    }
  });
  weapon.system.activities = {
    lchClearBreech01: {
      _id: "lchClearBreech01",
      type: "utility",
      name: "Clear Breech",
      flags: {
        [MODULE_ID]: {
          automation: "firearm-clear-jam"
        }
      }
    },
    lchMaintainGun01: {
      _id: "lchMaintainGun01",
      type: "utility",
      name: "Maintain Firearm",
      flags: {
        [MODULE_ID]: {
          automation: "firearm-maintain"
        }
      }
    }
  };
  const service = new CombatAttackService({});

  const result = await service.repairFirearmActivities(weapon);

  assert.equal(result.updated, 1);
  assert.equal(result.removed, 2);
  assert.deepEqual(weapon.updateCalls.at(-1), {
    "system.activities": {}
  });
});

test("saving firearm sheet proficiency and properties preserves authored attack damage without adding the prepared base", async () => {
  const base = { number: 2, denomination: 8, bonus: "", types: ["piercing"] };
  const extra = { ...base, bonus: "+1", types: ["fire"] };
  const service = new CombatAttackService({});

  for (const authoredParts of [[], [base], [extra]]) {
    const weapon = makeFirearmItem({
      name: "Мушкет",
      properties: { lchFirearmMisfire: true, lchFirearmReload: true },
      values: { misfire: 2, reload: "Перезарядка 1", ammunition: "Мушкетные" }
    });
    weapon.system.proficient = 1;
    let source = { _id: "shot", type: "attack", name: "Выстрел", damage: { includeBase: true, parts: authoredParts } };

    for (let save = 0; save < 2; save++) {
      weapon.system.activities = {
        shot: {
          ...source,
          toObject(useSource = true) {
            const data = structuredClone(source);
            if (!useSource) data.damage.parts.unshift(structuredClone(base));
            return data;
          }
        }
      };
      const result = await service.synchronizeFirearmPropertyState(weapon, {
        system: { proficient: 1, properties: ["lchFirearmMisfire", "lchFirearmReload"] }
      });
      assert.equal(result.updated, true);
      source = weapon.updateCalls.at(-1)["system.activities"].shot;
      assert.equal(source.damage.includeBase, true);
      assert.deepEqual(source.damage.parts, authoredParts);
      assert.equal(weapon.system.proficient, 1);
    }
  }
});

test("firearm activity repair preserves source damage when removing stale maintenance", async () => {
  const base = { number: 2, denomination: 8, bonus: "", types: ["piercing"] };
  const source = { _id: "shot", type: "attack", name: "Выстрел", damage: { includeBase: true, parts: [base] } };
  const weapon = makeFirearmItem({ properties: {}, values: {} });
  weapon.system.activities = {
    shot: {
      ...source,
      toObject(useSource = true) {
        const data = structuredClone(source);
        if (!useSource) data.damage.parts.unshift(structuredClone(base));
        return data;
      }
    },
    lchClearBreech01: { _id: "lchClearBreech01", type: "utility" }
  };

  const result = await new CombatAttackService({}).repairFirearmActivities(weapon);

  assert.equal(result.updated, 1);
  assert.equal(result.removed, 1);
  assert.deepEqual(weapon.updateCalls.at(-1)["system.activities"].shot, source);
});

test("changing only firearm proficiency does not rewrite activities", async () => {
  const weapon = makeFirearmItem();
  weapon.system.activities = { shot: { _id: "shot", type: "attack", damage: { includeBase: true, parts: [] } } };
  const result = await new CombatAttackService({}).synchronizeFirearmPropertyState(weapon, { system: { proficient: 1 } });
  assert.deepEqual(result, { updated: false });
  assert.equal(weapon.updateCalls.length, 0);
});

test("reordering unchanged firearm properties while setting proficiency preserves magazine, misfire, and jam", async () => {
  const original = ["lchFirearmWaterVulnerability", "two", "lchFirearmMisfire", "lchFirearmReload"];
  const weapon = makeFirearmItem({
    name: "Мушкет (1/1) (клин)",
    properties: new Set(original),
    values: { misfire: 2, reload: "Перезарядка 1", ammunition: "Мушкетные" },
    ammoState: { current: 1, capacity: 1, ammunition: "Мушкетные" },
    jammed: { value: true }
  });
  weapon._source = { system: { properties: original } };
  weapon.flags[MODULE_ID].firearmBaseMisfire = 2;
  weapon.flags[MODULE_ID].firearmMisfire = 5;
  const flags = structuredClone(weapon.flags);
  const changed = { system: { proficient: 1, properties: ["two", "lchFirearmMisfire", "lchFirearmReload", "lchFirearmWaterVulnerability"] } };
  const service = new CombatAttackService({});

  service.omitUnchangedFirearmPropertyOrder(weapon, changed);
  assert.deepEqual(changed, { system: { proficient: 1 } });
  assert.deepEqual(await service.synchronizeFirearmPropertyState(weapon, changed), { updated: false });
  assert.equal(weapon.name, "Мушкет (1/1) (клин)");
  assert.deepEqual(weapon.flags, flags);
  assert.equal(weapon.updateCalls.length, 0);
});

test("firearm property order normalization leaves actual changes and unsupported data intact", () => {
  const service = new CombatAttackService({});
  const weapon = makeFirearmItem();
  weapon._source = { system: { properties: ["two", "lchFirearmMisfire", "lchFirearmReload"] } };
  for (const properties of [["two", "lchFirearmMisfire"], ["two", "lchFirearmMisfire", "lchFirearmReload", "lgt"], ["two", "two", "lchFirearmMisfire"], { lchFirearmReload: false }]) {
    const changed = { system: { properties: structuredClone(properties) } };
    service.omitUnchangedFirearmPropertyOrder(weapon, changed);
    assert.deepEqual(changed.system.properties, properties);
  }
  const unknownSource = makeFirearmItem();
  const changed = { system: { properties: ["lchFirearmMisfire"] } };
  service.omitUnchangedFirearmPropertyOrder(unknownSource, changed);
  assert.deepEqual(changed.system.properties, ["lchFirearmMisfire"]);
});

test("dnd5e advancement preserves existing firearm properties and state", async t => {
  const previousHooks = globalThis.Hooks;
  const previousGame = globalThis.game;
  const hooks = new Map();
  globalThis.Hooks = { on(name, listener) { hooks.set(name, listener); } };
  globalThis.game = {};
  const properties = ["two", "lchFirearmMisfire", "lchFirearmReload"];
  const weapon = makeFirearmItem({
    name: "Мушкет (1/1) (клин)",
    properties: new Set(properties),
    values: { misfire: 2, reload: "Перезарядка 1", ammunition: "Мушкетные" },
    ammoState: { current: 1, capacity: 1, ammunition: "Мушкетные" },
    jammed: { value: true, threshold: 5, rollTotal: 3 }
  });
  weapon._source = { system: { properties } };
  weapon.flags[MODULE_ID].firearmBaseMisfire = 2;
  weapon.flags[MODULE_ID].firearmMisfire = 5;
  const options = { recursive: false, diff: false, isAdvancement: true };
  try {
    registerCombatHooks({ combatAttackService: new CombatAttackService({}) });
    await t.test("preUpdateItem retains the full property list", () => {
      const changes = { system: { properties: [...properties], proficient: 1 } };
      hooks.get("preUpdateItem")(weapon, changes, { recursive: false });
      assert.deepEqual(changes.system, { properties, proficient: 1 });
    });
    await t.test("preUpdateItem sends the existing sync guard to other clients", () => {
      const operation = { ...options, [MODULE_ID]: { existing: true } };
      hooks.get("preUpdateItem")(weapon, { system: { properties: [...properties] } }, operation);
      assert.deepEqual(operation[MODULE_ID], { existing: true, firearmPropertySync: true });
    });
    await t.test("updateItem preserves the charged, jammed firearm", async () => {
      const flags = structuredClone(weapon.flags);
      hooks.get("updateItem")(weapon, { system: { properties: [...properties] } }, options);
      await Promise.resolve();
      assert.deepEqual(weapon.flags, flags);
      assert.equal(weapon.name, "Мушкет (1/1) (клин)");
      assert.equal(weapon.updateCalls.length, 0);
    });
    await t.test("updateItem synchronizes property edits in other full replacements", async () => {
      const editedWeapon = makeFirearmItem({
        properties: new Set(["two"]),
        ammoState: { current: 1, capacity: 1, ammunition: "Мушкетные" }
      });
      hooks.get("updateItem")(editedWeapon, { system: { properties: ["two"] } }, { recursive: false });
      await Promise.resolve();
      assert.equal(editedWeapon.getFlag(MODULE_ID, "firearmAmmoState"), undefined);
      assert.equal(editedWeapon.updateCalls.length, 1);
    });
  } finally {
    globalThis.Hooks = previousHooks;
    globalThis.game = previousGame;
  }
});

test("removing Misfire clears its values, runtime state, suffix, and maintenance activities", async () => {
  const weapon = makeFirearmItem({
    name: "Аркебуза (1/1) (клин)",
    properties: { lchFirearmReload: true },
    values: { ammunition: "Мушкетные", reload: "Перезарядка 1", misfire: 4 },
    ammoState: { current: 1, capacity: 1, ammunition: "Мушкетные" },
    jammed: { value: true }
  });
  weapon.flags[MODULE_ID].firearmBaseMisfire = 4;
  weapon.flags[MODULE_ID].firearmMisfire = 7;
  weapon.system.activities = {
    shot: { _id: "shot", type: "attack", name: "Выстрел" },
    lchClearBreech01: {
      _id: "lchClearBreech01",
      flags: { [MODULE_ID]: { automation: "firearm-clear-jam" } }
    },
    lchMaintainGun01: {
      _id: "lchMaintainGun01",
      flags: { [MODULE_ID]: { automation: "firearm-maintain" } }
    }
  };

  const result = await new CombatAttackService({}).synchronizeFirearmPropertyState(
    weapon,
    { "system.properties.lchFirearmMisfire": false }
  );

  assert.equal(result.updated, true);
  assert.equal(weapon.name, "Аркебуза (1/1)");
  assert.equal(weapon.getFlag(MODULE_ID, "firearmBaseMisfire"), undefined);
  assert.equal(weapon.getFlag(MODULE_ID, "firearmMisfire"), undefined);
  assert.equal(weapon.getFlag(MODULE_ID, "firearmJammed"), undefined);
  assert.equal(weapon.getFlag(MODULE_ID, "lichWeaponPropertyValues").misfire, undefined);
  assert.deepEqual(Object.keys(weapon.system.activities), ["shot"]);
  assert.equal(weapon.updateCalls.length, 1);
  assert.deepEqual(weapon.updateOptions, {
    render: false,
    [MODULE_ID]: { firearmPropertySync: true }
  });
});

test("restoring Misfire rebuilds canonical flags and maintenance activities", async () => {
  const weapon = makeFirearmItem({ name: "Аркебуза", properties: { lchFirearmMisfire: true }, values: {} });
  weapon.flags[MODULE_ID].gearId = "arkebuza";
  weapon.system.activities = { shot: { _id: "shot", type: "attack", name: "Выстрел" } };
  const service = new CombatAttackService({
    repository: {
      model: {
        gearById: new Map([["arkebuza", {
          weapon: {
            properties: ["lchFirearmMisfire"],
            lichWeaponPropertyValues: { misfire: 4 }
          }
        }]])
      }
    }
  });

  await service.synchronizeFirearmPropertyState(
    weapon,
    { "system.properties.lchFirearmMisfire": true }
  );

  assert.equal(weapon.getFlag(MODULE_ID, "firearmBaseMisfire"), 4);
  assert.equal(weapon.getFlag(MODULE_ID, "firearmMisfire"), 4);
  assert.equal(weapon.getFlag(MODULE_ID, "firearmJammed"), undefined);
  assert.equal(weapon.getFlag(MODULE_ID, "lichWeaponPropertyValues").misfire, 4);
  assert.equal(weapon.system.activities.lchClearBreech01.flags[MODULE_ID].automation, "firearm-clear-jam");
  assert.equal(weapon.system.activities.lchMaintainGun01.flags[MODULE_ID].automation, "firearm-maintain");
});

test("a managed firearm does not misfire after its current Misfire property is removed", () => {
  TestRoll.queuedTotals = [1];
  const weapon = makeFirearmItem({ name: "Аркебуза", properties: {}, values: {} });
  weapon.flags[MODULE_ID].gearId = "arkebuza";
  const actor = makeActor([weapon]);
  const service = new CombatAttackService({
    repository: {
      model: {
        gearById: new Map([["arkebuza", {
          weapon: {
            properties: ["lchFirearmMisfire"],
            lichWeaponPropertyValues: { misfire: 4 }
          }
        }]])
      }
    }
  });

  service.applyDnd5ePostAttackRoll([{ total: 15 }], {
    subject: { id: "shot", type: "attack", actor, item: weapon }
  });

  assert.equal(weapon.getFlag(MODULE_ID, "firearmJammed"), undefined);
  assert.deepEqual(TestRoll.queuedTotals, [1]);
});

test("removing Reload clears its value, magazine state, suffix, and reload activity", async () => {
  const weapon = makeFirearmItem({
    name: "Аркебуза (0/1)",
    properties: { lchFirearmMisfire: true },
    values: { ammunition: "Мушкетные", reload: "Перезарядка 1", misfire: 4 },
    ammoState: { current: 0, capacity: 1, ammunition: "Мушкетные" }
  });
  weapon.system.activities = {
    shot: { _id: "shot", type: "attack", name: "Выстрел" },
    lchReloadGun0001: {
      _id: "lchReloadGun0001",
      flags: { [MODULE_ID]: { automation: "firearm-reload" } }
    }
  };

  await new CombatAttackService({}).synchronizeFirearmPropertyState(
    weapon,
    { "system.properties.lchFirearmReload": false }
  );

  assert.equal(weapon.name, "Аркебуза");
  assert.equal(weapon.getFlag(MODULE_ID, "firearmAmmoState"), undefined);
  assert.equal(weapon.getFlag(MODULE_ID, "lichWeaponPropertyValues").reload, undefined);
  assert.deepEqual(Object.keys(weapon.system.activities), ["shot"]);
});

test("restoring Reload rebuilds an empty canonical magazine and reload activity", async () => {
  const weapon = makeFirearmItem({ name: "Аркебуза", properties: { lchFirearmReload: true }, values: {} });
  weapon.flags[MODULE_ID].gearId = "arkebuza";
  weapon.system.activities = { shot: { _id: "shot", type: "attack", name: "Выстрел" } };
  const service = new CombatAttackService({
    repository: {
      model: {
        gearById: new Map([["arkebuza", {
          weapon: {
            properties: ["lchFirearmAmmunition", "lchFirearmReload"],
            lichWeaponPropertyValues: { ammunition: "Мушкетные", reload: "Перезарядка 1" }
          }
        }]])
      }
    }
  });

  await service.synchronizeFirearmPropertyState(
    weapon,
    { "system.properties.lchFirearmReload": true }
  );

  assert.deepEqual(weapon.getFlag(MODULE_ID, "firearmAmmoState"), {
    current: 0,
    capacity: 1,
    ammunition: "Мушкетные"
  });
  assert.equal(weapon.getFlag(MODULE_ID, "lichWeaponPropertyValues").reload, "Перезарядка 1");
  assert.equal(weapon.name, "Аркебуза (0/1)");
  assert.equal(weapon.system.activities.lchReloadGun0001.flags[MODULE_ID].automation, "firearm-reload");
  assert.equal(weapon.updateCalls.length, 1);
});

test("firearm pre-roll configuration leaves ammunition and misfire state untouched when the attack aborts", () => {
  TestRoll.queuedTotals = [2];
  TestRoll.messages = [];
  const weapon = makeFirearmItem({
    name: "Пистолет",
    properties: {
      lchFirearmAmmunition: true,
      lchFirearmReload: true,
      lchFirearmMisfire: true
    },
    values: {
      ammunition: "Пистолетные",
      reload: "Смена магазина 1",
      misfire: 3
    },
    ammoState: {
      current: 1,
      capacity: 1,
      ammunition: "Пистолетные"
    }
  });
  const activity = {
    id: "attack-1",
    type: "attack",
    actor: {
      id: "actor-a",
      name: "Стрелок",
      uuid: "Actor.actor-a"
    },
    item: weapon
  };
  const service = new CombatAttackService({});

  const result = service.applyDnd5eAttackRollConfig({ subject: activity }, {}, {});

  assert.equal(result, true);
  assert.equal(weapon.getFlag(MODULE_ID, "firearmAmmoState").current, 1);
  assert.equal(weapon.getFlag(MODULE_ID, "firearmJammed"), undefined);
  assert.equal(weapon.name, "Пистолет");
  assert.equal(TestRoll.queuedTotals.length, 1);
  assert.equal(TestRoll.messages.length, 0);
});

test("completed firearm attack spends ammunition and resolves its misfire after the attack roll", () => {
  TestRoll.queuedTotals = [2];
  TestRoll.messages = [];
  const weapon = makeFirearmItem({
    name: "Пистолет",
    properties: {
      lchFirearmAmmunition: true,
      lchFirearmReload: true,
      lchFirearmMisfire: true
    },
    values: {
      ammunition: "Пистолетные",
      reload: "Смена магазина 1",
      misfire: 3
    },
    ammoState: {
      current: 1,
      capacity: 1,
      ammunition: "Пистолетные"
    }
  });
  const actor = makeActor([weapon]);
  const activity = {
    id: "attack-1",
    type: "attack",
    actor,
    item: weapon
  };
  const service = new CombatAttackService({});

  const result = service.applyDnd5ePostAttackRoll([{ total: 17 }], { subject: activity });

  assert.equal(result, true);
  assert.equal(weapon.getFlag(MODULE_ID, "firearmAmmoState").current, 0);
  assert.equal(weapon.getFlag(MODULE_ID, "firearmJammed").value, true);
  assert.equal(weapon.getFlag(MODULE_ID, "firearmJammed").rollTotal, 2);
  assert.equal(weapon.name, "Пистолет (0/1) (клин)");
  assert.equal(TestRoll.messages.length, 1);
  assert.match(TestRoll.messages[0].messageData.flavor, /Осечка/u);
});

test("confirmed firearm attacks start weapon tuning while aborted rolls leave it waiting",async()=>{
  const priorTime=game.time;game.time={worldTime:100};
  try{
    const weapon=makeFirearmItem({name:"Musket"}),actor=makeActor([weapon]);
    const effect={flags:{[MODULE_ID]:{firearmTuning:{startedAt:null}}},update:async patch=>{effect.flags[MODULE_ID].firearmTuning=patch[`flags.${MODULE_ID}.firearmTuning`];}};
    weapon.effects={contents:[effect]};
    const activity={id:"attack",type:"attack",item:weapon,actor},config={subject:activity,rolls:[{parts:[],options:{}}]},service=new CombatAttackService({});
    service.applyDnd5eAttackRollConfig(config,{},{});
    assert.ok(config.rolls[0].parts.includes("1"));assert.equal(effect.flags[MODULE_ID].firearmTuning.startedAt,null);
    service.applyDnd5ePostAttackRoll([], {subject:activity});assert.equal(effect.flags[MODULE_ID].firearmTuning.startedAt,null);
    service.applyDnd5ePostAttackRoll([{total:15}], {subject:activity});
    await Promise.resolve();assert.equal(effect.flags[MODULE_ID].firearmTuning.startedAt,100);
  }finally{game.time=priorTime;}
});

test("firearm jams persist the base threshold, jam state and name through one Item write", () => {
  TestRoll.queuedTotals = [2];
  const weapon = makeFirearmItem({ name: "Пистолет" });
  const actor = makeActor([weapon]);
  const activity = {
    id: "attack-1",
    type: "attack",
    actor,
    item: weapon
  };
  const service = new CombatAttackService({});

  const result = service.applyDnd5ePostAttackRoll([{ total: 17 }], { subject: activity });

  assert.equal(result, true);
  assert.equal(weapon.setFlagCalls.length + weapon.updateCalls.length, 1);
  assert.equal(weapon.updateCalls[0].name, "Пистолет (клин)");
  assert.equal(weapon.updateCalls[0][`flags.${MODULE_ID}.firearmBaseMisfire`], 3);
  assert.deepEqual(
    {
      value: weapon.updateCalls[0][`flags.${MODULE_ID}.firearmJammed`].value,
      threshold: weapon.updateCalls[0][`flags.${MODULE_ID}.firearmJammed`].threshold,
      rollTotal: weapon.updateCalls[0][`flags.${MODULE_ID}.firearmJammed`].rollTotal
    },
    {
      value: true,
      threshold: 3,
      rollTotal: 2
    }
  );
});

test("arquebus attacks disable dnd5e ammunition selection so only reloading spends bullets", () => {
  const weapon = makeFirearmItem({
    name: "Аркебуза",
    properties: {
      lchFirearmAmmunition: true,
      lchFirearmReload: true
    },
    values: {
      ammunition: "Мушкетный",
      reload: "Перезарядка 1"
    },
    ammoState: {
      current: 1,
      capacity: 1,
      ammunition: "Мушкетный"
    }
  });
  const ammo = makeAmmoItem({
    id: "musket-ammo",
    name: "Мушкетный патрон",
    quantity: 98
  });
  const actor = makeActor([weapon, ammo]);
  const activity = {
    id: "firearmAttack",
    type: "attack",
    actor,
    item: weapon,
    attack: {
      type: {
        value: "firearm"
      }
    }
  };
  const config = {
    subject: activity,
    ammunition: ammo.id,
    rolls: [{
      options: {
        ammunition: ammo.id
      }
    }]
  };
  const dialog = {
    options: {
      ammunitionOptions: [{
        value: ammo.id,
        label: ammo.name
      }]
    }
  };
  const service = new CombatAttackService({});

  const result = service.applyDnd5eAttackRollConfig(config, dialog, {});

  assert.equal(result, true);
  assert.equal(config.ammunition, false);
  assert.equal(config.rolls[0].options.ammunition, false);
  assert.deepEqual(dialog.options.ammunitionOptions, []);
  assert.equal(ammo.system.quantity, 98);
  assert.equal(ammo.updateCalls.length, 0);
});

test("ordinary ammunition weapons clear invalid dnd5e ammunition selections before the attack roll", () => {
  const weapon = makeWeaponItem({
    id: "crossbow",
    name: "Crossbow",
    properties: new Set(["amm"])
  });
  weapon.system.type = { value: "simpleR", baseItem: "lightcrossbow" };
  weapon.system.ammunition = { type: "crossbowBolt" };
  const ammo = makeAmmoItem({
    id: "crossbow-bolts",
    name: "Crossbow Bolts",
    subtype: "crossbowBolt"
  });
  const actor = makeActor([weapon, ammo]);
  const activity = {
    id: "crossbowAttack",
    type: "attack",
    actor,
    item: weapon,
    attack: {
      type: {
        value: "ranged"
      }
    }
  };
  const config = {
    subject: activity,
    ammunition: "Ammunition",
    rolls: [{
      ammunition: "Ammunition",
      options: {
        ammunition: "Ammunition"
      }
    }]
  };
  const dialog = {
    options: {
      ammunitionOptions: [
        { value: "", label: "" },
        { value: "Ammunition", label: "Ammunition" },
        { value: ammo.id, label: "Crossbow Bolts (20)" }
      ]
    }
  };
  const service = new CombatAttackService({});

  const result = service.applyDnd5eAttackRollConfig(config, dialog, {});

  assert.equal(result, true);
  assert.equal(config.ammunition, "");
  assert.equal(config.rolls[0].ammunition, "");
  assert.equal(config.rolls[0].options.ammunition, "");
  assert.deepEqual(dialog.options.ammunitionOptions.map((option) => option.value), ["", ammo.id]);
  assert.equal(ammo.system.quantity, 30);
  assert.equal(ammo.updateCalls.length, 0);
});

test("Repeating Shot disables native ammunition selection and consumption for ordinary weapons", () => {
  const weapon = addRepeatingShotEffect(makeWeaponItem({
    id: "crossbow",
    name: "Crossbow",
    properties: new Set(["amm"]),
    lichWeaponPropertyValues: { rku: 1 }
  }));
  weapon.system.type = { value: "martialR", baseItem: "handcrossbow" };
  weapon.system.ammunition = { type: "crossbowBolt" };
  const ammo = makeAmmoItem({ id: "bolts", subtype: "crossbowBolt", quantity: 20 });
  const actor = makeActor([weapon, ammo]);
  const activity = {
    id: "crossbowAttack",
    type: "attack",
    actor,
    item: weapon,
    criticalThreshold: 20,
    attack: { type: { value: "ranged" } },
    consumption: {
      targets: [{ type: "itemUses", target: "charged-upgrade" }]
    }
  };
  const usageConfig = { consume: { resources: [0] }, hasConsumption: true };
  const messageConfig = { hasConsumption: true };
  const config = {
    subject: activity,
    ammunition: ammo.id,
    rolls: [{ ammunition: ammo.id, options: { ammunition: ammo.id } }]
  };
  const dialog = {
    options: { ammunitionOptions: [{ value: ammo.id, label: ammo.name }] }
  };
  const service = new CombatAttackService({});

  assert.equal(service.applyDnd5ePreUseActivity(activity, usageConfig, {}, messageConfig), true);
  assert.deepEqual(activity.consumption.targets, [{ type: "itemUses", target: "charged-upgrade" }]);
  assert.deepEqual(usageConfig.consume.resources, [0]);
  assert.equal(usageConfig.hasConsumption, true);
  assert.equal(messageConfig.hasConsumption, true);
  assert.equal(service.applyDnd5eAttackRollConfig(config, dialog, {}), true);
  assert.equal(config.ammunition, false);
  assert.equal(config.rolls[0].ammunition, false);
  assert.equal(config.rolls[0].options.ammunition, false);
  assert.equal(config.rolls[0].options.rebreyaRkuThreshold, 19);
  assert.deepEqual(dialog.options.ammunitionOptions, []);
  assert.equal(ammo.system.quantity, 20);
});

test("ordinary ammunition validation rejects incompatible and empty stacks but preserves matching ammunition", () => {
  const weapon = makeWeaponItem({
    id: "crossbow",
    name: "Crossbow",
    properties: new Set(["amm"])
  });
  weapon.system.type = { value: "martialR", baseItem: "handcrossbow" };
  weapon.system.ammunition = { type: "crossbowBolt" };
  const bolts = makeAmmoItem({ id: "bolts", subtype: "crossbowBolt", quantity: 20 });
  const emptyBolts = makeAmmoItem({ id: "empty-bolts", subtype: "crossbowBolt", quantity: 0 });
  const musketAmmo = makeAmmoItem({ id: "musket-ammo", subtype: "firearmBullet", quantity: 20 });
  const actor = makeActor([weapon, bolts, emptyBolts, musketAmmo]);
  const activity = {
    id: "crossbowAttack",
    type: "attack",
    actor,
    item: weapon,
    attack: { type: { value: "ranged" } }
  };
  const config = {
    subject: activity,
    ammunition: musketAmmo.id,
    rolls: [{ ammunition: emptyBolts.id, options: { ammunition: bolts.id } }]
  };
  const dialog = {
    options: {
      ammunitionOptions: [
        { value: "", label: "" },
        { value: bolts.id, label: bolts.name },
        { value: emptyBolts.id, label: emptyBolts.name },
        { value: musketAmmo.id, label: musketAmmo.name }
      ]
    }
  };
  const service = new CombatAttackService({});

  assert.equal(service.applyDnd5eAttackRollConfig(config, dialog, {}), true);
  assert.equal(config.ammunition, "");
  assert.equal(config.rolls[0].ammunition, "");
  assert.equal(config.rolls[0].options.ammunition, bolts.id);
  assert.deepEqual(dialog.options.ammunitionOptions.map((option) => option.value), ["", bolts.id]);
});

test("disabled Repeating Shot restores ordinary typed ammunition handling", () => {
  const weapon = addRepeatingShotEffect(makeWeaponItem({
    id: "crossbow",
    properties: new Set(["amm"])
  }), { disabled: true });
  weapon.system.type = { value: "martialR", baseItem: "handcrossbow" };
  weapon.system.ammunition = { type: "crossbowBolt" };
  const bolts = makeAmmoItem({ id: "bolts", subtype: "crossbowBolt", quantity: 20 });
  const actor = makeActor([weapon, bolts]);
  const activity = { id: "attack", type: "attack", actor, item: weapon };
  const config = {
    subject: activity,
    ammunition: bolts.id,
    rolls: [{ ammunition: bolts.id, options: { ammunition: bolts.id } }]
  };
  const dialog = { options: { ammunitionOptions: [{ value: bolts.id, label: bolts.name }] } };
  const service = new CombatAttackService({});

  assert.equal(service.applyDnd5eAttackRollConfig(config, dialog, {}), true);
  assert.equal(config.ammunition, bolts.id);
  assert.equal(config.rolls[0].ammunition, bolts.id);
  assert.equal(config.rolls[0].options.ammunition, bolts.id);
  assert.deepEqual(dialog.options.ammunitionOptions.map((option) => option.value), ["", bolts.id]);
});

for(const natural of [19,20])test(`a firearm jam forces the originating MIDI shot to miss before damage (natural=${natural})`,async()=>{
  const previous=globalThis.MidiQOL;TestRoll.queuedTotals=[1];TestRoll.messages=[];ChatMessage.messages=[];
  const weapon=makeFirearmItem({properties:{lchFirearmReload:true,lchFirearmMisfire:true},values:{reload:"Перезарядка 1",misfire:4},ammoState:{current:1,capacity:1}}),actor=makeActor([weapon]);
  const activity={id:"attack",uuid:actor.uuid+".Item."+weapon.id+".Activity.attack",type:"attack",actor,item:weapon,attack:{type:{value:"firearm"}}};
  const card={uuid:"ChatMessage.firearm",content:"<div>attack</div>",updates:[],update(patch){this.updates.push(patch);if(patch.content)this.content=patch.content;return this;}};
  const target={id:"target"},workflow={id:card.uuid,actor,activity,chatCard:card,targets:new Set([target]),hitTargets:new Set([target]),hitTargetsEC:new Set([target]),isFumble:false,isCritical:natural===20,displayAttackRoll:async()=>{},hitDisplayData:{target:{hitResult:"hit",hitString:"Hit",hitSymbol:"fa-check"}}};
  globalThis.MidiQOL={Workflow:{getWorkflow:id=>id===workflow.id?workflow:null}};
  const service=new CombatAttackService({}),config={subject:activity,workflow,rolls:[{options:{criticalSuccess:20,criticalFailure:1}}]};
  try{
    service.applyDnd5eAttackRollConfig(config,{},{});
    assert.equal(config.rolls[0].options.rebreyaFirearmWorkflowId,workflow.id);
    const roll={total:natural,options:config.rolls[0].options,d20:{options:{criticalSuccess:20,criticalFailure:1}},isCritical:natural===20,isFumble:false};workflow.attackRoll=roll;
    service.applyDnd5ePostAttackRoll([roll],{subject:activity});
    assert.equal(ChatMessage.messages.length+TestRoll.messages.length,0,"MIDI status belongs in its actual attack card");
    assert.match(card.content,/заклинено/u);
    await service.applyMidiFirearmMisfire(workflow);
    assert.equal(workflow.isFumble,true);assert.equal(workflow.isCritical,false);assert.equal(roll.total,natural);
    assert.equal(roll.d20.options.criticalFailure,20);assert.equal(roll.d20.options.criticalSuccess,21);
    await service.applyMidiFirearmMisfire(workflow,{afterHits:true});
    assert.equal(workflow.hitTargets.size,0);assert.equal(workflow.hitTargetsEC.size,0);assert.equal(workflow.hitDisplayData.target.hitResult,"miss");
    assert.equal(service.canRollFirearmDamage(workflow),false);assert.equal(weapon.getFlag(MODULE_ID,"firearmAmmoState").current,0);
  }finally{globalThis.MidiQOL=previous;}
});

test("firearm damage guard leaves unrelated successful workflows alone",()=>{
  assert.equal(new CombatAttackService({}).canRollFirearmDamage({attackRoll:{options:{}}}),true);
});

test("per-shot snapshots replace stale fields under native recursive JSON flag updates",async()=>{
  const merge=(a,b)=>{const out=structuredClone(a??{});for(const[k,v]of Object.entries(b)){out[k]=v&&typeof v==='object'&&!Array.isArray(v)?merge(out[k],v):v;}return out;};
  const path=`flags.${MODULE_ID}.firearmMisfire`,card={flags:{[MODULE_ID]:{keep:'authored',firearmMisfire:{stalePrevious:true,midiOriginal:{critical:{natural:false,forced:false,suppressed:false,override:false}}}}},async update(patch){
    this.patch=patch;
    for(const[k,v]of Object.entries(patch)){
      if(k===`flags.${MODULE_ID}.-=firearmMisfire`)delete this.flags[MODULE_ID].firearmMisfire;
      else if(k===path)this.flags[MODULE_ID].firearmMisfire=merge(this.flags[MODULE_ID].firearmMisfire,JSON.parse(JSON.stringify(v)));
      else if(k===`flags.${MODULE_ID}.==firearmMisfire`)this.flags[MODULE_ID].firearmMisfire=JSON.parse(JSON.stringify(v));
    }
  }};
  const state={actorUuid:"Actor.original",weaponId:"original",jammedAt:"shot",jammed:true,cancelled:false,rollOptions:{criticalSuccess:20,criticalFailure:1},dieOptions:{criticalSuccess:20,criticalFailure:1}},workflow={chatCard:card,rebreyaFirearmMisfire:state,attackRoll:{options:{},d20:{options:{}}},isCritical:true,isFumble:false,
    attackRollModifierTracker:{critical:{get:{natural:true,forced:false,suppressed:false,override:undefined}},fumble:{get:{natural:false,forced:false,suppressed:false,override:undefined}}}};
  await new CombatAttackService({}).applyMidiFirearmMisfire(workflow);
  const saved=card.flags[MODULE_ID].firearmMisfire;
  assert.ok(card.patch[`flags.${MODULE_ID}.==firearmMisfire`],"use native forced replacement rather than deleting and writing the same key");
  assert.equal(saved.actorUuid,"Actor.original");assert.equal(saved.weaponId,"original");assert.equal(saved.jammed,true);
  assert.equal(saved.stalePrevious,undefined);assert.equal(saved.midiOriginal.critical.override,undefined);assert.equal(saved.midiOriginal.critical.natural,true);assert.equal(card.flags[MODULE_ID].keep,'authored');
});

test("initialization binds actions to chat cards that were rendered before actors were ready",async()=>{
  const previous={document:globalThis.document,messages:game.messages},root={dataset:{messageId:"old-card"}},message={id:"old-card"};
  globalThis.document={querySelectorAll:()=>[root]};game.messages=new Map([[message.id,message]]);
  const calls=[],service=new CombatAttackService({});service.renderFirearmChatActions=(m,r)=>calls.push([m,r]);
  try{await service.initialize();assert.deepEqual(calls,[[message,root]]);}
  finally{globalThis.document=previous.document;game.messages=previous.messages;}
});

for(const [natural,existingDamage,restored] of [[1,false],[19,false],[20,false],[19,true],[19,false,true]])test(`cancelling a shot misfire restores its original attack without spending again (natural=${natural}, existingDamage=${existingDamage}, restored=${Boolean(restored)})`,async()=>{
  const previous={midi:globalThis.MidiQOL,fromUuidSync:globalThis.fromUuidSync};TestRoll.queuedTotals=[1];
  const weapon=makeFirearmItem({name:"Аркебуза",properties:{lchFirearmReload:true,lchFirearmMisfire:true},values:{reload:"Перезарядка 1",misfire:4},ammoState:{current:1,capacity:1}}),actor=makeActor([weapon]);actor.isOwner=true;
  const activity={uuid:actor.uuid+".Item."+weapon.id+".Activity.attack",type:"attack",actor,item:weapon,attack:{type:{value:"firearm"}}};
  const card={uuid:"ChatMessage.cancel",author:{id:game.user.id},content:"<div>attack</div>",flags:{},snapshotUpdates:[],getFlag(s,k){return this.flags[s]?.[k];},async update(patch){if(Object.hasOwn(patch,`flags.${MODULE_ID}.==firearmMisfire`))this.snapshotUpdates.push(patch);for(const [k,v] of Object.entries(patch))foundry.utils.setProperty(this,k,v);return this;}};
  const target={id:"target"},workflow={id:card.uuid,actor,activity,chatCard:card,isFumble:natural===1,isCritical:natural===20,hitTargets:new Set(),hitTargetsEC:new Set(),targets:new Set([target]),shouldRollDamage:true,
    async checkHits(){this.hitTargets=new Set(natural>=15?[target]:[]);},async displayAttackRoll(){},async displayHits(){},async callMidiHooks(){},
    damageRolls:existingDamage?[{total:12}]:[],postAttackRollState(){},WorkflowState_ConfirmRoll(){},async performState(stage,options){this.resumed=(this.resumed??0)+1;this.resumeStage=stage;this.resumeOptions=options;}};
  globalThis.MidiQOL={Workflow:{getWorkflow:id=>id===workflow.id?workflow:null}};globalThis.fromUuidSync=id=>id===actor.uuid?actor:null;
  const service=new CombatAttackService({}),config={subject:activity,workflow,rolls:[{options:{criticalFailure:1,criticalSuccess:20}}]};
  try{
    service.applyDnd5eAttackRollConfig(config,{},{});const roll={total:natural,options:config.rolls[0].options,d20:{options:{criticalFailure:1,criticalSuccess:20}},isFumble:natural===1,isCritical:natural===20};workflow.attackRoll=roll;
    service.applyDnd5ePostAttackRoll([roll],{subject:activity});await service.applyMidiFirearmMisfire(workflow);await new Promise(resolve=>setImmediate(resolve));
    if(restored){
      // MIDI lazily loads persisted isFumble on its first getter call. This must
      // happen before restoring the pre-misfire tracker state.
      let loaded=false,fumble=true,critical=false;
      Object.defineProperty(workflow,'isFumble',{get(){if(!loaded){fumble=true;loaded=true;}return fumble;},set(v){fumble=v;loaded=true;}});
      Object.defineProperty(workflow,'isCritical',{get(){return critical;},set(v){critical=v;}});
      workflow.attackRollModifierTracker={critical:{restore(s){critical=s.natural;}},fumble:{restore(s){fumble=s.natural;}}};
      const saved=card.getFlag(MODULE_ID,'firearmMisfire');saved.midiOriginal.critical={natural:false};saved.midiOriginal.fumble={natural:false};workflow.persistFields=()=>{};
    }
    const before=weapon.getFlag(MODULE_ID,"firearmAmmoState").current;
    const result=await service.cancelFirearmMisfire(card);
    assert.equal(result.success,true);assert.equal(weapon.getFlag(MODULE_ID,"firearmJammed"),undefined);
    assert.equal(weapon.getFlag(MODULE_ID,"firearmAmmoState").current,before);assert.equal(weapon.getFlag(MODULE_ID,"firearmMisfire"),undefined);
    assert.equal(roll.total,natural);assert.equal(roll.d20.options.criticalFailure,1);assert.equal(roll.d20.options.criticalSuccess,20);
    assert.equal(workflow.isFumble,natural===1);assert.equal(workflow.isCritical,natural===20);assert.equal(workflow.hitTargets.size,natural>=15?1:0);
    assert.equal(card.getFlag(MODULE_ID,"firearmMisfire").cancelled,true);assert.match(card.content,/осечка отменена/u);
    assert.equal(card.snapshotUpdates.length,3,"sync, preCheck and cancel must all use native forced replacement");
    assert.equal(service.canRollFirearmDamage(workflow),true);
    if(existingDamage){assert.equal(workflow.resumeStage,workflow.WorkflowState_ConfirmRoll);assert.equal(workflow.resumeOptions.damageRoll,workflow.damageRolls[0]);}
    const resumed=workflow.resumed;await service.cancelFirearmMisfire(card);assert.equal(workflow.resumed,resumed);
  }finally{globalThis.MidiQOL=previous.midi;globalThis.fromUuidSync=previous.fromUuidSync;}
});

test("cancellation does not remove a later weapon jam or increase its misfire threshold",async()=>{
  const previous=globalThis.fromUuidSync;
  const weapon=makeFirearmItem({name:"Аркебуза (клин)",jammed:{value:true,jammedAt:"later"},ammoState:{current:0,capacity:1}}),actor=makeActor([weapon]);actor.isOwner=true;weapon.flags[MODULE_ID].firearmMisfire=8;
  const state={actorUuid:actor.uuid,weaponId:weapon.id,jammed:true,cancelled:false,jammedAt:"earlier"};
  const message={author:{id:game.user.id},flags:{[MODULE_ID]:{firearmMisfire:state,firearmChatNotes:["Осечка 4, d20 = 2 (заклинено)"]}},content:"<div>attack</div>",getFlag(s,k){return this.flags[s]?.[k];},async update(patch){for(const [k,v] of Object.entries(patch))foundry.utils.setProperty(this,k,v);}};
  globalThis.fromUuidSync=()=>actor;
  try{await new CombatAttackService({}).cancelFirearmMisfire(message);assert.equal(weapon.getFlag(MODULE_ID,"firearmJammed").jammedAt,"later");assert.equal(weapon.getFlag(MODULE_ID,"firearmMisfire"),8);assert.equal(weapon.getFlag(MODULE_ID,"firearmAmmoState").current,0);}
  finally{globalThis.fromUuidSync=previous;}
});

test("cancellation requires the attack author or GM and native actor/message rights",async()=>{
  const previous={fromUuidSync:globalThis.fromUuidSync,isGM:game.user.isGM};
  const weapon=makeFirearmItem({jammed:{value:true,jammedAt:"original"}}),actor=makeActor([weapon]);actor.isOwner=true;
  const state={actorUuid:actor.uuid,weaponId:weapon.id,jammed:true,cancelled:false,jammedAt:"original"},message={author:{id:"other"},flags:{[MODULE_ID]:{firearmMisfire:state}},canUserModify:()=>true};
  globalThis.fromUuidSync=()=>actor;game.user.isGM=false;const service=new CombatAttackService({});
  try{
    await assert.rejects(service.cancelFirearmMisfire(message),/Нет прав/u);
    message.author.id=game.user.id;actor.isOwner=false;await assert.rejects(service.cancelFirearmMisfire(message),/Нет прав/u);
    actor.isOwner=true;message.canUserModify=()=>false;await assert.rejects(service.cancelFirearmMisfire(message),/Нет прав/u);
    assert.equal(state.cancelled,false);assert.equal(weapon.getFlag(MODULE_ID,"firearmJammed").jammedAt,"original");
  }finally{globalThis.fromUuidSync=previous.fromUuidSync;game.user.isGM=previous.isGM;}
});

test("an older fallback cannot cancel a newer successful shot in the reused MIDI card",async()=>{
  const previous={fromUuidSync:globalThis.fromUuidSync,midi:globalThis.MidiQOL};
  const weapon=makeFirearmItem(),actor=makeActor([weapon]);actor.isOwner=true;
  const old={actorUuid:actor.uuid,weaponId:weapon.id,jammed:true,cancelled:false,jammedAt:"old",workflowId:"ChatMessage.reused"};
  const source={author:{id:game.user.id},flags:{[MODULE_ID]:{firearmMisfire:old}},async update(){throw Error("Unexpected write to stale card");}};
  globalThis.fromUuidSync=()=>actor;globalThis.MidiQOL={Workflow:{getWorkflow:()=>({attackRoll:{},chatCard:{getFlag:()=>({...old,jammed:false,jammedAt:null})}})}};
  try{await assert.rejects(new CombatAttackService({}).cancelFirearmMisfire(source),/другой выстрел/u);}
  finally{globalThis.fromUuidSync=previous.fromUuidSync;globalThis.MidiQOL=previous.midi;}
});

test("misfire chat action opens once for its author or GM and is hidden after cancellation",async()=>{
  const previous={fromUuidSync:globalThis.fromUuidSync,document:globalThis.document,isGM:game.user.isGM};
  const weapon=makeFirearmItem(),actor=makeActor([weapon]);actor.isOwner=true;const buttons=[];
  const root={querySelector(selector){if(selector.startsWith('.rm-firearm-'))return buttons.find(b=>'.'+b.className===selector)??null;return {append(b){buttons.push(b);}};}};
  globalThis.document={createElement(){const b=new EventTarget();b.remove=()=>buttons.splice(buttons.indexOf(b),1);return b;}};globalThis.fromUuidSync=()=>actor;
  const state={actorUuid:actor.uuid,weaponId:weapon.id,jammed:true,cancelled:false},message={author:{id:game.user.id},flags:{[MODULE_ID]:{firearmMisfire:state}}},service=new CombatAttackService({});let clicks=0;
  service.cancelFirearmMisfire=async m=>{assert.equal(m,message);clicks++;};
  try{
    game.user.isGM=false;service.renderFirearmChatActions(message,root);service.renderFirearmChatActions(message,root);assert.equal(buttons.length,1);assert.equal(buttons[0].textContent,"Отменить осечку");
    buttons[0].dispatchEvent(new Event('click'));await new Promise(resolve=>setImmediate(resolve));assert.equal(clicks,1);
    message.author.id="other";service.renderFirearmChatActions(message,root);assert.equal(buttons.length,0);
    game.user.isGM=true;service.renderFirearmChatActions(message,root);assert.equal(buttons.length,1);
    state.workflowId="ChatMessage.expired";service.renderFirearmChatActions(message,root);assert.equal(buttons[0].disabled,true);
    state.cancelled=true;service.renderFirearmChatActions(message,root);assert.equal(buttons.length,0);
  }finally{globalThis.fromUuidSync=previous.fromUuidSync;globalThis.document=previous.document;game.user.isGM=previous.isGM;}
});

test("native damage is blocked only for an active misfire on the originating shot",()=>{
  const previous=game.messages,state={jammed:true,cancelled:false};game.messages=new Map([["jam-card",{flags:{[MODULE_ID]:{firearmMisfire:state}}}]]);
  const service=new CombatAttackService({}),config={event:{target:{closest:()=>({dataset:{messageId:"jam-card"}})}}};
  try{assert.equal(service.applyDnd5eDamageRollConfig(config,{},{}),false);state.cancelled=true;assert.equal(service.applyDnd5eDamageRollConfig(config,{},{}),true);}
  finally{game.messages=previous;}
});

for(const jammed of [false,true])test(`last firearm round publishes one styled status with misfire outcome (jammed=${jammed})`,()=>{
  TestRoll.queuedTotals=[jammed?1:13];TestRoll.messages=[];ChatMessage.messages=[];
  const weapon=makeFirearmItem({name:'Аркебуза <img src=x onerror="bad()">',properties:{lchFirearmReload:true,lchFirearmMisfire:true},values:{reload:"Перезарядка 1",misfire:4},ammoState:{current:1,capacity:1}}),actor=makeActor([weapon]);
  new CombatAttackService({}).applyDnd5ePostAttackRoll([{total:15}],{subject:{type:"attack",actor,item:weapon}});
  const messages=[...ChatMessage.messages,...TestRoll.messages.map(m=>m.messageData)];
  assert.equal(messages.length,1,"one shot must not emit separate empty-magazine and misfire messages");
  assert.match(messages[0].content,/data-rebreya-firearm-chat-notes/u);assert.match(messages[0].content,/магазин пуст/iu);
  assert.match(messages[0].content,jammed?/заклинено/u:/без осечки/u);assert.match(messages[0].content,/&lt;img/u);assert.doesNotMatch(messages[0].content,/<img\b/u);
  assert.equal(TestRoll.messages[0].formula,"1d20");assert.equal(TestRoll.queuedTotals.length,0);
  assert.match(messages[0].content,jammed?/fa-triangle-exclamation/u:/fa-crosshairs/u);
  assert.match(messages[0].content,/rm-firearm-reload-icon/u);
  assert.deepEqual(messages[0].flags?.[MODULE_ID]?.firearmReload,{actorUuid:actor.uuid,weaponId:weapon.id});
  assert.equal(weapon.getFlag(MODULE_ID,"firearmAmmoState").current,0);assert.equal(Boolean(weapon.getFlag(MODULE_ID,"firearmJammed")?.value),jammed);
});

test("last round without a misfire property still produces one styled empty-magazine notice and no die",()=>{
  TestRoll.queuedTotals=[];TestRoll.messages=[];ChatMessage.messages=[];
  const weapon=makeFirearmItem({properties:{lchFirearmReload:true},values:{reload:"Перезарядка 1"},ammoState:{current:1,capacity:1}}),actor=makeActor([weapon]);
  new CombatAttackService({}).applyDnd5ePostAttackRoll([{total:15}],{subject:{type:"attack",actor,item:weapon}});
  assert.equal(ChatMessage.messages.length,1);assert.match(ChatMessage.messages[0].content,/data-rebreya-firearm-chat-notes/u);
  assert.match(ChatMessage.messages[0].content,/магазин пуст/iu);assert.doesNotMatch(ChatMessage.messages[0].content,/d20/u);assert.equal(TestRoll.messages.length,0);
  assert.deepEqual(ChatMessage.messages[0].whisper,[game.user.id]);
});

test("empty-magazine hint is visible only to the attack author and an empty-only block is hidden for others",()=>{
  const ownerRow={hidden:true},publicRow={hidden:false},cards=[{querySelectorAll:()=>[publicRow,ownerRow]},{querySelectorAll:()=>[ownerRow]}];
  const root={querySelector:()=>null,querySelectorAll:selector=>selector==="[data-rebreya-firearm-owner-only]"?[ownerRow]:cards};
  const service=new CombatAttackService({}),message={author:{id:game.user.id}};
  service.renderFirearmChatActions(message,root);assert.equal(ownerRow.hidden,false);assert.equal(cards[0].hidden,false);assert.equal(cards[1].hidden,false);
  message.author.id="other-user";service.renderFirearmChatActions(message,root);assert.equal(ownerRow.hidden,true);assert.equal(cards[0].hidden,false);assert.equal(cards[1].hidden,true);
});

test("jammed last-round status stays in its private originating card in one update",()=>{
  TestRoll.queuedTotals=[1];TestRoll.messages=[];ChatMessage.messages=[];
  const weapon=makeFirearmItem({properties:{lchFirearmReload:true,lchFirearmMisfire:true},values:{reload:"Перезарядка 1",misfire:4},ammoState:{current:1,capacity:1}}),actor=makeActor([weapon]);
  const card={content:"<div>private attack</div>",whisper:["gm"],blind:true,updates:[],update(patch){this.updates.push(patch);this.content=patch.content??this.content;}};
  new CombatAttackService({}).applyDnd5ePostAttackRoll([{total:15,parent:card}],{subject:{type:"attack",actor,item:weapon}});
  assert.equal(TestRoll.messages.length+ChatMessage.messages.length,0);assert.equal(card.updates.length,1);
  assert.match(card.content,/заклинено/u);assert.match(card.content,/магазин пуст/iu);assert.equal((card.content.match(/data-rebreya-firearm-chat-notes=/gu)??[]).length,1);
  assert.deepEqual(card.updates[0][`flags.${MODULE_ID}.firearmReload`],{actorUuid:actor.uuid,weaponId:weapon.id});
});

test("chat reload action is local to the attack author, checks ownership, and opens one existing editor",async()=>{
  const previous={document:globalThis.document,fromUuidSync:globalThis.fromUuidSync};
  const weapon=makeFirearmItem(),actor=makeActor([weapon]);actor.isOwner=true;
  const buttons=[],host={append(button){buttons.push(button);}};
  const root={querySelector(selector){return selector===".rm-firearm-reload"?buttons[0]??null:host;}};
  globalThis.document={createElement(){const b=new EventTarget();b.remove=()=>buttons.splice(buttons.indexOf(b),1);return b;}};
  globalThis.fromUuidSync=uuid=>uuid===actor.uuid?actor:null;
  const message={author:{id:game.user.id},flags:{[MODULE_ID]:{firearmReload:{actorUuid:actor.uuid,weaponId:weapon.id}}}},service=new CombatAttackService({});
  let opened=0;service.openMagazineEditor=async(a,w)=>{assert.equal(a,actor);assert.equal(w,weapon);opened++;};
  try{
    service.renderFirearmChatActions(message,root);service.renderFirearmChatActions(message,root);
    assert.equal(buttons.length,1);assert.equal(buttons[0].textContent,"Перезарядить");
    buttons[0].dispatchEvent(new Event("click"));await new Promise(resolve=>setImmediate(resolve));assert.equal(opened,1);assert.equal(actor.embeddedDocumentUpdateCalls.length,0);
    message.author.id="other-user";service.renderFirearmChatActions(message,root);assert.equal(buttons.length,0);
    message.author.id=game.user.id;actor.isOwner=false;service.renderFirearmChatActions(message,root);assert.equal(buttons.length,0);
    actor.isOwner=true;message.flags[MODULE_ID].firearmReload.weaponId="deleted";service.renderFirearmChatActions(message,root);assert.equal(buttons.length,0);
  }finally{globalThis.document=previous.document;globalThis.fromUuidSync=previous.fromUuidSync;}
});

test("firearm attack roll notes ammo and misfire in the originating attack card", () => {
  TestRoll.queuedTotals = [13];
  TestRoll.messages = [];
  globalThis.ChatMessage.messages = [];
  const cardMessage = {
    id: "card-a",
    content: `
      <div class="chat-card activation-card">
        <div class="card-buttons"><button type="button" data-action="rollAttack">Attack</button></div>
        <ul class="card-footer pills unlist"></ul>
      </div>
    `,
    updateCalls: [],
    update(update = {}) {
      this.updateCalls.push(update);
      if (typeof update.content === "string") {
        this.content = update.content;
      }
      return this;
    }
  };
  globalThis.game.messages = new Map([["card-a", cardMessage]]);
  const weapon = makeFirearmItem({
    name: "Musket",
    properties: {
      lchFirearmAmmunition: true,
      lchFirearmReload: true,
      lchFirearmMisfire: true
    },
    values: {
      ammunition: "Musket",
      reload: "Reload 1",
      misfire: 2
    },
    ammoState: {
      current: 1,
      capacity: 1,
      ammunition: "Musket"
    }
  });
  const actor = makeActor([weapon]);
  const activity = {
    id: "attack-1",
    type: "attack",
    actor,
    item: weapon,
    attack: {
      type: {
        value: "firearm"
      }
    }
  };
  const service = new CombatAttackService({});

  const result = service.applyDnd5ePostAttackRoll([{ total: 17, parent: cardMessage }], { subject: activity });

  assert.equal(result, true);
  assert.equal(weapon.getFlag(MODULE_ID, "firearmAmmoState").current, 0);
  assert.equal(globalThis.ChatMessage.messages.length, 0);
  assert.equal(TestRoll.messages.length, 0);
  assert.equal(cardMessage.updateCalls.length, 1);
  assert.match(cardMessage.content, /data-rebreya-firearm-chat-notes/u);
  assert.match(cardMessage.content, /Musket \(0\/1\)/u);
  assert.match(cardMessage.content, /d20 = 13/u);
});

test("successful misfire check remains visible when the attack roll has no parent message", () => {
  TestRoll.queuedTotals = [13];
  TestRoll.messages = [];
  const weapon = makeFirearmItem({ name: "Musket", properties: { lchFirearmMisfire: true }, values: { misfire: 3 } });
  const actor = makeActor([weapon]);
  const activity = { id: "attack", type: "attack", actor, item: weapon };
  new CombatAttackService({}).applyDnd5ePostAttackRoll([{ total: 15 }], { subject: activity });
  assert.equal(TestRoll.messages.length, 1);
  assert.match(TestRoll.messages[0].messageData.flavor, /осечки 3/iu);
});

test("successful misfire check remains visible when the roll parent cannot be updated", () => {
  TestRoll.queuedTotals = [13];
  TestRoll.messages = [];
  const weapon = makeFirearmItem({ name: "Musket", properties: { lchFirearmMisfire: true }, values: { misfire: 3 } });
  const actor = makeActor([weapon]);
  new CombatAttackService({}).applyDnd5ePostAttackRoll([{ total: 15, parent: {} }], { subject: { type: "attack", actor, item: weapon } });
  assert.equal(TestRoll.messages.length, 1);
});
for(const lastRound of [false,true])test(`a rejected attack-card update publishes the misfire result as a private fallback (lastRound=${lastRound})`,async()=>{
  TestRoll.queuedTotals=[13];globalThis.ChatMessage.messages=[];
  const weapon=makeFirearmItem({name:"Musket",properties:{lchFirearmMisfire:true,...(lastRound?{lchFirearmReload:true}:{})},values:{misfire:3,...(lastRound?{reload:"Перезарядка 1"}:{})},...(lastRound?{ammoState:{current:1,capacity:1}}:{})}),actor=makeActor([weapon]);
  const card={content:"<div>attack</div>",speaker:{actor:actor.id},whisper:["gm"],blind:true,update:async()=>{throw Error("no access");}};
  new CombatAttackService({}).applyDnd5ePostAttackRoll([{total:15,parent:card}],{subject:{type:"attack",actor,item:weapon}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(globalThis.ChatMessage.messages.at(-1).content,/d20 = 13/u);
  assert.deepEqual(globalThis.ChatMessage.messages.at(-1).whisper,["gm"]);assert.equal(globalThis.ChatMessage.messages.at(-1).blind,true);
  if(lastRound)assert.deepEqual(ChatMessage.messages.at(-1).flags?.[MODULE_ID]?.firearmReload,{actorUuid:actor.uuid,weaponId:weapon.id});
});

test("already jammed firearms cannot be used for attack activities", async () => {
  const warnings = [];
  const previousWarn = globalThis.ui.notifications.warn;
  globalThis.ui.notifications.warn = (message) => warnings.push(message);
  try {
    const weapon = makeFirearmItem({
      jammed: {
        value: true,
        threshold: 3,
        rollTotal: 2
      }
    });
    const activity = {
      id: "attack-1",
      type: "attack",
      actor: {
        id: "actor-a",
        name: "Стрелок",
        uuid: "Actor.actor-a"
      },
      item: weapon
    };
    const service = new CombatAttackService({});

    const result = service.applyDnd5ePreUseActivity(activity);

    assert.equal(result, false);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /заклинено/u);
  }
  finally {
    globalThis.ui.notifications.warn = previousWarn;
  }
});

test("clearing firearm jam removes jam suffix and raises current misfire by one", async () => {
  const weapon = makeFirearmItem({
    name: "Мушкет (клин)",
    jammed: {
      value: true,
      threshold: 3,
      rollTotal: 2
    }
  });
  const service = new CombatAttackService({});

  const result = await service.clearFirearmJam(weapon);

  assert.equal(result.isJammed, false);
  assert.equal(result.previousMisfire, 3);
  assert.equal(result.currentMisfire, 4);
  assert.equal(weapon.name, "Мушкет");
  assert.equal(weapon.getFlag(MODULE_ID, "firearmJammed"), undefined);
  assert.equal(weapon.getFlag(MODULE_ID, "firearmMisfire"), 4);
});

test("clearing firearm jam caps current misfire at ten", async () => {
  const weapon = makeFirearmItem({
    name: "Мушкет (клин)",
    values: { misfire: 9 },
    jammed: {
      value: true,
      threshold: 9,
      rollTotal: 3
    }
  });
  const service = new CombatAttackService({});

  await service.clearFirearmJam(weapon);
  await service.clearFirearmJam(weapon);

  assert.equal(weapon.getFlag(MODULE_ID, "firearmMisfire"), 10);
});

test("maintaining firearm restores base misfire after successful tinker check", async () => {
  const weapon = makeFirearmItem({
    name: "Мушкет",
    values: { misfire: 3 }
  });
  weapon.flags[MODULE_ID].firearmMisfire = 6;
  weapon.flags[MODULE_ID].firearmBaseMisfire = 3;
  const service = new CombatAttackService({});

  const result = await service.maintainFirearm(weapon, null, {
    firearmMaintenanceTotal: 16
  });

  assert.equal(result.success, true);
  assert.equal(result.dc, 16);
  assert.equal(result.currentMisfire, 3);
  assert.equal(weapon.getFlag(MODULE_ID, "firearmMisfire"), undefined);
  assert.equal(weapon.getFlag(MODULE_ID, "firearmBaseMisfire"), undefined);
});

test("maintaining firearm rolls tinker tools with the better dex or int ability", async () => {
  const weapon = makeFirearmItem({
    name: "Мушкет",
    values: { misfire: 4 }
  });
  weapon.flags[MODULE_ID].firearmMisfire = 5;
  const calls = [];
  const actor = new class extends Actor {
    constructor() {
      super();
      this.system = {
        abilities: {
          dex: { mod: 1 },
          int: { mod: 4 }
        }
      };
    }

    async rollToolCheck(config = {}, dialog = {}, message = {}) {
      calls.push({ config, dialog, message });
      if (!config || typeof config !== "object" || typeof config.tool !== "string") {
        throw new Error("Expected dnd5e rollToolCheck config object.");
      }
      return [{ total: 20 }];
    }
  }();
  weapon.actor = actor;
  const service = new CombatAttackService({});
  const previousConfig = globalThis.CONFIG;
  globalThis.CONFIG = {
    DND5E: {
      tools: { tinker: {} },
      vehicleTypes: {}
    }
  };

  try {
    const result = await service.maintainFirearm(weapon);

    assert.equal(result.success, true);
    assert.equal(calls[0].config.tool, "tinker");
    assert.equal(calls[0].config.ability, "int");
    assert.equal(calls[0].config.dc, 15);
  }
  finally {
    globalThis.CONFIG = previousConfig;
  }
});

test("firearm attacks spend loaded ammunition and mark an empty magazine in the weapon name", async () => {
  TestRoll.queuedTotals = [15];
  TestRoll.messages = [];
  globalThis.ChatMessage.messages = [];
  const weapon = makeFirearmItem({
    name: "Пистолет",
    properties: {
      lchFirearmAmmunition: true,
      lchFirearmFireMode: true,
      lchFirearmReload: true
    },
    values: {
      ammunition: "Пистолетные",
      fireMode: "Одиночные",
      reload: "Смена магазина 1"
    },
    ammoState: {
      current: 1,
      capacity: 1,
      ammunition: "Пистолетные"
    }
  });
  const actor = makeActor([weapon]);
  const service = new CombatAttackService({});

  const result = await service.rollFirearmAttack(actor, weapon, { createMessage: false });

  assert.equal(result.breakdown.abilityKey, "dex");
  assert.equal(weapon.getFlag(MODULE_ID, "firearmAmmoState").current, 0);
  assert.match(weapon.name, /0\/1/u);
  assert.doesNotMatch(weapon.name, /пуст|боезапас/iu);
  assert.equal(TestRoll.queuedTotals.length, 0);
  assert.equal(TestRoll.messages.length,0);assert.equal(ChatMessage.messages.length,0);
});
test("legacy firearm attack applies tuning to the shot and starts its minute",async()=>{
 const previous=game.time;game.time={worldTime:200};
 try{
  TestRoll.queuedTotals=[15];const weapon=makeFirearmItem({properties:{},values:{}}),actor=makeActor([weapon]);
  const effect={flags:{[MODULE_ID]:{firearmTuning:{startedAt:null}}},update:async patch=>{effect.flags[MODULE_ID].firearmTuning=patch[`flags.${MODULE_ID}.firearmTuning`];}};
  weapon.effects={contents:[effect]};
  const result=await new CombatAttackService({}).rollFirearmAttack(actor,weapon,{createMessage:false});
  assert.equal(result.breakdown.situationalBonus,1);assert.equal(effect.flags[MODULE_ID].firearmTuning.startedAt,200);
 }finally{game.time=previous;}
});

for(const reason of ["cancel","range"])test(`legacy firearm ${reason} rejection preserves ammo and never rolls misfire before conditions`,async()=>{
  TestRoll.queuedTotals=[20,15];
  const weapon=makeFirearmItem({properties:{lchFirearmAmmunition:true,lchFirearmFireMode:true,lchFirearmReload:true,lchFirearmMisfire:true},
    values:{ammunition:"Пистолетные",fireMode:"Одиночные",reload:"Смена магазина 1",misfire:3},ammoState:{current:1,capacity:1,ammunition:"Пистолетные"}}),
    actor=makeActor([weapon]),service=new CombatAttackService({itemUpgradeAutomationService:{rolls:{evaluate:()=>({weaponMods:{allowed:reason!=="range",needsDecision:reason==="cancel"?[{field:"targetVisible"}]:[]}})}}});
  service.getWeaponModAttackConditions=()=>({});service.promptWeaponModConditions=async()=>null;
  const before=structuredClone(weapon.flags);
  await assert.rejects(service.rollFirearmAttack(actor,weapon,{createMessage:false}),/отменена|Условия/u);
  assert.deepEqual(weapon.flags,before);assert.deepEqual(TestRoll.queuedTotals,[20,15]);
});

test("firearm shots persist ammo state and displayed count through one Item write", async () => {
  TestRoll.queuedTotals = [15];
  const weapon = makeFirearmItem({
    name: "Карабин",
    properties: {
      lchFirearmAmmunition: true,
      lchFirearmReload: true
    },
    values: {
      ammunition: "Винтовочные",
      reload: "Смена магазина 2"
    },
    ammoState: {
      current: 2,
      capacity: 2,
      ammunition: "Винтовочные"
    }
  });
  const actor = makeActor([weapon]);
  const service = new CombatAttackService({});

  await service.rollFirearmAttack(actor, weapon, { createMessage: false });

  assert.equal(weapon.setFlagCalls.length + weapon.updateCalls.length, 1);
  assert.equal(weapon.updateCalls[0].name, "Карабин (1/2)");
  assert.deepEqual(
    {
      current: weapon.updateCalls[0][`flags.${MODULE_ID}.firearmAmmoState`].current,
      capacity: weapon.updateCalls[0][`flags.${MODULE_ID}.firearmAmmoState`].capacity,
      ammunition: weapon.updateCalls[0][`flags.${MODULE_ID}.firearmAmmoState`].ammunition
    },
    {
      current: 1,
      capacity: 2,
      ammunition: "Винтовочные"
    }
  );
});

test("firearm attacks use dexterity at exactly ten pounds and strength above ten pounds", async () => {
  TestRoll.queuedTotals = [15, 15];
  TestRoll.messages = [];
  const service = new CombatAttackService({});

  const tenPoundWeapon = makeFirearmItem({
    name: "Ten Pound Firearm",
    weight: 10
  });
  const tenPoundActor = makeActor([tenPoundWeapon]);
  const tenPoundResult = await service.rollFirearmAttack(tenPoundActor, tenPoundWeapon, { createMessage: false });

  const heavyWeapon = makeFirearmItem({
    name: "Heavy Firearm",
    weight: 10.01
  });
  const heavyActor = makeActor([heavyWeapon]);
  const heavyResult = await service.rollFirearmAttack(heavyActor, heavyWeapon, { createMessage: false });

  assert.equal(tenPoundResult.breakdown.abilityKey, "dex");
  assert.equal(heavyResult.breakdown.abilityKey, "str");
});

test("empty firearm magazines block firearm attacks before the attack roll", async () => {
  TestRoll.queuedTotals = [15];
  TestRoll.messages = [];
  const weapon = makeFirearmItem({
    name: "Револьвер",
    properties: {
      lchFirearmAmmunition: true,
      lchFirearmReload: true
    },
    values: {
      ammunition: "Пистолетные",
      fireMode: "Одиночные",
      reload: "Смена магазина 6"
    },
    ammoState: {
      current: 0,
      capacity: 6,
      ammunition: "Пистолетные"
    }
  });
  const actor = makeActor([weapon]);
  const service = new CombatAttackService({});

  const result = await service.rollFirearmAttack(actor, weapon, { createMessage: false });

  assert.equal(result.success, false);
  assert.equal(result.reason, "firearmAmmoEmpty");
  assert.equal(TestRoll.queuedTotals.length, 1);
});

test("automatic firearm attacks spend six loaded rounds", async () => {
  TestRoll.queuedTotals = [18];
  TestRoll.messages = [];
  const weapon = makeFirearmItem({
    name: "Автоматическая винтовка",
    typeValue: "firearmAdvanced",
    properties: {
      lchFirearmAmmunition: true,
      lchFirearmFireMode: true,
      lchFirearmAutomatic: true,
      lchFirearmReload: true
    },
    values: {
      ammunition: "Винтовочный",
      fireMode: "Автоматический (4d8)",
      automaticDamage: "4d8",
      reload: "Смена магазина 24"
    },
    ammoState: {
      current: 8,
      capacity: 24,
      ammunition: "Винтовочный"
    },
    weight: 8
  });
  const actor = makeActor([weapon]);
  const service = new CombatAttackService({});

  const result = await service.rollFirearmAttack(actor, weapon, { createMessage: false });

  assert.equal(result.breakdown.abilityKey, "dex");
  assert.equal(weapon.getFlag(MODULE_ID, "firearmAmmoState").current, 2);
  assert.match(weapon.name, /2\/24/u);
});

test("reloading a firearm consumes matching actor ammunition and fills the magazine", async () => {
  globalThis.ChatMessage.messages = [];
  const weapon = makeFirearmItem({
    name: "Автоматическая винтовка",
    typeValue: "firearmAdvanced",
    properties: {
      lchFirearmAmmunition: true,
      lchFirearmReload: true
    },
    values: {
      ammunition: "Винтовочный",
      reload: "Смена магазина 24"
    },
    ammoState: {
      current: 0,
      capacity: 24,
      ammunition: "Винтовочный"
    }
  });
  const ammo = makeAmmoItem({
    id: "rifle-ammo",
    name: "Винтовочный патрон",
    quantity: 30
  });
  const actor = makeActor([weapon, ammo]);
  const service = new CombatAttackService({});

  const result = await service.reloadFirearm(actor, weapon);

  assert.equal(result.loaded, 24);
  assert.equal(result.current, 24);
  assert.equal(ammo.system.quantity, 6);
  assert.deepEqual(ammo.updateCalls.at(-1), {
    "system.quantity": 6
  });
  assert.equal(weapon.getFlag(MODULE_ID, "firearmAmmoState").current, 24);
  assert.match(weapon.name, /24\/24/u);
  assert.match(globalThis.ChatMessage.messages.at(-1)?.content,/data-rebreya-firearm-chat-notes/u);
  assert.match(globalThis.ChatMessage.messages.at(-1)?.content,/<span>Автоматическая винтовка \(24\/24\): перезарядка\.<\/span>/u);
  assert.deepEqual(globalThis.ChatMessage.messages.at(-1)?.whisper,[game.user.id]);
  assert.doesNotMatch(globalThis.ChatMessage.messages.at(-1)?.content ?? "", /боезапас|загружено/iu);
});

test("firearm reload batches ammunition stacks and weapon state into one embedded Item update", async () => {
  const weapon = makeFirearmItem({
    name: "Карабин",
    properties: {
      lchFirearmAmmunition: true,
      lchFirearmReload: true
    },
    values: {
      ammunition: "Винтовочные",
      reload: "Смена магазина 4"
    },
    ammoState: {
      current: 0,
      capacity: 4,
      ammunition: "Винтовочные"
    }
  });
  const firstAmmo = makeAmmoItem({
    id: "rifle-ammo-a",
    name: "Винтовочный патрон A",
    quantity: 2
  });
  const secondAmmo = makeAmmoItem({
    id: "rifle-ammo-b",
    name: "Винтовочный патрон B",
    quantity: 3
  });
  const actor = makeActor([weapon, firstAmmo, secondAmmo]);
  const service = new CombatAttackService({});

  const result = await service.reloadFirearm(actor, weapon, { createMessage: false });

  assert.equal(result.success, true);
  assert.equal(result.loaded, 4);
  assert.equal(firstAmmo.system.quantity, 0);
  assert.equal(secondAmmo.system.quantity, 1);
  assert.equal(weapon.getFlag(MODULE_ID, "firearmAmmoState").current, 4);
  assert.equal(weapon.name, "Карабин (4/4)");
  assert.equal(actor.embeddedDocumentUpdateCalls.length, 1);
  assert.deepEqual(
    actor.embeddedDocumentUpdateCalls[0].patches.map((patch) => patch._id),
    ["rifle-ammo-a", "rifle-ammo-b", "pistol"]
  );
});

test("firearm reload matches native Rebreya ammunition family instead of a name guess", async () => {
  const weapon = makeFirearmItem({
    name: "Мушкет",
    typeValue: "firearmPrimitive",
    properties: { lchFirearmAmmunition: true, lchFirearmReload: true },
    values: { ammunition: "Мушкетные", reload: "Перезарядка 1" },
    ammoState: { current: 0, capacity: 1, ammunition: "Мушкетные" }
  });
  weapon.system.ammunition = { type: "rebreyaMusket" };
  const wrongFamily = makeAmmoItem({
    id: "wrong-family",
    name: "Мушкетный патрон",
    quantity: 5,
    subtype: "rebreyaRifle"
  });
  const musketAmmo = makeAmmoItem({
    id: "musket-family",
    name: "Пороховой заряд",
    quantity: 5,
    subtype: "rebreyaMusket"
  });
  const actor = makeActor([weapon, wrongFamily, musketAmmo]);
  const service = new CombatAttackService({});

  const result = await service.reloadFirearm(actor, weapon, { createMessage: false });

  assert.equal(result.success, true);
  assert.equal(result.loaded, 1);
  assert.equal(wrongFamily.system.quantity, 5);
  assert.equal(musketAmmo.system.quantity, 4);
});

test("reloading a firearm resolves selected ammunition item identifiers", async () => {
  globalThis.ChatMessage.messages = [];
  const ammoId = "yrYgqnZjyFUdqkpg";
  const weapon = makeFirearmItem({
    name: "Musket",
    typeValue: "firearmPrimitive",
    properties: {
      lchFirearmAmmunition: true,
      lchFirearmReload: true
    },
    values: {
      ammunition: ammoId,
      reload: "Magazine 1"
    },
    ammoState: {
      current: 0,
      capacity: 1,
      ammunition: ammoId
    }
  });
  const ammo = makeAmmoItem({
    id: ammoId,
    name: "Musket Ammunition",
    quantity: 3,
    subtype: "firearmBullet"
  });
  const actor = makeActor([weapon, ammo]);
  const service = new CombatAttackService({});

  const result = await service.reloadFirearm(actor, weapon);

  assert.equal(result.success, true);
  assert.equal(result.loaded, 1);
  assert.equal(result.current, 1);
  assert.equal(ammo.system.quantity, 2);
  assert.deepEqual(ammo.updateCalls.at(-1), {
    "system.quantity": 2
  });
});

test("weapon reload implant loads one ammunition type into its twenty-round reservoir", async () => {
  const rifleAmmo = makeAmmoItem({
    id: "rifle-ammo",
    name: "Винтовочный патрон",
    quantity: 30
  });
  const musketAmmo = makeAmmoItem({
    id: "musket-ammo",
    name: "Мушкетный патрон",
    quantity: 10
  });
  rifleAmmo.effects=[]; // Native Item sources include their empty effects collection.
  const actor = makeActor([rifleAmmo, musketAmmo]);
  const service = new CombatAttackService({
    implantAutomationService: {
      hasCapability: (candidate, type) => (
        candidate === actor && type === "reloadWithoutFreeHand"
      )
    }
  });

  const loaded = await service.loadImplantReloadReservoir(actor, {
    ammunitionItemId: rifleAmmo.id,
    amount: 12,
    createMessage: false
  });

  assert.equal(loaded.success, true);
  assert.equal(loaded.loaded, 12);
  assert.equal(rifleAmmo.system.quantity, 18);
  assert.deepEqual(actor.getFlag(MODULE_ID, "implantReloadReservoir"), {
    ammunitionData: {name:"Винтовочный патрон",type:"consumable",img:undefined,system:{type:{value:"ammo",subtype:"firearmBullet"}},flags:{[MODULE_ID]:{}},effects:[]},
    ammunitionItemId: rifleAmmo.id,
    ammunitionIdentifier: rifleAmmo.id,
    ammunitionName: rifleAmmo.name,
    quantity: 12,
    capacity: 20
  });

  const toppedUp = await service.loadImplantReloadReservoir(actor, {
    ammunitionItemId: rifleAmmo.id,
    amount: 20,
    createMessage: false
  });

  assert.equal(toppedUp.loaded, 8);
  assert.equal(rifleAmmo.system.quantity, 10);
  assert.equal(actor.getFlag(MODULE_ID, "implantReloadReservoir").quantity, 20);

  const mixed = await service.loadImplantReloadReservoir(actor, {
    ammunitionItemId: musketAmmo.id,
    amount: 1,
    createMessage: false
  });

  assert.equal(mixed.success, false);
  assert.equal(mixed.reason, "implantReloadAmmunitionMismatch");
  assert.equal(musketAmmo.system.quantity, 10);
  assert.equal(actor.getFlag(MODULE_ID, "implantReloadReservoir").quantity, 20);
});

test("weapon reload implant loading requires its installed capability and cancelled selection is inert", async () => {
  const ammo = makeAmmoItem({ quantity: 5 });
  const actor = makeActor([ammo]);
  const missingService = new CombatAttackService({
    implantAutomationService: {
      hasCapability: () => false
    }
  });

  const missing = await missingService.loadImplantReloadReservoir(actor, {
    ammunitionItemId: ammo.id,
    amount: 5,
    createMessage: false
  });

  assert.equal(missing.success, false);
  assert.equal(missing.reason, "implantReloadUnavailable");
  assert.equal(ammo.system.quantity, 5);

  const cancelledService = new CombatAttackService({
    implantAutomationService: {
      hasCapability: () => true
    }
  });
  const cancelled = await cancelledService.loadImplantReloadReservoir(actor, {
    createMessage: false
  });

  assert.equal(cancelled.success, false);
  assert.equal(cancelled.reason, "cancelled");
  assert.equal(ammo.system.quantity, 5);
  assert.equal(actor.getFlag(MODULE_ID, "implantReloadReservoir"), undefined);
});

test("firearm reload spends compatible implant reservoir before actor inventory", async () => {
  const weapon = makeFirearmItem({
    name: "Автоматическая винтовка",
    typeValue: "firearmAdvanced",
    properties: {
      lchFirearmAmmunition: true,
      lchFirearmReload: true
    },
    values: {
      ammunition: "Винтовочный",
      reload: "Смена магазина 24"
    },
    ammoState: {
      current: 4,
      capacity: 24,
      ammunition: "Винтовочный"
    }
  });
  const ammo = makeAmmoItem({
    id: "rifle-ammo",
    name: "Винтовочный патрон",
    quantity: 20
  });
  const actor = makeActor([weapon, ammo]);
  await actor.setFlag(MODULE_ID, "implantReloadReservoir", {
    ammunitionItemId: ammo.id,
    ammunitionIdentifier: ammo.id,
    ammunitionName: ammo.name,
    quantity: 6,
    capacity: 20
  });
  const service = new CombatAttackService({
    implantAutomationService: {
      hasCapability: () => true
    }
  });

  const result = await service.reloadFirearm(actor, weapon, { createMessage: false });

  assert.equal(result.loaded, 20);
  assert.equal(result.reservoirLoaded, 6);
  assert.equal(result.inventoryLoaded, 14);
  assert.equal(actor.getFlag(MODULE_ID, "implantReloadReservoir").quantity, 0);
  assert.equal(ammo.system.quantity, 6);
  assert.equal(weapon.getFlag(MODULE_ID, "firearmAmmoState").current, 24);
});

test("firearm reload leaves incompatible implant ammunition untouched", async () => {
  const weapon = makeFirearmItem({
    name: "Мушкет",
    properties: {
      lchFirearmAmmunition: true,
      lchFirearmReload: true
    },
    values: {
      ammunition: "Мушкетный",
      reload: "Перезарядка 1"
    },
    ammoState: {
      current: 0,
      capacity: 1,
      ammunition: "Мушкетный"
    }
  });
  const rifleAmmo = makeAmmoItem({
    id: "rifle-ammo",
    name: "Винтовочный патрон",
    quantity: 6
  });
  const musketAmmo = makeAmmoItem({
    id: "musket-ammo",
    name: "Мушкетный патрон",
    quantity: 2
  });
  const actor = makeActor([weapon, rifleAmmo, musketAmmo]);
  await actor.setFlag(MODULE_ID, "implantReloadReservoir", {
    ammunitionItemId: rifleAmmo.id,
    ammunitionIdentifier: rifleAmmo.id,
    ammunitionName: rifleAmmo.name,
    quantity: 6,
    capacity: 20
  });
  const service = new CombatAttackService({
    implantAutomationService: {
      hasCapability: () => true
    }
  });

  const result = await service.reloadFirearm(actor, weapon, { createMessage: false });

  assert.equal(result.loaded, 1);
  assert.equal(result.reservoirLoaded, 0);
  assert.equal(result.inventoryLoaded, 1);
  assert.equal(actor.getFlag(MODULE_ID, "implantReloadReservoir").quantity, 6);
  assert.equal(rifleAmmo.system.quantity, 6);
  assert.equal(musketAmmo.system.quantity, 1);
});

test("automatic fire area action empties the magazine and reports save data", async () => {
  globalThis.ChatMessage.messages = [];
  const weapon = makeFirearmItem({
    name: "Автоматическая винтовка",
    typeValue: "firearmAdvanced",
    properties: {
      lchFirearmAmmunition: true,
      lchFirearmFireMode: true,
      lchFirearmAutomatic: true,
      lchFirearmReload: true
    },
    values: {
      ammunition: "Винтовочный",
      fireMode: "Автоматический (4d8)",
      automaticDamage: "4d8",
      reload: "Смена магазина 24"
    },
    ammoState: {
      current: 7,
      capacity: 24,
      ammunition: "Винтовочный"
    },
    weight: 8
  });
  const actor = makeActor([weapon]);
  const service = new CombatAttackService({});

  const result = await service.resolveFirearmAreaFire(actor, weapon, {
    mode: "automatic",
    createMessage: false
  });

  assert.equal(result.success, true);
  assert.equal(result.mode, "automatic");
  assert.equal(result.damageFormula, "4d8");
  assert.equal(result.coneFeet, 45);
  assert.equal(result.saveDC, 13);
  assert.equal(result.ammoSpent, 7);
  assert.equal(weapon.getFlag(MODULE_ID, "firearmAmmoState").current, 0);
});
test("area fire combines its empty magazine notice without adding a misfire die",async()=>{
  TestRoll.queuedTotals=[];TestRoll.messages=[];ChatMessage.messages=[];
  const weapon=makeFirearmItem({properties:{lchFirearmReload:true,lchFirearmAutomatic:true,lchFirearmMisfire:true},values:{reload:"Перезарядка 6",fireMode:"Автоматический (4d8)",misfire:4},ammoState:{current:6,capacity:6}}),actor=makeActor([weapon]);
  const result=await new CombatAttackService({}).resolveFirearmAreaFire(actor,weapon,{mode:"automatic"});
  assert.equal(result.success,true);assert.equal(result.ammoSpent,6);assert.equal(result.current,0);
  assert.equal(ChatMessage.messages.length,1);assert.match(ChatMessage.messages[0].content,/автоматический/u);assert.match(ChatMessage.messages[0].content,/магазин пуст/iu);
  assert.match(ChatMessage.messages[0].content,/data-rebreya-firearm-chat-notes/u);assert.equal(TestRoll.messages.length,0);
});

test("successful automatic fire starts tuning without increasing its saving throw DC",async()=>{
 const previous=game.time;game.time={worldTime:500};
 try{
  const weapon=makeFirearmItem({typeValue:"firearmAdvanced",properties:{lchFirearmAutomatic:true,lchFirearmReload:true},values:{fireMode:"Автоматический",reload:"Смена магазина 4"},ammoState:{current:4,capacity:4}}),actor=makeActor([weapon]);
  const effect={flags:{[MODULE_ID]:{firearmTuning:{startedAt:null}}},update:async patch=>{effect.flags[MODULE_ID].firearmTuning=patch[`flags.${MODULE_ID}.firearmTuning`];}};weapon.effects={contents:[effect]};
  const result=await new CombatAttackService({}).resolveFirearmAreaFire(actor,weapon,{mode:"automatic",createMessage:false});
  assert.equal(result.success,true);assert.equal(result.attackBonus,5);assert.equal(effect.flags[MODULE_ID].firearmTuning.startedAt,500);
 }finally{game.time=previous;}
});

test("attack reactions register with the global reaction queue", async () => {
  const registered = [];
  const service = new CombatAttackService({
    reactionQueueService: {
      registerType: (kind) => registered.push(kind)
    }
  });

  await service.initialize();

  assert.deepEqual(registered, ["provoked-attack", "parry", "interception", "sentinel-defender"]);
});

async function defenceFixture(t, feat, { targetFeat = false, self = false, distance = 5, visible = true, held = true, staleGrip = false } = {}) {
  const weapon = makeWeaponItem({ heldHands: held ? ["right"] : [] });
  const nativeAttack = { type: "attack", attack: { type: { value: "melee" } }, item: weapon };
  weapon.system.activities = new Map([["melee", nativeAttack]]);
  const feature = identifier => ({ id: identifier, type: "feat", system: { identifier } });
  const staleWeapon = makeWeaponItem({ id: "stale-axe", equipped: false, heldHands: ["right"] });
  staleWeapon.system.activities = new Map([["melee", { ...nativeAttack, item: staleWeapon }]]);
  const guard = makeActor([...(staleGrip ? [staleWeapon] : []), weapon, feature(feat)], { id: "guard" });
  guard.system.attributes.hd = { max: 6 };
  const enemy = makeActor([], { id: "enemy" });
  const ally = makeActor(targetFeat ? [feature("strazh")] : [], { id: "ally" });
  const scene = { id: "scene", grid: { units: "ft" } };
  const token = (actor, disposition) => ({ id: actor.id, uuid: `Scene.scene.Token.${actor.id}`, actor, disposition, parent: scene });
  const guardToken = token(guard, 1), enemyToken = token(enemy, -1), allyToken = self ? guardToken : token(ally, 1);
  allyToken.actor.system.attributes.hp = { value: 12, temp: 2, damage: 0 };
  scene.tokens = [...new Set([guardToken, enemyToken, allyToken])];
  const gm = { id: "gm", active: true, isGM: true };
  const prompts = [], attacks = [];
  const old = { game: globalThis.game, MidiQOL: globalThis.MidiQOL };
  t.after(() => Object.assign(globalThis, old));
  globalThis.game = { user: gm, users: [gm], combat: testReactionCombat([guard, enemy, ally], "fight") };
  globalThis.MidiQOL = {
    computeDistance: () => distance, canSee: () => visible,
    async completeActivityUse(activity, config) { attacks.push([activity, config.midiOptions.targetUuids]); return { activity }; }
  };
  const api = { reactionCapabilityIndex: new ReactionCapabilityIndex({ sceneProvider: () => scene }) };
  api.reactionQueueService = new ReactionQueueService(api, { promptCandidate: async ({ prompt }) => {
    prompts.push(prompt.title);
    return { accepted: true };
  } });
  api.curseUpgradeAutomationService = { blocksReaction: () => false, damage: new CurseUpgradeDamageAdapter({ moduleApi: api }) };
  const service = api.combatAttackService = new CombatAttackService(api);
  await service.initialize();
  const workflow = { id: "attack", itemCardId: "card", actor: enemy, token: enemyToken,
    activity: { attack: {} }, attackRoll: { total: 20 }, targets: new Set([allyToken]), hitTargets: new Set([allyToken]) };
  return { api, service, workflow, allyToken, enemyToken, guard, nativeAttack, prompts, attacks };
}

test("Interception absorbs the maximum Hit Dice only once and leaves at least one damage to self", async t => {
  const h = await defenceFixture(t, "perehvat", { self: true });
  const previousCombat = globalThis.Combat;
  globalThis.Combat = class Combat {};
  t.after(() => { globalThis.Combat = previousCombat; });
  const markers = new Map();
  const writes = [];
  MidiQOL.hasUsedReaction = actor => markers.has(actor.id);
  MidiQOL.setReactionUsed = async (actor, active) => {
    writes.push([actor.id, active]);
    if (active) markers.set(actor.id, (markers.get(actor.id) ?? 0) + 1);
    else markers.delete(actor.id);
  };
  h.api.midiReactionAdapter = new MidiReactionAdapter({});
  const detail = [{ type: "slashing", value: 3 }, { type: "fire", value: 2 }];
  const packet = { damageDetail: detail, damageDetails: { combinedDamage: detail } };
  await Promise.all([h.service.applyMidiInterception(h.allyToken, { workflow: h.workflow, damageItem: packet }),
    h.service.applyMidiInterception(h.allyToken, { workflow: h.workflow, damageItem: packet })]);
  assert.deepEqual(h.prompts, ["Перехват"]);
  assert.equal(packet.healingAdjustedTotalDamage, 1);
  assert.equal(packet.tempDamage, 1);
  assert.equal(packet.newHP, 12);
  assert.deepEqual(packet.damageDetail.map(row => row.type), ["slashing", "fire"]);
  assert.equal(h.service.getReactionState(h.guard).usesRemaining, 0);
  assert.equal(markers.get(h.guard.id), 1);
  const turns = [h.workflow.actor, h.guard].map(actor => ({ id: actor.id, actor }));
  const combat = Object.assign(new Combat(), game.combat, { round: 1, turn: 0, turns, combatant: turns[0] });
  game.combat = combat;
  await h.service.handleCombatTurnChange(combat, { turn: 0 });
  assert.equal(markers.get(h.guard.id), 1);
  Object.assign(combat, { turn: 1, combatant: turns[1] });
  await h.service.handleCombatTurnChange(combat, { turn: 1 });
  assert.equal(h.service.getReactionState(h.guard).usesRemaining, 1);
  assert.equal(markers.has(h.guard.id), false);
  assert.deepEqual(writes, [[h.guard.id, true], [h.guard.id, false]]);
  assert.equal(h.guard.updateCalls.some(patch => Object.hasOwn(patch, "system.attributes.hp.value")), false);
});

test("Interception skips attacks against hostile and neutral targets", async t => {
  const h = await defenceFixture(t, "perehvat");
  for (const disposition of [-1, 0]) {
    h.allyToken.disposition = disposition;
    const packet = { damageDetail: [{ type: "slashing", value: 5 }] };
    await h.service.applyMidiInterception(h.allyToken, { workflow: { ...h.workflow }, damageItem: packet });
    assert.deepEqual(h.prompts, []);
    assert.equal(packet.damageDetail[0].value, 5);
  }
  assert.equal(h.service.getReactionState(h.guard).usesRemaining, 1);
});

test("Interception uses one allowance across both MIDI damage batches", async t => {
  const h = await defenceFixture(t, "perehvat");
  h.guard.system.attributes.hd.max = 4;
  h.workflow.otherDamageRolls = [{}];
  const base = [{ type: "slashing", value: 2 }];
  const other = [{ type: "fire", value: 3 }];
  const detail = { combinedDamage: base, otherDamage: other };
  for (const damageSelector of ["combinedDamage", "otherDamage"]) {
    await h.service.applyMidiInterception(h.allyToken, { workflow: h.workflow,
      damageItem: { damageSelector, damageDetail: detail[damageSelector], damageDetails: detail } });
  }
  assert.equal(base[0].value + other[0].value, 1);
  assert.deepEqual(h.prompts, ["Перехват"]);
});

test("a rejected Interception ledger payment leaves target HP and the MIDI packet alone", async t => {
  const h = await defenceFixture(t, "perehvat");
  h.service.consumeReaction = async () => ({ consumed: false });
  const packet = { damageDetail: [{ type: "slashing", value: 5 }] };
  await h.service.applyMidiInterception(h.allyToken, { workflow: h.workflow, damageItem: packet });
  assert.equal(h.allyToken.actor.system.attributes.hp.value, 12);
  assert.deepEqual(h.allyToken.actor.updateCalls, []);
  assert.equal(packet.damageDetail[0].value, 5);
});

test("Sentinel offers a normal melee activity when an ally without Sentinel is attacked, even on a miss", async t => {
  const h = await defenceFixture(t, "strazh");
  h.workflow.hitTargets.clear();
  await h.service.applyMidiSentinel(h.workflow);
  await h.service.applyMidiSentinel(h.workflow);
  assert.deepEqual(h.prompts, ["Страж: Защитник"]);
  assert.deepEqual(h.attacks, [[h.nativeAttack, [h.enemyToken.uuid]]]);
  assert.equal(h.service.getReactionState(h.guard).usesRemaining, 0);
});

test("Interception cannot apply while Sentinel is spending the same last reaction use", async t => {
  const h = await defenceFixture(t, "strazh");
  h.guard.items.contents.push({ id: "perehvat", type: "feat", system: { identifier: "perehvat" } });
  const rolled = Promise.withResolvers();
  const completed = Promise.withResolvers();
  MidiQOL.completeActivityUse = async (activity, config) => {
    h.attacks.push([activity, config.midiOptions.targetUuids]);
    rolled.resolve();
    await completed.promise;
    return { activity };
  };
  const sentinel = h.service.applyMidiSentinel(h.workflow);
  await Promise.race([rolled.promise, sentinel]);
  const packet = { damageDetail: [{ type: "slashing", value: 5 }] };
  const workflow = { ...h.workflow, id: "second-attack", itemCardId: "second-card" };
  try {
    await h.service.applyMidiInterception(h.allyToken, { workflow, damageItem: packet });
  }
  finally {
    completed.resolve();
    await sentinel;
  }
  assert.deepEqual(h.prompts, ["Страж: Защитник"]);
  assert.equal(packet.damageDetail[0].value, 5);
  assert.equal(h.attacks.length, 1);
  assert.equal(h.service.getReactionState(h.guard).usesRemaining, 0);
});

test("Sentinel skips a stowed melee weapon with stale held-hand data", async t => {
  const h = await defenceFixture(t, "strazh", { staleGrip: true });
  await h.service.applyMidiSentinel(h.workflow);
  assert.deepEqual(h.attacks, [[h.nativeAttack, [h.enemyToken.uuid]]]);
  assert.equal(h.service.getReactionState(h.guard).usesRemaining, 0);
});

test("Sentinel lets the player pick between held weapons and uses the selected attack", async t => {
  const h = await defenceFixture(t, "strazh", { staleGrip: true });
  const weapon = makeWeaponItem({ id: "axe", name: "Топор", heldHands: ["left"] });
  const attack = { ...h.nativeAttack, item: weapon };
  weapon.system.activities = new Map([["melee", attack]]);
  h.guard.items.contents.push(weapon);
  h.api.reactionQueueService._options.promptCandidate = async ({ prompt }) => {
    assert.deepEqual(prompt.fields[0].options.map(option => option.value), ["sword", "axe"]);
    return { accepted: true, weaponId: "axe" };
  };
  await h.service.applyMidiSentinel(h.workflow);
  assert.deepEqual(h.attacks, [[attack, [h.enemyToken.uuid]]]);
  assert.equal(h.service.getReactionState(h.guard).usesRemaining, 0);
});

test("Sentinel does not swap weapons when the offered weapon is put away before acceptance", async t => {
  const h = await defenceFixture(t, "strazh");
  h.api.reactionQueueService._options.promptCandidate = async () => {
    h.nativeAttack.item.system.equipped = false;
    const replacement = makeWeaponItem({ id: "axe", heldHands: ["right"] });
    replacement.system.activities = new Map([["melee", { ...h.nativeAttack, item: replacement }]]);
    h.guard.items.contents.push(replacement);
    return { accepted: true };
  };
  await h.service.applyMidiSentinel(h.workflow);
  assert.deepEqual(h.attacks, []);
  assert.equal(h.service.getReactionState(h.guard).usesRemaining, 1);
});

test("Sentinel does not offer a strike against an attack on another Sentinel", async t => {
  const h = await defenceFixture(t, "strazh", { targetFeat: true });
  await h.service.applyMidiSentinel(h.workflow);
  assert.deepEqual(h.prompts, []);
  assert.equal(h.service.getReactionState(h.guard).usesRemaining, 1);
});

test("a player attack can trigger Sentinel on the GM only through its original attack card and trigger", async t => {
  const h = await defenceFixture(t, "strazh");
  const source = { id: "player", active: true, isGM: false };
  const gm = game.user;
  game.users = new Map([[gm.id, gm], [source.id, source]]);
  game.socket = { emit() {} };
  h.enemyToken.actor.testUserPermission = user => user === source;
  const previous = globalThis.fromUuidSync;
  t.after(() => { globalThis.fromUuidSync = previous; });
  const tokens = [h.enemyToken, h.allyToken];
  globalThis.fromUuidSync = uuid => tokens.find(token => token.uuid === uuid);
  const card = { timestamp: Date.now(), author: source, type: "usage", speaker: { scene: "scene", token: h.enemyToken.id },
    getAssociatedActivity: () => h.workflow.activity,
    system: { midi: { sections: { hits: { data: { hits: [{ uuid: h.allyToken.uuid, hitClass: "failure" }] } } } } } };
  game.messages = new Map([["card", card]]);
  const triggerId = "sentinel-defender:card";
  const context = { triggerId, attack: { attackId: "card", attackerTokenUuid: h.enemyToken.uuid, targetTokenUuids: [h.allyToken.uuid] } };
  const offer = { type: "rebreya-main.reaction.trigger", kind: "sentinel-defender",
    requestId: "request", senderId: source.id, forUserId: gm.id, triggerId, context };
  await h.api.reactionQueueService.handleSocketMessage({ ...offer, triggerId: "unrelated" }, source.id);
  assert.deepEqual(h.prompts, []);
  await h.api.reactionQueueService.handleSocketMessage(offer, source.id);
  assert.deepEqual(h.attacks, [[h.nativeAttack, [h.enemyToken.uuid]]]);
});

test("combat reaction ledger rejects actors suppressed by Magistrate detention", () => {
  const actor = makeActor([], {
    effects: [{
      disabled: false,
      flags: {
        "rebreya-main": {
          paladinAutomation: {
            kind: "magistrateEffect",
            effect: "detentionNoReaction"
          }
        }
      }
    }]
  });
  const service = new CombatAttackService({});
  const result = service.canUseReaction(actor, 1);

  assert.equal(result.canUse, false);
  assert.equal(result.reason, "reactionSuppressed");
});

test("manual parry resolution uses the global ten-second reaction workflow", async t => {
  const weapon = makeWeaponItem();
  const defender = makeActor([weapon], { id: "defender", prof: 2 });
  game.combat = testReactionCombat([defender], "parry");
  t.after(() => { delete game.combat; });
  defender.system.attributes.ac = { value: 15 };
  defender.setFlag = async (scope, key, value) => {
    defender.flags[scope] ??= {};
    defender.flags[scope][key] = value;
    return defender;
  };
  const moduleApi = {};
  const service = new CombatAttackService(moduleApi);
  moduleApi.combatAttackService = service;
  let promptCalls = 0;
  moduleApi.reactionQueueService = new ReactionQueueService(moduleApi, {
    actorResolver: () => defender,
    isCoordinator: () => true,
    promptCandidate: async () => {
      promptCalls += 1;
      return { accepted: true };
    }
  });
  await service.initialize();

  const result = await service.resolveParry(defender, 16, { baseAc: 15 });

  assert.equal(promptCalls, 1);
  assert.equal(result.success, true);
  assert.equal(result.preventedHit, true);
  assert.equal(result.reaction.consumed, true);
  assert.equal(service.getReactionState(defender).usesRemaining, 0);
});

test("Craftsman Charged Boot suppresses a provoked attack before opening the reaction queue", async () => {
  const reactor = makeActor([makeWeaponItem()], { id: "reactor" });
  const target = makeActor([], { id: "moving-target" });
  let queueCalls = 0;
  const moduleApi = {
    craftsmanGadgetService: {
      suppressesProvokedAttack: (actor) => actor === target
    },
    reactionQueueService: {
      resolve: async () => {
        queueCalls += 1;
        return { status: "unexpected" };
      }
    }
  };
  const service = new CombatAttackService(moduleApi);

  const result = await service.resolveProvokedAttack(reactor, target);

  assert.deepEqual(result, { success: false, reason: "movementDoesNotProvoke" });
  assert.equal(queueCalls, 0);
});

test("one provoked-attack trigger lets every eligible reactor act in initiative order", async () => {
  const first = makeActor([makeWeaponItem({ id: "first-sword" })], { id: "first-reactor" });
  const second = makeActor([makeWeaponItem({ id: "second-sword" })], { id: "second-reactor" });
  const target = makeActor([], { id: "moving-target" });
  for (const actor of [first, second]) {
    actor.setFlag = async (scope, key, value) => {
      actor.flags[scope] ??= {};
      actor.flags[scope][key] = value;
      return actor;
    };
  }
  const previousGame = globalThis.game;
  const actors = new Map([first, second, target].map((actor) => [actor.id, actor]));
  const gm = { id: "gm", active: true, isGM: true };
  const users = [gm];
  users.activeGM = gm;
  globalThis.game = {
    user: gm,
    users,
    combat: testReactionCombat([first, second, target], "provoked"),
    actors: { get: (id) => actors.get(id) ?? null }
  };
  const moduleApi = {};
  const service = new CombatAttackService(moduleApi);
  moduleApi.combatAttackService = service;
  moduleApi.reactionQueueService = new ReactionQueueService(moduleApi, {
    combatProvider: () => ({
      started: true,
      turns: [{ actor: first }, { actor: second }]
    }),
    isCoordinator: () => true,
    promptCandidate: async () => ({ accepted: true })
  });
  await service.initialize();
  TestRoll.queuedTotals.push(15, 16);

  try {
    const result = await moduleApi.reactionQueueService.resolve({
      triggerId: "shared-provoked-trigger",
      kind: "provoked-attack",
      context: {
        triggerId: "shared-provoked-trigger",
        reactorIds: [first.id, second.id],
        targetId: target.id,
        options: { targetAc: 10, createMessage: false }
      }
    });

    assert.equal(result.accepted.length, 2);
    assert.deepEqual(result.accepted.map((entry) => entry.candidate.actorUuid), [first.uuid, second.uuid]);
    assert.equal(service.getReactionState(first).usesRemaining, 0);
    assert.equal(service.getReactionState(second).usesRemaining, 0);
  }
  finally {
    globalThis.game = previousGame;
  }
});
