import assert from "node:assert/strict";
import test from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

import { syncChangedCompendia } from "../scripts/data/compendium-startup-sync.js";

function harness() {
  const packs = new Map();
  const runs = [];
  const writes = [];
  const sources = { gear: "a", magic: "b", feats: "c" };
  const missing = new Set();
  const config = {
    groups: [
      { id: "gear", packs: ["gear"] },
      { id: "magic", packs: ["magic"], dependsOn: ["gear"] },
      { id: "feats", packs: ["feats"] }
    ],
    getIndex: async (id) => missing.has(id) ? null : packs.get(id) ?? null,
    sourceRevision: async (id) => sources[id],
    isActive: () => true,
    sync: async (id) => {
      runs.push(id);
      packs.set(id, [{ _id: id, _stats: { modifiedTime: 10 } }]);
    },
    save: async (state) => writes.push(state)
  };
  function run(options) {
    return syncChangedCompendia({ ...config, previous: writes.at(-1), ...options });
  }
  return { config, run, runs, writes, sources, packs, missing };
}

test("first run publishes all groups and a second run writes nothing", async () => {
  const { run, runs, writes } = harness();
  await run();
  assert.deepEqual(runs, ["gear", "magic", "feats"]);
  runs.length = 0;
  await run();
  assert.deepEqual(runs, []);
  assert.equal(writes.length, 1);
});

test("changing one source or pack index reconciles that group and its dependents", async () => {
  const { run, runs, sources, packs } = harness();
  await run();
  runs.length = 0;
  sources.gear = "changed";
  await run();
  assert.deepEqual(runs, ["gear", "magic"]);
  runs.length = 0;
  packs.get("feats")[0]._stats.modifiedTime = 20;
  await run();
  assert.deepEqual(runs, ["feats"]);
  runs.length = 0;
  packs.delete("feats");
  await run();
  assert.deepEqual(runs, ["feats"]);
});

test("force still reconciles all groups, and non-active GM performs no reads or writes", async () => {
  const { run, runs, writes } = harness();
  await run();
  runs.length = 0;
  await run({ force: true });
  assert.deepEqual(runs, ["gear", "magic", "feats"]);
  runs.length = 0;
  await run({ isActive: () => false, getIndex: () => assert.fail("queried index") });
  assert.deepEqual(runs, []);
  assert.equal(writes.length, 1);
});

test("failed syncs retry without repeating unrelated successful groups", async () => {
  const { run, runs, config, missing } = harness();
  await run({ sync: async (id) => {
    if (id === "gear") throw new Error("temporarily unavailable");
    await config.sync(id);
  } });
  runs.length = 0;
  await run();
  assert.deepEqual(runs, ["gear", "magic"]);
  runs.length = 0;
  missing.add("feats");
  await run();
  assert.deepEqual(runs, ["feats"]);
  runs.length = 0;
  missing.delete("feats");
  await run();
  assert.deepEqual(runs, ["feats"]);
});

test("a GM handoff during publication cannot save observations as successful", async () => {
  const { run, runs, writes, config } = harness();
  let active = true;
  await run({
    isActive: () => active,
    sync: async (id) => {
      await config.sync(id);
      active = false;
    }
  });
  assert.deepEqual(runs, ["gear"]);
  assert.deepEqual(writes, []);
});

test("a publisher that cannot run does not checkpoint its stale pack", async () => {
  const { run, packs, config, writes } = harness();
  packs.set("gear", [{ _id: "old" }]);
  await run({
    sync: async (id) => {
      if (id === "gear") return null;
      return config.sync(id);
    }
  });
  assert.deepEqual(Object.keys(writes.at(-1)), ["feats"]);
});

test("the shipped compendium manifest matches the owning sources", async () => {
  const generator = fileURLToPath(new URL("../tools/generate-compendium-revisions.mjs", import.meta.url));
  await promisify(execFile)(process.execPath, ["--experimental-vm-modules", generator, "--check"]);
});
