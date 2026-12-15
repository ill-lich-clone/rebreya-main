import { comparableEffectChanges, nativeEffectUpdate } from "../shared/active-effect-changes.js?v=1.6.3";
import { MODULE_ID } from "../constants.js";
import { createCurseEaterActivity, CURSE_EATER_ACTIVITY_ID } from "../data/curse-eater-activity.js?v=1.6.51";
import { getInstalledUpgradeItems } from "../data/item-upgrade-service.js?v=1.6.9";

export const CURSE_EATER_RARITY = Object.freeze({
  common: 0,
  uncommon: 1,
  rare: 2,
  veryRare: 3,
  legendary: 4,
  artifact: 5
});

const CURSE_EATER_TIER_REQUIREMENTS = Object.freeze([
  CURSE_EATER_RARITY.uncommon,
  CURSE_EATER_RARITY.uncommon,
  CURSE_EATER_RARITY.rare,
  CURSE_EATER_RARITY.rare,
  CURSE_EATER_RARITY.veryRare,
  CURSE_EATER_RARITY.veryRare,
  CURSE_EATER_RARITY.legendary,
  CURSE_EATER_RARITY.artifact
]);

const EFFECT_MODE_ADD = 2;
const CURSE_EATER_ABILITY_IDS = new Set(["str", "dex", "con", "int", "wis", "cha"]);
const LEGACY_CURSE_EATER_EFFECT_IDS = new Set([
  "84fc61e9aa590cdd",
  "97bc79c890fe169c",
  "8fda6d6913e11cc3",
  "a9621f0597064272",
  "59ed1e4584bc7aba"
]);

const ITEM_RARITY_BY_NAME = new Map([
  ["common", CURSE_EATER_RARITY.common],
  ["обычный", CURSE_EATER_RARITY.common],
  ["обычная", CURSE_EATER_RARITY.common],
  ["uncommon", CURSE_EATER_RARITY.uncommon],
  ["необычный", CURSE_EATER_RARITY.uncommon],
  ["необычная", CURSE_EATER_RARITY.uncommon],
  ["rare", CURSE_EATER_RARITY.rare],
  ["редкий", CURSE_EATER_RARITY.rare],
  ["редкая", CURSE_EATER_RARITY.rare],
  ["veryrare", CURSE_EATER_RARITY.veryRare],
  ["очень редкий", CURSE_EATER_RARITY.veryRare],
  ["очень редкая", CURSE_EATER_RARITY.veryRare],
  ["legendary", CURSE_EATER_RARITY.legendary],
  ["легендарный", CURSE_EATER_RARITY.legendary],
  ["легендарная", CURSE_EATER_RARITY.legendary],
  ["artifact", CURSE_EATER_RARITY.artifact],
  ["артефакт", CURSE_EATER_RARITY.artifact]
]);

function getProperty(source, path) {
  return globalThis.foundry?.utils?.getProperty?.(source, path)
    ?? String(path ?? "").split(".").reduce((current, part) => (
      current && typeof current === "object" ? current[part] : undefined
    ), source);
}

function collectionValues(collection) {
  if (!collection) return [];
  if (Array.isArray(collection)) return collection;
  if (Array.isArray(collection.contents)) return collection.contents;
  if (typeof collection.values === "function") return Array.from(collection.values());
  return [];
}

function readModuleFlag(document, key) {
  return document?.getFlag?.(MODULE_ID, key)
    ?? getProperty(document, `flags.${MODULE_ID}.${key}`);
}

function normalizeText(value) {
  return String(value ?? "")
    .trim()
    .toLocaleLowerCase("ru-RU")
    .replace(/\s+/gu, " ");
}

function isCurseText(value) {
  return /проклят(?:ье|ие)/iu.test(String(value ?? ""));
}

function normalizeItemRarity(item, fallback = CURSE_EATER_RARITY.common) {
  const rawRarity = getProperty(item, "system.rarity")
    ?? readModuleFlag(item, "rarity")
    ?? "";
  const normalized = normalizeText(rawRarity).replace(/\s+/gu, " ");
  return ITEM_RARITY_BY_NAME.get(normalized)
    ?? ITEM_RARITY_BY_NAME.get(normalized.replace(/\s+/gu, ""))
    ?? fallback;
}

