import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createStableGearDocumentId } from "../scripts/data/gear-document-ids.js";

globalThis.foundry ??= {
  utils: {
    deepClone: (value) => JSON.parse(JSON.stringify(value)),
    getProperty: (object, path) => String(path ?? "").split(".").reduce((value, key) => value?.[key], object),
    setProperty: (object, path, value) => {
      const keys = String(path ?? "").split(".").filter(Boolean);
      let cursor = object;
      while (keys.length > 1) {
        const key = keys.shift();
        cursor[key] ??= {};
        cursor = cursor[key];
      }
      cursor[keys[0]] = value;
      return true;
    }
  }
};

const {
  FeatsCompendiumService,
  normalizeFeatItems,
  buildLegacyFirearmMasteryPatch,
  syncLegacyFirearmMastery,
  renderFeatDescription
} = await import("../scripts/data/feats-compendium.js");

function loadBundleItems() {
  const bundleUrl = new URL("../cherty-v09-foundry-2014-import-pack/cherty-v09-foundry-2014-bundle.json", import.meta.url);
  return JSON.parse(readFileSync(bundleUrl, "utf8")).items;
}

test("Hardy Spirit shows one long-rest charge on the item, shared by its existing activity", () => {
  const raw = loadBundleItems().find(item => item.system.identifier === "krepkiy-duh");
  const feat = normalizeFeatItems([raw])[0];
  const activity = feat.system.activities["67f38e58a4380c5f"];
  assert.equal(feat.system.uses.max, "1");
  assert.deepEqual(feat.system.uses.recovery.map(({ period, type }) => [period, type]), [["lr", "recoverAll"]]);
  assert.equal(activity.activation.type, "bonus");
  assert.equal(activity.consumption.targets[0].type, "itemUses");
  assert.equal(activity.uses.max, "");
  assert.doesNotMatch(activity.description.chatFlavor, /вручную/u);
});

