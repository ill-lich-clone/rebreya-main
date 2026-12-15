import test from "node:test";
import assert from "node:assert/strict";

import { RebreyaCharacterSync } from "../scripts/integrations/rebreya-character-sync.js";
import { LinkRevoked } from "../scripts/integrations/rebreya-site-api.js";

// RebreyaCharacterSync with a fake site service + Actor: verifies the link-token
// path is used for state push/pull and re-import, and that a revoked token is
// dropped from this browser.

globalThis.game = { user: { id: "player1" }, modules: { get: () => ({ version: "1.4.84" }) }, actors: [] };

function makeActor() {
  const flags = { "rebreya-main": { siteCharacter: { id: 7, lastStateHash: "" } } };
  return {
    id: "A1",
    uuid: "Actor.A1",
    system: { attributes: { hp: { value: 5, max: 20 } }, spells: {}, currency: {} },
    statuses: new Set(),
    getFlag: (scope, key) => flags[scope]?.[key],
    async update(data) {
      if (data.flags?.["rebreya-main"]?.siteCharacter) flags["rebreya-main"].siteCharacter = data.flags["rebreya-main"].siteCharacter;
      for (const [path, value] of Object.entries(data)) {
        if (path === "flags.rebreya-main.siteCharacter") flags["rebreya-main"].siteCharacter = value;
      }
    },
  };
}

function makeSite({ token = "TOK", authed = false, api = {} } = {}) {
  const tokens = token ? { A1: { token } } : {};
  const calls = [];
  const wrap = (name, fn) => async (...args) => { calls.push([name, ...args]); return fn(...args); };
  return {
    calls,
    tokens,
    isAuthenticated: () => authed,
    getLinkToken: (id) => tokens[id] ?? null,
    clearLinkToken: async (id) => { delete tokens[id]; },
    api: {
      baseUrl: "https://rebreya.com",
      getLinkedState: wrap("getLinkedState", api.getLinkedState ?? (async () => ({ stateHash: "v1" }))),
      patchLinkedState: wrap("patchLinkedState", api.patchLinkedState ?? (async () => ({ stateHash: "sha256:new" }))),
      getLinkedCharacter: wrap("getLinkedCharacter", api.getLinkedCharacter ?? (async () => ({ id: 7, name: "Тайрен" }))),
      getCharacterState: wrap("getCharacterState", async () => { throw new Error("JWT path must not be used"); }),
      patchCharacterState: wrap("patchCharacterState", async () => { throw new Error("JWT path must not be used"); }),
    },
  };
}

test("an Actor relink during a state read cancels the write even for identical versions", async () => {
  const actor = makeActor();
  const site = makeSite({ api: { getLinkedState: async () => {
    actor.getFlag("rebreya-main", "siteCharacter").id = 8;
    site.tokens.A1 = { siteId: 8, token: "next" };
    return { stateHash: "same" };
  } } });
  const sync = new RebreyaCharacterSync({ site });
  await assert.rejects(sync.pushState(actor), /связь персонажа/iu);
  assert.deepEqual(site.calls.map(c => c[0]), ["getLinkedState"]);
  assert.equal(sync.getLink(actor).lastStateHash, "");
});

test("a link for the previous character is never used for the current one", async () => {
  const site = makeSite();
  const actor = makeActor();
  site.tokens.A1.siteId = 8;
  const sync = new RebreyaCharacterSync({ site });
  assert.equal(sync.canSync(actor), false);
  await assert.rejects(sync.pushState(actor), /свяжите/iu);
  assert.equal(site.calls.length, 0);
});

test("manual and automatic work share an Actor queue; a failed write releases it", async () => {
  const actor = makeActor();
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  const site = makeSite({ api: {
    patchLinkedState: async () => { started.resolve(); await gate.promise; throw new Error("offline"); },
  } });
  const sync = new RebreyaCharacterSync({ site });
  sync.getLink(actor).lastStateHash = "v1";
  const writing = sync.pushState(actor);
  await started.promise;
  const read = sync.fetchRemoteState(actor);
  await Promise.resolve();
  const before = site.calls.map(c => c[0]);
  gate.resolve();
  await assert.rejects(writing, /offline/);
  assert.equal((await read).stateHash, "v1");
  assert.deepEqual(before, ["getLinkedState", "patchLinkedState"]);
});

test("a queued replacement cannot overwrite changes made after the player confirmed it", async () => {
  const actor = makeRichActor();
  const gate = Promise.withResolvers();
  const site = makeSite({ api: { getLinkedState: () => gate.promise } });
  const sync = new RebreyaCharacterSync({ site });
  const read = sync.fetchRemoteState(actor);
  const replacing = sync.importBuild(actor, { id: 8, name: "Лира", currentHp: 30, maxHp: 30 },
    { importItems: false, embedSpells: false, syncMode: "link-token" });
  actor.system.attributes.hp.value = 13;
  gate.resolve({ stateHash: "old" });
  await read;
  await assert.rejects(replacing, /лист изменился/iu);
  assert.equal(sync.getLink(actor).id, 7);
  assert.equal(actor.system.attributes.hp.value, 13);
  assert.equal(actor.updates.length, 0);
  assert.equal(sync.canSync(actor), true);
});

