import test from "node:test";
import assert from "node:assert/strict";
import { stateBaseline, reconcileState } from "../scripts/data/site-state-reconcile.js";

test("an unconfirmed push distinguishes an echo, a rejected write and a third edit per leaf", () => {
  const first = { currentHp: 20, conditions: ["a"], currency: { gp: 6, sp: 4 } };
  const local = { currentHp: 12, conditions: ["b"], currency: { gp: 3, sp: 4 } };
  const sent = { ...local, conditions: ["b", "c"], currency: { gp: 3, sp: 2 } };
  const previous = stateBaseline(first, first);
  const attempt = stateBaseline(local, sent);
  // The player has undone the entire hit. A simultaneous site edit (sp and
  // condition c) was present in the submitted maps, but not on the Actor.
  assert.deepEqual(reconcileState(previous, first, sent, null, attempt), {
    push: { currentHp: 20, conditions: ["a", "c"], currency: { gp: 6, sp: 2 } },
    pull: { conditions: ["a", "c"], currency: { sp: 2 } }, conflicts: [],
  });
  assert.deepEqual(reconcileState(previous, first, first, null, attempt), { push: {}, pull: {}, conflicts: [] });
  assert.deepEqual(reconcileState(previous, first, { ...sent, currentHp: 7 }, null, attempt).conflicts,
    [{ path: "currentHp", local: 20, remote: 7 }]);
});

test("the first site success does not conflict with the first Foundry failure on a fresh sheet", () => {
  const baseline = stateBaseline({ deathSaves: { successes: 0, failures: 0 } }, {});
  const complete = { deathSaves: { successes: 2, failures: 1 } };
  assert.deepEqual(reconcileState(baseline, { deathSaves: { successes: 0, failures: 1 } },
    { deathSaves: { successes: 2, failures: 0 } }), { push: complete, pull: complete, conflicts: [] });
  assert.deepEqual(reconcileState(baseline, { deathSaves: { successes: 0, failures: 1 } },
    { deathSaves: { successes: 0, failures: 2 } }).conflicts,
    [{ path: "deathSaves.failures", local: 1, remote: 2 }]);
});

test("first saves of a sparse purse and slots ignore untouched zeroes, not real resets", () => {
  const baseline = stateBaseline({ currency: { gp: 0, sp: 4 }, usedSlots: { 1: 0, pact: 1 } },
    { currency: { sp: 4 }, usedSlots: { pact: 1 } });
  assert.deepEqual(reconcileState(baseline,
    { currency: { gp: 5, sp: 4 }, usedSlots: { 1: 1, pact: 1 } },
    { currency: { gp: 0, sp: 0 }, usedSlots: { 1: 0, pact: 0 } }), {
    push: { currency: { gp: 5, sp: 0 }, usedSlots: { 1: 1, pact: 0 } },
    pull: { currency: { sp: 0 }, usedSlots: { pact: 0 } }, conflicts: [],
  });
});

test("first separate die spends can be combined from a missing or zero total, not a nonzero legacy total", () => {
  const actor = { usedHitDice: { d6: 1, d8: 0 } };
  const site = { usedHitDice: { d6: 0, d8: 1 } };
  const empty = { usedHitDice: { d6: 0, d8: 0 } };
  const both = { usedHitDice: { d6: 1, d8: 1 } };
  for (const previous of [{}, { usedHitDice: 0 }]) {
    assert.deepEqual(reconcileState(stateBaseline(empty, previous), actor, site), {
      push: both, pull: both, conflicts: [],
    });
  }
  assert.deepEqual(reconcileState(stateBaseline(empty, { usedHitDice: 1 }), actor, site).conflicts.map(c => c.path), ["usedHitDice"]);
});