test("firearm master tuning is an item enchantment, keeps other feat effects, and does not grant a global ranged bonus",()=>{
  const raw=loadBundleItems().find(item=>item.system?.identifier==="master-ognestrelnogo-oruzhiya");
  const extra={_id:"manualEffect0001",name:"Другое",changes:[{key:"system.abilities.str.value",mode:2,value:"1"}]};
  const feat=normalizeFeatItems([{...raw,effects:[...raw.effects,extra]}])[0];
  const activity=Object.values(feat.system.activities).find(a=>a.name==="Настроить огнестрельное оружие");
  assert.equal(activity.type,"enchant");assert.equal(activity.activation.type,"minute");assert.equal(activity.activation.value,10);
  assert.equal(activity.restrictions.type,"weapon");assert.equal(activity.restrictions.allowMagical,true);
  const effect=feat.effects.find(e=>e._id===activity.effects[0]._id);
  assert.equal(effect.type,"enchantment");assert.deepEqual(effect.flags["rebreya-main"].firearmTuning,{startedAt:null});
  assert.ok(feat.effects.some(e=>e._id===extra._id));
  assert.equal(feat.effects.some(e=>e.changes?.some(c=>c.key==="system.bonuses.rwak.attack")),false);
});
test("legacy owned firearm mastery migration targets only the exact generated utility and preserves custom effects",()=>{
 const source=loadBundleItems().find(item=>item.system?.identifier==="master-ognestrelnogo-oruzhiya");
 source._id="owned-feat";source.effects.push({_id:"custom0000000001",name:"Custom",changes:[{key:"system.abilities.str.value",value:"1",mode:2}]});
 const patch=buildLegacyFirearmMasteryPatch(source);
 assert.equal(patch._id,"owned-feat");assert.equal(patch.system.activities["2dde62360d721684"].type,"enchant");
 assert.ok(patch.effects.some(e=>e._id==="custom0000000001"));assert.ok(!patch.effects.some(e=>e._id==="f7ea1e0efb14c7e8"));
 const custom=structuredClone(source);custom.system.activities["2dde62360d721684"].type="enchant";
 assert.equal(buildLegacyFirearmMasteryPatch(custom),null);
 const changed=structuredClone(source);changed.effects.find(e=>e._id==="f7ea1e0efb14c7e8").changes[0].mode=5;
 assert.equal(buildLegacyFirearmMasteryPatch(changed),null);
 assert.equal(normalizeFeatItems([changed])[0].system.activities["2dde62360d721684"].type,"utility");
  const recovery=structuredClone(source);recovery.effects=recovery.effects.filter(e=>e._id!=="f7ea1e0efb14c7e8");
  assert.equal(buildLegacyFirearmMasteryPatch(recovery).system.activities["2dde62360d721684"].type,"enchant");
});
test("custom firearm mastery activity is not overwritten by managed normalization",()=>{
 const source=loadBundleItems().find(item=>item.system?.identifier==="master-ognestrelnogo-oruzhiya");
 source.system.activities["2dde62360d721684"].type="enchant";delete source.system.activities["2dde62360d721684"].flags["rebreya-main"].automation;
 const feat=normalizeFeatItems([source])[0];assert.equal(feat.system.activities["2dde62360d721684"].flags["rebreya-main"].firearmTuning,undefined);
});
test("v14 migrates the original native add change and retains edited phases, formulas or conditions",()=>{
 const raw=loadBundleItems().find(item=>item.system?.identifier==="master-ognestrelnogo-oruzhiya");
 const effect=raw.effects.find(e=>e._id==="f7ea1e0efb14c7e8");
 const row={_id:"nativeRow0123456",key:"system.bonuses.rwak.attack",type:"add",value:1,phase:"initial",priority:null,conditions:"{}",replacement:""};
 delete effect.changes;effect.system={changes:[row]};
 assert.equal(buildLegacyFirearmMasteryPatch(raw)?.system.activities["2dde62360d721684"].type,"enchant");
 for(const authored of [{phase:"final"},{type:"override"},{value:"@prof"},{conditions:'{"equipped":true}'},{priority:70}]){
   effect.system.changes=[{...row,...authored}]; assert.equal(buildLegacyFirearmMasteryPatch(raw),null);
 }
});
test("a converted canonical enchant sheds only its orphan legacy +1, never a modified or still-referenced effect",async()=>{
 const source=loadBundleItems().find(item=>item.system?.identifier==="master-ognestrelnogo-oruzhiya");
 const old=source.effects[0];
 const converted=buildLegacyFirearmMasteryPatch(source);
 const state={...source,effects:converted.effects,system:{...source.system,...converted.system}};
 old.system={changes:[{key:"system.bonuses.rwak.attack",type:"add",value:1,phase:"initial",priority:null,conditions:"{}"}]};delete old.changes;
 state.effects.push(old);
 const activityId="2dde62360d721684",activity=state.system.activities[activityId];
 const other={_id:"manual",type:"utility",effects:[{_id:old._id}]};state.system.activities.manual=other;
 assert.equal(buildLegacyFirearmMasteryPatch(state),null);delete state.system.activities.manual;
 old.system.changes[0].conditions='{"mode":"custom"}';assert.equal(buildLegacyFirearmMasteryPatch(state),null);
 old.system.changes[0].conditions="{}";const saved=structuredClone(activity);let deletes=0;
 const owned={toObject:()=>structuredClone(state),async deleteEmbeddedDocuments(type,ids){assert.equal(type,"ActiveEffect");assert.deepEqual(ids,[old._id]);deletes++;state.effects=state.effects.filter(e=>!ids.includes(e._id));},async update(){assert.fail("already-converted Activity must not be rewritten");}};
 const gm={id:"gm",active:true,isGM:true},world={user:gm,users:{activeGM:gm},actors:{contents:[{items:{contents:[owned]}}]}};
 await syncLegacyFirearmMastery(world);await syncLegacyFirearmMastery(world);
 assert.equal(deletes,1);assert.deepEqual(state.system.activities[activityId],saved);assert.deepEqual(state.effects.map(e=>e._id),["rmFirearmTune001"]);
});
test("owned legacy feat sync runs only on the active GM and retries after a failed write",async()=>{
 const source=loadBundleItems().find(item=>item.system?.identifier==="master-ognestrelnogo-oruzhiya");source._id="owned-feat";
 const state=structuredClone(source);let updates=0,fail=true;
 const item={toObject:()=>structuredClone(state),deleteEmbeddedDocuments:async(_type,ids)=>{state.effects=state.effects.filter(e=>!ids.includes(e._id));},update:async patch=>{updates++;if(fail){fail=false;throw Error("failure");}state.system.activities=patch.system.activities;state.effects=patch.effects;}};
 const user={id:"gm",isGM:true,active:true},gameStub={user,users:{activeGM:user},actors:{contents:[{items:{contents:[item]}}]}};
 await syncLegacyFirearmMastery(gameStub);assert.equal(state.effects.some(e=>e._id==="f7ea1e0efb14c7e8"),false);
 await syncLegacyFirearmMastery(gameStub);assert.equal(state.system.activities["2dde62360d721684"].type,"enchant");assert.equal(updates,2);
 const before=updates;gameStub.users.activeGM={id:"other",isGM:true,active:true};await syncLegacyFirearmMastery(gameStub);assert.equal(updates,before);
});