test("a vetoed refresh on the same connection must stop before removing any spells", async () => {
  const actor = makeRichActor();
  const site = makeSite({ api: { getLinkedCharacter: async () => ({
    id: 7, name: "Лира", updatedAt: "2026-12-15T12:00:00Z", data: { spells: [] },
  }) } });
  const sync = new RebreyaCharacterSync({ site });
  await sync.linkActor(actor, { id: 7, updatedAt: "2026-12-14T12:00:00Z" }, { syncMode: "link-token" });
  actor.items.push({ type: "spell", id: "previous", getFlag: (_, key) => key === "siteSpell" ? 7 : undefined });
  const removed = [];
  actor.update = async () => undefined;
  actor.deleteEmbeddedDocuments = async (_type, ids) => removed.push(...ids);
  await assert.rejects(sync.refreshBuild(actor, { importItems: false }), /не удалось сохранить/iu);
  assert.deepEqual(removed, []);
  assert.equal(sync.getLink(actor).lastSiteUpdatedAt, "2026-12-14T12:00:00Z");
});

test("a stale poll or dialog cannot be applied after the Actor was relinked", async () => {
  const site = makeSite({ api: { getLinkedState: async () => ({ currentHp: 3, stateHash: "v1" }) } });
  const actor = makeRichActor();
  const sync = new RebreyaCharacterSync({ site });
  const poll = await sync.fetchRemoteState(actor);
  sync.getLink(actor).id = 8;
  site.tokens.A1 = { siteId: 8, token: "other" };
  await assert.rejects(sync.applySiteState(actor, poll), /связь персонажа/iu);
  await assert.rejects(sync.pushState(actor, { remote: poll, force: true }), /связь персонажа/iu);
  assert.equal(actor.system.attributes.hp.value, 20);
  assert.deepEqual(site.calls.map(c => c[0]), ["getLinkedState"]);
});

test("a pull acknowledges only planned fields, not a local spend or status added during Actor.update", async () => {
  const actor = makeRichActor();
  const remote = { stateHash: "v1", currentHp: 14, conditions: [], currency: { gp: 10 } };
  const site = makeSite({ api: {
    getLinkedState: async () => remote,
    patchLinkedState: async (_key, patch) => ({ ...remote, ...patch, stateHash: "v2" }),
  } });
  const sync = new RebreyaCharacterSync({ site });
  const update = actor.update;
  actor.update = async function(data, options) {
    await update.call(this, data, options);
    if (data.system) {
      this.system.currency.gp = 6;
      this.statuses.add("poisoned");
    }
  };
  await sync.applySiteState(actor, remote);
  assert.equal(actor.system.attributes.hp.value, 14);
  assert.equal(sync.isLocallyDirty(actor), true);
  assert.equal(actor.statuses.has("poisoned"), true);
  await sync.pushState(actor);
  const { clientSync, ...sent } = site.calls.find(c => c[0] === "patchLinkedState")[2];
  assert.deepEqual(sent, { expectedStateHash: "v1", currency: { gp: 6 }, conditions: ["otravlennyy"] });
  assert.equal(sync.isLocallyDirty(actor), false);
});

test("a read in flight cannot overwrite an intervening local edit on import or polling", async () => {
  const actor = makeRichActor();
  const site = makeSite({ api: { getLinkedState: async () => {
    actor.system.attributes.hp.value = 11;
    return { currentHp: 17, stateHash: "v1" };
  } } });
  const sync = new RebreyaCharacterSync({ site });
  await assert.rejects(sync.applySiteState(actor), /измен/iu);
  assert.equal(actor.system.attributes.hp.value, 11);
  const poll = await sync.fetchRemoteState(actor);
  actor.system.attributes.hp.value = 9;
  await assert.rejects(sync.applySiteState(actor, poll), /измен/iu);
  assert.equal(actor.system.attributes.hp.value, 9);
  assert.equal(sync.getLink(actor).lastStateHash, "");
});

test("refresh is build-only: it does not restore a just-used slot or replace ongoing play", async () => {
  const actor = makeRichActor();
  const site = makeSite({ api: {
    getLinkedCharacter: async () => ({ id: 7, name: "Тайрен", currentHp: 28, maxHp: 30,
      data: { tempHp: 4, usedSlots: { 1: 0 }, currency: { gp: 99 }, exhaustion: 2, inspiration: true } }),
    getLinkedState: async () => ({ currentHp: 28, usedSlots: { 1: 0 }, stateHash: "v2" }),
  } });
  const sync = new RebreyaCharacterSync({ site });
  await sync.applySiteState(actor, { stateHash: "v1", currentHp: 20 });
  sync.getLink(actor).lastSyncAt = "2024-01-02T03:04:05.000Z";
  const update = actor.update;
  actor.update = async function(data, options) {
    await update.call(this, data, options);
    if (data.name) this.system.spells.spell1.value = 3;
    if (data.system?.spells) this.system.spells.spell1.value = data.system.spells.spell1.value;
  };
  await sync.refreshBuild(actor, { embedSpells: false, importItems: false });
  const { system, flags } = actor.updates.find(x => x.data.name).data;
  assert.equal(flags["rebreya-main"].siteCharacter.lastSyncAt, "2024-01-02T03:04:05.000Z");
  assert.equal(flags["rebreya-main"].siteCharacter.lastSyncHash, "v1");
  for (const field of ["hp", "death", "inspiration", "exhaustion"]) {
    assert.equal(system.attributes[field], undefined, field);
  }
  assert.equal(system.currency, undefined);
  assert.equal(actor.system.spells.spell1.value, 3);
  assert.equal(actor.system.attributes.hp.value, 20);
  assert.equal(sync.isLocallyDirty(actor), true);
  assert.equal(sync.getLink(actor).lastStateHash, "v1");
  assert.deepEqual(site.calls.map(c => c[0]), ["getLinkedCharacter"]);
});

function makePactActor() {
  const actor = makeRichActor();
  actor.items = [{ type: "class", id: "warlock", system: { identifier: "warlock", levels: 3, hd: { denomination: "d8", spent: 0 } } }];
  actor.system.spells = { pact: { level: 2, max: 2, value: 2 }, spell2: { max: 0, value: 0 } };
  const update = actor.update;
  actor.update = async function(data, options) {
    await update.call(this, data, options);
    if (data.system?.spells?.pact) Object.assign(this.system.spells.pact, data.system.spells.pact);
  };
  return actor;
}