function readUpgradeProfile(upgrade, upgradeCatalog = null) {
  const profile = readModuleFlag(upgrade, "upgrade");
  if (profile && typeof profile === "object" && normalizeText(profile.type)) return profile;
  // Older catalog copies lack the profile. Resolve their stable identity without
  // rewriting player-owned Items or treating a matching display name as identity.
  const gearId = String(readModuleFlag(upgrade, "gearId") ?? "").trim();
  return (gearId && upgradeCatalog?.get?.(gearId)?.upgrade) || {};
}

export function curseRankToRarity(rank) {
  const numericRank = Number(rank);
  const safeRank = Number.isFinite(numericRank)
    ? Math.max(1, Math.min(10, Math.trunc(numericRank)))
    : 1;
  return Math.floor((safeRank - 1) / 2);
}

function collectInstalledCurses(item, upgradeCatalog) {
  return getInstalledUpgradeItems(item)
    .map((upgrade) => ({ upgrade, profile: readUpgradeProfile(upgrade, upgradeCatalog) }))
    .filter(({ profile }) => isCurseText(profile.type));
}

export function getEffectiveCursedItemRarity(item, upgradeCatalog = null) {
  return Math.max(normalizeItemRarity(item), ...collectInstalledCurses(item, upgradeCatalog)
    .map(({ profile }) => curseRankToRarity(profile.rank)));
}

function hasLegacyCurseDescription(item) {
  const description = getProperty(item, "system.description.value")
    ?? getProperty(item, "system.description")
    ?? "";
  return isCurseText(description);
}

export function collectActiveCursedItems(actor, upgradeCatalog = null) {
  const slots = readModuleFlag(actor, "heroDoll")?.slots ?? {};
  const itemIds = [...new Set(
    Object.values(slots)
      .map((slot) => String(slot?.itemId ?? "").trim())
      .filter(Boolean)
  )];
  const actorItems = typeof actor?.items?.get === "function" ? [] : collectionValues(actor?.items);

  return itemIds
    .map((itemId) => actor?.items?.get?.(itemId)
      ?? actorItems.find((item) => String(item?.id ?? item?._id ?? "") === itemId)
      ?? null)
    .filter(Boolean)
    .flatMap((item) => {
      const source = {
        itemId: documentId(item),
        itemName: String(item.name ?? ""),
        rarity: normalizeItemRarity(item)
      };
      const curses = collectInstalledCurses(item, upgradeCatalog);
      return [
        ...(hasLegacyCurseDescription(item) ? [source] : []),
        ...curses.map(({ upgrade, profile }) => ({
          ...source,
          curseId: documentId(upgrade),
          rarity: Math.max(source.rarity, curseRankToRarity(profile.rank))
        }))
      ];
    })
    .sort((left, right) => (
      (left.rarity - right.rarity)
      || left.itemId.localeCompare(right.itemId)
    ));
}

function hasCursedStatus(effect) {
  return effect?.statuses?.has?.("cursed") ?? effect?.statuses?.includes?.("cursed") ?? false;
}

function collectActiveCurseEffects(actor) {
  return collectionValues(actor?.effects)
    .filter((effect) => hasCursedStatus(effect) && !effect.disabled && !effect.isSuppressed)
    .map((effect) => {
      const id = documentId(effect);
      return {
        itemId: id,
        itemName: String(effect.name ?? ""),
        curseId: id,
        rarity: normalizeItemRarity(effect, CURSE_EATER_RARITY.uncommon)
      };
    });
}

export function calculateCurseEaterProgress(items = []) {
  return matchCurseSources(items).progress;
}

function matchCurseSources(items) {
  const available = (Array.isArray(items) ? items : [])
    .map((item) => ({
      ...item,
      itemId: String(item?.itemId ?? ""),
      rarity: Math.max(
        CURSE_EATER_RARITY.common,
        Math.min(CURSE_EATER_RARITY.artifact, Math.trunc(Number(item?.rarity) || 0))
      )
    }))
    .sort((left, right) => (
      (left.rarity - right.rarity)
      || left.itemId.localeCompare(right.itemId)
    ));
  const usedItems = [];

  for (const requiredRarity of CURSE_EATER_TIER_REQUIREMENTS) {
    const itemIndex = available.findIndex((item) => item.rarity >= requiredRarity);
    if (itemIndex < 0) break;
    usedItems.push(available.splice(itemIndex, 1)[0]);
  }

  const progress = { tier: usedItems.length, usedItemIds: usedItems.map(item => item.itemId), usedItems };
  return { progress, remaining: available };
}

