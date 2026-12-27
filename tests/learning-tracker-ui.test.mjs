import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createOverlayDom } from "./helpers/overlay-dom.mjs";
import { loadLearningTypes } from "../scripts/data/learning-tracker.js?v=1.6.56";
import { bindLearningTracker, editLearningTracker } from "../scripts/integrations/learning-tracker.js";

const data = JSON.parse(await readFile(new URL("../data/downtime-activities-teyvankal-v01.json", import.meta.url)));
const types = await loadLearningTypes(async () => ({ ok: true, json: async () => data }));
const name = '<img src=x onerror="bad">';
function actor() {
  let flag = { adjustment: 0, entries: [
    { type:"skill", name, weeks:0, total:null, learned:true },
    { type:"language", name:"Эльфийский", weeks:3, total:7, learned:false }
  ] };
  return {
    isOwner:true, type:"character", itemTypes:{feat:[]}, writes:[],
    system:{abilities:{int:{mod:3}}, attributes:{prof:3}, currency:{gp:50}},
    getFlag: () => flag,
    async setFlag(scope,key,next) { this.writes.push([scope,key,next]); flag = next; }
  };
}
const descendants = node => [node, ...node.children.flatMap(descendants)];
const find = (node, cls) => descendants(node).find(n => n.classList.contains(cls));
const field = (node, key) => descendants(node).find(n => n.name === key);
function sheet() {
  const dom = createOverlayDom();
  const { owner, anchor } = dom.fixture();
  owner.querySelector = selector => selector.includes("features") && selector.includes(".classes") ? anchor : null;
  return { ...dom, root: owner, classes: anchor };
}

test("two character sheet hooks share one accessible button with a text-only summary", async () => {
  const {root,classes,document} = sheet();
  const a = actor();
  await Promise.all([bindLearningTracker(root,a),bindLearningTracker(root,a)]);
  await bindLearningTracker(root,a);
  assert.equal(classes.children.length,1);
  const button = classes.children[0];
  assert.equal(button.type,"button");
  assert.equal(find(button,"rm-learning-count").textContent,"3/9");
  await button.emit("focus");
  const tip = find(document.body,"rm-anchored-tooltip");
  assert.ok(tip.textContent.includes(name));
  assert.match(tip.textContent,/Свободно.*6/);
  assert.match(tip.textContent,/Эльфийский.*3.*7/);
  assert.equal(tip.children.length,0);
  let opened = 0;
  globalThis.foundry = {applications:{api:{DialogV2:{wait: async () => { opened++; return null; }}}}};
  try {
    await button.emit("click");
    assert.equal(opened,1);
    assert.ok(!document.body.contains(tip));
  } finally { delete globalThis.foundry; }
  a.system.abilities.int.mod = 2;
  await bindLearningTracker(root,a);
  assert.equal(find(classes,"rm-learning-count").textContent,"3/7");
  a.isOwner = false;
  await bindLearningTracker(root,a);
  assert.equal(classes.children.length,0);
  await bindLearningTracker(root,{...a,isOwner:true,type:"npc"});
  assert.equal(classes.children.length,0);
  assert.equal(a.writes.length,0);
});

test("a repeated render reads feats once and an obsolete pending render cannot restore a button", async () => {
  const { root, classes } = sheet();
  const a = actor();
  let reads = 0;
  Object.defineProperty(a, "itemTypes", { get() { reads++; return {feat:[]}; } });
  await bindLearningTracker(root, a);
  reads = 0;
  await Promise.all([bindLearningTracker(root,a), bindLearningTracker(root,a)]);
  assert.equal(reads, 1);
  await Promise.all([bindLearningTracker(root,a), bindLearningTracker(root,{...a, isOwner:false})]);
  assert.equal(classes.children.length, 0);
});