test("a partial ordinary slot change never spends a pact slot from a different pool", async () => {
  const actor = makePactActor();
  const first = { stateHash: "v1", usedSlots: { pact: 0, 2: 0 } };
  const remote = { stateHash: "v2", usedSlots: { pact: 0, 2: 1 } };
  const site = makeSite({ api: { getLinkedState: async () => remote } });
  const sync = new RebreyaCharacterSync({ site });
  await sync.applySiteState(actor, first);
  const result = await sync.pushState(actor);
  assert.equal(result.ok, true);
  assert.equal(actor.system.spells.pact.value, 2);
  assert.equal(sync.isLocallyDirty(actor), false);
  assert.equal(sync.getLink(actor).lastStateHash, "v2");
  assert.equal(site.calls.some(call => call[0] === "patchLinkedState"), false);
});

test("a pure warlock imports and reconciles old numeric pact spends, including zero on rest", async () => {
  const actor = makePactActor();
  const first = { stateHash: "v1", usedSlots: { spell2: 2 } };
  const remote = { stateHash: "v2", usedSlots: { 2: 0 } };
  const site = makeSite({ api: { getLinkedState: async () => remote, patchLinkedState: async () => ({ ...remote, stateHash: "v3" }) } });
  const sync = new RebreyaCharacterSync({ site });
  await sync.importBuild(actor, { id: 7, data: first }, { importItems: false, embedSpells: false });
  assert.equal(actor.system.spells.pact.value, 0);
  await sync.applySiteState(actor, first);
  assert.equal(sync.isLocallyDirty(actor), false);
  actor.system.currency.gp = 6;
  await sync.pushState(actor);
  assert.equal(actor.system.spells.pact.value, 2);
  assert.equal(sync.isLocallyDirty(actor), false);
  assert.equal(site.calls[1][2].usedSlots, undefined);
});

test("mixed dice from Foundry retain their own denomination, including swaps with unchanged total", async () => {
  const actor = makeRichActor();
  const first = { stateHash: "v1", usedHitDice: { d6: 1, d10: 0 } };
  const site = makeSite({ api: { getLinkedState: async () => first,
    patchLinkedState: async (_key, patch) => ({ ...patch, stateHash: "v2" }) } });
  const sync = new RebreyaCharacterSync({ site });
  await sync.applySiteState(actor, first);
  actor.items[0].system.hd.spent = 0;
  actor.items[1].system.hd.spent = 1;
  assert.equal(sync.isLocallyDirty(actor), true);
  await sync.pushState(actor);
  assert.deepEqual(site.calls[1][2].usedHitDice, { d6: 0, d10: 1 });
  assert.equal(sync.isLocallyDirty(actor), false);
});

test("the first automatic write after an interrupted import requires a choice", async () => {
  const site = makeSite({ api: { getLinkedState: async () => ({ currentHp: 3, stateHash: "v1" }) } });
  const actor = makeActor();
  const sync = new RebreyaCharacterSync({ site });
  const result = await sync.pushState(actor);
  assert.equal(result.conflict, true);
  assert.deepEqual(site.calls.map(c => c[0]), ["getLinkedState"]);
  const confirmed = await sync.pushState(actor, { remote: result.remote, force: true });
  assert.equal(confirmed.ok, true);
  assert.equal(site.calls[1][2].expectedStateHash, "v1");
});

test("relink clears sync history when a Foundry flag is recursively merged", async () => {
  const site = makeSite();
  const actor = makeActor();
  const sync = new RebreyaCharacterSync({ site });
  const prior = sync.getLink(actor);
  Object.assign(prior, { syncBaseline: "previous", lastSyncedSignature: "old", lastStateHash: "v1",
    linkHolderUserId: "other", extraConditions: ["rage"], autoSync: false });
  actor.update = async data => {
    const change = data.flags?.["rebreya-main"]?.siteCharacter ?? data["flags.rebreya-main.siteCharacter"];
    for (const [k,v] of Object.entries(change ?? {})) {
      if (k.startsWith("-=")) delete prior[k.slice(2)];
      else prior[k] = v;
    }
  };
  await sync.importBuild(actor, { id: 8, name: "Певец" }, { embedSpells: false, importItems: false });
  assert.equal(prior.id, 8);
  assert.ok(!prior.syncBaseline && !prior.lastSyncedSignature && !prior.lastStateHash);
  assert.ok(!prior.linkHolderUserId && !prior.extraConditions?.length);
  assert.equal(site.getLinkToken(actor.id), null);
});

test("an identical numeric ID on another site is not a refresh of the previous character", async () => {
  const actor = makeActor();
  const site = makeSite({ authed: true });
  const sync = new RebreyaCharacterSync({ site });
  Object.assign(sync.getLink(actor), { baseUrl: "https://old.example.invalid", lastStateHash: "old",
    linkHolderUserId: "other", syncBaseline: "previous", extraConditions: ["old"], unconfirmedState: "pending" });
  assert.equal(sync.canSync(actor), false);
  await assert.rejects(sync.fetchRemoteState(actor), /сайт/iu);
  await assert.rejects(sync.refreshBuild(actor), /сайт/iu);
  assert.equal(site.calls.length, 0);
  await sync.importBuild(actor, { id: 7, name: "Певец" }, { embedSpells: false, importItems: false });
  const current = sync.getLink(actor);
  assert.equal(current.baseUrl, site.api.baseUrl);
  assert.ok(!current.syncBaseline && !current.lastStateHash && !current.linkHolderUserId);
  assert.ok(!current.extraConditions?.length && !current.unconfirmedState);
  assert.equal(site.getLinkToken(actor.id), null);
});

