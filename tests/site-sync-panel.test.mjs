import test from "node:test";
import assert from "node:assert/strict";
import { resolveStateConflict } from "../scripts/integrations/site-sync-panel.js";
import * as panel from "../scripts/integrations/site-sync-panel.js";

function setup(t, decisions) {
  const dialogs = [], notes = [];
  globalThis.foundry = { applications: { api: { DialogV2: { wait: async dialog => {
    dialogs.push(dialog);
    return decisions.shift() ?? "cancel";
  } } } } };
  globalThis.ui = { notifications: {
    info: text => notes.push(["info", text]), error: text => notes.push(["error", text]), warn: text => notes.push(["warn", text]),
  } };
  t.after(() => { delete globalThis.foundry; delete globalThis.ui; });
  return { dialogs, notes };
}

test("share-code prompts match the two website steps and distinguish creation, initial import and reconnection", async t => {
  const { dialogs } = setup(t, ["cancel", "cancel", "cancel"]);
  const api = { siteShareImport: {}, characterSync: { getLink: actor => actor.link } };
  await panel.runShareCodeImport(api);
  await panel.runShareCodeImport(api, { actor: { name: "Первый" } });
  await panel.runShareCodeImport(api, { actor: { name: "Второй", link: { id: 4 } } });
  for (const dialog of dialogs) assert.match(dialog.content, /В Foundry.*Получить код/u);
  assert.match(dialogs[0].content, /новый персонаж/iu);
  assert.match(dialogs[1].content, /заменит.*данные/iu);
  assert.match(dialogs[2].content, /без замены/iu);
  assert.match(dialogs[1].buttons[0].label, /в этот лист/iu);
  assert.match(dialogs[2].buttons[0].label, /связать заново/iu);
});

test("reconnecting the same sheet presents disputed values instead of reporting a new import", async t => {
  const { dialogs, notes } = setup(t, ["fixture", "cancel"]);
  const remote = { stateHash: "v2", currentHp: 3, maxHp: 30 };
  const actor = { name: "Лист" };
  await panel.runShareCodeImport({
    characterSync: { localStatePatch: () => ({ currentHp: 4, maxHp: 30 }) },
    siteShareImport: { importByCode: async () => ({
      actor, route: "existing", result: { reconnected: true, conflict: true, remote },
    }) },
  }, { actor });
  assert.match(dialogs[1]?.content ?? "", /4\/30/u);
  assert.match(dialogs[1].content, /3\/30/u);
  assert.ok(!notes.some(([, line]) => /импортировано|синхронизировано/iu.test(line)));
});

test("the dialog lists character choices as text, separately from live resource sync", async t => {
  const { dialogs } = setup(t, ["close"]);
  await panel.openSyncDialog({}, { characterSync: {
    getLink: () => ({ id: 21, chosenOptions: ["Воин: Защита", "Колдун: Взор <двух> умов"] }),
  } });
  assert.match(dialogs[0].content, /Выбрано на сайте/u);
  assert.match(dialogs[0].content, /Воин: Защита/u);
  assert.match(dialogs[0].content, /Взор &lt;двух&gt; умов/u);
});

test("the account picker shows the full multiclass and fetches the selected id, never importing the preview", async t => {
  const { dialogs, notes } = setup(t, ["link", "17"]);
  const picked = [];
  const actor = { name: "Мой герой" };
  const preview = { id: 17, name: "Лира", gameClass: "Волшебник", level: 5,
    data: { multiclass: [{ gameClass: "Колдун", level: "2" }] } };
  await panel.openSyncDialog(actor, {
    site: { isAuthenticated: () => true },
    characterSync: {
      getLink: () => null, localSignature: () => "original", findActorLinkedTo: () => null,
      listCharacters: async options => { assert.equal(options.summary, true); return [preview]; },
      importFromAccount: async (sheet, id, options) => {
        picked.push([sheet, id, options.opening]);
        return { character: { name: "Лира" }, warnings: [] };
      },
    },
  });
  assert.equal(notes.some(([kind]) => kind === "error"), false);
  assert.deepEqual(picked, [[actor, 17, "original"]]);
  assert.match(dialogs[1].content, /Волшебник 5.*Колдун 2.*7 ур/u);
  assert.match(dialogs[1].content, /заменит/iu);
});