test("equal totals with changed die sizes survive concurrent changes to the purse", () => {
  const local = { usedHitDice: 1, currency: { gp: 10 } };
  const site = { ...local, usedHitDice: { d6: 1, d10: 0 } };
  const changed = { d10: 1, d6: 0 };
  assert.deepEqual(reconcileState(stateBaseline(local, site), { ...local, currency: { gp: 7 } }, { ...site, usedHitDice: changed }),
    { push: { currency: { gp: 7 } }, pull: { usedHitDice: changed }, conflicts: [] });
});

test("independent spends of different denominations merge; the same die needs a choice", () => {
  const first = { usedHitDice: { d6: 0, d10: 0 } };
  const base = stateBaseline(first, first);
  const local = { usedHitDice: { d6: 1, d10: 0 } };
  const remote = { usedHitDice: { d10: 1, d6: 0 } };
  const combined = { usedHitDice: { d6: 1, d10: 1 } };
  assert.deepEqual(reconcileState(base, local, remote), { push: combined, pull: combined, conflicts: [] });
  assert.deepEqual(reconcileState(base, local, { usedHitDice: { d6: 2 } }).conflicts,
    [{ path: "usedHitDice.d6", local: 1, remote: 2 }]);
});

test("a heal across a reduced site maximum is a choice, not a silently discarded heal", () => {
  const opening = { currentHp: 15, maxHp: 30, currency: { gp: 10 } };
  const local = { ...opening, currentHp: 25, currency: { gp: 7 } };
  const remote = { ...opening, maxHp: 20 };
  const baseline = stateBaseline(opening, opening);
  assert.deepEqual(reconcileState(baseline, local, remote).conflicts.map(c => c.path), ["hpPair"]);
  assert.deepEqual(reconcileState(baseline, local, remote, "remote"), {
    push: { currency: { gp: 7 } }, pull: { currentHp: 15, maxHp: 20 }, conflicts: [],
  });
  assert.deepEqual(reconcileState(baseline, local, remote, "local"), {
    push: { currentHp: 25, maxHp: 30, currency: { gp: 7 } }, pull: {}, conflicts: [],
  });
});

test("simultaneous slot and coin deltas preserve legacy keys and unsupported denominations", () => {
  const local = { usedSlots: { 1: 0, pact: 0 }, currency: { gp: 10, sp: 4 } };
  const site = { usedSlots: { spell1: 0 }, currency: { gp: 10, sp: 4, extra: 7 } };
  const result = reconcileState(stateBaseline(local, site),
    { usedSlots: { 1: 1, pact: 0 }, currency: { gp: 5, sp: 4 } },
    { usedSlots: { spell1: 0, pact: 1 }, currency: { gp: 10, sp: 3, extra: 7 } });
  assert.deepEqual(result, {
    push: { usedSlots: { 1: 1, pact: 1 }, currency: { gp: 5, sp: 3, extra: 7 } },
    pull: { usedSlots: { pact: 1 }, currency: { sp: 3 } }, conflicts: [],
  });
});

test("only collisions need a choice; either choice preserves unrelated edits", () => {
  const before = { currentHp: 10, conditions: ["old"], tempHp: 1 };
  const baseline = stateBaseline(before, before);
  const local = { ...before, currentHp: 9, tempHp: 0, conditions: ["a"] };
  const remote = { ...before, currentHp: 7, inspiration: true, conditions: ["old", "b"] };
  assert.deepEqual(reconcileState(baseline, local, remote).conflicts, [{ path: "currentHp", local: 9, remote: 7 }]);
  for (const choice of ["local", "remote"]) {
    const { push, pull, conflicts } = reconcileState(baseline, local, remote, choice);
    assert.deepEqual(conflicts, []);
    assert.equal(push.tempHp, 0);
    assert.equal(pull.inspiration, true);
    assert.deepEqual(push.conditions, ["a", "b"]);
    assert.deepEqual(pull.conditions, push.conditions);
    assert.equal(push.currentHp, choice === "local" ? 9 : undefined);
    assert.equal(pull.currentHp, choice === "remote" ? 7 : undefined);
  }
});