test("refusing a new binding stops the import and leaves the existing sheet connected", async () => {
  const actor = makeActor();
  const site = makeSite();
  const sync = new RebreyaCharacterSync({ site });
  actor.update = async () => {};
  actor.unsetFlag = async () => {};
  await assert.rejects(sync.importBuild(actor, { id: 8 }, { embedSpells: false, importItems: false }), /связ/iu);
  assert.equal(sync.getLink(actor).id, 7);
  assert.ok(sync.getLinkToken(actor));
  await assert.rejects(sync.unlinkActor(actor), /связ/iu);
  assert.ok(sync.getLinkToken(actor));
});

test("a refused change of the holder stops reconnection before state exchange", async () => {
  const site = makeSite();
  const actor = makeActor();
  const sync = new RebreyaCharacterSync({ site });
  site.setLinkToken = async (id, values) => { site.tokens[id] = values; };
  sync.getLink(actor).linkHolderUserId = "other";
  await assert.rejects(sync.reconnect(actor, 7, "renewed", "player1"), /связ/iu);
  assert.equal(site.calls.length, 0);
  assert.equal(sync.getLinkToken(actor), "TOK", "the previous connection must survive a refused renewal");
});

test("a first code import cannot claim success when the holder change was vetoed", async () => {
  const site = makeSite({ token: null });
  site.setLinkToken = async (id, values) => { site.tokens[id] = values; };
  const actor = makeActor();
  const sync = new RebreyaCharacterSync({ site });
  await assert.rejects(sync.finishCodeImport(actor, 7, "first", "player1"), /связ/iu);
  assert.equal(site.calls.length, 0);
  assert.equal(sync.getLinkToken(actor), null);
});

test("a stale GM reply cannot switch the current link or pull the wrong state", async () => {
  const site = makeSite();
  const actor = makeActor();
  const sync = new RebreyaCharacterSync({ site });
  await assert.rejects(sync.finishCodeImport(actor, 9, "first", "player1"), /персонаж/iu);
  assert.equal(sync.getLinkToken(actor), "TOK");
  assert.equal(site.calls.length, 0);
});

test("a local edit during link activation survives the initial state pull", async () => {
  const site = makeSite({ token: null });
  site.setLinkToken = async (id, values) => { site.tokens[id] = values; };
  const actor = makeActor();
  const sync = new RebreyaCharacterSync({ site });
  actor.update = async () => {
    Object.assign(sync.getLink(actor), { linkHolderUserId: "player1", syncMode: "link-token" });
    actor.system.attributes.hp.value = 2;
  };
  const result = await sync.finishCodeImport(actor, 7, "first", "player1");
  assert.match(result.warnings.join(" "), /изменил/iu);
  assert.equal(sync.getLinkToken(actor), "first");
  assert.equal(actor.system.attributes.hp.value, 2);
  assert.equal(site.calls.length, 0);
});

test("pushState with a link token uses /characters/linked/state/ and needs no login", async () => {
  const site = makeSite();
  const sync = new RebreyaCharacterSync({ site });
  const actor = makeActor();
  sync.getLink(actor).lastStateHash = "v1";
  const res = await sync.pushState(actor);
  assert.equal(res.ok, true);
  assert.deepEqual(site.calls.map((c) => c[0]), ["getLinkedState", "patchLinkedState"]);
  assert.equal(site.calls[1][1], "TOK");
  assert.equal(site.calls[1][2].currentHp, 5);
  assert.equal(actor.getFlag("rebreya-main", "siteCharacter").lastStateHash, "sha256:new");
});

test("a revoked link token is dropped from this browser and the error surfaces", async () => {
  const site = makeSite({ api: { getLinkedState: async () => { throw new LinkRevoked("revoked", { status: 401 }); } } });
  const sync = new RebreyaCharacterSync({ site });
  await assert.rejects(() => sync.pushState(makeActor()), LinkRevoked);
  assert.equal(site.getLinkToken("A1"), null);
});

test("a failed read cannot trigger a blind write", async () => {
  const site = makeSite({ api: { getLinkedState: async () => { throw new Error("offline"); } } });
  const sync = new RebreyaCharacterSync({ site });
  await assert.rejects(() => sync.pushState(makeActor()), /offline/);
  assert.deepEqual(site.calls.map(c => c[0]), ["getLinkedState"]);
});

test("a missing hash never counts as permission to overwrite or as a successful acknowledgement", async () => {
  const actor = makeActor();
  for (const api of [{ getLinkedState: async () => ({}) }, { patchLinkedState: async () => ({}) }]) {
    const sync = new RebreyaCharacterSync({ site: makeSite({ api }) });
    await assert.rejects(() => sync.pushState(actor, { force: true }), /верси/);
    assert.equal(sync.getLink(actor).lastStateHash, "");
  }
});

test("the conflict preview and a queued choice use the latest local values without writing over a later edit", async () => {
  const actor = makeRichActor();
  const site = makeSite();
  const sync = new RebreyaCharacterSync({ site });
  const initial = { stateHash: "v1", currentHp: 20, currency: { gp: 10 } };
  const remote = { stateHash: "v2", currentHp: 8, currency: { gp: 5 } };
  await sync.applySiteState(actor, initial);
  actor.system.attributes.hp.value = 6;
  assert.deepEqual(sync.previewConflicts(actor, remote), [{ path: "currentHp", local: 6, remote: 8 }]);
  const queued = sync.pushState(actor, { remote, acceptSite: true, selectedSignature: sync.localSignature(actor) });
  actor.system.attributes.hp.value = 2;
  const next = await queued;
  assert.equal(next.conflict, true);
  assert.deepEqual(next.conflicts, [{ path: "currentHp", local: 2, remote: 8 }]);
  assert.equal(actor.system.attributes.hp.value, 2);
  assert.equal(site.calls.length, 0);
});

