/**
 * In-play state mapping between dnd5e and the Rebreya site (pure, tested).
 *
 * - Conditions: the site stores condition catalogue slugs (transliterated RU);
 *   dnd5e uses status ids (DND5E.conditionTypes keys). Unknown values pass
 *   through untouched in both directions. Exhaustion travels as the numeric
 *   `exhaustion` level, never inside `conditions`.
 * - Hit dice: legacy totals or counts by die size; dnd5e tracks spent dice per class.
 * - stateSignature: a stable fingerprint of the synced state, used to tell
 *   "changed locally since the last sync" and to suppress echo pushes.
 */

export const CONDITION_LABELS = {
  shvachennyy: "схваченный", "sbityy-s-nog": "сбитый с ног", paralizovannyy: "парализованный",
  oshelomlennyy: "ошеломлённый", ocharovannyy: "очарованный", otravlennyy: "отравленный",
  osleplennyy: "ослеплённый", oputannyy: "опутанный", okamenevshiy: "окаменевший",
  oglohshiy: "оглохший", nedeesposobnyy: "недееспособный", nevidimyy: "невидимый",
  ispugannyy: "испуганный", bessoznatelnyy: "бессознательный", istoschenie: "истощение",
};

/** Site condition slug → dnd5e status id. */
export const SITE_CONDITION_TO_STATUS = Object.freeze({
  shvachennyy: "grappled",
  "sbityy-s-nog": "prone",
  paralizovannyy: "paralyzed",
  oshelomlennyy: "stunned",
  ocharovannyy: "charmed",
  otravlennyy: "poisoned",
  osleplennyy: "blinded",
  oputannyy: "restrained",
  okamenevshiy: "petrified",
  oglohshiy: "deafened",
  nedeesposobnyy: "incapacitated",
  nevidimyy: "invisible",
  ispugannyy: "frightened",
  bessoznatelnyy: "unconscious",
});

/** dnd5e status id → site condition slug. */
export const STATUS_TO_SITE_CONDITION = Object.freeze(
  Object.fromEntries(Object.entries(SITE_CONDITION_TO_STATUS).map(([slug, id]) => [id, slug])),
);

/**
 * Statuses that never go into `conditions`: exhaustion travels as its own
 * numeric field; "bloodied" is derived by dnd5e from HP (<= half) on every HP
 * change, so the site can compute it and it must not round-trip.
 */
const NON_CONDITION_STATUSES = new Set(["exhaustion", "bloodied"]);
const SITE_EXHAUSTION_SLUG = "istoschenie";

/** Statuses the sync fully owns (added AND removed to match the site). */
export const SYNCED_STATUS_IDS = Object.freeze(Object.values(SITE_CONDITION_TO_STATUS));

/** dnd5e statuses → site `conditions` (sorted, unique, unknown kept as-is). */
export function toSiteConditions(statuses = []) {
  const out = new Set();
  for (const raw of statuses ?? []) {
    const id = String(raw ?? "").trim();
    if (!id || NON_CONDITION_STATUSES.has(id)) continue;
    out.add(STATUS_TO_SITE_CONDITION[id] ?? id);
  }
  return [...out].sort();
}

/** Site `conditions` → dnd5e status ids (unknown kept as-is, exhaustion dropped). */
export function fromSiteConditions(conditions = []) {
  const out = new Set();
  for (const raw of Array.isArray(conditions) ? conditions : []) {
    const slug = String(raw ?? "").trim();
    if (!slug || slug === SITE_EXHAUSTION_SLUG || NON_CONDITION_STATUSES.has(slug)) continue;
    out.add(SITE_CONDITION_TO_STATUS[slug] ?? slug);
  }
  return [...out].sort();
}

/**
 * Which statuses to switch on/off so the Actor matches the site. Synced
 * (mapped) statuses are added and removed; unknown ones are only added — a
 * status the site does not know about is never removed by a pull.
 * @returns {{add:string[], remove:string[]}}
 */
export function diffStatuses(localStatuses = [], siteConditions = []) {
  const local = new Set(localStatuses ?? []);
  const wanted = new Set(fromSiteConditions(siteConditions));
  const add = [...wanted].filter((id) => !local.has(id)).sort();
  const remove = SYNCED_STATUS_IDS.filter((id) => local.has(id) && !wanted.has(id)).sort();
  return { add, remove };
}

const dieSize = (denomination) => Number(String(denomination ?? "").replace(/^d/u, "")) || 0;

/**
 * Total spent hit dice across class Items.
 * @param {{system?:{levels?:number, hd?:{spent?:number}}}[]} classes
 */
export function sumSpentHitDice(classes = []) {
  return (classes ?? []).reduce((total, cls) => total + Math.max(0, Math.trunc(Number(cls?.system?.hd?.spent) || 0)), 0);
}

/** A single pool still uses the original numeric wire format. */
export function spentHitDice(classes = []) {
  const pools = {};
  for (const cls of classes) {
    const key = cls.system?.hd?.denomination;
    if (!/^d\d+$/u.test(key)) return sumSpentHitDice(classes);
    pools[key] = (pools[key] ?? 0) + sumSpentHitDice([cls]);
  }
  return Object.keys(pools).length > 1 ? pools : sumSpentHitDice(classes);
}

/**
 * Preserve the spent dice already assigned to classes. Allocate only the
 * difference (largest die first). A legacy map like {d6: 2, d10: 1} has
 * stronger information than a total and is distributed per denomination.
 */
export function distributeSpentHitDice(classes = [], totalSpent = 0) {
  const count = n => Math.max(0, Math.trunc(Number(n) || 0));
  const ordered = [...(classes ?? [])].sort((a, b) =>
    dieSize(b?.system?.hd?.denomination) - dieSize(a?.system?.hd?.denomination)
    || String(a?._id ?? a?.id ?? "").localeCompare(String(b?._id ?? b?.id ?? "")));
  const byDie = totalSpent && typeof totalSpent === "object" && Object.keys(totalSpent).every(k => /^d\d+$/u.test(k));
  const group = cls => byDie ? cls.system?.hd?.denomination : "all";
  const remaining = new Map(byDie
    ? Object.entries(totalSpent).map(([key, n]) => [key, count(n)])
    : [["all", typeof totalSpent === "object" ? Object.values(totalSpent ?? {}).reduce((s, n) => s + count(n), 0) : count(totalSpent)]]);
  const allocated = ordered.map(cls => {
    const key = group(cls);
    const keep = Math.min(count(cls.system?.hd?.spent), count(cls.system?.levels), remaining.get(key) ?? 0);
    remaining.set(key, (remaining.get(key) ?? 0) - keep);
    return keep;
  });
  const updates = [];
  for (const [i, cls] of ordered.entries()) {
    const key = group(cls);
    const spend = Math.min(count(cls.system?.levels) - allocated[i], remaining.get(key));
    const total = allocated[i] + spend;
    remaining.set(key, remaining.get(key) - spend);
    if (total !== count(cls.system?.hd?.spent)) updates.push({ _id: cls._id ?? cls.id, "system.hd.spent": total });
  }
  return updates;
}

/** Stable JSON (sorted keys) so equal states give equal strings. */
function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * Fingerprint of a state patch (clientSync excluded): FNV-1a over stable JSON.
 * Equal for equal synced state, whatever the key order.
 */
export function stateSignature(patch = {}) {
  const { clientSync: _ignored, expectedStateHash: _revision, ...state } = patch ?? {};
  const text = stableStringify(state);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `fnv1a:${hash.toString(16).padStart(8, "0")}`;
}