test("feat bundle mirrors the approved Google Docs V0.9 revision", () => {
  const bundleUrl = new URL("../cherty-v09-foundry-2014-import-pack/cherty-v09-foundry-2014-bundle.json", import.meta.url);
  const bundle = JSON.parse(readFileSync(bundleUrl, "utf8"));
  const sourceItems = bundle.items.filter((item) => !item.flags?.["rebreya-main"]?.choiceOption);
  const byName = new Map(sourceItems.map((item) => [item.name, item]));

  assert.equal(bundle.sourceDocumentId, "1B7HYYioMoemwD3wXQtx9Vy8WrVYkQJ48KRFm7Mbi13w");
  assert.equal(bundle.sourceRevisionId, "ANLCKQnRgsRW2pW1Iayvvv8G-Mf4uOLLBIVHn9vuyXObl7gwNqxazysSbQg_0ApBj05DBfwkt5n2nLq4sguUMQ");
  assert.equal(bundle.sourceFile, "Черты V0.9");
  assert.equal(sourceItems.length, 411);
  assert.equal(byName.get("Агрессивный провокатор")?.system.identifier, "agressivnyy-provokator");
  assert.equal(byName.get("Посвящение в жречество")?.flags.teyvankal.subsection, "*Черты жреца");
  assert.equal(byName.get("Дикая медицина")?.flags.teyvankal.section, "Культурные черты");
  assert.equal(byName.has("Начинающий жрец"), false);
  assert.equal(byName.has("Божественный боец"), false);
});

test("feat descriptions preserve trusted HTML tables and make cell newlines readable", () => {
  const html = renderFeatDescription("<p>До.</p><table><tbody><tr><td>Первая строка\nВторая строка</td></tr></tbody></table>");
  assert.equal(html, "<p>До.</p><table><tbody><tr><td>Первая строка<br>Вторая строка</td></tr></tbody></table>");

  const markdown = renderFeatDescription("Первый абзац.\n\n| к4 | Эффект |\n| --- | --- |\n| 1 | Текст |");
  assert.match(markdown, /<p>Первый абзац\.<\/p><table>/u);

  assert.equal(
    renderFeatDescription("Первое свойство.\nВторое свойство."),
    "<p>Первое свойство.<br>Второе свойство.</p>"
  );

  const feat = normalizeFeatItems(loadBundleItems()).find((item) => item.name === "Создание особых боеприпасов");
  assert.ok(feat);
  assert.match(feat.system.description.value, /<table[\s\S]*<br>[\s\S]*<\/table>/u);
  assert.doesNotMatch(feat.system.description.value, /<(?:td|th)\b[^>]*>[^<]*\n/iu);
});

test("Elemental Adept remains one repeatable runtime-managed feat without choice documents", () => {
  const bundleItems = loadBundleItems();
  const elementalAdepts = bundleItems.filter((item) => item.type === "feat" && item.system?.identifier === "stihiynyy-adept");

  assert.equal(elementalAdepts.length, 1);
  const elementalAdept = elementalAdepts[0];
  assert.equal(elementalAdept.system.prerequisites.repeatable, true);
  assert.equal(
    Object.values(elementalAdept.system.advancement ?? {}).some((advancement) => advancement?.type === "ItemChoice"),
    false
  );
  assert.equal(
    bundleItems.some((item) => item.flags?.["rebreya-main"]?.choiceOption?.parentIdentifier === "stihiynyy-adept"),
    false
  );
  assert.equal(elementalAdept.system.activities && Object.keys(elementalAdept.system.activities).length, 0);
  assert.equal(elementalAdept.effects.length, 0);
  assert.equal(elementalAdept.flags["rebreya-main"].automation.status, "full");
  assert.deepEqual(elementalAdept.flags["rebreya-main"].automation.runtime, {
    service: "ElementalAdeptAutomationService"
  });
  assert.match(elementalAdept.flags["rebreya-main"].automation.notes, /ElementalAdeptAutomationService/u);
});