test("force only accepts the version actually displayed; a late 409 remains a conflict", async () => {
  const actor = makeActor();
  const latest = { stateHash: "v3", currentHp: 1 };
  const site = makeSite({ api: { patchLinkedState: async () => {
    throw Object.assign(new Error("conflict"), { status: 409, state: latest });
  } } });
  const sync = new RebreyaCharacterSync({ site });
  sync.getLink(actor).lastStateHash = "v1";
  const res = await sync.pushState(actor, { force: true, remote: { stateHash: "v2" } });
  assert.equal(site.calls[0][2].expectedStateHash, "v2");
  assert.deepEqual(res, { ok: false, conflict: true, remote: latest, remoteHash: "v3" });
  assert.equal(sync.getLink(actor).lastStateHash, "v1");
});

test("push acknowledges only the exact submitted values, not a later hit", async () => {
  const actor = makeActor();
  const site = makeSite({ api: {
    getLinkedState: async () => ({ stateHash: "v1" }),
    patchLinkedState: async () => {
      actor.system.attributes.hp.value = 3;
      return { stateHash: "v2", currentHp: 5 };
    },
  } });
  const sync = new RebreyaCharacterSync({ site });
  const before = sync.localSignature(actor);
  sync.getLink(actor).lastStateHash = "v1";
  await sync.pushState(actor);
  assert.equal(site.calls[1][2].expectedStateHash, "v1");
  assert.equal(sync.getLink(actor).lastSyncedSignature, before);
  assert.equal(sync.isLocallyDirty(actor), true);
});

test("after a pull the actor only pushes the local delta and pulls unrelated coin edits", async () => {
  const actor = makeActor();
  actor.system.currency.gp = 10;
  const update = actor.update;
  actor.update = async data => {
    Object.assign(actor.system.currency, data.system?.currency);
    await update(data);
  };
  const first = { stateHash: "v1", currentHp: 5, maxHp: 20, currency: { gp: 10, unknown: 9 } };
  const remote = { ...first, stateHash: "v2", currency: { gp: 7, unknown: 9 } };
  const site = makeSite({ api: {
    getLinkedState: async () => remote,
    patchLinkedState: async () => ({ ...remote, stateHash: "v3", currentHp: 3 }),
  } });
  const sync = new RebreyaCharacterSync({ site });
  await sync.applySiteState(actor, first);
  actor.system.attributes.hp.value = 3;
  const pushed = await sync.pushState(actor);
  assert.equal(pushed.ok, true);
  const { clientSync, ...patch } = site.calls[1][2];
  assert.deepEqual(patch, { currentHp: 3, expectedStateHash: "v2" });
  assert.equal(actor.system.currency.gp, 7);
  assert.equal(sync.isLocallyDirty(actor), false);
});

test("a lost reply must not turn a player's undo into an automatic pull of the old hit", async () => {
  const actor = makeRichActor();
  let remote = { stateHash: "v1", currentHp: 20, maxHp: 30 };
  const site = makeSite({ api: {
    getLinkedState: async () => remote,
    patchLinkedState: async (_, patch) => {
      const first = remote.stateHash === "v1";
      remote = { ...remote, stateHash: first ? "v2" : "v3", currentHp: patch.currentHp };
      if (first) {
        actor.system.attributes.hp.value = 20;
        throw new Error("lost response");
      }
      return remote;
    },
  } });
  const sync = new RebreyaCharacterSync({ site });
  await sync.applySiteState(actor, remote);
  actor.system.attributes.hp.value = 12;
  await assert.rejects(sync.pushState(actor), /lost response/u);
  assert.equal(sync.isLocallyDirty(actor), true);
  assert.equal((await sync.pushState(actor)).ok, true);
  assert.equal(remote.currentHp, 20);
  assert.equal(actor.system.attributes.hp.value, 20);
  assert.equal(sync.isLocallyDirty(actor), false);
});

for (const reason of ["interrupted pull", "vetoed confirmation", "rejected confirmation"]) {
  test(`an undo survives a committed PATCH: ${reason} on the sheet`, async () => {
    const actor = makeRichActor();
    let remote = { stateHash: "v1", currentHp: 20, maxHp: 30, currency: { gp: 10 } };
    const site = makeSite({ api: {
      getLinkedState: async () => remote,
      patchLinkedState: async (_, patch) => {
        remote = { ...remote, stateHash: remote.stateHash + "+", currentHp: patch.currentHp };
        actor.system.attributes.hp.value = 20;
        return remote;
      },
    } });
    let sync = new RebreyaCharacterSync({ site });
    await sync.applySiteState(actor, remote);
    const update = actor.update.bind(actor);
    actor.update = async data => {
      Object.assign(actor.system.currency, data.system?.currency);
      return update(data);
    };
    actor.system.attributes.hp.value = 12;
    if (reason === "interrupted pull") {
      remote = { ...remote, stateHash: "v2", currency: { gp: 8 } };
      assert.equal((await sync.pushState(actor)).conflict, true);
      sync = new RebreyaCharacterSync({ site }); // persisted even after reload
    } else {
      actor.update = async () => {
        if (reason === "rejected confirmation") throw new Error("document write rejected");
      };
      await assert.rejects(sync.pushState(actor), { name: "SiteStateApplyError", message: /подтверждение/iu });
      actor.update = update;
    }
    assert.equal(remote.currentHp, 12);
    assert.equal(sync.getLink(actor).lastStateHash, "v1");
    assert.equal(sync.isLocallyDirty(actor), true);
    assert.equal((await sync.pushState(actor)).ok, true);
    assert.equal(remote.currentHp, 20);
    assert.equal(actor.system.attributes.hp.value, 20);
    assert.equal(actor.system.currency.gp, remote.currency.gp);
    assert.equal(sync.isLocallyDirty(actor), false);
  });
}

