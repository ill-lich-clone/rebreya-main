/**
 * Foundry and the site may legitimately have different representations, e.g.
 * a class without slots or a currency the game does not know. Compare each
 * side with its own last accepted values, not with the other side's defaults.
 */
import { readUsedSlots } from "./site-character-mapper.js";

const scalars = ["currentHp", "maxHp", "tempHp", "inspiration", "exhaustion", "usedHitDice"];
const maps = ["currency", "usedSlots", "deathSaves"];

function comparable(state) {
  const result = {};
  for (const key of scalars) if (state?.[key] != null) result[key] = state[key];
  if (state?.usedSlots) result.usedSlots = readUsedSlots(state.usedSlots);
  if (state?.currency) result.currency = state.currency;
  if (state?.deathSaves) {
    const saves = state.deathSaves;
    result.deathSaves = { successes: saves.successes ?? saves.success ?? 0, failures: saves.failures ?? saves.failure ?? 0 };
  }
  if (Array.isArray(state?.conditions)) result.conditions = [...new Set(state.conditions)].sort();
  return result;
}

// A string flag replaces its predecessor atomically; Foundry would otherwise
// recursively merge obsolete subkeys. Never include request metadata or tokens.
export function stateBaseline(local, remote) {
  return JSON.stringify([comparable(local), comparable(remote)]);
}

function readPair(snapshot) {
  let pair;
  try { pair = JSON.parse(snapshot); } catch { return null; }
  if (!Array.isArray(pair) || pair.length !== 2 || !pair[0] || !pair[1]) return null;
  return pair;
}

/** Returns null for a legacy Actor. Each unsolved collision names one leaf. */
export function reconcileState(baseline, local, remote, choice = null, unconfirmed = null) {
  const pair = readPair(baseline);
  if (!pair) return null;
  const [ours, theirs] = pair;
  const attempt = unconfirmed && readPair(unconfirmed);
  const actor = comparable(local);
  const site = comparable(remote);
  const conflicts = [];
  const push = {};
  const pull = {};

  const isPool = x => x != null && typeof x === "object";
  const same = (a, b) => a === b || (isPool(a) && isPool(b) &&
    Object.keys({ ...a, ...b }).every(k => (a[k] ?? 0) === (b[k] ?? 0)));
  // A fresh sheet may only have a scalar zero (or no key yet). Unlike a
  // nonzero total, that baseline has one unambiguous per-die allocation.
  const splitDice = isPool(actor.usedHitDice) && isPool(site.usedHitDice) &&
    [ours, theirs].every(x => !x.usedHitDice || isPool(x.usedHitDice));

  function decide(path, beforeActor, beforeSite, here, there, read) {
    if (same(here, there)) return null;
    // A lost response is not evidence that the PATCH failed. Only a value
    // actually sent *from this Actor* can be its echo: the request also
    // included untouched fields in replacement maps (currency, slots, etc.).
    const tried = attempt ? read(attempt[0]) : undefined;
    const submitted = tried !== undefined && !same(beforeActor, tried) && same(tried, read(attempt[1]));
    const changedHere = here !== undefined && (!same(beforeActor, here) || submitted);
    const changedThere = there !== undefined && !same(beforeSite, there) && !(submitted && same(there, tried));
    if (changedHere && changedThere) {
      if (!choice) conflicts.push({ path, local: here, remote: there });
      return choice;
    }
    return changedHere ? "local" : changedThere ? "remote" : null;
  }

  for (const key of scalars) {
    if (key === "usedHitDice" && splitDice) continue;
    const side = decide(key, ours[key], theirs[key], actor[key], site[key], state => state[key]);
    if (side === "local") push[key] = actor[key];
    if (side === "remote") pull[key] = remote[key];
  }

  // Two valid sheets can yield an impossible pair: one client healed the
  // character while the other reduced the maximum. Resolve the pair together.
  const invalidHP = (side, delta) => {
    const limit = delta.maxHp ?? side.maxHp;
    return limit > 0 && (delta.currentHp ?? side.currentHp) > limit;
  };
  if (invalidHP(actor, pull) || invalidHP(site, push)) {
    const pair = state => ({ currentHp: state.currentHp, maxHp: state.maxHp });
    for (const delta of [push, pull]) {
      delete delta.currentHp;
      delete delta.maxHp;
    }
    if (choice === "local") Object.assign(push, pair(actor));
    else if (choice === "remote") Object.assign(pull, pair(site));
    else conflicts.push({ path: "hpPair", local: pair(actor), remote: pair(site) });
  }

  for (const key of splitDice ? [...maps, "usedHitDice"] : maps) {
    // The site replaces an entire map. The Actor needs only changed keys
    // (except for death saves, which dnd5e consumes as a pair).
    const dice = key === "usedHitDice";
    const merged = { ...site[key] };
    const incoming = {};
    let outgoing = false;
    for (const field of Object.keys({ ...actor[key], ...site[key] })) {
      const read = state => state[key]?.[field] ?? (dice ? 0 : undefined);
      // The first write can materialise a whole group of previously empty
      // counters. Its untouched zeroes are not edits. Keep *current* missing
      // fields undefined so unsupported slots/coins never clear the other side.
      const side = decide(`${key}.${field}`, read(ours) ?? 0, read(theirs) ?? 0, read(actor), read(site), state => state[key]?.[field]);
      if (side === "local") {
        merged[field] = read(actor);
        outgoing = true;
      }
      if (side === "remote") incoming[field] = read(site);
    }
    if (outgoing) push[key] = merged;
    if (Object.keys(incoming).length) pull[key] = dice || key === "deathSaves" ? { ...actor[key], ...incoming } : incoming;
  }

  const here = new Set(actor.conditions);
  const there = new Set(site.conditions);
  const combined = new Set(there);
  for (const status of ours.conditions ?? []) if (!here.has(status)) combined.delete(status);
  for (const status of here) if (!ours.conditions?.includes(status)) combined.add(status);
  if (attempt?.[1].conditions) {
    const tried = new Set(attempt[0].conditions);
    const sent = new Set(attempt[1].conditions);
    for (const id of new Set([...tried, ...here])) {
      if (tried.has(id) !== sent.has(id) || tried.has(id) === here.has(id)) continue;
      if (here.has(id)) combined.add(id);
      else combined.delete(id);
    }
  }
  const list = [...combined].sort();
  if (list.length !== there.size || list.some(id => !there.has(id))) push.conditions = list;
  if (Array.isArray(site.conditions) && (list.length !== here.size || list.some(id => !here.has(id)))) pull.conditions = list;
  return { push, pull, conflicts };
}
