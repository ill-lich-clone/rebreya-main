import assert from "node:assert/strict";
import test from "node:test";

import { ReactionCapabilityIndex } from "../scripts/combat/reaction-capability-index.js";

function actor(id, items = []) {
  return {
    id,
    uuid: `Actor.${id}`,
    items
  };
}

function token(id, actorDocument) {
  return {
    id,
    uuid: `Scene.scene-1.Token.${id}`,
    actor: actorDocument
  };
}

test("duration-only hooks skip passive effects, preserve state changes and external resolvers", async t => {
  const { registerCombatHooks } = await import("../scripts/combat/hooks.js");
  const { CombatAttackService } = await import("../scripts/combat/attack-service.js");
  const { SpellAutomationService } = await import("../scripts/combat/spell-automation-service.js");
  const { RuneKnightAutomationService } = await import("../scripts/combat/rune-knight-automation-service.js");
  const before = {game:globalThis.game, Hooks:globalThis.Hooks};
  t.after(()=>Object.assign(globalThis,before));
  globalThis.game = {};
  const hooks = new Map();
  globalThis.Hooks = {on(name,fn){ hooks.set(name,fn); }};
  const hero = actor("hero");
  const scene = {id:"s",tokens:[token("token",hero)]};
  const index = new ReactionCapabilityIndex({sceneProvider:()=>scene});
  for (const Service of [CombatAttackService,SpellAutomationService,RuneKnightAutomationService]) {
    await new Service({reactionCapabilityIndex:index}).initialize();
  }
  registerCombatHooks({reactionCapabilityIndex:index});
  index.rebuildScene(scene);
  let refreshes = 0;
  const original = index._indexActorToken.bind(index);
  index._indexActorToken = (...args) => { refreshes++; return original(...args); };
  const effect = {parent:hero, statuses:new Set(), flags:{}};
  const changed = {_id:"test",_stats:{},duration:{rounds:3}};
  const update = hooks.get("updateActiveEffect");
  update(effect, changed);
  update(effect, {"duration.seconds":10});
  assert.equal(refreshes, 0);
  update({...effect, statuses:new Set(["incapacitated"])}, changed);
  update({...effect, flags:{"rebreya-main":{runeKnight:{propheticState:true}}}}, changed);
  update({...effect, system:{changes:[{key:"system.abilities.wis.value"}]}}, changed);
  update(effect, {...changed, disabled:true});
  hooks.get("updateActor")(hero,{ownership:{player:3}});
  hooks.get("updateItem")({parent:hero},{"system.uses.spent":1});
  hooks.get("deleteActiveEffect")(effect, {});
  assert.equal(refreshes, 7);
  let external = 0;
  index.registerProvider("external", () => { external++; return []; });
  index.rebuildScene(scene);
  update(effect, changed);
  assert.equal(external, 2);
});

test("native MIDI deduplication recognizes indexed module activities without scanning the world", () => {
  const guardian = actor("guard");
  const index = new ReactionCapabilityIndex({ sceneProvider: () => ({ id: "s", tokens: [token("t", guardian)] }) });
  index.registerProvider("guard", () => [{ actorUuid: guardian.uuid, itemUuid: "Item.guard", activityId: "a" }]);
  assert.equal(index.ownsActivity({ actor: guardian, item: { uuid: "Item.guard" }, id: "a" }), true);
  assert.equal(index.ownsActivity({ actor: guardian, item: { uuid: "Item.guard" }, id: "b" }), false);
  assert.equal(index.ownsActivity({ actor: actor("other"), item: { uuid: "Item.guard" }, id: "a" }), false);
});

test("refreshing a moved or reassigned token does not traverse other actors", () => {
  const original = actor("original"), replacement = actor("replacement");
  const moving = { ...token("moving", original), x: 0 };
  let scene = { id: "scene-1", tokens: [moving, ...Array.from({ length: 200 }, (_, i) => token(String(i), actor(String(i))))] };
  const index = new ReactionCapabilityIndex({ sceneProvider: () => scene });
  index.registerProvider("position", ({ actor, token }) => token.x > 0 ? [{
    actorUuid: actor.uuid, tokenUuid: token.uuid, itemUuid: `${actor.uuid}.Item.reaction`
  }] : []);
  assert.deepEqual(index.list("position"), []);
  const buckets = index._tokensByActor;
  const entries = buckets[Symbol.iterator].bind(buckets);
  let scanned = 0;
  buckets[Symbol.iterator] = function* () {
    for (const entry of entries()) {
      scanned++;
      yield entry;
    }
  };

  moving.x = 1;
  index.refreshToken(moving);
  assert.deepEqual(index.list("position").map(entry => entry.actorUuid), [original.uuid]);
  moving.actor = replacement;
  index.refreshToken(moving);
  index.refreshActor(original);
  assert.deepEqual(index.list("position").map(entry => entry.actorUuid), [replacement.uuid]);
  index.removeActor(replacement);
  assert.deepEqual(index.list("position"), []);
  index.refreshToken(moving);
  index.removeToken(moving.uuid);
  assert.deepEqual(index.list("position"), []);
  index.invalidateScene();
  scene = { id: "scene-2", tokens: [{ ...moving, actor: original }] };
  assert.deepEqual(index.list("position").map(entry => entry.actorUuid), [original.uuid]);
  assert.equal(scanned, 0);
});

