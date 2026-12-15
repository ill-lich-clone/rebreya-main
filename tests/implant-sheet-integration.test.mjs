import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("modification tab delegates item rows to the native inventory renderer", async () => {
  const template = await readFile(
    new URL("../templates/modification-tab.hbs", import.meta.url),
    "utf8"
  );
  assert.match(
    template,
    /\{\{> "systems\/dnd5e\/templates\/inventory\/inventory\.hbs"\s*\}\}/u
  );
  assert.doesNotMatch(template, /href=|data-link|Бросок/u);
  assert.doesNotMatch(template, /rm-(?:implant|modification)-(?:card|tile)/u);
  assert.match(template, /modification\.used/u);
  assert.match(template, /modification\.capacity/u);
});

test("modification styles stay scoped and collapse cleanly on narrow sheets", async () => {
  const styles = await readFile(new URL("../styles/main.css", import.meta.url), "utf8");
  assert.match(styles, /\.tab\.rm-modification-tab/u);
  assert.match(styles, /@container\s*\(max-width:\s*700px\)/u);
  assert.match(styles, /\.rm-modification-tab__header/u);
});

test("implant prompt opens modally, has one action and dismisses without applying", async (t) => {
  const { ImplantService } = await import("../scripts/data/implant-service.js");
  t.mock.method(ImplantService.prototype, "hasImplants", () => true);
  t.mock.method(ImplantService.prototype, "getActorSnapshot", () => ({
    capacity: 1, used: 0, remaining: 1, entries: [], artisanTools: []
  }));
  const apply = t.mock.method(ImplantService.prototype, "applyLoadout");
  const previous = globalThis.DialogV2;
  t.after(() => { globalThis.DialogV2 = previous; });
  globalThis.DialogV2 = { wait: async (options) => {
    assert.equal(options.modal, true);
    assert.deepEqual(options.buttons.map(({ label }) => label), ["Применить"]);
    assert.doesNotMatch(options.content, /Шаг 1\/1|Пропустить/u);
    return null;
  } };
  const service = new ImplantService();
  assert.deepEqual(await service.chooseImplantsAfterLongRest({ isOwner: true }, {
    progress: { current: 1, total: 1 }
  }), { status: "skipped" });
  assert.equal(apply.mock.callCount(), 0);
});

test("the read-only overview keeps properties separate and the draft compares every setting", async () => {
  const html = await readFile(new URL("../templates/modification-tab.hbs",import.meta.url),"utf8");
  assert.match(html,/modification.effectiveCount/);
  assert.match(html,/{{#if effective}}[\s\S]*{{effect}}/);
  const { describeImplantChange } = await import("../scripts/ui/implant-loadout-dialog.js");
  const current = { displayName:"Станок №1", installed:true, installedCount:1, spentPoints:1, united:false, artisanToolId:"" };
  const change = patch => describeImplantChange(current,{...current,...patch},[{id:"s",name:"Кузнец"}]);
  assert.equal(change({}), "");
  assert.match(change({installed:false}), /Снять.*Станок №1/);
  assert.match(change({installedCount:2}), /1 → 2/);
  assert.match(change({spentPoints:3}), /1 → 3/);
  assert.match(change({united:true}), /объединение/);
  const safe = {...current,united:true,compatibility:{requiresUnion:false}};
  assert.match(describeImplantChange(safe,current,[]), /объединение выкл/);
  assert.match(change({artisanToolId:"s"}), /Кузнец/);
  assert.match(describeImplantChange({...current,installed:false}, current, []), /Установить/);
});