test("the sheet describes manual sync honestly and never defaults to a rebuild", async t => {
  const { dialogs, notes } = setup(t, ["push"]);
  const api = {
    site: { isAuthenticated: () => true },
    characterSync: {
      getLink: () => ({ id: 21, syncMode: "manual-state-push", lastSyncAt: "2026-03-19" }),
      pushState: async () => ({ ok: true, warnings: ["Проверьте состояния."] }),
    },
  };
  await panel.openSyncDialog({}, api);
  assert.match(dialogs[0].content, /только вручную/iu);
  assert.doesNotMatch(dialogs[0].content, /Последняя синхронизация:/u);
  assert.equal(dialogs[0].buttons.find(b => b.default).action, "push");
  assert.match(dialogs[0].buttons.find(b => b.action === "push").label, /Синхронизировать/u);
  assert.deepEqual(notes.map(n => n[0]), ["info", "warn"]);
  assert.doesNotMatch(notes[0][1], /отправлено/u);
});

test("a changed site cannot open or refresh a namesake character", async t => {
  const { dialogs } = setup(t, ["close"]);
  await panel.openSyncDialog({}, {
    site: { isAuthenticated: () => true },
    characterSync: { getLink: () => ({ id: 7, baseUrl: "https://old.example.invalid" }) },
  });
  assert.match(dialogs[0].content, /другим сайтом/iu);
  assert.deepEqual(dialogs[0].buttons.map(b => b.action), ["code", "close"]);
});

test("a decision on an older link does not apply to the next character on that sheet", async t => {
  const { notes } = setup(t, []);
  const link = { id: 7 };
  let writes = 0;
  globalThis.foundry.applications.api.DialogV2.wait = async () => { link.id = 13; return "push"; };
  await panel.openSyncDialog({}, {
    site: { isAuthenticated: () => true },
    characterSync: { getLink: () => link, pushState: async () => { writes++; return { ok: true }; } },
  });
  assert.equal(writes, 0);
  assert.equal(notes[0]?.[0], "warn");
});

test("a vetoed automatic sync switch does not report success or trigger a pull", async t => {
  const { notes } = setup(t, ["autosync"]);
  let pulls = 0;
  await panel.openSyncDialog({ update: async () => {} }, {
    site: { isAuthenticated: () => true },
    characterSync: { getLink: () => ({ id: 7, autoSync: false }), getLinkToken: () => "fixture" },
    siteAutoSync: { isWorldEnabled: () => true, pullActor: () => pulls++ },
  });
  assert.equal(pulls, 0);
  assert.equal(notes[0]?.[0], "error");
});

test("no success message after an unconfirmed manual sync", async t => {
  const { notes } = setup(t, ["push"]);
  await panel.openSyncDialog({}, {
    site: { isAuthenticated: () => true },
    characterSync: { getLink: () => ({ id: 7 }), pushState: async () => ({ ok: false }) },
  });
  assert.equal(notes[0]?.[0], "error");
});

test("only disputed counters go into the comparison, with separate readable labels and zeroes", async t => {
  const { dialogs } = setup(t, ["cancel"]);
  const remote = { stateHash: "v2", currentHp: 9, maxHp: 20, currency: { gp: 21 }, tempHp: 6 };
  const characterSync = { localStatePatch: () => ({ currentHp: 0, maxHp: 16, currency: { gp: 4 }, tempHp: 6 }) };
  await resolveStateConflict({}, { characterSync }, { remote, conflicts: [
    { path: "hpPair", local: { currentHp: 0, maxHp: 16 }, remote: { currentHp: 9, maxHp: 20 } },
    { path: "currency.gp", local: 4, remote: 21 },
    { path: "usedHitDice.d10", local: 0, remote: 2 },
    { path: "usedSlots.pact", local: 1, remote: 0 },
    { path: "deathSaves.failures", local: 1, remote: 2 },
  ] });
  const content = dialogs[0].content;
  const table = content.match(/<table[^>]*>([\s\S]+?)<\/table>/u)?.[1] ?? "";
  assert.match(table, /Foundry.*На сайте/su);
  assert.match(table, /Хиты.*0\/16.*9\/20/su);
  assert.match(table, /ЗМ.*4.*21/su);
  assert.match(table, /к10.*0.*2/su);
  assert.match(table, /договора.*1.*0/su);
  assert.match(table, /Провалы.*1.*2/su);
  assert.doesNotMatch(table, /временные хиты|hpPair|deathSaves|usedHitDice|usedSlots|currency/iu);
  assert.match(content, /<details>.*временные хиты 6.*<\/details>/su);
  assert.equal(dialogs[0].buttons.find(b => b.default).action, "cancel");
});

