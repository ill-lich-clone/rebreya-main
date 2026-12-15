import test from "node:test";
import assert from "node:assert/strict";
import {
  applyEliasConcentrationPenalty, registerEliasConcentrationCommand, registerEliasConcentrationHooks
} from "../scripts/combat/elias-concentration.js";

const sourceId = "pLn6MiUs5iDijh5E";
const marker = "eliasConcentration";

function fixture() {
  const sender = { id: "player" };
  const actor = { id: sourceId, uuid: "Actor." + sourceId, testUserPermission: (user, level) => user === sender && level === "OWNER" };
  const scene = { tokens: new Map() };
  const source = { id: "elias", actor, actorId: actor.id, disposition: 1 };
  const targetActor = {
    uuid: "Actor.enemy", effects: [],
    async createEmbeddedDocuments(kind, [data]) {
      assert.equal(kind, "ActiveEffect");
      this.effects.push(data);
    }
  };
  const token = {
    id: "enemy", uuid: "Scene.arena.Token.enemy", actor: targetActor,
    parent: scene, disposition: -1, combatant: { combat: { started: true } }
  };
  scene.tokens.set(source.id, source);
  scene.tokens.set(token.id, token);
  const item = { uuid: actor.uuid + ".Item.spell", type: "spell", actor };
  const activity = { type: "attack", uuid: item.uuid + ".Activity.attack" };
  const message = {
    id: "attack1", type: "usage", author: sender, timestamp: 1000,
    speaker: { scene: "arena", token: source.id },
    getAssociatedItem: () => item,
    system: { activity, midi: { sections: { hits: { data: { hits: [{ uuid: token.uuid, hitClass: "success" }] } } } } }
  };
  const game = { user: sender, messages: new Map([[message.id, message]]), scenes: new Map([["arena", scene]]) };
  const context = { game, sender, now: 1001, resolve: async uuid => uuid === token.uuid ? token : activity };
  return { game, context, source, actor, token, targetActor, message, activity, item };
}

test("GM authorizes a confirmed attack hit only from Elias against an opposing combatant", async () => {
  const { context, token, targetActor, actor, message, source } = fixture();
  let command;
  registerEliasConcentrationCommand({ register(_name, definition) { command = definition; } });
  const payload = { attackId: message.id, targetTokenUuid: token.uuid };
  assert.equal(command.validate(payload), true);
  assert.equal(command.validate({ ...payload, penalty: -99 }), false);
  assert.equal(await command.authorize(payload, context), true);
  await command.execute(payload, context);
  await command.execute(payload, context);
  assert.equal(targetActor.effects.length, 1);
  assert.equal(targetActor.effects[0].duration.expiry, "targetStart");
  assert.equal(targetActor.effects[0].flags["rebreya-main"][marker], true);

  token.disposition = source.disposition;
  assert.equal(await command.authorize(payload, context), false);
  token.disposition = -1;
  actor.id = source.actorId = "some-other-character";
  assert.equal(await command.authorize(payload, context), false);
  actor.id = source.actorId = sourceId;
  message.system.midi.sections.hits.data.hits[0].hitClass = "failure";
  assert.equal(await command.authorize(payload, context), false);
});

test("only a CON concentration save receives the active penalty once per roll", () => {
  const { targetActor } = fixture();
  const effect = { flags: { "rebreya-main": { [marker]: true } } };
  const roll = { parts: ["@modifier"], data: { modifier: 2 } };
  const config = { subject: targetActor, ability: "con", isConcentration: true, rolls: [roll] };
  applyEliasConcentrationPenalty(config);
  assert.deepEqual(roll.parts, ["@modifier"]);
  targetActor.effects.push(effect);
  applyEliasConcentrationPenalty({ ...config, ability: "wis" });
  applyEliasConcentrationPenalty({ ...config, isConcentration: false });
  effect.disabled = true;
  applyEliasConcentrationPenalty(config);
  assert.deepEqual(roll.parts, ["@modifier"]);
  effect.disabled = false;
  applyEliasConcentrationPenalty(config);
  applyEliasConcentrationPenalty(config);
  assert.equal(roll.parts.length, 2);
  assert.equal(roll.data[roll.parts[1].slice(1)], -1);
});

test("the awaited hit hook sends only confirmed opposing targets before damage", async () => {
  const { game, source, actor, token, message, activity, item } = fixture();
  const callbacks = new Map();
  const requests = [];
  registerEliasConcentrationHooks({ async request(...args) { requests.push(args); } }, {
    hooks: { on: (name, handler) => callbacks.set(name, handler) }, game
  });
  const workflow = {
    actor, token: { document: source }, item, activity, attackRoll: {},
    chatCard: message, hitTargets: new Set([token, { ...token, uuid: "Scene.arena.Token.ally", disposition: 1 }])
  };
  await callbacks.get("midi-qol.AttackRollComplete")(workflow);
  await callbacks.get("midi-qol.preTargetDamageApplication")(token, { workflow });
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0][1], { attackId: message.id, targetTokenUuid: token.uuid });
});