test("performer feat exposes automated active performance runtime activity", () => {
  const feats = normalizeFeatItems(loadBundleItems());
  const performer = feats.find((feat) => feat.featId === "ispolnitel");
  const activities = Object.values(performer.system.activities);

  assert.equal(activities.length, 1);
  const activity = activities[0];
  assert.equal(activity.name, "Активное выступление");
  assert.equal(activity.type, "utility");
  assert.equal(activity.img, "systems/dnd5e/icons/svg/activity/utility.svg");
  assert.equal(activity.activation.type, "bonus");
  assert.equal(activity.range.value, 60);
  assert.equal(activity.range.units, "ft");
  assert.equal(activity.target.prompt, true);
  assert.equal(activity.target.affects.type, "creature");
  assert.equal(activity.check, undefined);
  assert.deepEqual(activity.consumption.targets, []);
  assert.equal(performer.system.uses.max, "2");
  assert.deepEqual(performer.system.uses.recovery, [{ period: "lr", type: "recoverAll", formula: "" }]);
  assert.deepEqual(activity.flags["rebreya-main"].runtime, {
    action: "activePerformance",
    dc: 20,
    skill: "prf",
    ability: "cha",
    successFormula: "1d5",
    failureFormula: "1d3",
    durationSeconds: 60
  });
  assert.equal(performer.flags["rebreya-main"].automation.status, "active");
});

test("Curse Eater compendium entry delegates all tier mechanics to its runtime service", () => {
  const feats = normalizeFeatItems(loadBundleItems());
  const curseEater = feats.find((feat) => feat.featId === "pozhiratel-proklyatiy");

  assert.ok(curseEater);
  assert.deepEqual(curseEater.effects, []);
  const activity = curseEater.system.activities.rmCurseEaterView;
  assert.equal(activity.type, "utility");
  assert.equal(activity.flags["rebreya-main"].curseEaterWindow, true);
  assert.deepEqual(activity.consumption.targets, []);
  assert.equal(activity.consumption.spellSlot, false);
  assert.equal(curseEater.flags["rebreya-main"].automation.status, "active");
  assert.match(
    curseEater.flags["rebreya-main"].automation.notes,
    /Ступени 1–7.+8.+характеристик.+Мастер/u
  );
});