function dialog(interact) {
  return { async wait(config) {
    const {document} = sheet();
    const panel = document.createElement("section");
    const save = document.createElement("button");
    const cancel = document.createElement("button");
    const element = { querySelector: selector => selector.includes("save") ? save : selector.includes("cancel") ? cancel : panel };
    assert.ok(!config.content.includes(name));
    config.render({}, {element});
    if (!await interact(panel,save,cancel)) return null;
    assert.equal(save.disabled,false);
    return config.buttons.find(b => b.action === "save").callback();
  }};
}

test("cancel keeps manual values, no untrusted HTML, prices and weeks come from the right row", async () => {
  const a = actor();
  await editLearningTracker(a,types,dialog(async (panel,save,cancel) => {
    assert.equal(field(panel,"name").value,name);
    assert.equal(field(panel,"total").value,"");
    assert.equal(Number(field(panel,"weeks").value),0);
    assert.ok(descendants(panel).some(node => /25 зм/.test(node.textContent)));
    field(panel,"weeks").value = "4";
    await find(panel,"rm-learning-add").emit("click");
    assert.equal(cancel.formNoValidate, true, "an unfinished row must not block cancel");
    return false;
  }));
  assert.equal(a.writes.length,0);
  assert.equal(a.getFlag().entries[0].weeks,0);
});

test("DialogV2 cannot submit a partial draft through its delegated click, explicit zero is valid", async () => {
  const a = actor();
  await editLearningTracker(a,types,dialog(async (panel,save) => {
    const nameInput = field(panel,"name");
    const weeks = field(panel,"weeks");
    const adjustment = field(panel,"adjustment");
    field(panel,"total").value = "0";
    save.form = { reportValidity: () => !!nameInput.value.trim() && weeks.value !== "" && adjustment.value !== "" };
    async function click(block) {
      let prevented = false, stopped = false;
      await save.emit("click", {
        preventDefault() { prevented = true; },
        stopPropagation() { stopped = true; }
      });
      assert.equal(prevented, block);
      assert.equal(stopped, block);
    }
    for (const input of [weeks, adjustment, nameInput]) {
      assert.equal(input.required,true);
      const value = input.value;
      input.value = "";
      await click(true);
      assert.equal(a.writes.length,0);
      input.value = value;
    }
    await click(false);
    return true;
  }));
  assert.equal(a.getFlag().entries[0].total,0);
  assert.equal(a.getFlag().entries[0].name,name);
});

test("adding and learning a row spends points only, editing weeks never implies completion", async () => {
  const a = actor();
  await editLearningTracker(a,types,dialog(async (panel,save) => {
    field(panel,"weeks").value = "2";
    field(panel,"adjustment").value = "-6";
    await find(panel,"rm-learning-add").emit("click");
    const last = descendants(panel).filter(n => n.classList.contains("rm-learning-row")).at(-1);
    field(last,"name").value = "Гномий";
    field(last,"learned").checked = true;
    await panel.emit("input", {target:field(last,"learned")});
    assert.equal(save.disabled,true);
    field(panel,"adjustment").value = "1";
    await panel.emit("input", {target:field(panel,"adjustment")});
    return true;
  }));
  assert.equal(a.writes.length,1);
  assert.equal(a.system.currency.gp,50);
  assert.equal(a.getFlag().entries[0].weeks,2);
  assert.deepEqual(a.getFlag().entries.slice(1).map(e=>[e.name,e.learned,e.weeks,e.total]),
    [["Эльфийский",false,3,7],["Гномий",true,0,null]]);
  await editLearningTracker(a,types,dialog(async panel => {
    await find(panel,"rm-learning-remove").emit("click");
    return true;
  }));
  assert.deepEqual(a.getFlag().entries.map(e=>e.name),["Эльфийский","Гномий"]);
});

test("registered in the character sheet alongside the belt, with a scoped style", async () => {
  const source = await readFile(new URL("../scripts/integrations/dnd5e-sheet-extensions.js",import.meta.url),"utf8");
  assert.match(source,/bindLearningTracker\(root, actor\)/);
  const css = await readFile(new URL("../styles/main.css",import.meta.url),"utf8");
  assert.match(css,/\.rm-learning-dialog/);
});