function windowSnapshot(actor, feat, { progress, remaining }) {
  if (!feat || !actor.isOwner) return null;
  // A lower rarity can free a stronger source for a later tier.
  let position = progress.tier;
  while (position > 0 && position < CURSE_EATER_TIER_REQUIREMENTS.length
    && progress.usedItems[position - 1].rarity >= CURSE_EATER_TIER_REQUIREMENTS[position]) {
    position--;
  }
  const describe = row => {
    const direct = row.curseId === row.itemId;
    const host = actor.items.get(row.itemId);
    const source = direct ? actor.effects.get(row.itemId) : actor.items.get(row.curseId) ?? host;
    return { ...row, name: source?.name || row.itemName, img: source?.img || host?.img || "icons/svg/aura.svg",
      origin: direct ? "Эффект" : row.curseId ? row.itemName : "Предмет" };
  };
  return {
    actorName: actor.name, img: feat.img || "icons/svg/aura.svg", tier: progress.tier,
    abilities: normalizeAbilityChoice(readModuleFlag(actor, "curseEater")?.abilities),
    requirements: CURSE_EATER_TIER_REQUIREMENTS,
    nextMinimum: CURSE_EATER_TIER_REQUIREMENTS[position] ?? null,
    usedItems: progress.usedItems.map(describe), remaining: remaining.map(describe)
  };
}

function addEffectChange(key, value) {
  return {
    key,
    mode: EFFECT_MODE_ADD,
    value,
    priority: 20
  };
}

function normalizeAbilityChoice(choice) {
  const abilities = Array.isArray(choice)
    ? choice.map((ability) => normalizeText(ability)).filter((ability) => CURSE_EATER_ABILITY_IDS.has(ability))
    : [];
  return abilities.length === 2 && abilities[0] !== abilities[1] ? abilities : [];
}

function bindAbilityChoiceValidation(_event, dialog) {
  const root = dialog?.element ?? dialog;
  const first = root?.querySelector?.('[name="firstAbility"]');
  const second = root?.querySelector?.('[name="secondAbility"]');
  const confirm = root?.querySelector?.('[data-action="confirm"]');
  if (!first || !second || !confirm) return;

  const update = () => {
    confirm.disabled = !first.value || !second.value || first.value === second.value;
  };
  first.addEventListener?.("change", update);
  second.addEventListener?.("change", update);
  update();
}

export async function promptCurseEaterAbilityChoice(current = []) {
  const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2
    ?? globalThis.DialogV2
    ?? null;
  if (typeof DialogV2?.wait !== "function") return [];

  const abilities = [
    ["str", "Сила"],
    ["dex", "Ловкость"],
    ["con", "Телосложение"],
    ["int", "Интеллект"],
    ["wis", "Мудрость"],
    ["cha", "Харизма"]
  ];
  const options = selected => abilities
    .map(([value, label]) => `<option value="${value}"${selected === value ? " selected" : ""}>${label}</option>`)
    .join("");
  const result = await DialogV2.wait({
    window: { title: "Пожиратель проклятий" },
    content: `
        <p>Выберите две разные характеристики. Каждая получит +1 от VI ступени.</p>
        <div class="form-group">
          <label>Первая характеристика</label>
          <select name="firstAbility">${options(current[0])}</select>
        </div>
        <div class="form-group">
          <label>Вторая характеристика</label>
          <select name="secondAbility">${options(current[1] ?? "dex")}</select>
        </div>
    `,
    render: bindAbilityChoiceValidation,
    buttons: [
      {
        action: "confirm",
        label: "Подтвердить",
        default: true,
        callback: (_event, button) => normalizeAbilityChoice([
          button?.form?.elements?.firstAbility?.value,
          button?.form?.elements?.secondAbility?.value
        ])
      },
      {
        action: "cancel",
        label: "Отмена",
        callback: () => []
      }
    ],
    close: () => []
  });
  return normalizeAbilityChoice(result);
}

