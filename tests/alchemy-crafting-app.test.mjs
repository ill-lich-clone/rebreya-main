import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const application = () => import("../scripts/ui/alchemy-crafting-app.js");
const snapshot = {
  recipes: [
    { id: "alchemy-78", name: "Зелье лечения", rank: 2, icon: "heal.webp" },
    { id: "alchemy-71", name: "Зелье скорости", rank: 8, icon: "speed.webp" }
  ],
  options: [{ goldGp: 40, label: "40 зм" }],
  stockOptions: [], catalysts: [], availableWeeks: 3,
  field: { status: "prepared", operationId: "field-1", productId: "alchemy-78" }
};

test("a single view exposes manual cost only in the simplified laboratory mode", async () => {
  const { buildAlchemyCraftingView } = await application();
  const state = { productId: "alchemy-78", selection: { optionIndex: 0 }, search: "леч" };
  const lab = buildAlchemyCraftingView(snapshot, { ...state, mode: "laboratory" });
  const field = buildAlchemyCraftingView(snapshot, { ...state, mode: "field" });
  assert.equal(lab.manual, true);
  assert.equal(lab.manualGoldGp, 40);
  assert.equal(lab.manualWeeks, "");
  assert.equal(lab.recipes.length, 1);
  assert.equal(field.manual, false);
  assert.equal(field.prepared, true);
});

test("only the existing Rebreya menu launches the new window and edits stay in the form until confirmation", async () => {
  const [hooks, template] = await Promise.all([
    readFile(new URL("../scripts/hooks.js", import.meta.url), "utf8"),
    readFile(new URL("../templates/alchemy-crafting.hbs", import.meta.url), "utf8")
  ]);
  assert.equal(hooks.match(/openAlchemyCraftingApp\?\.\(/gu)?.length, 1);
  assert.match(template, /value="laboratory"/u);
  assert.match(template, /value="field"/u);
  assert.match(template, /data-craft-action="confirm"/u);
  assert.match(template, /\{\{#if manual\}\}/u);
});

test("recipe navigation preserves the current allocation and actor, changing product starts a new draft", async () => {
  const { AlchemyCraftingApp } = await application();
  const app = new AlchemyCraftingApp({}, "group", "actor");
  app.selectRecipe("potion");
  app.selection.items = [{ itemId: "fire", quantity: 2 }];
  app.catalystKey = "gold";
  app.operationId = "retry";
  app.selectRecipe("");
  assert.equal(app.showDetail, false);
  app.selectRecipe("potion");
  assert.equal(app.actorId, "actor");
  assert.equal(app.selection.items[0].quantity, 2);
  assert.equal(app.catalystKey, "gold");
  assert.equal(app.operationId, "retry");
  app.selectRecipe("other");
  assert.equal(app.selection.items, undefined);
  assert.equal(app.operationId, null);
  const template = await readFile(new URL("../templates/alchemy-crafting.hbs", import.meta.url), "utf8");
  for (const part of ["{{name}} <b>{{available}}", "data-craft-back", "Зелья не найдены", "Выберите зелье"]) assert.ok(template.includes(part), part);
});

test("only owned usable alchemy tools offer a single crafting shortcut for their actor", async () => {
  const { bindAlchemyCraftingAction } = await import("../scripts/integrations/dnd5e-sheet-extensions.js");
  let click, button, opened;
  const root = {
    ownerDocument: { createElement: () => ({ dataset: {}, addEventListener(_, fn) { click = fn; } }) },
    querySelector: () => button, prepend: (node) => { button = node; }
  };
  let members = [];
  const api = { openAlchemyCraftingApp: (args) => { opened = args; },
    groupContextService: { resolveReferenceForCurrentUser() {
      if (members === null) throw new Error("Группа недоступна");
      return { members };
    } } };

  const item = { type: "tool", actor: { id: "a", type: "character", isOwner: false }, system: { quantity: 1, type: { baseItem: "rebreyaAlchemy" } }, flags: { "rebreya-main": { rank: 2 } } };
  bindAlchemyCraftingAction(root, item, api);
  assert.equal(button, undefined);
  item.actor.isOwner = true;
  bindAlchemyCraftingAction(root, item, api);
  assert.equal(button, undefined, "actor outside current party");
  members = null;
  bindAlchemyCraftingAction(root, item, api);
  assert.equal(button, undefined, "party unavailable");
  members = [item.actor];
  bindAlchemyCraftingAction(root, { ...item, actor: { ...item.actor, type: "npc" } }, api);
  assert.equal(button, undefined, "non-character holder");
  bindAlchemyCraftingAction(root, { ...item, type: "loot" }, api);
  assert.equal(button, undefined);
  bindAlchemyCraftingAction(root, item, api);
  assert.ok(button);
  const first = button;
  bindAlchemyCraftingAction(root, item, api);
  assert.equal(button, first);
  members = [];
  await click();
  assert.equal(opened, undefined, "party changed while sheet was open");
  members = [item.actor];
  await click();
  assert.deepEqual(opened, { actorId: "a" });
});

test("losing access to a crafter requires an explicit new choice before reading any stock", async t => {
  const previous = globalThis.game;
  t.after(() => { globalThis.game = previous; });
  globalThis.game = { user: { isGM:true } };
  const {AlchemyCraftingApp} = await application();
  const api = {
    groupContextService:{resolveReferenceForGroup:()=>({members:[{type:"character",id:"other",name:"Ива"}]})},
    alchemyCraftingService:{view:async()=>{throw Error("read someone else's stock");}}
  };
  const app = new AlchemyCraftingApp(api,"party","missing");
  const context = await app._prepareContext();
  assert.equal(context.chooseReplacement,true);
  assert.equal(context.actors[0].id,"other");
  assert.equal(app.actorId,"missing");
});