test("reaction capability index lazily builds the active scene once", () => {
  const caster = actor("caster", [{ uuid: "Actor.caster.Item.counterspell" }]);
  const scene = { id: "scene-1", tokens: [token("caster-token", caster)] };
  let resolverCalls = 0;
  const index = new ReactionCapabilityIndex({ sceneProvider: () => scene });

  index.registerProvider("counterspell", ({ actor: indexedActor, token: indexedToken }) => {
    resolverCalls += 1;
    return indexedActor.items.map((item) => ({
      actorUuid: indexedActor.uuid,
      tokenUuid: indexedToken.uuid,
      itemUuid: item.uuid
    }));
  });

  assert.equal(resolverCalls, 0);
  assert.equal(index.has("counterspell"), true);
  assert.deepEqual(index.list("counterspell"), [{
    kind: "counterspell",
    providerId: "counterspell",
    actorUuid: "Actor.caster",
    tokenUuid: "Scene.scene-1.Token.caster-token",
    itemUuid: "Actor.caster.Item.counterspell",
    activityId: "",
    ownerUserIds: []
  }]);
  assert.equal(index.has("counterspell"), true);
  assert.equal(resolverCalls, 1);
});

test("reaction capability index refreshes only the changed actor", () => {
  const first = actor("first", [{ uuid: "Actor.first.Item.reaction" }]);
  const second = actor("second", [{ uuid: "Actor.second.Item.reaction" }]);
  const scene = {
    id: "scene-1",
    tokens: [token("first-token", first), token("second-token", second)]
  };
  const calls = new Map();
  const index = new ReactionCapabilityIndex({ sceneProvider: () => scene });
  index.registerProvider("guard", ({ actor: indexedActor, token: indexedToken }) => {
    calls.set(indexedActor.uuid, (calls.get(indexedActor.uuid) ?? 0) + 1);
    return indexedActor.items.map((item) => ({
      actorUuid: indexedActor.uuid,
      tokenUuid: indexedToken.uuid,
      itemUuid: item.uuid
    }));
  });

  assert.equal(index.list("guard").length, 2);
  first.items = [];
  index.refreshActor(first);

  assert.deepEqual(index.list("guard").map((entry) => entry.actorUuid), ["Actor.second"]);
  assert.equal(calls.get("Actor.first"), 2);
  assert.equal(calls.get("Actor.second"), 1);
});

test("reaction capability index removes only descriptors for a deleted token", () => {
  const guardian = actor("guardian", [{ uuid: "Actor.guardian.Item.interception" }]);
  const firstToken = token("first-guardian", guardian);
  const secondToken = token("second-guardian", guardian);
  const scene = { id: "scene-1", tokens: [firstToken, secondToken] };
  const index = new ReactionCapabilityIndex({ sceneProvider: () => scene });
  index.registerProvider("interception", ({ actor: indexedActor, token: indexedToken }) => [{
    actorUuid: indexedActor.uuid,
    tokenUuid: indexedToken.uuid,
    itemUuid: indexedActor.items[0].uuid
  }]);

  assert.equal(index.list("interception").length, 2);
  index.removeToken(firstToken.uuid);

  assert.deepEqual(index.list("interception").map((entry) => entry.tokenUuid), [secondToken.uuid]);
});

test("reaction capability index rebuilds lazily after the active scene is invalidated", () => {
  const watcher = actor("watcher", [{ uuid: "Actor.watcher.Item.storm" }]);
  const scene = { id: "scene-1", tokens: [token("watcher-token", watcher)] };
  const index = new ReactionCapabilityIndex({ sceneProvider: () => scene });
  index.registerProvider("storm", ({ actor: indexedActor, token: indexedToken }) => [{
    actorUuid: indexedActor.uuid,
    tokenUuid: indexedToken.uuid,
    itemUuid: indexedActor.items[0].uuid
  }]);

  assert.equal(index.has("storm"), true);
  scene.tokens = [];
  index.invalidateScene("scene-1");

  assert.equal(index.has("storm"), false);
  assert.deepEqual(index.list("storm"), []);
});

test("reaction capability index adds one new token and removes one deleted actor", () => {
  const first = actor("first", [{ uuid: "Actor.first.Item.guard" }]);
  const second = actor("second", [{ uuid: "Actor.second.Item.guard" }]);
  const firstToken = token("first-token", first);
  const secondToken = token("second-token", second);
  const scene = { id: "scene-1", tokens: [firstToken] };
  const calls = new Map();
  const index = new ReactionCapabilityIndex({ sceneProvider: () => scene });
  index.registerProvider("guard", ({ actor: indexedActor, token: indexedToken }) => {
    calls.set(indexedActor.uuid, (calls.get(indexedActor.uuid) ?? 0) + 1);
    return [{
      actorUuid: indexedActor.uuid,
      tokenUuid: indexedToken.uuid,
      itemUuid: indexedActor.items[0].uuid
    }];
  });

  assert.equal(index.list("guard").length, 1);
  scene.tokens.push(secondToken);
  index.refreshToken(secondToken);
  assert.deepEqual(index.list("guard").map((entry) => entry.actorUuid), [
    first.uuid,
    second.uuid
  ]);
  assert.equal(calls.get(first.uuid), 1);
  assert.equal(calls.get(second.uuid), 1);

  index.removeActor(first.uuid);
  assert.deepEqual(index.list("guard").map((entry) => entry.actorUuid), [second.uuid]);
});

test("one thousand empty capability checks do not rerun providers", () => {
  const watcher = actor("watcher");
  const scene = { id: "scene-1", tokens: [token("watcher-token", watcher)] };
  let providerCalls = 0;
  const index = new ReactionCapabilityIndex({ sceneProvider: () => scene });
  index.registerProvider("unused", () => {
    providerCalls += 1;
    return [];
  });

  assert.equal(index.has("unused"), false);
  assert.equal(providerCalls, 1);
  providerCalls = 0;
  for (let indexValue = 0; indexValue < 1_000; indexValue += 1) {
    assert.equal(index.has("missing-reaction"), false);
  }
  assert.equal(providerCalls, 0);
});