export function buildCurseEaterEffectData(progress = {}, abilityChoice = []) {
  const tier = Math.max(0, Math.min(8, Math.trunc(Number(progress?.tier) || 0)));
  const abilities = normalizeAbilityChoice(abilityChoice);
  const changes = [];

  if (tier >= 1) {
    changes.push(
      addEffectChange("system.bonuses.mwak.attack", "+1"),
      addEffectChange("system.bonuses.mwak.damage", "+1"),
      addEffectChange("system.bonuses.rwak.attack", "+1"),
      addEffectChange("system.bonuses.rwak.damage", "+1")
    );
  }
  if (tier >= 2) {
    changes.push(addEffectChange("system.attributes.hp.bonuses.overall", "@prof"));
  }
  if (tier >= 3) {
    changes.push(addEffectChange("system.bonuses.abilities.save", "+1"));
  }
  if (tier >= 5) {
    changes.push(addEffectChange("system.attributes.ac.bonus", "1"));
  }
  if (tier >= 6) {
    for (const ability of tier >= 8 ? CURSE_EATER_ABILITY_IDS : abilities) {
      const value = tier >= 8 && abilities.includes(ability) ? "2" : "1";
      changes.push(addEffectChange(`system.abilities.${ability}.value`, value));
    }
  }
  if (tier >= 7) {
    changes.push(
      addEffectChange("system.traits.dr.value", "necrotic"),
      addEffectChange("system.traits.dr.value", "psychic")
    );
  }

  return {
    name: "Пожиратель проклятий",
    img: "icons/svg/aura.svg",
    type: "base",
    system: {},
    changes,
    disabled: false,
    transfer: false,
    statuses: [],
    duration: {},
    flags: {
      [MODULE_ID]: {
        curseEater: {
          managed: true,
          version: 1,
          tier,
          manualTierEight: tier >= 8,
          abilities,
          usedItems: (Array.isArray(progress?.usedItems) ? progress.usedItems : []).map((item) => ({
            itemId: String(item?.itemId ?? ""),
            itemName: String(item?.itemName ?? ""),
            ...(item?.curseId ? { curseId: String(item.curseId) } : {}),
            rarity: Number(item?.rarity ?? 0)
          }))
        }
      }
    }
  };
}

function documentId(document) {
  return String(document?.id ?? document?._id ?? "").trim();
}

function isCurseEaterFeat(item) {
  return String(item?.type ?? "") === "feat"
    && (
      normalizeText(getProperty(item, "system.identifier")) === "pozhiratel-proklyatiy"
      || normalizeText(readModuleFlag(item, "featId")) === "pozhiratel-proklyatiy"
    );
}

function isManagedCurseEaterEffect(effect) {
  return readModuleFlag(effect, "curseEater")?.managed === true;
}

function effectSignature(effect) {
  return JSON.stringify({
    changes: comparableEffectChanges(effect),
    disabled: effect?.disabled === true,
    flags: readModuleFlag(effect, "curseEater") ?? {},
    name: String(effect?.name ?? "")
  });
}

function managedEffectTier(effect) {
  return Math.max(0, Math.min(8, Math.trunc(Number(
    readModuleFlag(effect, "curseEater")?.tier
  ) || 0)));
}

export class CurseEaterAutomationService {
  #windows = new WeakMap();
  #choosing = new WeakSet();

  constructor(options = {}) {
    this.options = options && typeof options === "object" ? options : {};
    this._pendingSyncs = new Map();
  }