test("a response without a version must never be applied to the live sheet", async () => {
  const actor = makeRichActor();
  const sync = new RebreyaCharacterSync({ site: makeSite() });
  await sync.applySiteState(actor, { stateHash: "v1", currentHp: 20 });
  await assert.rejects(sync.applySiteState(actor, { currentHp: 3 }), /верси/iu);
  assert.equal(actor.system.attributes.hp.value, 20);
  assert.equal(sync.getLink(actor).lastStateHash, "v1");
});

test("no token and no login → clear error instead of a request", async () => {
  const site = makeSite({ token: null });
  const sync = new RebreyaCharacterSync({ site });
  await assert.rejects(() => sync.pushState(makeActor()), /свяжите персонажа по коду/);
  assert.equal(site.calls.length, 0);
});

test("manual account import reads only the selected sheet, then applies its latest game state", async () => {
  const actor = makeRichActor();
  await actor.update({ "flags.rebreya-main.siteCharacter": null });
  const site = makeSite({ token: null, authed: true });
  const ids = [];
  site.api.getCharacter = async id => { ids.push(String(id)); return { id: 18, name: "Лира", currentHp: 17, data: {} }; };
  site.api.getCharacterState = async id => {
    assert.equal(String(id), "18");
    return { stateHash: "newest", currentHp: 12, usedHitDice: { d10: 1, d6: 0 }, conditions: ["nevidimyy"] };
  };
  const sync = new RebreyaCharacterSync({ site });
  const res = await sync.importFromAccount(actor, 18, { importItems: false, embedSpells: false });
  assert.equal(res.character.name, "Лира");
  assert.equal(actor.system.attributes.hp.value, 12);
  assert.equal(actor.items[1].system.hd.spent, 1);
  assert.equal(actor.statuses.has("invisible"), true);
  assert.equal(sync.getLink(actor).lastStateHash, "newest");
  assert.equal(sync.isLocallyDirty(actor), false);
  assert.equal((await sync.fetchLinkedCharacter(actor)).id, 18);
  assert.deepEqual(ids, ["18", "18"]);
});

test("an edit during account selection prevents the initial import", async () => {
  const actor = makeRichActor();
  await actor.update({ "flags.rebreya-main.siteCharacter": null });
  const site = makeSite({ token: null, authed: true });
  site.api.getCharacter = async () => {
    actor.system.attributes.hp.value = 6;
    return { id: 7, currentHp: 19, data: {} };
  };
  const sync = new RebreyaCharacterSync({ site });
  await assert.rejects(sync.importFromAccount(actor, 7), /лист изменился/iu);
  assert.equal(actor.system.attributes.hp.value, 6);
  assert.equal(sync.getLink(actor), null);
});

test("fetchLinkedCharacter (re-import) uses the link token", async () => {
  const site = makeSite();
  const sync = new RebreyaCharacterSync({ site });
  const character = await sync.fetchLinkedCharacter(makeActor());
  assert.equal(character.name, "Тайрен");
  assert.deepEqual(site.calls.map((c) => c[0]), ["getLinkedCharacter"]);
});

// --- Full state mapping through applySiteState / localStatePatch ---------------------

function makeRichActor() {
  const flags = { "rebreya-main": { siteCharacter: { id: 7, lastStateHash: "" } } };
  const statuses = new Set(["prone", "dead"]);
  const classes = [
    { id: "wiz", type: "class", system: { levels: 5, hd: { denomination: "d6", spent: 0 } } },
    { id: "ftr", type: "class", system: { levels: 2, hd: { denomination: "d10", spent: 0 } } },
  ];
  const actor = {
    id: "A1", uuid: "Actor.A1", statuses, items: classes,
    system: { attributes: { hp: { value: 20, max: 30 }, death: { success: 0, failure: 0 } }, spells: { spell1: { value: 4, max: 4 } }, currency: { gp: 10 } },
    getFlag: (scope, key) => flags[scope]?.[key],
    updates: [],
    async update(data, options) {
      this.updates.push({ data, options });
      if (data.flags?.["rebreya-main"]?.siteCharacter) flags["rebreya-main"].siteCharacter = data.flags["rebreya-main"].siteCharacter;
      for (const [path, value] of Object.entries(data)) {
        if (path === "flags.rebreya-main.siteCharacter") flags["rebreya-main"].siteCharacter = value;
      }
      if (data.system?.attributes?.hp?.value != null) this.system.attributes.hp.value = data.system.attributes.hp.value;
    },
    async updateEmbeddedDocuments(_type, updates, options) {
      this.embedded = { updates, options };
      for (const u of updates) classes.find((c) => c.id === u._id).system.hd.spent = u["system.hd.spent"];
    },
    async toggleStatusEffect(id, { active }) { if (active) statuses.add(id); else statuses.delete(id); return true; },
  };
  return actor;
}

