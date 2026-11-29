import assert from "node:assert/strict";
import test from "node:test";
import {
  FighterMovementManeuvers, canPrepareBaitAndSwitch, registerFighterMovementAction
} from "../scripts/combat/fighter-movement-maneuvers.js";

function fixture({ accepts = true, blocked = false, reaction = true, stopsSwap = false } = {}) {
  const grid = { size: 100, distance: 5 };
  const scene = { id: "scene", grid, tokens: new Map() };
  const effects = [];
  const paid = [];
  const promptCalls = [];
  const moves = [];
  let uses = 0;
  const token = (id, x) => {
    const target = {
      id, uuid: `Scene.scene.Token.${id}`, x, y: 100, elevation: 0, width: 1, height: 1,
      disposition: 1, parent: scene, movementHistory: [],
      actor: {
        id, uuid: `Actor.${id}`, name: id, system: { attributes: { movement: { walk: 30 }, hp: { value: 10 } } },
        async createEmbeddedDocuments(_type, rows) { effects.push(...rows); return rows; }
      },
      getCenterPoint(point = this) { return { x: point.x + 50, y: point.y + 50 }; },
      async move(point, options) {
        moves.push({ point, options });
        this.x = point.x;
        this.y = point.y;
        return true;
      }
    };
    target.object = {
      checkCollision: () => blocked,
      measureMovementPath: ([origin, destination]) => ({
        cost: Math.max(Math.abs(destination.x - origin.x), Math.abs(destination.y - origin.y)) / 20
      })
    };
    scene.tokens.set(id, target);
    return target;
  };
  const source = token("fighter", 100);
  const ally = token("ally", 200);
  scene.moveTokens = async (instructions, options) => {
    const results = {};
    for (const [id, { destination }] of Object.entries(instructions)) {
      results[id] = stopsSwap && id === "ally" ? false : await scene.tokens.get(id).move(destination, options);
    }
    return results;
  };
  const service = new FighterMovementManeuvers({
    reactionQueueService: { async promptDecision(request) { promptCalls.push(request); return { accepted: accepts }; } },
    combatAttackService: {
      canUseReaction: () => ({ canUse: reaction }),
      async consumeReaction() { uses++; return { consumed: true }; }
    }
  });
  return {
    source, ally, effects, paid, promptCalls, moves, service, used: () => uses,
    swap: () => service.swap({
      source, ally, recipient: "ally", useId: "swap",
      pay: async () => { paid.push(1); return true; },
      refund: async () => { paid.push(-1); },
      roll: async () => ({ total: 4 })
    })
  };
}

test("Bait and Switch performs both moves, spends one die and applies AC for the source turn", async () => {
  const f = fixture();
  const config = { Token: { movement: { actions: {} } } };
  registerFighterMovementAction(config);
  assert.equal(config.Token.movement.actions.rebreyaBaitAndSwitch.getCostFunction()(2), 5);
  assert.equal(canPrepareBaitAndSwitch(f.source, f.ally), true);
  assert.equal(await f.swap(), true);
  assert.deepEqual([f.source.x, f.ally.x], [200, 100]);
  assert.equal(f.moves[0].point.action, "rebreyaBaitAndSwitch");
  assert.equal(f.moves[1].point.action, "displace");
  assert.equal(f.moves[0].options["rebreya-main"].provokeOpportunityAttacks, false);
  assert.deepEqual(f.paid, [1]);
  assert.equal(f.effects[0].changes[0].key, "system.attributes.ac.bonus");
  assert.equal(f.effects[0].changes[0].value, "4");
  assert.deepEqual(f.effects[0].flags.dae.specialDuration, ["turnStartSource"]);
  assert.equal(f.used(), 0);
});

test("Bait and Switch preserves the die on refusal, a wall or a prevented second move", async () => {
  for (const options of [{ accepts: false }, { blocked: true }, { stopsSwap: true }]) {
    const f = fixture(options);
    assert.equal(await f.swap(), false);
    assert.deepEqual([f.source.x, f.ally.x], [100, 200]);
    assert.equal(f.paid.reduce((sum, count) => sum + count, 0), 0);
    assert.equal(f.effects.length, 0);
  }
  const f = fixture();
  f.source.movementHistory.push({ cost: 26 });
  assert.equal(await f.swap(), false);
  assert.equal(f.promptCalls.length, 0);
});

test("Bait and Switch adds to the final armor class of a recipient with an override", async () => {
  const f = fixture();
  f.ally.actor.system.attributes.ac = { value: 12, override: 12 };
  assert.equal(await f.swap(), true);
  assert.deepEqual(f.effects[0].system.changes, [{
    key: "system.attributes.ac.value", type: "add", phase: "final", value: 4, priority: 20
  }]);
});

test("Maneuvering Attack moves only a consenting ally within half speed and spends their reaction", async () => {
  const use = (f, point) => f.service.moveAlly({ source: f.source, ally: f.ally, destination: point, useId: "hit" });
  const ok = fixture();
  assert.equal(await use(ok, { x: 500, y: 100 }), true);
  assert.equal(ok.ally.x, 500);
  assert.equal(ok.used(), 1);
  assert.equal(ok.moves[0].options["rebreya-main"].provokeOpportunityAttacks, false);
  const far = fixture();
  assert.equal(await use(far, { x: 600, y: 100 }), false);
  assert.equal(far.promptCalls.length, 0);
  for (const options of [{ accepts: false }, { blocked: true }, { reaction: false }]) {
    const f = fixture(options);
    assert.equal(await use(f, { x: 400, y: 100 }), false);
    assert.equal(f.used(), 0);
    assert.equal(f.ally.x, 200);
  }
});

test("Maneuvering Attack checks hearing through the scene when the ally cannot see the fighter", async () => {
  let soundBlocked = false;
  const f = fixture();
  f.ally.actor.statuses = new Set(["blinded"]);
  f.ally.object.checkCollision = (_point, { type }) => {
    assert.notEqual(type, "sound");
    return false;
  };
  f.ally.parent.testSurfaceCollision = (origin, destination, { type, mode }) => {
    assert.deepEqual(origin, { x: 250, y: 150 });
    assert.deepEqual(destination, { x: 150, y: 150 });
    assert.equal(type, "sound");
    assert.equal(mode, "any");
    return soundBlocked;
  };
  const move = () => f.service.moveAlly({ source: f.source, ally: f.ally, destination: { x: 400, y: 100 }, useId: "hit" });
  soundBlocked = true;
  assert.equal(await move(), false);
  assert.equal(f.used(), 0);
  soundBlocked = false;
  assert.equal(await move(), true);
  assert.equal(f.used(), 1);
});
