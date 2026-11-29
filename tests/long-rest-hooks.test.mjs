import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  registerLongRestHooks,
  restKind
} from "../scripts/integrations/long-rest-hooks.js";
import { ImplantService } from "../scripts/data/implant-service.js";
import { LongRestPipelineService } from "../scripts/rest/long-rest-pipeline-service.js";

function hookHarness() {
  const listeners = new Map();
  const onceListeners = new Map();
  const counts = new Map();
  return {
    listeners,
    onceListeners,
    counts,
    Hooks: {
      on(name, listener) {
        listeners.set(name, listener);
        counts.set(name, (counts.get(name) ?? 0) + 1);
      },
      once(name, listener) {
        onceListeners.set(name, listener);
      }
    }
  };
}

test("rest kind recognizes supported dnd5e result and config shapes", () => {
  assert.equal(restKind({ type: "long" }), "long");
  assert.equal(restKind({ restType: "short" }), "short");
  assert.equal(restKind({}, { period: "lr" }), "long");
  assert.equal(restKind({ longRest: true }), "long");
  assert.equal(restKind({}, { shortRest: true }), "short");
  assert.equal(restKind({}, {}), "");
});

test("native long rest adds one unchecked implant field only for actors with implants", () => {
  const { Hooks, listeners } = hookHarness();
  registerLongRestHooks({
    longRestPipelineService: { enqueue() {} },
    implantService: { hasImplants: (actor) => actor.implants }
  }, { Hooks, game: {} });

  let markup = "";
  const part = {
    querySelector: (selector) => markup.includes(selector.replace(/^\./u, "")) ? {} : null,
    insertAdjacentHTML(position, html) {
      assert.equal(position, "beforeend");
      markup += html;
    }
  };
  const html = { querySelector: (selector) => {
    assert.equal(selector, '[data-application-part="content"]');
    return part;
  } };
  const render = listeners.get("renderLongRestDialog");
  render({ actor: { type: "group", implants: true } }, html);
  render({ actor: { type: "character", implants: false } }, html);
  assert.equal(markup, "");
  render({ actor: { type: "character", implants: true } }, html);
  render({ actor: { type: "character", implants: true } }, html);
  assert.equal(markup.match(/name="rebreyaModifyImplants"/gu)?.length, 1);
  assert.doesNotMatch(markup, /\bchecked\b/u);
});

test("the completed rest passes the implant choice only to that actor and preserves other steps", async () => {
  const calls = [];
  const runs = [];
  const { Hooks, listeners } = hookHarness();
  const pipeline = new LongRestPipelineService();
  const enqueue = pipeline.enqueue.bind(pipeline);
  pipeline.enqueue = (...args) => {
    const run = enqueue(...args);
    runs.push(run);
    return run;
  };
  const implantService = new ImplantService({
    promptLoadout: async (actor) => { calls.push(["implants", actor.id]); return null; }
  });
  pipeline.registerStep({
    id: "other-rest-step",
    order: 100,
    run: ({ actor }) => { calls.push(["other", actor.id]); }
  });
  implantService.registerLongRestSteps(pipeline);
  registerLongRestHooks({ implantService, longRestPipelineService: pipeline }, { Hooks, game: {} });

  const implant = { id: "owned", flags: { "rebreya-main": { implant: { pointsMin: 1, pointsMax: 1 } } } };
  const hero = { id: "hero", items: [implant] };
  const friend = { id: "friend", items: [implant] };
  const complete = listeners.get("dnd5e.restCompleted");
  complete(hero, { type: "long" }, { rebreyaModifyImplants: true });
  await runs.at(-1);
  complete(friend, { type: "long" }, { rebreyaModifyImplants: false });
  await runs.at(-1);
  complete(hero, { type: "long" }, {});
  await runs.at(-1);
  assert.deepEqual(calls, [["other", "hero"], ["implants", "hero"], ["other", "friend"], ["other", "hero"]]);
});

test("rest dispatcher sends long rest to pipeline and short rest to Rune Knight", async () => {
  const { Hooks, listeners } = hookHarness();
  const calls = [];
  registerLongRestHooks({
    longRestPipelineService: {
      enqueue: async (...args) => calls.push(["long", ...args])
    },
    runeKnightAutomationService: {
      handleRestCompleted: async (...args) => calls.push(["short", ...args])
    }
  }, { Hooks, game: {} });

  const actor = { uuid: "Actor.hero" };
  assert.equal(
    listeners.get("dnd5e.restCompleted")(actor, { type: "long" }, {}),
    true
  );
  assert.equal(
    listeners.get("dnd5e.restCompleted")(actor, { type: "short" }, {}),
    true
  );
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(calls.map((entry) => entry[0]), ["long", "short"]);
});

test("rest dispatcher registers exactly once, ignores unknown rests, and shuts down", async () => {
  const { Hooks, listeners, onceListeners, counts } = hookHarness();
  const game = {};
  const shutdownReasons = [];
  const moduleApi = {
    longRestPipelineService: {
      enqueue: async () => assert.fail("must not run"),
      shutdown: (reason) => shutdownReasons.push(reason)
    }
  };

  registerLongRestHooks(moduleApi, { Hooks, game });
  registerLongRestHooks(moduleApi, { Hooks, game });

  assert.equal(counts.get("dnd5e.restCompleted"), 1);
  listeners.get("dnd5e.restCompleted")({}, {}, {});
  onceListeners.get("closeWorld")();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(shutdownReasons, ["world-closed"]);
});

test("only a completed short rest for an actor with a prepared recipe routes to field alchemy", async () => {
  const { Hooks, listeners } = hookHarness();
  const calls = [];
  registerLongRestHooks({
    longRestPipelineService: { enqueue() {} },
    mutateAlchemyCraft: async (...args) => { calls.push(args); }
  }, { Hooks, game: {} });
  const actor = { id: "hero", flags: { "rebreya-main": { alchemyCraftField: {
    status: "prepared", operationId: "brew", groupId: "group"
  } } } };
  const config = { type: "short", chat: false };
  listeners.get("dnd5e.preRestCompleted")(actor, { type: "short" }, config);
  assert.equal(config.chat, true);
  assert.deepEqual(calls, []);
  listeners.get("dnd5e.restCompleted")(actor, { type: "short", message: { uuid: "ChatMessage.rest" } }, config);
  assert.deepEqual(calls, [["completeField", {
    groupId: "group", actorId: "hero", operationId: "brew", restMessageUuid: "ChatMessage.rest"
  }]]);
});

test("live module composes and exposes the long-rest pipeline", async () => {
  const source = await readFile(
    new URL("../scripts/main.js", import.meta.url),
    "utf8"
  );

  assert.match(
    source,
    /import \{ LongRestPipelineService \} from "\.\/rest\/long-rest-pipeline-service\.js";/u
  );
  assert.match(
    source,
    /this\.longRestPipelineService = new LongRestPipelineService\(/u
  );
  assert.match(
    source,
    /registerLongRestStep\(definition\) \{[\s\S]*?registerStep\(definition\)/u
  );
  assert.match(
    source,
    /runLongRestPipeline\(actor, result = \{\}, config = \{\}\)/u
  );
  assert.match(source, /getRecentLongRestRuns\(\)/u);
  assert.match(source, /registerLongRestHooks\(moduleApi\)/u);
});