for (const [action, values, message] of [
  ["update", { currentHp: 9 }, /хит/iu],
  ["updateEmbeddedDocuments", { usedHitDice: { d6: 2 } }, /кости хитов/iu],
]) {
  test(`a vetoed ${action} must not acknowledge unchanged values or push them back`, async () => {
    const sync = new RebreyaCharacterSync({ site: makeSite() });
    const actor = makeRichActor();
    await sync.applySiteState(actor, { stateHash: "before" });
    const operation = actor[action];
    actor[action] = async function (data, ...args) {
      if (action === "update" && !data.system) return operation.call(this, data, ...args);
      return action === "update" ? undefined : [];
    };
    const remote = { ...values, stateHash: "after" };
    await assert.rejects(sync.applySiteState(actor, remote), { name: "SiteStateApplyError", message });
    assert.equal(sync.getLink(actor).lastStateHash, "before");
    assert.equal(sync.isLocallyDirty(actor), false);
    actor[action] = operation;
    await sync.applySiteState(actor, remote);
    assert.equal(sync.getLink(actor).lastStateHash, "after");
    assert.equal(sync.isLocallyDirty(actor), false);
  });
}

test("a rejected or ineffective effect does not acknowledge the change; the same version can retry", async () => {
  const sync = new RebreyaCharacterSync({ site: makeSite() });
  const actor = makeRichActor();
  await sync.applySiteState(actor, { stateHash: "before" });
  const remote = { stateHash: "after", conditions: ["sbityy-s-nog", "otravlennyy"] };
  const toggle = actor.toggleStatusEffect;
  for (const fail of [async () => { throw new Error("failed"); }, async () => false]) {
    actor.toggleStatusEffect = fail;
    await assert.rejects(sync.applySiteState(actor, remote), { name: "SiteStateApplyError", message: /отравленный/u });
    assert.equal(sync.getLink(actor).lastStateHash, "before");
  }
  actor.toggleStatusEffect = toggle;
  await sync.applySiteState(actor, remote);
  assert.equal(sync.getLink(actor).lastStateHash, "after");
  assert.equal(actor.statuses.has("poisoned"), true);
  assert.equal(sync.isLocallyDirty(actor), false);
});

test("a first spend works even if the class has never stored hd.spent", async () => {
  const actor = makeRichActor();
  delete actor.items[0].system.hd.spent;
  const sync = new RebreyaCharacterSync({ site: makeSite() });
  await sync.applySiteState(actor, { stateHash: "first", usedHitDice: { d6: 1, d10: 0 } });
  assert.equal(actor.items[0].system.hd.spent, 1);
  assert.equal(sync.isLocallyDirty(actor), false);
});

test("don't apply yesterday's die spend after an intervening class change", async () => {
  const actor = makeRichActor();
  const update = actor.update;
  actor.update = async (changes, options) => {
    await update.call(actor, changes, options);
    if (changes.system) actor.items[0].system.hd.denomination = "d12";
  };
  const sync = new RebreyaCharacterSync({ site: makeSite() });
  await assert.rejects(sync.applySiteState(actor, { stateHash: "next", currentHp: 19, usedHitDice: { d6: 1 } }),
    /кости хитов изменились/iu);
  assert.equal(actor.items[0].system.hd.spent, 0);
  assert.equal(sync.getLink(actor).lastStateHash, "");
});

test("applySiteState: conditions follow the site, hit dice spread, site-only condition kept, baseline set", async () => {
  globalThis.CONFIG = { statusEffects: ["prone", "poisoned", "invisible", "dead", "exhaustion"].map((id) => ({ id })) };
  const site = makeSite();
  const sync = new RebreyaCharacterSync({ site });
  const actor = makeRichActor();
  await sync.applySiteState(actor, {
    currentHp: 11, usedHitDice: 3, conditions: ["otravlennyy", "nevidimyy", "bless-homebrew"], stateHash: "sha256:site",
  });
  assert.deepEqual([...actor.statuses].sort(), ["dead", "invisible", "poisoned"]); // prone removed, dead kept
  assert.equal(actor.items.find((c) => c.id === "ftr").system.hd.spent, 2); // d10 first
  assert.equal(actor.items.find((c) => c.id === "wiz").system.hd.spent, 1);
  assert.equal(actor.embedded.options.rebreyaSiteSync, true, "pull updates are tagged (no echo push)");
  const link = actor.getFlag("rebreya-main", "siteCharacter");
  assert.equal(link.lastStateHash, "sha256:site");
  assert.deepEqual(link.extraConditions, ["bless-homebrew"]);
  assert.equal(link.lastSyncedSignature, sync.localSignature(actor));
  assert.equal(sync.isLocallyDirty(actor), false);

  const patch = sync.localStatePatch(actor);
  assert.deepEqual(patch.usedHitDice, { d6: 1, d10: 2 });
  assert.equal(Object.values(patch.usedHitDice).reduce((a, b) => a + b), 3);
  assert.deepEqual(patch.conditions, ["bless-homebrew", "dead", "nevidimyy", "otravlennyy"]);
  assert.equal("exhaustion" in patch.conditions, false);
  actor.statuses.add("prone");
  assert.equal(sync.isLocallyDirty(actor), true);
  delete globalThis.CONFIG;
});

test("legacy per-die maps reach the correct class even during a partial state pull", async () => {
  const actor = makeRichActor();
  const sync = new RebreyaCharacterSync({ site: makeSite() });
  await sync.applySiteState(actor, { usedHitDice: { d6: 2, d10: 0 }, stateHash: "v1" });
  assert.deepEqual(actor.items.map(i => i.system.hd.spent), [2, 0]);
  await sync.applySiteState(actor, { currentHp: 14, usedHitDice: 2, stateHash: "v2" });
  assert.deepEqual(actor.items.map(i => i.system.hd.spent), [2, 0]);
});

