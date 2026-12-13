import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { CurseEaterAutomationService } from "../scripts/combat/curse-eater-automation-service.js";

function fixture() {
  const actor = { name:"Элиан", type:"character", isOwner:true, items:new Map(), effects:new Map() };
  const feat = { actor, id:"feat", type:"feat", system:{identifier:"pozhiratel-proklyatiy", activities:{authored:{name:"Автор"}}} };
  feat.update = async patch => { feat.system.activities.rmCurseEaterView = patch["system.activities.rmCurseEaterView"]; };
  actor.items.set(feat.id, feat);
  return { actor, feat };
}

test("old feats gain only the missing activity and its clone opens the live item without rolling", async () => {
  const { actor, feat } = fixture();
  let writes = 0, opened;
  feat.update = async (patch, options) => {
    assert.equal(options.rebreyaCurseEaterSync, true);
    assert.deepEqual(Object.keys(patch), ["system.activities.rmCurseEaterView"]);
    feat.system.activities.rmCurseEaterView = patch["system.activities.rmCurseEaterView"];
    writes++;
  };
  const service = new CurseEaterAutomationService({openWindow:item => { opened = item; }});
  await service.syncActor(actor);
  await service.syncActor(actor);
  assert.equal(writes, 1);
  assert.equal(feat.system.activities.authored.name, "Автор");
  const activity = {...feat.system.activities.rmCurseEaterView, item:{...feat}};
  assert.equal(service.applyDnd5ePreUseActivity(activity), false);
  assert.equal(opened, feat);
  assert.equal(service.applyDnd5ePreUseActivity({type:"utility",item:feat}), true);
  actor.isOwner = false;
  opened = null;
  service.applyDnd5ePreUseActivity(activity);
  assert.equal(opened, null);
});

class Base {
  renders = 0;
  async render() { this.renders++; return this; }
  maximize() {}
  bringToFront() { this.raised = true; }
  _onClose() {}
  async close() { this.closed = true; this._onClose({}); }
}

async function uiModule() {
  const before = globalThis.foundry;
  globalThis.foundry = { applications:{ api:{ApplicationV2:Base, HandlebarsApplicationMixin:cls => cls} } };
  try { return await import("../scripts/ui/curse-eater.js?window-tests"); }
  finally { globalThis.foundry = before; }
}

test("both entry points reuse one owned view, skip unchanged renders and close on feat loss", async () => {
  const { openCurseEater } = await uiModule();
  const { actor, feat } = fixture();
  const service = new CurseEaterAutomationService();
  const first = await openCurseEater(null, {actor, service});
  const second = await openCurseEater({...feat}, {service});
  assert.ok(first);
  assert.equal(first, second);
  assert.equal(first.raised, true);
  await service.syncActor(actor);
  assert.equal(first.renders, 1);
  actor.effects.set("common", {id:"common",name:"След",statuses:["cursed"],system:{rarity:"common"}});
  await service.syncActor(actor);
  assert.equal(first.renders, 2);
  assert.equal((await first._prepareContext()).remaining[0].name, "След");
  actor.items.clear();
  await service.syncActor(actor);
  assert.ok(first.closed);
  assert.equal(await openCurseEater(null, {actor,service}), undefined);
  actor.items.set(feat.id, feat);
  actor.isOwner = false;
  assert.equal(await openCurseEater(null, {actor,service}), undefined);
});

test("template renders eight bonuses, empty state, chosen pair, source names safely and manual penalty notice", async t => {
  const { openCurseEater } = await uiModule();
  let hbs;
  try { hbs = createRequire(import.meta.url)("handlebars"); } catch { return t.skip("Set NODE_PATH to Foundry node_modules"); }
  const render = hbs.compile(readFileSync(new URL("../templates/curse-eater.hbs", import.meta.url),"utf8"));
  const { actor } = fixture();
  const service = new CurseEaterAutomationService();
  const app = await openCurseEater(null,{actor,service});
  const empty = render(await app._prepareContext());
  assert.match(empty, /Наденьте/);
  assert.match(empty, /Необычн/);
  assert.doesNotMatch(empty, /data-action="choose"/);
  await app.close();
  actor.flags = {"rebreya-main":{curseEater:{abilities:["str","wis"]}}};
  for (const rarity of ["uncommon","rare"]) {
    actor.effects.set(rarity, {id:rarity, name:"След", statuses:["cursed"], system:{rarity}});
  }
  const partial = await openCurseEater(null,{actor,service});
  const hint = render(await partial._prepareContext()).split('class="ce-hint">')[1].split("</div>")[0];
  assert.match(hint, /III/);
  assert.match(hint, /Необычное или выше/);
  await partial.close();
  actor.effects.clear();
  for (let i=0; i<8; i++) actor.effects.set(i,{id:i,name:"<Знак>",statuses:["cursed"],system:{rarity:"artifact"}});
  const full = await openCurseEater(null,{actor,service});
  const html = render(await full._prepareContext());
  assert.equal(html.match(/&lt;Знак&gt;/g).length,8);
  assert.match(html, /Мастер/);
  assert.match(html, /Сила.*Мудрость/);
  assert.match(html, /Изменить/);
  assert.match(html, /VIII/);
});
