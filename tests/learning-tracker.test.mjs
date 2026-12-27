import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { getLearningState, loadLearningTypes, saveLearning } from "../scripts/data/learning-tracker.js";

const catalog = JSON.parse(await readFile(new URL("../data/downtime-activities-teyvankal-v01.json", import.meta.url)));
const types = await loadLearningTypes(async () => ({ ok: true, json: async () => catalog }));
const skill = { type: "skill", name: "Атлетика", weeks: 0, total: null, learned: true };
const language = { type: "language", name: "Эльфийский", weeks: 3, total: 7, learned: false };
function character(entries = [], ...feats) {
  let flag = { adjustment: 0, entries };
  return {
    type: "character", isOwner: true,
    system: { abilities: { int: { mod: 4 } }, attributes: { prof: 3 }, currency: { gp: 75 } },
    itemTypes: { feat: feats.map(name => ({ name, type: "feat" })) },
    writes: [],
    getFlag: () => flag,
    async setFlag(scope, key, next) { this.writes.push([scope, key, next]); flag = next; }
  };
}

test("the seven options keep their authored prices and point costs, cached after a successful load", async () => {
  assert.deepEqual(types.map(t => t.id), ["language","tool","firearm","weapon","skill","tool-expertise","skill-expertise"]);
  assert.deepEqual(types.map(t => t.learningPoints), [1,1,2,2,3,5,9]);
  assert.deepEqual(types.map(t => t.weeklyCost), [25,25,100,25,30,100,150]);
  assert.equal(await loadLearningTypes(() => assert.fail("duplicate fetch")), types);
});

test("two equally priced courses keep distinct labels and follow their own table entries", async () => {
  assert.deepEqual(types.map(t => t.label), [
    "Язык", "Инструмент", "Огнестрельное оружие", "Простое или воинское оружие", "Навык",
    "Компетентность в инструменте", "Компетентность в навыке"
  ]);
  const updated = structuredClone(catalog);
  const table = updated.activities.find(a => a.id === "training").rankTable.reverse();
  table.find(row => row.training === "Инструмент").weeklyCost = 30;
  const fresh = await import("../scripts/data/learning-tracker.js?reordered");
  const changed = await fresh.loadLearningTypes(async () => ({ ok: true, json: async () => updated }));
  assert.equal(changed.find(t => t.id === "tool").weeklyCost, 30);
  assert.equal(changed.find(t => t.id === "language").weeklyCost, 25);
});

test("failed catalog requests can retry and concurrent loads share one fetch", async () => {
  const fresh = await import("../scripts/data/learning-tracker.js?retry");
  await assert.rejects(fresh.loadLearningTypes(async () => ({ok: false})));
  let calls = 0;
  const load = () => fresh.loadLearningTypes(async () => {
    calls++;
    return { ok: true, json: async () => catalog };
  });
  assert.deepEqual(await Promise.all([load(),load()]), [types,types]);
  assert.equal(calls, 1);
});

test("the minimum, education grades, trained rounding and signed adjustments stack once", () => {
  const actor = character();
  actor.system.abilities.int.mod = -2;
  assert.equal(getLearningState(actor, types).max, 2);
  for (const [name, bonus] of [["Простое образование",2],["Среднее образование",3],["Полное образование",4]]) {
    assert.equal(getLearningState(character([], name, name), types).max, 11 + bonus);
  }
  assert.equal(getLearningState(character([], "Обучаемый"), types).max, 16);
  const trained = character([], "Обучаемый", "Простое образование", "Полное образование", "Обучаемый");
  assert.equal(getLearningState(trained, types, { adjustment: -1, entries: [] }).max, 21);
  assert.equal(getLearningState(trained, types, { adjustment: -40, entries: [] }).max, 0);
  const imported = character();
  imported.itemTypes.feat.push({ system: { identifier: "obuchaemyy" }, name: "Переименовано" });
  assert.equal(getLearningState(imported, types).max, 16);
});

test("only marked rows spend points, weeks and target are manual even with Обучаемый", async () => {
  const a = character([skill,language], "Обучаемый");
  const before = getLearningState(a, types);
  assert.equal(before.used, 3);
  assert.deepEqual(before.entries, [skill, language]);
  assert.equal(await saveLearning(a, types, before, before), false);
  assert.equal(a.writes.length, 0);
  const draft = { adjustment: 2, entries: [skill, { ...language, weeks: 3.5, learned: true }] };
  await saveLearning(a, types, draft, before);
  assert.deepEqual(a.writes, [["rebreya-main", "learningTracker", draft]]);
  assert.equal(getLearningState(a, types).used, 4);
  assert.equal(a.system.currency.gp, 75);
  assert.equal(before.entries[1].weeks, 3);
  await assert.rejects(saveLearning(a, types, before, before), /измен/);
});

test("a limit drop keeps rows, permits progress and a same-save swap, and bars further spending", async () => {
  const a = character([skill, language]);
  a.system.abilities.int.mod = -1;
  const before = getLearningState(a, types);
  assert.equal(before.used, 3);
  assert.equal(before.max, 2);
  await assert.rejects(saveLearning(a, types, { ...before, entries: [skill, {...language, learned: true}] }, before), /очк/);
  assert.equal(a.writes.length, 0);
  await saveLearning(a, types, {...before, entries: [skill, {...language, weeks: 4}]}, before);
  const next = getLearningState(a, types);
  await saveLearning(a, types, { ...next, entries: [{ ...language, learned: true }] }, next);
  assert.equal(getLearningState(a, types).used, 1);
});

test("rights and all row values are rechecked at save", async () => {
  const a = character();
  const before = getLearningState(a, types);
  for (const row of [{...skill, name:"  "}, {...skill, weeks:-1}, {...skill, total:NaN},
    {...skill, learned:"false"}, {...skill,type:"unknown"}]) {
    await assert.rejects(saveLearning(a, types, { adjustment:0, entries:[row] }, before));
  }
  a.isOwner = false;
  await assert.rejects(saveLearning(a, types, { adjustment:0, entries:[skill] }, before), /прав/);
  assert.equal(a.writes.length, 0);
  globalThis.game = { user: { isGM: true } };
  try {
    await saveLearning(a, types, { adjustment:0, entries:[skill] }, before);
    assert.equal(a.writes.length, 1);
  } finally { delete globalThis.game; }
});

test("saving uses one current feat snapshot even if the character changed during editing", async () => {
  const a = character([], "Обучаемый");
  const before = getLearningState(a, types);
  let reads = 0;
  Object.defineProperty(a, "itemTypes", { get() { reads++; return { feat: [] }; } });
  await assert.rejects(saveLearning(a, types, {
    adjustment: 0, entries: [skill, {...language, type:"skill-expertise", learned:true}]
  }, before), /очк/);
  assert.equal(reads, 1);
  assert.equal(a.writes.length, 0);
});