test("clearing spells on the site removes only proven imports from the same character", async () => {
  const actor = makeActor();
  const spell = (id, owner) => ({
    id, type: "spell",
    getFlag: (_, key) => key === "siteSpell" ? owner : { entity: "spells", id, slug: "spell-" + id },
  });
  actor.items = [spell("manual"), spell("mine", 7), spell("other", 99)];
  const removed = [];
  actor.deleteEmbeddedDocuments = async (_type, ids) => removed.push(...ids);
  const sync = new RebreyaCharacterSync({ site: makeSite() });
  const initial = { id: 7, name: "Тайрен", data: {} };
  await sync.importBuild(actor, initial, { importItems: false });
  assert.deepEqual(removed, []);
  await sync.importBuild(actor, { ...initial, data: { spells: [] } }, { importItems: false });
  assert.deepEqual(removed, ["mine"]);
});

test("refreshBuild cannot silently erase play during the character download", async () => {
  const actor = makeActor();
  const site = makeSite({ api: { getLinkedCharacter: async () => {
    actor.system.attributes.hp.value = 2;
    return { id: 7, name: "Тайрен", currentHp: 5 };
  } } });
  const sync = new RebreyaCharacterSync({ site });
  sync.getLink(actor).lastSyncedSignature = sync.localSignature(actor);
  let imported = false;
  sync.importBuild = async () => { imported = true; return { warnings: [] }; };
  await assert.rejects(() => sync.refreshBuild(actor), /синхронизируйте/iu);
  assert.equal(imported, false);
  assert.equal(actor.system.attributes.hp.value, 2);
});

test("an unconfirmed removal of an imported spell is visible to the player", async () => {
  const actor = makeRichActor();
  actor.items.push({ type: "spell", id: "old", getFlag: (_, key) => key === "siteSpell" ? 7 : { id: 5 } });
  actor.deleteEmbeddedDocuments = async () => [];
  const sync = new RebreyaCharacterSync({ site: makeSite() });
  const result = await sync.importBuild(actor, { id: 7, data: { spells: [] } }, { importItems: false });
  assert.ok(result.warnings.some(message => /не удалось удалить/iu.test(message)));
});

test("a spell added by hand during a lookup isn't duplicated or tagged as a module import", async t => {
  const actor = makeRichActor();
  const sync = new RebreyaCharacterSync({ site: makeSite() });
  const siteSpell = { id: 8, slug: "8-light" };
  const flags = { "rebreya-main": { site: siteSpell } };
  globalThis.game.packs = new Map([["world.rebreya-site-spells", {
    getIndex: async () => [{ _id: "light", flags }],
    getDocument: async () => {
      actor.items.push({ type: "spell", id: "manual", getFlag: (_, key) => key === "site" ? siteSpell : undefined });
      return { toObject: () => ({ flags, system: { level: 0 } }) };
    },
  }]]);
  t.after(() => { delete globalThis.game.packs; });
  let writes = 0;
  actor.createEmbeddedDocuments = async (_type, rows) => { writes++; return rows; };
  const result = await sync.importBuild(actor, { id: 7, data: { spells: ["8-light"] } }, { importItems: false });
  assert.equal(writes, 0);
  assert.equal(result.spellsAdded, 0);
  assert.equal(actor.items.at(-1).id, "manual");
  assert.equal(actor.items.at(-1).getFlag("rebreya-main", "siteSpell"), undefined);
});

test("a late spell lookup cannot add or remove spells after another client relinks the sheet", async t => {
  const actor = makeRichActor();
  actor.items.push({ type: "spell", id: "existing", getFlag: (_, key) => key === "siteSpell" ? 7 : { id: 5 } });
  const writes = [];
  actor.createEmbeddedDocuments = async (_type, rows) => { writes.push("created"); return rows; };
  actor.deleteEmbeddedDocuments = async () => writes.push("removed");
  const sync = new RebreyaCharacterSync({ site: makeSite() });
  const flags = { "rebreya-main": { site: { id: 8, slug: "8-light" } } };
  globalThis.game.packs = new Map([["world.rebreya-site-spells", {
    getIndex: async () => [{ _id: "light", flags }],
    getDocument: async () => {
      sync.getLink(actor).id = 99;
      return { toObject: () => ({ flags, system: { level: 0 } }) };
    },
  }]]);
  t.after(() => { delete globalThis.game.packs; });
  await assert.rejects(sync.importBuild(actor, { id: 7, data: { spells: ["8-light"] } },
    { importItems: false }), /связь персонажа/iu);
  assert.deepEqual(writes, []);
  assert.equal(sync.getLink(actor).id, 99);
});

test("incomplete compendium resolution cannot wipe previously known spells", async t => {
  const actor = makeActor();
  const removed = [];
  actor.items = [{ type: "spell", id: "mine", getFlag: (_, k) => k === "siteSpell" ? 7 : { entity: "spells", id: 8 } }];
  actor.deleteEmbeddedDocuments = async (_type, ids) => removed.push(...ids);
  const site = { entity: "spells", id: 5, slug: "5-light" };
  const flags = { "rebreya-main": { site } };
  globalThis.game.packs = new Map([["world.rebreya-site-spells", {
    getIndex: async () => [{ _id: "A", flags }],
    getDocument: async () => ({ toObject: () => ({ flags: structuredClone(flags), system: { level: 0 } }) }),
  }]]);
  t.after(() => { delete globalThis.game.packs; });
  let created;
  actor.createEmbeddedDocuments = async (_type, docs) => { created = docs; return docs; };
  const sync = new RebreyaCharacterSync({ site: makeSite() });
  const result = await sync.importBuild(actor, { id: 7, data: { spells: ["5-light", "5-light", "unknown"] } }, { importItems: false });
  assert.deepEqual(removed, []);
  assert.equal(created.length, 1);
  assert.equal(created[0].flags["rebreya-main"].siteSpell, 7);
  assert.ok(result.warnings.some(w => w.includes("unknown")));
});