  #notifyTierChanged(actor, previousTier, nextTier) {
    if (previousTier === nextTier) return;
    if (typeof this.options.notifyTierChanged === "function") {
      this.options.notifyTierChanged(actor, previousTier, nextTier);
      return;
    }
    globalThis.ui?.notifications?.info?.(
      `Пожиратель проклятий: ступень ${previousTier} → ${nextTier}.`
    );
  }

  watchWindow(actor, listener) {
    this.#windows.set(actor, listener);
    return () => this.#windows.delete(actor);
  }

  async #match(actor) {
    const catalog = await this.options.getUpgradeCatalog?.();
    return matchCurseSources([...collectActiveCursedItems(actor, catalog), ...collectActiveCurseEffects(actor)]);
  }

  async readWindow(actor) {
    if (actor?.type !== "character" || !actor.isOwner) return null;
    const feat = collectionValues(actor.items).find(isCurseEaterFeat);
    return feat ? windowSnapshot(actor, feat, await this.#match(actor)) : null;
  }

  async changeAbilities(actor) {
    if (await this.#requestChoice(actor)) await this.#scheduleActorSync(actor);
  }

  async #requestChoice(actor, current) {
    if (!actor || this.#choosing.has(actor)) return;
    this.#choosing.add(actor);
    try {
      const view = current ?? await this.readWindow(actor);
      if (!view || view.tier < 6) return;
      const choose = this.options.chooseAbilities;
      const selected = normalizeAbilityChoice(await (choose
        ? choose(actor, view.abilities) : promptCurseEaterAbilityChoice(view.abilities)));
      if (!selected.length || selected.every(id => view.abilities.includes(id))) return;
      const latest = await this.readWindow(actor);
      if (!latest || latest.tier < 6 || latest.abilities.join() !== view.abilities.join()) return;
      const state = readModuleFlag(actor, "curseEater") ?? {};
      await actor.setFlag(MODULE_ID, "curseEater", { ...state, abilities: selected });
      return true;
    } finally {
      this.#choosing.delete(actor);
    }
  }

  applyDnd5ePreUseActivity(activity, usageConfig = {}) {
    if (activity?.flags?.[MODULE_ID]?.curseEaterWindow && isCurseEaterFeat(activity.item)) {
      const actor = activity.item.actor;
      const item = actor?.items?.get(activity.item.id);
      if (actor?.isOwner && isCurseEaterFeat(item)) this.options.openWindow?.(item);
      return false;
    }
    if (
      activity?.type !== "save"
      || usageConfig?.rebreyaCurseEaterDcApplied === true
    ) {
      return true;
    }

    const actor = activity?.actor ?? activity?.item?.actor ?? null;
    const effect = collectionValues(actor?.effects).find(isManagedCurseEaterEffect);
    if (managedEffectTier(effect) < 4 || !activity?.save?.dc) {
      return true;
    }

    const currentBonus = String(activity.save.dc.bonus ?? "").trim();
    activity.save.dc.bonus = currentBonus ? `${currentBonus} + 1` : "1";
    usageConfig.rebreyaCurseEaterDcApplied = true;
    return true;
  }

  #scheduleActorSync(actor, immediate = false) {
    if (!actor) return Promise.resolve({ tier: 0, usedItemIds: [], usedItems: [] });
    const current = this._pendingSyncs.get(actor);
    if (current) {
      if (current.running) current.again = true;
      return current.promise;
    }

    const debounceMs = Math.max(0, Number(this.options.debounceMs ?? 40) || 0);
    const pending = { running: false, again: false, prompt: true };
    const start = immediate ? Promise.resolve() : new Promise(resolve => globalThis.setTimeout(resolve, debounceMs));
    pending.promise = start.then(async () => {
      pending.running = true;
      try {
        let result;
        do {
          pending.again = false;
          result = await this.#syncOnce(actor, pending);
        } while (pending.again);
        return result;
      } finally {
        this._pendingSyncs.delete(actor);
      }
    });
    this._pendingSyncs.set(actor, pending);
    return pending.promise;
  }

  handleActorChanged(actor, _changed = {}, options = {}) {
    if (options?.rebreyaCurseEaterSync === true) {
      return Promise.resolve({ tier: 0, usedItemIds: [], usedItems: [] });
    }
    return this.#scheduleActorSync(actor);
  }

  handleItemChanged(item, options = {}) {
    if (options?.rebreyaCurseEaterSync === true) {
      return Promise.resolve({ tier: 0, usedItemIds: [], usedItems: [] });
    }
    return this.#scheduleActorSync(item?.actor ?? item?.parent ?? null);
  }

  handleActiveEffectChanged(effect, changed = null, options = {}) {
    const actor = effect?.parent;
    if (options.rebreyaCurseEaterSync === true || actor?.type !== "character") return this.#scheduleActorSync(null);
    const statusesChanged = changed && Object.hasOwn(changed, "statuses");
    if (!hasCursedStatus(effect) && !statusesChanged) return this.#scheduleActorSync(null);
    if (changed && !statusesChanged && !Object.keys(changed).some((key) => (
      key === "name" || key === "disabled" || key === "flags" || key.startsWith("flags." + MODULE_ID + ".")
    ))) return this.#scheduleActorSync(null);
    return this.#scheduleActorSync(actor);
  }

  async initialize() {
    const logger = this.options.logger ?? globalThis.console;
    for (const actor of collectionValues(globalThis.game?.actors)) {
      try {
        await this.syncActor(actor);
      }
      catch (error) {
        logger?.warn?.(
          `${MODULE_ID} | Failed to initialize Curse Eater automation for '${actor?.name ?? actor?.id ?? "actor"}'.`,
          error
        );
      }
    }
  }

  syncActor(actor) {
    return this.#scheduleActorSync(actor, true);
  }

  async #syncOnce(actor, pending) {
    const emptyProgress = { tier: 0, usedItemIds: [], usedItems: [] };
    if (!actor || actor.type !== "character" || actor.isOwner === false) {
      this.#windows.get(actor)?.(null);
      return emptyProgress;
    }

    const items = collectionValues(actor.items);
    const feats = items.filter(isCurseEaterFeat);
    const hasFeat = feats.length > 0;
    for (const feat of feats) {
      const activities = feat.system?.activities;
      if (activities && !(activities.get?.(CURSE_EATER_ACTIVITY_ID) ?? activities[CURSE_EATER_ACTIVITY_ID])) {
        await feat.update({ [`system.activities.${CURSE_EATER_ACTIVITY_ID}`]: createCurseEaterActivity() },
          { rebreyaCurseEaterSync: true });
      }
      const legacyIds = collectionValues(feat.effects)
        .map(documentId)
        .filter((effectId) => LEGACY_CURSE_EATER_EFFECT_IDS.has(effectId));
      if (legacyIds.length) {
        await feat.deleteEmbeddedDocuments("ActiveEffect", legacyIds, {
          rebreyaCurseEaterSync: true,
          render: false
        });
      }
    }

    const match = hasFeat ? await this.#match(actor) : { progress: emptyProgress, remaining: [] };
    const { progress } = match;
    const publish = () => {
      if (!pending.again) this.#windows.get(actor)?.(windowSnapshot(actor, feats[0], match));
    };
    const managedEffects = collectionValues(actor.effects).filter(isManagedCurseEaterEffect);
    const previousTier = managedEffectTier(managedEffects[0]);

    if (!hasFeat || progress.tier < 1) {
      const ids = managedEffects.map(documentId).filter(Boolean);
      if (ids.length) {
        await actor.deleteEmbeddedDocuments("ActiveEffect", ids, {
          rebreyaCurseEaterSync: true,
          render: false
        });
      }
      if (previousTier > 0) this.#notifyTierChanged(actor, previousTier, 0);
      publish();
      return progress;
    }

    const actorState = readModuleFlag(actor, "curseEater") ?? {};
    const abilityChoice = normalizeAbilityChoice(actorState.abilities);
    if (pending.prompt && progress.tier >= 6 && !abilityChoice.length && !this.#choosing.has(actor)) {
      await this.#requestChoice(actor, windowSnapshot(actor, feats[0], match));
      pending.prompt = false;
      pending.again = true;
      return progress;
    }
    const desired = buildCurseEaterEffectData(progress, abilityChoice);
    const [primary, ...duplicates] = managedEffects;
    const duplicateIds = duplicates.map(documentId).filter(Boolean);
    if (duplicateIds.length) {
      await actor.deleteEmbeddedDocuments("ActiveEffect", duplicateIds, {
        rebreyaCurseEaterSync: true,
        render: false
      });
    }

    if (!primary) {
      await actor.createEmbeddedDocuments("ActiveEffect", [nativeEffectUpdate(desired)], {
        rebreyaCurseEaterSync: true,
        render: false
      });
    }
    else if (effectSignature(primary) !== effectSignature(desired)) {
      await primary.update(nativeEffectUpdate(desired, primary), {
        rebreyaCurseEaterSync: true,
        render: false
      });
    }

    this.#notifyTierChanged(actor, previousTier, progress.tier);
    publish();
    return progress;
  }
}