test("changing the sheet while the decision is open updates the disputed values", async t => {
  const { dialogs } = setup(t, []);
  let hp = 4;
  globalThis.foundry.applications.api.DialogV2.wait = async dialog => {
    dialogs.push(dialog);
    hp = 7;
    return dialogs.length === 1 ? "keep" : "cancel";
  };
  const characterSync = {
    localStatePatch: () => ({ currentHp: hp }), localSignature: () => String(hp),
    previewConflicts: () => [{ path: "currentHp", local: hp, remote: 10 }],
  };
  await resolveStateConflict({}, { characterSync }, { remote: { stateHash: "v3", currentHp: 10 } });
  assert.match(dialogs[0].content, /<td>4<\/td>/u);
  assert.match(dialogs[1].content, /<td>7<\/td>/u);
  assert.doesNotMatch(dialogs[1].content, /<td>4<\/td>/u);
});

test("a stale dialog without remaining conflicts only offers a conditional merge or cancel", async t => {
  const { dialogs, notes } = setup(t, ["merge"]);
  const remote = { stateHash: "v3", currentHp: 8 };
  let options;
  const characterSync = {
    localStatePatch: () => ({ currentHp: 8 }), localSignature: () => "live",
    previewConflicts: () => [],
    pushState: async (_, opts) => { options = opts; return { ok: true }; },
  };
  await resolveStateConflict({}, { characterSync }, { remote });
  assert.deepEqual(dialogs[0].buttons.map(b => b.action), ["merge", "cancel"]);
  assert.equal(options.selectedSignature, "live");
  assert.equal(options.remote, remote);
  assert.equal(options.force || options.acceptSite, false);
  assert.equal(notes[0][0], "info");
});

test("conflict descriptions use readable site conditions and dice instead of internal keys", async t => {
  const { dialogs } = setup(t, ["cancel"]);
  const remote = { stateHash: "v2", usedHitDice: { d6: 1, d10: 2 }, conditions: ["sbityy-s-nog", "bless"] };
  const characterSync = { localStatePatch: () => ({ conditions: ["otravlennyy"] }) };
  await resolveStateConflict({}, { characterSync }, { remote });
  assert.match(dialogs[0].content, /сбитый с ног/iu);
  assert.match(dialogs[0].content, /отравленный/iu);
  assert.match(dialogs[0].content, /bless/u);
  assert.match(dialogs[0].content, /к10/u);
});

test("the player sees both states and a second conflict is never reported as a successful push", async t => {
  const { dialogs, notes } = setup(t, ["keep", "cancel"]);
  const remote = { stateHash: "v2", currentHp: 8, maxHp: 20, deathSaves: { successes: 2, failures: 1 } };
  const calls = [];
  const characterSync = {
    localStatePatch: () => ({ currentHp: 5, maxHp: 20, tempHp: 3 }),
    pushState: async (_, opts) => {
      calls.push(opts);
      return { conflict: true, remote: { ...remote, stateHash: "v3", currentHp: 7 } };
    },
  };
  await resolveStateConflict({}, { characterSync }, { remote });
  assert.equal(calls[0].remote, remote);
  assert.equal(calls[0].force, true);
  assert.equal(dialogs.length, 2);
  assert.match(dialogs[0].content, /5\/20/u);
  assert.match(dialogs[0].content, /8\/20/u);
  assert.match(dialogs[0].content, /спасброски от смерти 2\/1/u);
  assert.match(dialogs[1].content, /7\/20/u);
  assert.equal(dialogs[0].buttons.find(b => b.default).action, "cancel");
  assert.deepEqual(notes, []);
});

test("accepting the site resolves the shown conflict through the same conditional merge", async t => {
  const { notes } = setup(t, ["accept"]);
  const remote = { stateHash: "v2", currentHp: 8, maxHp: 20 };
  const calls = [];
  const characterSync = {
    localStatePatch: () => ({ currentHp: 5, maxHp: 20 }),
    pushState: async (_, opts) => { calls.push(opts); return { ok: true }; },
  };
  await resolveStateConflict({}, { characterSync }, { remote });
  assert.equal(calls[0].remote, remote);
  assert.equal(calls[0].acceptSite, true);
  assert.equal(notes[0][0], "info");
});