test("feat sync links actual preallocated UUIDs once and preserves self references as text", async () => {
  const previous = {
    game: globalThis.game,
    foundry: globalThis.foundry,
    Folder: globalThis.Folder,
    FilePicker: globalThis.FilePicker,
    CONST: globalThis.CONST
  };
  const documents = [];
  const folders = [];
  const createBatches = [];
  let updateCount = 0;
  const featPack = {
    collection: "world.rebreya-feats",
    documentName: "Item",
    metadata: { system: "dnd5e" },
    folders: { contents: folders },
    async getDocuments() {
      return documents;
    }
  };
  featPack.documentClass = {
    async createDocuments(data, options) {
      assert.deepEqual(options, { pack: featPack.collection, keepId: true });
      createBatches.push(data);
      for (const source of data) {
        documents.push({
          ...structuredClone(source),
          id: source._id,
          getFlag(scope, key) {
            return this.flags?.[scope]?.[key];
          },
          async update(update) {
            updateCount += 1;
            Object.assign(this, structuredClone(update));
          }
        });
      }
    },
    async deleteDocuments() {
      assert.fail("feat sync should not delete documents in this fixture");
    }
  };
  const glossaryDocument = {
    id: "BloodiedGlossary",
    name: "Окровавленный",
    flags: {
      "rebreya-main": {
        managed: true,
        glossaryTermId: "status:bloodied",
        aliases: ["окровавленного"]
      }
    },
    getFlag(scope, key) {
      return this.flags?.[scope]?.[key];
    }
  };
  const glossaryPack = {
    collection: "world.rebreya-glossary",
    async getDocuments() {
      return [
        glossaryDocument,
        {
          id: "GlossaryAmbig001",
          name: "Первый общий термин",
          flags: {
            "rebreya-main": {
              managed: true,
              glossaryTermId: "term:ambiguous-one",
              aliases: ["Общий термин"]
            }
          },
          getFlag(scope, key) {
            return this.flags?.[scope]?.[key];
          }
        },
        {
          id: "GlossaryAmbig002",
          name: "Второй общий термин",
          flags: {
            "rebreya-main": {
              managed: true,
              glossaryTermId: "term:ambiguous-two",
              aliases: ["общий термин"]
            }
          },
          getFlag(scope, key) {
            return this.flags?.[scope]?.[key];
          }
        }
      ];
    }
  };
  const actionsPack = {
    collection: "world.rebreya-actions",
    async getDocuments() {
      return [];
    }
  };
  const gm = { id: "gm", isGM: true, active: true };
  globalThis.game = {
    user: gm,
    users: { activeGM: gm, contents: [gm] },
    system: { id: "dnd5e" },
    packs: new Map([
      [featPack.collection, featPack],
      [glossaryPack.collection, glossaryPack],
      [actionsPack.collection, actionsPack]
    ])
  };
  globalThis.CONST = { DOCUMENT_OWNERSHIP_LEVELS: { OBSERVER: 2 } };
  globalThis.FilePicker = {
    async browse() {
      return { files: [], dirs: [] };
    }
  };
  globalThis.Folder = {
    async create(data, options) {
      assert.equal(options.pack, featPack.collection);
      const folder = { ...data, id: `feat-folder-${folders.length + 1}` };
      folders.push(folder);
      return folder;
    },
    async deleteDocuments() {}
  };
  globalThis.foundry = {
    ...previous.foundry,
    utils: previous.foundry.utils,
    documents: {
      collections: {
        CompendiumCollection: {
          async createCompendium() {
            assert.fail("existing feat pack must be reused");
          }
        }
      }
    }
  };
  const rawFeats = [
    {
      name: "Первая черта",
      type: "feat",
      system: {
        identifier: "first-feat",
        description: {
          value: "Первая черта делает цель окровавленного, использует Вторая черта, оставляет Общий термин неоднозначным и разрешает Провоцированные атаки.",
          chat: ""
        }
      },
      effects: [],
      flags: { teyvankal: { section: "Общие черты" } }
    },
    {
      name: "Вторая черта",
      type: "feat",
      system: {
        identifier: "second-feat",
        description: {
          value: "Связана с Первой чертой.",
          chat: ""
        }
      },
      effects: [],
      flags: { teyvankal: { section: "Общие черты" } }
    }
  ];

  try {
    const service = new FeatsCompendiumService({
      loadGlossaryReferences: async () => []
    });
    await service.sync(rawFeats);
    const first = documents.find((document) => document.name === "Первая черта");
    const second = documents.find((document) => document.name === "Вторая черта");
    const secondExpectedId = createStableGearDocumentId("feat:second-feat");
    const firstHtml = first.system.description.value;

    assert.equal(second.id, secondExpectedId);
    assert.match(
      firstHtml,
      new RegExp(`@UUID\\[Compendium\\.world\\.rebreya-feats\\.Item\\.${secondExpectedId}\\]\\{Вторая черта\\}`, "u")
    );
    assert.match(firstHtml, /@UUID\[Compendium\.world\.rebreya-glossary\.Item\.BloodiedGlossary\]\{окровавленного\}/u);
    assert.doesNotMatch(firstHtml, /@UUID\[[^\]]+\]\{Первая черта\}/u);
    assert.doesNotMatch(firstHtml, /@UUID\[[^\]]+\]\{Общий термин\}/u);
    assert.equal((firstHtml.match(/@UUID\[/gu) ?? []).length, 2);
    assert.deepEqual(service.lastSyncReport.ambiguous, [{
      featId: "first-feat",
      field: "system.description.value",
      reference: "Общий термин"
    }]);
    assert.deepEqual(service.lastSyncReport.unresolved, [{
      featId: "first-feat",
      field: "system.description.value",
      reference: "Провоцированные атаки"
    }]);

    await service.sync(rawFeats);
    assert.equal(createBatches.length, 1);
    assert.equal(updateCount, 0);
    assert.equal(first.system.description.value, firstHtml);
  }
  finally {
    globalThis.game = previous.game;
    globalThis.foundry = previous.foundry;
    globalThis.Folder = previous.Folder;
    globalThis.FilePicker = previous.FilePicker;
    globalThis.CONST = previous.CONST;
  }
});
