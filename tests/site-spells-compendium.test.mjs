import test from "node:test";
import assert from "node:assert/strict";
import { SiteSpellsCompendiumService } from "../scripts/data/site-spells-compendium.js";

test("a same-hash spell refresh repairs only old generated fields and is repeatable", async t => {
  const originals = new Map(["game", "foundry", "Item"].map(key => [key, globalThis[key]]));
  t.after(() => {
    for (const [key, value] of originals) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  });
  const records = [1, 2, 3, 4, 5].map(id => ({
    id, name: "Свет " + id, level: 1, content_hash: "hash-" + id,
    details: id >= 3 ? "Свет." : "Свет.\n\n### На больших уровнях\n\nЯрче.",
    higherLevel: id >= 3 ? "" : "Ярче.",
    duration: "1 день", spellRange: "Без ограничений",
  }));
  const old = "<p>Свет.</p><p>### На больших уровнях</p><p>Ярче.</p><p><strong>На высоких уровнях.</strong> Ярче.</p>";
  const docs = records.map(({ id, content_hash }) => ({
    id: "spell-" + id,
    system: {
      description: { value: id === 1 ? old : id === 2 ? old + "<p>Запись мастера.</p>" : "<p>Свет.</p>" },
      duration: id >= 4 ? { units: "spec", value: null } : { units: "hour", value: 6 },
      range: { units: "spec", value: null, special: id === 4 ? "Без ограничений" : "Как указано мастером" },
    },
    getFlag: (_scope, field) => field === "managed" || {
      id, entity: "spells", contentHash: content_hash, spellTemplate: id === 5 ? 2 : undefined,
    },
  }));
  const pack = {
    collection: "world.rebreya-site-spells", documentName: "Item", metadata: { system: "dnd5e" },
    folders: [{ id: "lv1", name: "1-й круг" }], getDocuments: async () => docs,
  };
  globalThis.game = { user: { isGM: true }, system: { id: "dnd5e" },
    packs: new Map([[pack.collection, pack]]), settings: { get: () => ({}), set: async () => {} } };
  globalThis.foundry = { utils: { deepClone: structuredClone } };
  const updates = [];
  globalThis.Item = { implementation: { updateDocuments: async (rows, options) => {
    assert.equal(options.pack, pack.collection);
    updates.push(...rows);
    for (const { _id, ...patch } of rows) {
      const doc = docs.find(d => d.id === _id);
      for (const [key, value] of Object.entries(patch)) {
        if (!key.startsWith("system.")) continue;
        const [, group, field] = key.split(".");
        doc.system[group][field] = value;
      }
    }
  } } };
  const service = new SiteSpellsCompendiumService({ site: { api: {
    baseUrl: "https://rebreya.com", async *iterate() { yield* records; },
  } } });
  assert.equal((await service.sync({ notify: false })).updated, 2);
  assert.equal((await service.sync({ notify: false })).unchanged, 5);
  assert.deepEqual(updates.map(row => row._id), ["spell-1", "spell-4"]);
  assert.equal(docs[0].system.description.value, "<p>Свет.</p><h3>На больших уровнях</h3><p>Ярче.</p>");
  assert.deepEqual(docs[0].system.duration, { units: "hour", value: 6 });
  assert.equal(docs[0].system.range.special, "Как указано мастером");
  assert.deepEqual(docs[3].system.duration, { units: "day", value: 1 });
  assert.deepEqual(docs[3].system.range, { units: "any", special: "", value: null });
  assert.equal(docs[4].system.duration.units, "spec");
  assert.equal(updates[1]["flags.rebreya-main.site.spellTemplate"], 2);
  assert.match(docs[1].system.description.value, /Запись мастера/u);
});
